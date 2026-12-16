import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { bloquearAmbito } from "@/lib/contabilidad/ambito";
import { ErrorTes } from "./errores";
import { contabilizarIngreso, reversarHecho } from "./contabilizacion";
import { registrarEvento, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * Ingreso de Tesorería por DEVOLUCIÓN de un anticipo a proveedor (contrato MIL-CONT-07A con CxP, laboratorio).
 *
 * Protocolo elegido (opción A del contrato): la operación corre DENTRO de la transacción del escritor de CxP (recibe su conexión; no abre ni confirma transacciones, no hay llamadas externas),
 * de modo que devolución + ingreso + evento + asiento se confirman o se deshacen JUNTOS. Idempotente por (empresa, entidad, origenTipo, origenId): repetir devuelve el mismo ingreso
 * (`reutilizado: true`); el mismo origen con contenido distinto es un conflicto. Moneda ORIGINAL sin conversión (GTQ o USD); solo GTQ se contabiliza en el libro actual.
 * El reverso usa el reverso del motor (un solo contra-asiento vinculado) y marca el ingreso REVERTIDO; el saldo del anticipo lo restaura el escritor de CxP SOLO tras recibir este resultado.
 *
 * ORDEN GLOBAL DE BLOQUEOS (acordado con Codex en el contrato): empresa → entidad → usuario/permisos/autorización fiscal → anticipo → devolución → cuenta bancaria → ingreso → motor
 * (regla, período, cuentas, evento/asiento) → eventos de auditoría. Esta función toma empresa → entidad al entrar (reentrante si el escritor ya los tiene en ese orden) y a partir de ahí
 * solo adquiere cuenta bancaria → ingreso → motor. El escritor de CxP debe tomar EMPRESA antes de ENTIDAD (bloquearAmbito); tomar solo la entidad y dejar que el motor tome la empresa después invierte el orden.
 * Reglas y cuentas son SINTÉTICAS en laboratorio; en producción solo valdría una regla APROBADA por Contabilidad (hoy no existe).
 */
export const ORIGEN_DEVOLUCION_CXP = "CXP_DEVOLUCION_ANTICIPO";
export type EntradaIngresoDevolucion = { origenTipo: string; origenId: number; cuentaBancariaId: number; fecha: string; moneda: string; monto: string; referencia?: string | null };
export type ResultadoIngreso = { ingresoId: number; reutilizado: boolean; contabilizacion: { eventoId: number; asientoId: number; reutilizado: boolean } | null };

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const id = (n: unknown, campo: string) => { if (!Number.isSafeInteger(n) || (n as number) <= 0 || (n as number) > 2147483647) throw new ErrorTes(`${campo} inválido.`, 400, "CAMPO_INVALIDO"); return n as number; };

export async function registrarIngresoDevolucionTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, e: EntradaIngresoDevolucion): Promise<ResultadoIngreso> {
  if (e.origenTipo !== ORIGEN_DEVOLUCION_CXP) throw new ErrorTes("Origen de ingreso no soportado.", 400, "ORIGEN_NO_SOPORTADO");
  const origenId = id(e.origenId, "Origen"), cuentaId = id(e.cuentaBancariaId, "Cuenta bancaria");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.fecha)) throw new ErrorTes("Fecha inválida.", 400, "CAMPO_INVALIDO");
  if (!/^\d{1,12}\.\d{2}$/.test(e.monto) || Number(e.monto) <= 0) throw new ErrorTes("Monto inválido (dos decimales, mayor que cero).", 400, "CAMPO_INVALIDO");
  if (e.moneda !== "GTQ" && e.moneda !== "USD") throw new ErrorTes("Moneda no soportada.", 400, "CAMPO_INVALIDO");
  const referencia = e.referencia?.trim().slice(0, 120) || null;
  await bloquearAmbito(c, a.empresaId, { entidadId: a.entidadId, usuarioId: actor.id, admin: false }, true);
  const huella = hash([a.empresaId, a.entidadId, e.origenTipo, origenId, cuentaId, e.fecha, e.monto, e.moneda]);

  // Orden global (ver cabecera): la cuenta bancaria se bloquea ANTES que el ingreso, igual que la conciliación (cuenta → línea → ingreso); evita un deadlock con conciliarIngresosAutomatico.
  await c.query("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
  const [previo] = await c.query<RowDataPacket[]>("SELECT id, huella, estado, evento_id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [a.empresaId, a.entidadId, e.origenTipo, origenId]);
  if (previo.length) {
    if (previo[0].huella !== huella) throw new ErrorTes("Este origen ya tiene un ingreso con contenido distinto.", 409, "INGRESO_DISTINTO");
    if (previo[0].estado === "REVERTIDO") throw new ErrorTes("El ingreso de este origen fue revertido; no se puede volver a registrar.", 409, "INGRESO_REVERTIDO");
    const cont = await contabilizarIngreso(c, a, actor, { origenTipo: e.origenTipo, origenId, fecha: e.fecha, moneda: e.moneda, monto: e.monto });
    return { ingresoId: Number(previo[0].id), reutilizado: true, contabilizacion: cont };
  }
  const [cuenta] = await c.query<RowDataPacket[]>("SELECT moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
  if (!cuenta.length || Number(cuenta[0].activa) !== 1) throw new ErrorTes("Cuenta bancaria no disponible en la entidad.", 404, "CUENTA_NO_DISPONIBLE");
  if (cuenta[0].moneda !== e.moneda) throw new ErrorTes("La moneda del ingreso no coincide con la de la cuenta bancaria (no se convierte).", 409, "MONEDA_DISTINTA");
  const [r] = await c.execute<ResultSetHeader>("INSERT INTO tes_ingresos_lab (empresa_id, entidad_id, origen_tipo, origen_id, cuenta_bancaria_id, fecha, monto, moneda, referencia, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    [a.empresaId, a.entidadId, e.origenTipo, origenId, cuentaId, e.fecha, e.monto, e.moneda, referencia, huella, actor.id]);
  const cont = await contabilizarIngreso(c, a, actor, { origenTipo: e.origenTipo, origenId, fecha: e.fecha, moneda: e.moneda, monto: e.monto });
  if (cont) await c.execute("UPDATE tes_ingresos_lab SET evento_id=? WHERE id=?", [cont.eventoId, r.insertId]);
  await registrarEvento(c, a, actor, { objeto: "INGRESO", objetoId: Number(r.insertId), accion: "REGISTRAR", detalle: { origen: { tipo: e.origenTipo, id: origenId }, monto: e.monto, moneda: e.moneda, cuentaBancariaId: cuentaId } });
  return { ingresoId: Number(r.insertId), reutilizado: false, contabilizacion: cont };
}

export async function reversarIngresoDevolucionTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, d: { origenTipo: string; origenId: number; motivo: string; fecha?: string | null }): Promise<{ ingresoId: number; reutilizado: boolean; reverso: { eventoId: number; asientoId: number; reutilizado: boolean } | null }> {
  if (d.origenTipo !== ORIGEN_DEVOLUCION_CXP) throw new ErrorTes("Origen de ingreso no soportado.", 400, "ORIGEN_NO_SOPORTADO");
  const motivo = d.motivo.replace(/\s+/g, " ").trim();
  if (motivo.length < 5 || motivo.length > 300) throw new ErrorTes("El motivo debe tener entre 5 y 300 caracteres.", 400, "CAMPO_INVALIDO");
  await bloquearAmbito(c, a.empresaId, { entidadId: a.entidadId, usuarioId: actor.id, admin: false }, true);
  const [ing] = await c.query<RowDataPacket[]>("SELECT id, estado, conciliacion, evento_id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [a.empresaId, a.entidadId, d.origenTipo, d.origenId]);
  if (!ing.length) throw new ErrorTes("No existe un ingreso para ese origen.", 404, "INGRESO_NO_ENCONTRADO");
  if (ing[0].estado === "REVERTIDO") return { ingresoId: Number(ing[0].id), reutilizado: true, reverso: null };
  if (ing[0].conciliacion === "CONCILIADO") throw new ErrorTes("El ingreso está conciliado: deshaz la conciliación antes de revertirlo.", 409, "INGRESO_CONCILIADO");
  const rev = await reversarHecho(c, a, actor, { tipo: "TES_INGRESO_DEVOLUCION_CXP", origen: { tipo: d.origenTipo, id: d.origenId }, motivo, fecha: d.fecha ?? null });
  await c.execute("UPDATE tes_ingresos_lab SET estado='REVERTIDO', motivo_reverso=?, revertido_en=NOW(), evento_reverso_id=? WHERE id=?", [motivo, rev?.eventoId ?? null, ing[0].id]);
  await registrarEvento(c, a, actor, { objeto: "INGRESO", objetoId: Number(ing[0].id), accion: "REVERTIR", detalle: { motivo } });
  return { ingresoId: Number(ing[0].id), reutilizado: false, reverso: rev };
}
