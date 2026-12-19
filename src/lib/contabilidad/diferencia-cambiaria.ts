/**
 * CONTRATO PROPIETARIO DEL MOTOR PARA DIFERENCIAS CAMBIARIAS DE LIQUIDACIÓN (MIL-CONSOL-06 D, requisito E12). Laboratorio.
 *
 * El motor es dueño de este escritor; CxC/CxP (Codex conecta los documentos de cartera) lo CONSUMEN dentro de SU transacción y NO calculan ni asientan diferencias por su cuenta.
 * Reutiliza el módulo de monedas (moneda funcional, tipos de cambio inmutables con procedencia, regla explícita `cont_dif_cambio_reglas`, aritmética exacta).
 *
 * Contrato transaccional (el llamador ya abrió la transacción en la conexión `c`):
 *  1. ORDEN CANÓNICO (MIL-CONSOL-07 B): documentos CxP < empresa/entidad < B1 < documentos CxC < tasas. Sentido CXP: el llamador (familia CxP) ya tomó su factura y luego empresa/entidad; sentido CXC: el llamador toma empresa/entidad ANTES de su documento CxC (como emisión/cobro de E04). Repetir bloquearAmbito en la misma conexión es inocuo. Luego tasas, (e) regla/roles del motor, (f) período y cuentas.
 *  2. MONEDA FUNCIONAL: debe estar configurada; la moneda del documento debe ser distinta. La diferencia = valor funcional a la tasa de la liquidación − valor a la tasa del documento
 *     (CXC = ACTIVO: ganancia si sube; CXP = PASIVO: ganancia si baja), con el redondeo de la regla.
 *  3. TASAS AUTORIZADAS: ambas tasas (documento y liquidación; fecha EXACTA, sin interpolar) deben tener autorización independiente (`autorizarTipoCambio`: autorizador ≠ quien la registró, B1 de aprobación).
 *     Sin autorización → TASA_NO_AUTORIZADA y no se escribe nada.
 *  4. REGLA EXPLÍCITA: sin regla activa de diferencia cambiaria (REGLA_NO_DEFINIDA) o sin regla/roles del motor (DIFERENCIA_SIN_POLITICA) no se escribe nada. Las cuentas de los roles
 *     GANANCIA_CAMBIARIA/PERDIDA_CAMBIARIA deben coincidir con las de la regla (POLITICA_INCONSISTENTE). La política definitiva es de Contabilidad.
 *  5. TRAZABILIDAD: cada fila guarda sentido, documento de origen, moneda, monto, fechas, ids de ambas tasas, diferencia, evento y asiento del motor; huella del contenido.
 *  6. IDEMPOTENCIA: clave + huella; reintento → misma fila (`repetido`); otra huella → CLAVE_REUTILIZADA.
 *  7. ROLLBACK CONJUNTO: todo en la conexión del llamador. 8. REVERSIÓN: `reversarDiferenciaCambiariaTx`, una sola vez, contra-asiento del motor.
 *  9. SIN DIFERENCIA (misma tasa efectiva) → `sinDiferencia: true`, sin asiento. Aislamiento por empresa+entidad en todas las lecturas.
 */
import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { bloquearAmbito, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { ErrorMonedas, calcularDiferenciaCambioTx, valorFuncionalTx } from "@/lib/contabilidad/monedas/monedas";
import { MotorContableError, contabilizarTx, reversarEventoTx } from "@/lib/contabilidad/motor";
import { exigirLab } from "@/lib/contabilidad/reportes/estados-lab";

export type SentidoDiferencia = "CXC" | "CXP";
export const ORIGEN_DIFERENCIA_CAMBIARIA = "DIFERENCIA_CAMBIARIA";
export const tipoEventoDiferencia = (s: SentidoDiferencia, r: "GANANCIA" | "PERDIDA") => `DIF_CAMBIARIA_${s}_${r}`;
/** Reglas que Contabilidad debe configurar (se documentan, no se crean solas). */
export const REGLAS_DIFERENCIA_SUGERIDAS = {
  DIF_CAMBIARIA_CXC_GANANCIA: [{ rol: "CLIENTES", lado: "DEBE", concepto: "MONTO" }, { rol: "GANANCIA_CAMBIARIA", lado: "HABER", concepto: "MONTO" }],
  DIF_CAMBIARIA_CXC_PERDIDA: [{ rol: "PERDIDA_CAMBIARIA", lado: "DEBE", concepto: "MONTO" }, { rol: "CLIENTES", lado: "HABER", concepto: "MONTO" }],
  DIF_CAMBIARIA_CXP_GANANCIA: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "GANANCIA_CAMBIARIA", lado: "HABER", concepto: "MONTO" }],
  DIF_CAMBIARIA_CXP_PERDIDA: [{ rol: "PERDIDA_CAMBIARIA", lado: "DEBE", concepto: "MONTO" }, { rol: "PROVEEDORES", lado: "HABER", concepto: "MONTO" }],
} as const;

export type ContextoDiferencia = { empresaId: number; ambito: AmbitoContable; actor: { id: number; username: string } };
export type EntradaDiferencia = { sentido: unknown; origenTipo: unknown; origenId: unknown; moneda: unknown; monto: unknown; fechaDocumento: unknown; fechaLiquidacion: unknown; clave: unknown };
export type ResultadoDiferencia = { sinDiferencia: boolean; id: number | null; diferencia: string; resultado: string | null; eventoId: number | null; asientoId: number | null; repetido: boolean };

const err = (m: string, codigo: string, status = 409) => new ErrorMonedas(m, codigo, status);
const txt = (v: unknown, max: number, c: string) => { const s = String(v ?? "").trim(); if (s.length < 1 || s.length > max) throw err(`${c} inválido.`, "CAMPO_INVALIDO", 400); return s; };

/** Autorización independiente de una tasa ya registrada: ninguna tasa es utilizable por este contrato sin ella. */
export async function autorizarTipoCambio(empresaId: number, ambito: AmbitoContable, tipoCambioId: unknown) {
  const id = Number(tipoCambioId); if (!Number.isSafeInteger(id) || id < 1) throw err("Tasa inválida.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion");
    const [t] = await c.query<RowDataPacket[]>("SELECT id, creado_por FROM cont_tipos_cambio WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!t.length) throw err("Tasa no encontrada en esta entidad.", "TASA_NO_ENCONTRADA", 404);
    if (Number(t[0].creado_por) === ambito.usuarioId) throw err("La tasa la autoriza otra persona distinta de quien la registró.", "AUTORIZACION_INDEPENDIENTE", 403);
    const [prev] = await c.query<RowDataPacket[]>("SELECT autorizado_por FROM cont_tipo_cambio_autorizacion_lab WHERE tipo_cambio_id=? FOR UPDATE", [id]);
    if (prev.length) return { id, repetido: true };
    await c.execute("INSERT INTO cont_tipo_cambio_autorizacion_lab (tipo_cambio_id, empresa_id, entidad_id, autorizado_por, creado_por) VALUES (?,?,?,?,?)", [id, empresaId, ambito.entidadId, ambito.usuarioId, Number(t[0].creado_por)]);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "tipo_cambio_autorizar_lab", detalle: JSON.stringify({ entidad: ambito.entidadId, tipoCambioId: id }) });
    return { id, repetido: false };
  });
}

export async function liquidarDiferenciaCambiariaTx(c: PoolConnection, ctx: ContextoDiferencia, e: EntradaDiferencia): Promise<ResultadoDiferencia> {
  const { empresaId, ambito, actor } = ctx, entidad = ambito.entidadId;
  const sentido = e.sentido === "CXC" || e.sentido === "CXP" ? e.sentido : (() => { throw err("Sentido inválido (CXC|CXP).", "CAMPO_INVALIDO", 400); })();
  const origenTipo = txt(e.origenTipo, 40, "Tipo de origen"), origenId = txt(e.origenId, 60, "Documento de origen"), moneda = txt(e.moneda, 3, "Moneda").toUpperCase();
  const monto = String(e.monto ?? ""), fechaDoc = String(e.fechaDocumento ?? ""), fechaLiq = String(e.fechaLiquidacion ?? "");
  if (typeof e.clave !== "string" || !/^[A-Za-z0-9_-]{16,80}$/.test(e.clave)) throw err("Clave inválida.", "CLAVE_INVALIDA", 400);
  const clave = e.clave;
  if (fechaLiq < fechaDoc) throw err("La fecha de liquidación precede a la del documento.", "FECHA_INVALIDA", 409);
  const huella = createHash("sha256").update(JSON.stringify([sentido, origenTipo, origenId, moneda, monto, fechaDoc, fechaLiq])).digest("hex");
  await exigirLab(c);
  await bloquearAmbito(c, empresaId, ambito, true);
  const fa = await autorizarFiscalB1Tx(c, { usuarioId: actor.id, empresaId, entidadId: entidad, accion: "gestion" });
  if (!fa.permitido) throw err("Sin autorización fiscal vigente.", "SIN_AUTORIZACION_FISCAL", 403);
  const [previo] = await c.query<RowDataPacket[]>("SELECT id, huella, evento_id, diferencia, resultado FROM cont_diferencia_cambiaria_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, entidad, clave]);
  if (previo.length) {
    if (previo[0].huella !== huella) throw err("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA");
    const [ev] = await c.query<RowDataPacket[]>("SELECT asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, entidad, previo[0].evento_id]);
    return { sinDiferencia: false, id: Number(previo[0].id), diferencia: String(previo[0].diferencia), resultado: String(previo[0].resultado), eventoId: Number(previo[0].evento_id), asientoId: ev.length ? Number(ev[0].asiento_id) : null, repetido: true };
  }
  const calc = await calcularDiferenciaCambioTx(c, empresaId, ambito, { monto, origen: moneda, fechaDocumento: fechaDoc, fechaLiquidacion: fechaLiq, naturaleza: sentido === "CXC" ? "ACTIVO" : "PASIVO" });
  const [aut] = await c.query<RowDataPacket[]>("SELECT tipo_cambio_id FROM cont_tipo_cambio_autorizacion_lab WHERE empresa_id=? AND entidad_id=? AND tipo_cambio_id IN (?,?)", [empresaId, entidad, calc.tasaDocumento.id, calc.tasaLiquidacion.id]);
  if (new Set(aut.map(a => Number(a.tipo_cambio_id))).size !== new Set([calc.tasaDocumento.id, calc.tasaLiquidacion.id]).size) throw err("Las tasas del documento y de la liquidación deben estar autorizadas por otra persona.", "TASA_NO_AUTORIZADA");
  if (calc.resultado === "SIN_DIFERENCIA") return { sinDiferencia: true, id: null, diferencia: "0.00", resultado: null, eventoId: null, asientoId: null, repetido: false };
  const resultado = calc.resultado as "GANANCIA" | "PERDIDA", tipo = tipoEventoDiferencia(sentido, resultado);
  // Coherencia entre la regla de diferencia cambiaria y los roles del motor (una sola política)
  const [roles] = await c.query<RowDataPacket[]>("SELECT rol, cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND activa=1 AND rol IN ('GANANCIA_CAMBIARIA','PERDIDA_CAMBIARIA')", [empresaId, entidad]);
  const [rg] = await c.query<RowDataPacket[]>("SELECT cuenta_ganancia_id g, cuenta_perdida_id p FROM cont_dif_cambio_reglas WHERE empresa_id=? AND entidad_id=?", [empresaId, entidad]);
  const rolCuenta = new Map(roles.map(r => [String(r.rol), Number(r.cuenta_id)]));
  const quiere = resultado === "GANANCIA" ? [rolCuenta.get("GANANCIA_CAMBIARIA"), Number(rg[0].g)] : [rolCuenta.get("PERDIDA_CAMBIARIA"), Number(rg[0].p)];
  if (quiere[0] === undefined) throw err("No hay cuenta asignada al rol de resultado cambiario (política del motor incompleta).", "DIFERENCIA_SIN_POLITICA");
  if (quiere[0] !== quiere[1]) throw err("La cuenta del rol de resultado cambiario no coincide con la regla de diferencia cambiaria.", "POLITICA_INCONSISTENTE");
  const abs = calc.diferencia.replace("-", "");
  const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_diferencia_cambiaria_lab (empresa_id, entidad_id, sentido, origen_tipo, origen_id, moneda, monto_extranjero, fecha_documento, fecha_liquidacion, tasa_documento_id, tasa_liquidacion_id, diferencia, resultado, clave, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [empresaId, entidad, sentido, origenTipo, origenId, moneda, monto, fechaDoc, fechaLiq, calc.tasaDocumento.id, calc.tasaLiquidacion.id, calc.diferencia, resultado, clave, huella, actor.id]);
  const id = Number(r.insertId);
  let ev;
  try { ev = await contabilizarTx(c, empresaId, actor.username, ambito, { tipo, origen: { tipo: ORIGEN_DIFERENCIA_CAMBIARIA, id }, fecha: fechaLiq, moneda: calc.monedaFuncional, importes: { MONTO: abs } }, { laboratorio: true }); }
  catch (x) { if (x instanceof MotorContableError && (x.codigo === "ROL_SIN_CUENTA" || x.codigo === "REGLA_INEXISTENTE")) throw err(`La política contable de la diferencia cambiaria (${tipo}) no está configurada o está incompleta (${x.codigo}).`, "DIFERENCIA_SIN_POLITICA"); throw x; }
  await c.execute("UPDATE cont_diferencia_cambiaria_lab SET evento_id=? WHERE empresa_id=? AND entidad_id=? AND id=?", [ev.eventoId, empresaId, entidad, id]);
  await registrarAuditoriaTx(c, { empresaId, usuario: actor.username, modulo: "contabilidad", accion: "diferencia_cambiaria_lab", detalle: JSON.stringify({ entidad, id, sentido, origenTipo, origenId, moneda, monto, diferencia: calc.diferencia, tasas: [calc.tasaDocumento.id, calc.tasaLiquidacion.id], eventoId: ev.eventoId }) });
  return { sinDiferencia: false, id, diferencia: calc.diferencia, resultado, eventoId: ev.eventoId, asientoId: ev.asientoId, repetido: false };
}

export async function reversarDiferenciaCambiariaTx(c: PoolConnection, ctx: ContextoDiferencia, d: { id: unknown; fecha: unknown; motivo: unknown }): Promise<{ id: number; eventoReversoId: number; repetido: boolean }> {
  const { empresaId, ambito, actor } = ctx, entidad = ambito.entidadId;
  const id = Number(d.id); if (!Number.isSafeInteger(id) || id < 1) throw err("Diferencia inválida.", "CAMPO_INVALIDO", 400);
  const motivo = String(d.motivo ?? "").trim(); if (motivo.length < 3 || motivo.length > 300) throw err("El motivo es obligatorio (3 a 300 caracteres).", "MOTIVO_REQUERIDO", 400);
  const fecha = String(d.fecha ?? "");
  await exigirLab(c);
  await bloquearAmbito(c, empresaId, ambito, true);
  const fa = await autorizarFiscalB1Tx(c, { usuarioId: actor.id, empresaId, entidadId: entidad, accion: "aprobacion" });
  if (!fa.permitido) throw err("Sin autorización fiscal vigente.", "SIN_AUTORIZACION_FISCAL", 403);
  const [rs] = await c.query<RowDataPacket[]>("SELECT evento_id, reversado_en, reversado_por, motivo_reversion, evento_reverso_id FROM cont_diferencia_cambiaria_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, entidad, id]);
  if (!rs.length) throw err("Diferencia cambiaria no encontrada en esta entidad.", "DIFERENCIA_NO_ENCONTRADA", 404);
  if (rs[0].reversado_en) { if (Number(rs[0].reversado_por) === actor.id && rs[0].motivo_reversion === motivo) return { id, eventoReversoId: Number(rs[0].evento_reverso_id), repetido: true }; throw err("La diferencia cambiaria ya fue revertida.", "YA_REVERTIDA"); }
  const rev = await reversarEventoTx(c, empresaId, actor.username, ambito, { eventoId: Number(rs[0].evento_id), fecha, motivo });
  await c.execute("UPDATE cont_diferencia_cambiaria_lab SET reversado_por=?, reversado_en=NOW(), motivo_reversion=?, evento_reverso_id=? WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, rev.eventoId, empresaId, entidad, id]);
  await registrarAuditoriaTx(c, { empresaId, usuario: actor.username, modulo: "contabilidad", accion: "diferencia_cambiaria_reversa_lab", detalle: JSON.stringify({ entidad, id, motivo, eventoReversoId: rev.eventoId }) });
  return { id, eventoReversoId: rev.eventoId, repetido: false };
}

// ───────────────────────── MIL-CONSOL-08: valoración del principal + diferencia, sin duplicar efectos ─────────────────────────
/**
 * CONTRATO DE COBRO EN MONEDA EXTRANJERA (CxC, laboratorio; no son políticas aprobadas). Efecto contable NETO de liquidar USD 100 (factura Q750 al emitirse, cobro a Q7.80):
 *   (a) PRINCIPAL — lo contabiliza TESORERÍA en `contabilizarIngreso` (moneda ≠ funcional): el importe del ingreso se VALORA en la moneda funcional a la tasa EXACTA y AUTORIZADA de la fecha del ingreso
 *       (`valorFuncionalAutorizadoTx`): Dr Bancos 780 / Cr Clientes 780. El motor sigue aceptando solo GTQ; sin tasa autorizada → rechazo y nada se escribe.
 *   (b) DIFERENCIA — `liquidarDiferenciaCambiariaTx` (sin cambios) por cada aplicación: Dr Clientes 30 / Cr Ganancia cambiaria 30 (o Dr Pérdida / Cr Clientes si baja la tasa).
 *   NETO: Bancos +780, Clientes −750 (= valor contable HISTÓRICO de la cartera a la tasa del documento), Ganancia +30. La diferencia NO incluye el principal y el principal NO incluye la diferencia: no hay doble efecto.
 *   Inverso (cobro a Q7.20): Dr Bancos 720 / Cr Clientes 720; Dr Pérdida 30 / Cr Clientes 30 → Clientes −750. Sin diferencia (misma tasa): solo el principal; E12 devuelve `sinDiferencia`.
 * VARIAS FACTURAS / COBROS PARCIALES: cada aplicación (monto USD ≤ saldo USD del documento, que valida CxC) se valora por separado; el principal del ingreso debe ser la SUMA de los principales de las aplicaciones.
 *   Si conv(total) ≠ Σ conv(aplicación) (residuo de redondeo) se RECHAZA con RESIDUO_REDONDEO_NO_POLITICA: la política de reparto del residuo es de Contabilidad y no se inventa.
 * IDENTIFICADORES: cada fila de E12 guarda los ids de ambas tasas; `valorizarCobroMonedaExtranjeraTx` devuelve el id/versión/tasa de la liquidación. Claves: `${claveBase}-${n}` por aplicación (16–80 caracteres).
 * IDEMPOTENCIA: por clave+huella en E12; el ingreso lo reconoce el motor por contenido económico. REVERSIÓN CONJUNTA: `reversarCobroMonedaExtranjeraTx` revierte las diferencias; el ingreso lo revierte `reversarHecho` de Tesorería en la MISMA transacción.
 * ORDEN: igual que E12 (empresa/entidad antes del documento CxC). No toca escritores CxC.
 */
export type AplicacionMonedaExtranjera = { origenTipo: string; origenId: string; monto: string; fechaDocumento: string };
async function exigirTasaAutorizadaTx(c: PoolConnection, empresaId: number, entidad: number, tasaId: number) {
  const [aut] = await c.query<RowDataPacket[]>("SELECT tipo_cambio_id FROM cont_tipo_cambio_autorizacion_lab WHERE empresa_id=? AND entidad_id=? AND tipo_cambio_id=?", [empresaId, entidad, tasaId]);
  if (!aut.length) throw err("La tasa de la liquidación debe estar autorizada por otra persona.", "TASA_NO_AUTORIZADA");
}
/** Valor funcional del principal a la tasa autorizada de `fecha`. Lo usa Tesorería dentro de su transacción (la conexión ya tiene empresa/entidad y B1). */
export async function valorFuncionalAutorizadoTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, d: { monto: string; moneda: string; fecha: string }) {
  const v = await valorFuncionalTx(c, empresaId, ambito, { monto: d.monto, origen: d.moneda, fecha: d.fecha });
  await exigirTasaAutorizadaTx(c, empresaId, ambito.entidadId, v.tasa.id);
  return v;
}
export async function valorizarCobroMonedaExtranjeraTx(c: PoolConnection, ctx: ContextoDiferencia, e: { moneda: string; montoIngreso: string; fechaLiquidacion: string; aplicaciones: AplicacionMonedaExtranjera[] }) {
  await exigirLab(c);
  if (!Array.isArray(e.aplicaciones) || !e.aplicaciones.length || e.aplicaciones.length > 200) throw err("Aplicaciones inválidas.", "CAMPO_INVALIDO", 400);
  const total = await valorFuncionalAutorizadoTx(c, ctx.empresaId, ctx.ambito, { monto: e.montoIngreso, moneda: e.moneda, fecha: e.fechaLiquidacion });
  const partes: { origenId: string; monto: string; principal: string }[] = [];
  let suma = BigInt(0);
  for (const a of e.aplicaciones) {
    const p = await valorFuncionalTx(c, ctx.empresaId, ctx.ambito, { monto: a.monto, origen: e.moneda, fecha: e.fechaLiquidacion });
    partes.push({ origenId: a.origenId, monto: a.monto, principal: p.valor }); suma += BigInt(Math.round(Number(p.valor) * 100));
  }
  const sumaMontos = e.aplicaciones.reduce((s, a) => s + BigInt(Math.round(Number(a.monto) * 100)), BigInt(0));
  if (sumaMontos !== BigInt(Math.round(Number(e.montoIngreso) * 100))) throw err("La suma de las aplicaciones no coincide con el importe del ingreso.", "APLICACIONES_NO_CUADRAN");
  const residuo = BigInt(Math.round(Number(total.valor) * 100)) - suma;
  if (residuo !== BigInt(0)) throw err(`Residuo de redondeo de ${Number(residuo) / 100} entre el principal total y la suma por aplicación: la política de reparto es de Contabilidad.`, "RESIDUO_REDONDEO_NO_POLITICA");
  return { monedaFuncional: total.monedaFuncional, tasaLiquidacion: { id: total.tasa.id, version: total.tasa.version, tasa: total.tasa.tasa, fuente: total.tasa.fuente }, redondeo: total.redondeo, principalTotal: total.valor, principalPorAplicacion: partes };
}
/** Diferencias CXC de todas las aplicaciones en la transacción del llamador (después de que Tesorería contabilizó el principal). */
export async function liquidarCobroMonedaExtranjeraTx(c: PoolConnection, ctx: ContextoDiferencia, e: { moneda: string; montoIngreso: string; fechaLiquidacion: string; claveBase: string; aplicaciones: AplicacionMonedaExtranjera[] }) {
  const val = await valorizarCobroMonedaExtranjeraTx(c, ctx, e);
  const diferencias: ResultadoDiferencia[] = [];
  for (const [i, a] of e.aplicaciones.entries()) diferencias.push(await liquidarDiferenciaCambiariaTx(c, ctx, { sentido: "CXC", origenTipo: a.origenTipo, origenId: a.origenId, moneda: e.moneda, monto: a.monto, fechaDocumento: a.fechaDocumento, fechaLiquidacion: e.fechaLiquidacion, clave: `${e.claveBase}-${i + 1}` }));
  return { ...val, diferencias };
}
export async function reversarCobroMonedaExtranjeraTx(c: PoolConnection, ctx: ContextoDiferencia, d: { diferenciaIds: number[]; fecha: string; motivo: string }) {
  const out = [];
  for (const id of [...d.diferenciaIds].sort((x, y) => x - y)) out.push(await reversarDiferenciaCambiariaTx(c, ctx, { id, fecha: d.fecha, motivo: d.motivo }));
  return out;
}
