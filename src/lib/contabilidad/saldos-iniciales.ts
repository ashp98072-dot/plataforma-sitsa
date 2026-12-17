import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import type { AmbitoContable } from "./ambito";
import { registrarAsientoTx } from "./asientos";
import { esLaboratorioTx, MONEDA_LIBRO } from "./motor";
import { aCentavos, deCentavos } from "./reportes/calculo";
import { conTx, ErrorEstados, exigirGestionTx, lectura } from "./estados/estados";

/**
 * Importación de saldos iniciales (MIL-ACEL-05 §4). SOLO LABORATORIO. Formato SINTÉTICO propio «SINTETICO-SALDOS-1» (JSON): NO es el formato real de Milenium, que no se conoce ni se inventa.
 *   { "formato":"SINTETICO-SALDOS-1", "entidad":"<código>", "moneda":"GTQ", "fechaCorte":"AAAA-MM-DD", "lineas":[{"cuenta":"<código>","debe":"0.00","haber":"0.00"}] }
 * Flujo: vista previa (sin escribir) → importación idempotente (huella del contenido) que registra UN asiento de apertura a la fecha de corte + el lote y TODAS sus líneas (aceptadas y rechazadas)
 * → conciliación posterior contra el libro → reverso controlado con contra-asiento. El libro es acumulativo, así que el asiento de apertura va en la fecha de corte y no puede haber otros asientos anteriores.
 */
export class ErrorSaldos extends ErrorEstados { constructor(message: string, codigo: string, status = 409, readonly detalle?: unknown) { super(message, codigo, status); } }
export const FORMATO = "SINTETICO-SALDOS-1";
type Linea = { n: number; cuenta: string; debe: string; haber: string; estado: "ACEPTADA" | "RECHAZADA"; motivo: string | null; cuentaId: number | null; nombre: string | null };
const sha = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const IMP = /^\d{1,12}(\.\d{1,2})?$/;

function leer(contenido: unknown) {
  if (typeof contenido !== "string" || !contenido.trim() || contenido.length > 1_000_000) throw new ErrorSaldos("Envía el contenido del archivo (máx. 1 MB).", "ARCHIVO_INVALIDO", 400);
  let d: Record<string, unknown>; try { d = JSON.parse(contenido); } catch { throw new ErrorSaldos("El archivo no es un JSON válido.", "ARCHIVO_INVALIDO", 400); }
  if (!d || typeof d !== "object" || Array.isArray(d) || d.formato !== FORMATO) throw new ErrorSaldos(`Formato no reconocido: se espera «${FORMATO}» (formato sintético de laboratorio; el de Milenium no está definido).`, "FORMATO_NO_RECONOCIDO", 400);
  const fecha = d.fechaCorte; if (typeof fecha !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(fecha) || new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) !== fecha) throw new ErrorSaldos("fechaCorte inválida.", "ARCHIVO_INVALIDO", 400);
  if (!Array.isArray(d.lineas) || d.lineas.length < 1 || d.lineas.length > 5000) throw new ErrorSaldos("El archivo debe traer entre 1 y 5000 líneas.", "ARCHIVO_INVALIDO", 400);
  return { entidad: String(d.entidad ?? ""), moneda: String(d.moneda ?? ""), fechaCorte: fecha, lineas: d.lineas as Record<string, unknown>[], huella: sha({ f: FORMATO, e: d.entidad, m: d.moneda, c: fecha, l: d.lineas }) };
}
/** Validación completa (sin escribir). Se ejecuta tanto en la vista previa como DENTRO de la transacción de importación. */
async function evaluarTx(c: PoolConnection, empresaId: number, entidadId: number, contenido: unknown, bloquear: boolean) {
  const a = leer(contenido), bloqueantes: { codigo: string; mensaje: string }[] = [];
  const [ent] = await c.query<RowDataPacket[]>("SELECT codigo FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1", [empresaId, entidadId]);
  if (ent.length !== 1) throw new ErrorSaldos("Entidad no disponible.", "ENTIDAD_NO_DISPONIBLE", 404);
  if (a.entidad !== String(ent[0].codigo)) bloqueantes.push({ codigo: "ENTIDAD_NO_COINCIDE", mensaje: `El archivo es de la entidad «${a.entidad}» y se está importando a «${ent[0].codigo}».` });
  if (a.moneda !== MONEDA_LIBRO) bloqueantes.push({ codigo: "MONEDA_NO_SOPORTADA", mensaje: `El libro es de una sola moneda (${MONEDA_LIBRO}); el archivo trae «${a.moneda}».` });
  const [cu] = await c.query<RowDataPacket[]>(`SELECT id, codigo, nombre, activa FROM cont_cuentas WHERE empresa_id=? AND entidad_id=?${bloquear ? " ORDER BY id FOR UPDATE" : ""}`, [empresaId, entidadId]);
  const porCodigo = new Map(cu.map(x => [String(x.codigo), x]));
  const vistos = new Set<string>(); let td = BigInt(0), th = BigInt(0);
  const lineas: Linea[] = a.lineas.map((x, i) => {
    const cuenta = typeof x?.cuenta === "string" ? x.cuenta.trim() : "", debe = String(x?.debe ?? "0"), haber = String(x?.haber ?? "0"), n = i + 1;
    const rech = (motivo: string): Linea => ({ n, cuenta, debe, haber, estado: "RECHAZADA", motivo, cuentaId: null, nombre: null });
    if (!cuenta) return rech("CUENTA_VACIA"); if (!IMP.test(debe) || !IMP.test(haber)) return rech("IMPORTE_INVALIDO");
    const d = aCentavos(debe), h = aCentavos(haber);
    if (d === BigInt(0) && h === BigInt(0)) return rech("IMPORTE_CERO"); if (d > BigInt(0) && h > BigInt(0)) return rech("AMBOS_LADOS");
    const cta = porCodigo.get(cuenta); if (!cta) return rech("CUENTA_INEXISTENTE"); if (Number(cta.activa) !== 1) return rech("CUENTA_INACTIVA");
    if (vistos.has(cuenta)) return rech("CUENTA_DUPLICADA"); vistos.add(cuenta);
    td += d; th += h; return { n, cuenta, debe: deCentavos(d), haber: deCentavos(h), estado: "ACEPTADA", motivo: null, cuentaId: Number(cta.id), nombre: String(cta.nombre) };
  });
  const rechazadas = lineas.filter(l => l.estado === "RECHAZADA").length, aceptadas = lineas.length - rechazadas;
  if (aceptadas < 2) bloqueantes.push({ codigo: "LINEAS_INSUFICIENTES", mensaje: "Se necesitan al menos 2 líneas aceptadas." });
  if (td !== th) bloqueantes.push({ codigo: "DESCUADRADO", mensaje: `Las líneas aceptadas no cuadran: debe ${deCentavos(td)} ≠ haber ${deCentavos(th)}.` });
  const [dup] = await c.query<RowDataPacket[]>("SELECT id, estado, DATE_FORMAT(fecha_corte,'%Y-%m-%d') fc, huella FROM cont_lotes_saldos WHERE empresa_id=? AND entidad_id=? AND activo=1 AND (huella=? OR fecha_corte=?)", [empresaId, entidadId, a.huella, a.fechaCorte]);
  const igual = dup.find(x => x.huella === a.huella), otro = dup.find(x => x.huella !== a.huella);
  if (otro) bloqueantes.push({ codigo: "LOTE_CORTE_EXISTENTE", mensaje: `Ya hay un lote vigente (#${otro.id}) con fecha de corte ${a.fechaCorte}; revírtelo antes de importar otro.` });
  if (!igual) {
    const [mov] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM cont_asientos a WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND a.fecha<=?
      AND NOT EXISTS (SELECT 1 FROM cont_lotes_saldos l WHERE l.empresa_id=a.empresa_id AND l.entidad_id=a.entidad_id AND (l.asiento_id=a.id OR l.asiento_reverso_id=a.id))`, [empresaId, entidadId, a.fechaCorte]);
    if (Number(mov[0].n) > 0) bloqueantes.push({ codigo: "LIBRO_CON_MOVIMIENTOS", mensaje: `Ya hay ${mov[0].n} asiento(s) registrados hasta la fecha de corte: los saldos iniciales duplicarían el libro acumulado.` });
    const [cer] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cierres WHERE empresa_id=? AND entidad_id=? AND tipo='ANUAL' AND activo=1 AND desde<=? AND hasta>=?", [empresaId, entidadId, a.fechaCorte, a.fechaCorte]);
    if (cer.length) bloqueantes.push({ codigo: "EJERCICIO_CERRADO", mensaje: "La fecha de corte cae en un ejercicio con cierre anual vigente." });
  }
  return { ...a, lineas, aceptadas, rechazadas, totalDebe: deCentavos(td), totalHaber: deCentavos(th), cuadra: td === th, duplicadoDe: igual ? Number(igual.id) : null, bloqueantes };
}
const resumen = (e: Awaited<ReturnType<typeof evaluarTx>>) => ({ formato: FORMATO, entidad: e.entidad, moneda: e.moneda, fechaCorte: e.fechaCorte, huella: e.huella, lineas: e.lineas, aceptadas: e.aceptadas, rechazadas: e.rechazadas, totalDebe: e.totalDebe, totalHaber: e.totalHaber, cuadra: e.cuadra,
  yaImportado: e.duplicadoDe !== null, loteId: e.duplicadoDe, bloqueantes: e.bloqueantes, puedeImportar: e.duplicadoDe === null && e.bloqueantes.length === 0 });
/** Vista previa: valida y muestra el mapeo de cuentas, los rechazos y los duplicados SIN escribir nada. */
export async function previsualizarSaldos(empresaId: number, entidadId: number, contenido: unknown) { return lectura(async c => resumen(await evaluarTx(c, empresaId, entidadId, contenido, false))); }

async function lote(c: PoolConnection, empresaId: number, entidadId: number, id: number, bloquear = false) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT id, huella, DATE_FORMAT(fecha_corte,'%Y-%m-%d') fechaCorte, estado, asiento_id asientoId, asiento_reverso_id asientoReversoId, lineas, rechazadas, CAST(total_debe AS CHAR) totalDebe, CAST(total_haber AS CHAR) totalHaber FROM cont_lotes_saldos WHERE empresa_id=? AND entidad_id=? AND id=?${bloquear ? " FOR UPDATE" : ""}`, [empresaId, entidadId, id]);
  if (!r.length) throw new ErrorSaldos("Lote no encontrado.", "NO_ENCONTRADO", 404);
  return r[0];
}
/** Importación: idempotente por huella; todo (asiento de apertura, lote y líneas) en UNA transacción bajo el bloqueo del ámbito. Con líneas rechazadas exige `aceptarRechazadas`. */
export async function importarSaldos(empresaId: number, usuario: string, ambito: AmbitoContable, contenido: unknown, opciones: { aceptarRechazadas?: boolean } = {}) {
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    if (!await esLaboratorioTx(c)) throw new ErrorSaldos("La importación de saldos iniciales está habilitada solo en laboratorio.", "IMPORTACION_NO_APROBADA_PARA_PRODUCCION", 403);
    const e = await evaluarTx(c, empresaId, ambito.entidadId, contenido, true);
    if (e.duplicadoDe !== null) return { loteId: e.duplicadoDe, reutilizado: true, huella: e.huella };
    if (e.bloqueantes.length) throw new ErrorSaldos("El archivo tiene hallazgos que impiden importarlo.", "IMPORTACION_BLOQUEADA", 409, e.bloqueantes);
    if (e.rechazadas > 0 && opciones.aceptarRechazadas !== true) throw new ErrorSaldos(`Hay ${e.rechazadas} línea(s) rechazada(s); confirma explícitamente que se importan solo las aceptadas.`, "HAY_RECHAZADAS", 409);
    const [n] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_lotes_saldos WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    const ok = e.lineas.filter(l => l.estado === "ACEPTADA");
    const asientoId = await registrarAsientoTx(c, empresaId, usuario, { numero: `SI-${e.fechaCorte.replaceAll("-", "")}-${Number(n[0].n) + 1}`, fecha: e.fechaCorte, glosa: `SALDOS INICIALES al ${e.fechaCorte} (${FORMATO})`, lineas: ok.map(l => ({ cuentaId: l.cuentaId!, debe: Number(l.debe), haber: Number(l.haber) })) }, ambito, { escritorAutorizado: "SALDOS_INICIALES" });
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_lotes_saldos (empresa_id, entidad_id, huella, formato, fecha_corte, moneda, lineas, rechazadas, total_debe, total_haber, asiento_id, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, e.huella, FORMATO, e.fechaCorte, e.moneda, e.lineas.length, e.rechazadas, e.totalDebe, e.totalHaber, asientoId, ambito.usuarioId]);
    const loteId = Number(r.insertId);
    for (const l of e.lineas) await c.execute("INSERT INTO cont_lotes_saldos_lineas (lote_id, linea_no, empresa_id, entidad_id, codigo_cuenta, cuenta_id, debe, haber, estado, motivo) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [loteId, l.n, empresaId, ambito.entidadId, l.cuenta.slice(0, 40), l.cuentaId, l.estado === "ACEPTADA" ? l.debe : "0", l.estado === "ACEPTADA" ? l.haber : "0", l.estado, l.motivo]);
    const conc = await conciliarTx(c, empresaId, ambito.entidadId, loteId);
    if (!conc.coincide) throw new ErrorSaldos("La conciliación posterior a la importación no coincide; se revierte.", "CONCILIACION_FALLIDA");
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "saldos_iniciales_importados", detalle: `Entidad #${ambito.entidadId}; lote #${loteId}; corte ${e.fechaCorte}; ${ok.length} aceptadas, ${e.rechazadas} rechazadas; asiento #${asientoId}.` });
    return { loteId, reutilizado: false, huella: e.huella, asientoId, aceptadas: ok.length, rechazadas: e.rechazadas };
  });
}
async function conciliarTx(c: PoolConnection, empresaId: number, entidadId: number, loteId: number) {
  const l = await lote(c, empresaId, entidadId, loteId);
  const [a] = await c.query<RowDataPacket[]>("SELECT cuenta_id, CAST(debe-haber AS CHAR) neto FROM cont_lotes_saldos_lineas WHERE lote_id=? AND estado='ACEPTADA'", [loteId]);
  const [b] = await c.query<RowDataPacket[]>("SELECT cuenta_id, CAST(SUM(debe-haber) AS CHAR) neto FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? GROUP BY cuenta_id", [empresaId, entidadId, l.asientoId]);
  const A = new Map(a.map(x => [Number(x.cuenta_id), aCentavos(String(x.neto))])), B = new Map(b.map(x => [Number(x.cuenta_id), aCentavos(String(x.neto))]));
  const diferencias = [...new Set([...A.keys(), ...B.keys()])].filter(k => (A.get(k) ?? BigInt(0)) !== (B.get(k) ?? BigInt(0))).map(k => ({ cuentaId: k, archivo: deCentavos(A.get(k) ?? BigInt(0)), libro: deCentavos(B.get(k) ?? BigInt(0)) }));
  const [t] = await c.query<RowDataPacket[]>("SELECT CAST(COALESCE(SUM(debe),0) AS CHAR) d, CAST(COALESCE(SUM(haber),0) AS CHAR) h FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=?", [empresaId, entidadId, l.asientoId]);
  const cuadraTotales = aCentavos(String(t[0].d)) === aCentavos(String(l.totalDebe)) && aCentavos(String(t[0].h)) === aCentavos(String(l.totalHaber));
  return { loteId, estado: String(l.estado), coincide: diferencias.length === 0 && cuadraTotales, cuentas: A.size, totalDebeLibro: String(t[0].d), totalHaberLibro: String(t[0].h), diferencias };
}
export async function conciliarLote(empresaId: number, entidadId: number, loteId: number) { return lectura(c => conciliarTx(c, empresaId, entidadId, loteId)); }
export async function listarLotes(empresaId: number, entidadId: number) {
  return lectura(async c => { const [r] = await c.query<RowDataPacket[]>("SELECT id, DATE_FORMAT(fecha_corte,'%Y-%m-%d') fechaCorte, estado, lineas, rechazadas, CAST(total_debe AS CHAR) totalDebe, CAST(total_haber AS CHAR) totalHaber, asiento_id asientoId, asiento_reverso_id asientoReversoId, huella FROM cont_lotes_saldos WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 100", [empresaId, entidadId]); return r; });
}
export async function leerLote(empresaId: number, entidadId: number, loteId: number) {
  return lectura(async c => { const l = await lote(c, empresaId, entidadId, loteId); const [ls] = await c.query<RowDataPacket[]>("SELECT linea_no n, codigo_cuenta cuenta, CAST(debe AS CHAR) debe, CAST(haber AS CHAR) haber, estado, motivo FROM cont_lotes_saldos_lineas WHERE lote_id=? ORDER BY linea_no", [loteId]); return { ...l, detalle: ls }; });
}
/** Reverso controlado: contra-asiento en la fecha de corte y lote REVERTIDO (permite reimportar). Exige aprobación fiscal y que el ejercicio no esté cerrado. */
export async function revertirLote(empresaId: number, usuario: string, ambito: AmbitoContable, loteId: number, motivo: unknown) {
  const m = typeof motivo === "string" ? motivo.trim() : ""; if (m.length < 5 || m.length > 300) throw new ErrorSaldos("El motivo del reverso es obligatorio (5 a 300 caracteres).", "MOTIVO_REQUERIDO", 400);
  if (!Number.isSafeInteger(loteId) || loteId < 1) throw new ErrorSaldos("Lote inválido.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion");
    if (!await esLaboratorioTx(c)) throw new ErrorSaldos("El reverso de saldos iniciales está habilitado solo en laboratorio.", "IMPORTACION_NO_APROBADA_PARA_PRODUCCION", 403);
    const l = await lote(c, empresaId, ambito.entidadId, loteId, true);
    if (l.estado !== "IMPORTADO") throw new ErrorSaldos("El lote ya fue revertido.", "LOTE_YA_REVERTIDO");
    const [cer] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cierres WHERE empresa_id=? AND entidad_id=? AND tipo='ANUAL' AND activo=1 AND desde<=? AND hasta>=?", [empresaId, ambito.entidadId, l.fechaCorte, l.fechaCorte]);
    if (cer.length) throw new ErrorSaldos("La fecha de corte cae en un ejercicio con cierre anual vigente: revierte el cierre primero.", "EJERCICIO_CERRADO");
    const [det] = await c.query<RowDataPacket[]>("SELECT cuenta_id, CAST(debe AS CHAR) debe, CAST(haber AS CHAR) haber FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id", [empresaId, ambito.entidadId, l.asientoId]);
    const rev = await registrarAsientoTx(c, empresaId, usuario, { numero: `RV-SI-${loteId}`, fecha: l.fechaCorte, glosa: `REVERSO DE SALDOS INICIALES lote #${loteId}: ${m}`, lineas: det.map(x => ({ cuentaId: Number(x.cuenta_id), debe: Number(x.haber), haber: Number(x.debe) })) }, ambito, { escritorAutorizado: "SALDOS_INICIALES" });
    await c.execute("UPDATE cont_lotes_saldos SET estado='REVERTIDO', activo=NULL, asiento_reverso_id=?, revertido_por=?, revertido_en=NOW(), motivo_reverso=? WHERE empresa_id=? AND entidad_id=? AND id=? AND estado='IMPORTADO'", [rev, ambito.usuarioId, m, empresaId, ambito.entidadId, loteId]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "saldos_iniciales_revertidos", detalle: `Entidad #${ambito.entidadId}; lote #${loteId}; reverso #${rev}; motivo: ${m}` });
    return { loteId, estado: "REVERTIDO", asientoReversoId: rev };
  });
}
