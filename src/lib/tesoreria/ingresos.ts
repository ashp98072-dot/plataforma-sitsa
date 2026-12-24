import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { bloquearAmbito } from "@/lib/contabilidad/ambito";
import { ErrorTes } from "./errores";
import { contabilizarIngreso, reversarHecho } from "./contabilizacion";
import { origenIngreso } from "./ingresos-origenes";
import { registrarEvento, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * Escritor GENÉRICO de ingresos de Tesorería (MIL-ACEL-14). El origen debe estar en el catálogo `ORIGENES_INGRESO` (o el de laboratorio de fondos, ver `origenIngreso`); cada origen fija su tipo de evento contable.
 * Protocolo, idempotencia y ORDEN DE BLOQUEOS idénticos a los de la devolución de proveedor (ver `ingresos-devolucion.ts`): empresa → entidad → cuenta bancaria → ingreso → motor → auditoría.
 * No toca los escritores de CxP ni de CxC: quien llame debe pasar su conexión y tomar empresa antes que entidad.
 */
export type EntradaIngreso = { origenTipo: string; origenId: number; cuentaBancariaId: number; fecha: string; moneda: string; monto: string; referencia?: string | null };
export type ResultadoIngreso = { ingresoId: number; reutilizado: boolean; contabilizacion: { eventoId: number; asientoId: number; reutilizado: boolean } | null };

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const id = (n: unknown, campo: string) => { if (!Number.isSafeInteger(n) || (n as number) <= 0 || (n as number) > 2147483647) throw new ErrorTes(`${campo} inválido.`, 400, "CAMPO_INVALIDO"); return n as number; };

export async function registrarIngresoTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, e: EntradaIngreso): Promise<ResultadoIngreso> {
  const origen = origenIngreso(e.origenTipo); if (!origen) throw new ErrorTes("Origen de ingreso no soportado.", 400, "ORIGEN_NO_SOPORTADO");
  const origenId = id(e.origenId, "Origen"), cuentaId = id(e.cuentaBancariaId, "Cuenta bancaria");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.fecha)) throw new ErrorTes("Fecha inválida.", 400, "CAMPO_INVALIDO");
  if (!/^\d{1,12}\.\d{2}$/.test(e.monto) || Number(e.monto) <= 0) throw new ErrorTes("Monto inválido (dos decimales, mayor que cero).", 400, "CAMPO_INVALIDO");
  if (e.moneda !== "GTQ" && e.moneda !== "USD") throw new ErrorTes("Moneda no soportada.", 400, "CAMPO_INVALIDO");
  // Referencia bancaria: se normaliza (espacios) y NO se trunca en silencio; más de 120 caracteres se rechaza. Forma parte de la huella idempotente: un reintento con otra referencia es incompatible (INGRESO_DISTINTO).
  const referencia = e.referencia == null ? null : e.referencia.replace(/\s+/g, " ").trim() || null;
  if (referencia && referencia.length > 120) throw new ErrorTes("La referencia bancaria no puede exceder 120 caracteres.", 400, "CAMPO_INVALIDO");
  await bloquearAmbito(c, a.empresaId, { entidadId: a.entidadId, usuarioId: actor.id, admin: false }, true);
  const huella = hash([a.empresaId, a.entidadId, e.origenTipo, origenId, cuentaId, e.fecha, e.monto, e.moneda, referencia]);

  // Orden global (ver cabecera): la cuenta bancaria se bloquea ANTES que el ingreso, igual que la conciliación (cuenta → línea → ingreso); evita un deadlock con conciliarIngresosAutomatico.
  await c.query("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
  const [previo] = await c.query<RowDataPacket[]>("SELECT id, huella, estado, evento_id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [a.empresaId, a.entidadId, e.origenTipo, origenId]);
  if (previo.length) {
    if (previo[0].huella !== huella) throw new ErrorTes("Este origen ya tiene un ingreso con contenido distinto.", 409, "INGRESO_DISTINTO");
    if (previo[0].estado === "REVERTIDO") throw new ErrorTes("El ingreso de este origen fue revertido; no se puede volver a registrar.", 409, "INGRESO_REVERTIDO");
    const cont = await contabilizarIngreso(c, a, actor, { tipoEvento: origen.tipoEvento, origenTipo: e.origenTipo, origenId, fecha: e.fecha, moneda: e.moneda, monto: e.monto });
    return { ingresoId: Number(previo[0].id), reutilizado: true, contabilizacion: cont };
  }
  // G04: un origen que ya está en TRÁNSITO vigente no se vuelve a registrar como ingreso (evita duplicar y contabilizar dos veces los mismos fondos). La tabla es de laboratorio: si no existe, no hay tránsitos.
  try {
    const [tr] = await c.query<RowDataPacket[]>("SELECT id FROM tes_transitos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? AND estado<>'REVERTIDO' FOR UPDATE", [a.empresaId, a.entidadId, e.origenTipo, origenId]);
    if (tr.length) throw new ErrorTes("Ese origen ya está registrado en tránsito: liquida el tránsito en lugar de registrar otro ingreso.", 409, "ORIGEN_EN_TRANSITO");
  } catch (err) { if ((err as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw err; }
  const [cuenta] = await c.query<RowDataPacket[]>("SELECT moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
  if (!cuenta.length || Number(cuenta[0].activa) !== 1) throw new ErrorTes("Cuenta bancaria no disponible en la entidad.", 404, "CUENTA_NO_DISPONIBLE");
  if (cuenta[0].moneda !== e.moneda) throw new ErrorTes("La moneda del ingreso no coincide con la de la cuenta bancaria (no se convierte).", 409, "MONEDA_DISTINTA");
  const [r] = await c.execute<ResultSetHeader>("INSERT INTO tes_ingresos_lab (empresa_id, entidad_id, origen_tipo, origen_id, cuenta_bancaria_id, fecha, monto, moneda, referencia, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    [a.empresaId, a.entidadId, e.origenTipo, origenId, cuentaId, e.fecha, e.monto, e.moneda, referencia, huella, actor.id]);
  const cont = await contabilizarIngreso(c, a, actor, { tipoEvento: origen.tipoEvento, origenTipo: e.origenTipo, origenId, fecha: e.fecha, moneda: e.moneda, monto: e.monto });
  if (cont) await c.execute("UPDATE tes_ingresos_lab SET evento_id=? WHERE id=?", [cont.eventoId, r.insertId]);
  await registrarEvento(c, a, actor, { objeto: "INGRESO", objetoId: Number(r.insertId), accion: "REGISTRAR", detalle: { origen: { tipo: e.origenTipo, id: origenId }, monto: e.monto, moneda: e.moneda, cuentaBancariaId: cuentaId } });
  return { ingresoId: Number(r.insertId), reutilizado: false, contabilizacion: cont };
}

export async function reversarIngresoTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, d: { origenTipo: string; origenId: number; motivo: string; fecha?: string | null }): Promise<{ ingresoId: number; reutilizado: boolean; reverso: { eventoId: number; asientoId: number; reutilizado: boolean } | null }> {
  const origen = origenIngreso(d.origenTipo); if (!origen) throw new ErrorTes("Origen de ingreso no soportado.", 400, "ORIGEN_NO_SOPORTADO");
  const motivo = d.motivo.replace(/\s+/g, " ").trim();
  if (motivo.length < 5 || motivo.length > 300) throw new ErrorTes("El motivo debe tener entre 5 y 300 caracteres.", 400, "CAMPO_INVALIDO");
  await bloquearAmbito(c, a.empresaId, { entidadId: a.entidadId, usuarioId: actor.id, admin: false }, true);
  const [ing] = await c.query<RowDataPacket[]>("SELECT id, estado, conciliacion, evento_id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [a.empresaId, a.entidadId, d.origenTipo, d.origenId]);
  if (!ing.length) throw new ErrorTes("No existe un ingreso para ese origen.", 404, "INGRESO_NO_ENCONTRADO");
  if (ing[0].estado === "REVERTIDO") return { ingresoId: Number(ing[0].id), reutilizado: true, reverso: null };
  if (ing[0].conciliacion === "CONCILIADO") throw new ErrorTes("El ingreso está conciliado: deshaz la conciliación antes de revertirlo.", 409, "INGRESO_CONCILIADO");
  const rev = await reversarHecho(c, a, actor, { tipo: origen.tipoEvento, origen: { tipo: d.origenTipo, id: d.origenId }, motivo, fecha: d.fecha ?? null });
  await c.execute("UPDATE tes_ingresos_lab SET estado='REVERTIDO', motivo_reverso=?, revertido_en=NOW(), evento_reverso_id=? WHERE id=?", [motivo, rev?.eventoId ?? null, ing[0].id]);
  await registrarEvento(c, a, actor, { objeto: "INGRESO", objetoId: Number(ing[0].id), accion: "REVERTIR", detalle: { motivo } });
  return { ingresoId: Number(ing[0].id), reutilizado: false, reverso: rev };
}
