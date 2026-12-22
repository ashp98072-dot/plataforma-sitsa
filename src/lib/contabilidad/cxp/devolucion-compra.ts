/**
 * C06 (MIL-CONSOL-12, SOLO laboratorio): devoluciones de compra con reglas SINTÉTICAS explícitas (la política contable definitiva sigue en manos de Contabilidad).
 *  - Detalle de la compra: líneas (descripción, cantidad, total) declaradas sobre una factura de CxP; deben sumar EXACTAMENTE el total del documento. Insert-only, una sola declaración.
 *  - Devolución: cita líneas y cantidades. Disponible = declarado − devoluciones no reversadas. Monto = prorrata de la línea; la última unidad toma el resto exacto (nunca sobra ni falta un centavo).
 *  - Efecto administrativo: la devolución se registra sola (sin tocar saldos ni asientos). Efecto financiero: SOLO acreditándola con la nota de crédito del proveedor mediante su escritor dueño
 *    (`registrarNotaCreditoCxp`); a lo sumo una vez por devolución (clave determinista + vínculo único). Sus bloqueos se conservan: recepción sin política de contrapartida, retención, moneda ≠ GTQ,
 *    nota mayor al saldo / posterior al pago. Una devolución bloqueada financieramente sigue siendo válida administrativamente.
 *  - Reverso AUTORIZADO por una segunda persona (A15, ligado al contenido): reversa la nota (si existe) con el escritor dueño y libera cantidades. Sin devolución de inventario ni costo: sin política.
 *  - Orden de bloqueos: factura → empresa → entidad → B1 → detalle/devoluciones.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { consumirAutorizacionTx, huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { ErrorOperaciones, reversarOperacion } from "@/lib/contabilidad/operaciones/operaciones";
import { obligacionDeFacturaTx, lineasDeFacturaTx } from "@/lib/contabilidad/operaciones/vinculos-compra";
import { revertirDesgloseNotaTx } from "@/lib/contabilidad/notas-reglas-fiscales-lab";
import { registrarNotaCreditoCxp, TIPO_NOTA_CREDITO } from "./nota-credito";

const idv = (v: unknown, n: string) => { const x = Number(v); if (!Number.isSafeInteger(x) || x < 1) throw new ErrorOperaciones(`${n} inválido.`, "CAMPO_INVALIDO", 400); return x; };
const txt = (v: unknown, n: string, min: number, max: number) => { const s = typeof v === "string" ? v.trim() : ""; if (s.length < min || s.length > max) throw new ErrorOperaciones(`${n} inválido (${min}-${max} caracteres).`, "CAMPO_INVALIDO", 400); return s; };
const iso = (v: unknown) => typeof v === "string" && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v ? v : (() => { throw new ErrorOperaciones("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); })();
const clv = (v: unknown) => { const s = txt(v, "Clave de operación", 8, 64); if (!/^[A-Za-z0-9_-]{8,64}$/.test(s)) throw new ErrorOperaciones("Clave de operación inválida.", "CAMPO_INVALIDO", 400); return s; };
const cant3 = (v: unknown, n = "Cantidad") => { const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : ""; if (!/^\d{1,11}(\.\d{1,3})?$/.test(s) || new Decimal(s).lte(0)) throw new ErrorOperaciones(`${n} inválida (positiva, máximo 3 decimales).`, "CAMPO_INVALIDO", 400); return new Decimal(s); };
const monto2 = (v: unknown) => { const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : ""; if (!/^\d{1,12}(\.\d{1,2})?$/.test(s) || new Decimal(s).lte(0)) throw new ErrorOperaciones("Monto inválido (positivo, máximo 2 decimales).", "CAMPO_INVALIDO", 400); return new Decimal(s); };
const sha = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

export const huellaContenidoReversoDevolucion = (d: { devolucionId: unknown; fecha: unknown; motivo: unknown }) => huellaContenido("C06_REVERSO", [idv(d.devolucionId, "Devolución"), String(d.fecha), typeof d.motivo === "string" ? d.motivo.trim() : d.motivo]);

async function facturaBloqueada(c: import("mysql2/promise").PoolConnection, empresaId: number, entidadId: number, facturaId: number) {
  const [fs] = await c.query<RowDataPacket[]>("SELECT id, proveedor_id, estado_admin, total_documento, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, entidadId, facturaId]);
  return fs[0];
}

/** Declara el detalle de la compra de una factura. Idempotente por contenido; no se modifica después. */
export async function declararDetalleCompraLab(empresaId: number, ambito: AmbitoContable, d: { facturaId: unknown; lineas: unknown }) {
  const facturaId = idv(d.facturaId, "Factura");
  if (!Array.isArray(d.lineas) || d.lineas.length < 1 || d.lineas.length > 100) throw new ErrorOperaciones("El detalle debe tener entre 1 y 100 líneas.", "CAMPO_INVALIDO", 400);
  const lineas = d.lineas.map((l: Record<string, unknown>) => ({ descripcion: txt(l?.descripcion, "Descripción", 2, 200), cantidad: cant3(l?.cantidad), total: monto2(l?.total) }));
  const huella = sha(lineas.map(l => [l.descripcion, l.cantidad.toFixed(3), l.total.toFixed(2)]));
  return conTx(async c => {
    const f = await facturaBloqueada(c, empresaId, ambito.entidadId, facturaId);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
    if (!f) throw new ErrorOperaciones("Factura no encontrada en esta entidad.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (f.estado_admin !== "REGISTRADA") throw new ErrorOperaciones("La factura está anulada.", "FACTURA_ANULADA");
    const [ya] = await c.query<RowDataPacket[]>("SELECT huella FROM cxp_compra_detalle_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    if (ya.length) { if (ya.every(x => x.huella === huella) && ya.length === lineas.length) return { facturaId, lineas: ya.length, repetido: true }; throw new ErrorOperaciones("La factura ya tiene un detalle declarado distinto: no se modifica.", "DETALLE_YA_DECLARADO", 409); }
    const suma = lineas.reduce((a, l) => a.plus(l.total), new Decimal(0));
    if (!suma.eq(new Decimal(String(f.total_documento)))) throw new ErrorOperaciones(`El detalle suma Q${suma.toFixed(2)} y el documento Q${new Decimal(String(f.total_documento)).toFixed(2)}: deben coincidir exactamente.`, "DETALLE_NO_CUADRA", 409);
    for (let i = 0; i < lineas.length; i++) await c.execute("INSERT INTO cxp_compra_detalle_lab (empresa_id, entidad_id, factura_id, linea, descripcion, cantidad, total, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, facturaId, i + 1, lineas[i].descripcion, lineas[i].cantidad.toFixed(3), lineas[i].total.toFixed(2), huella, ambito.usuarioId]);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "cxp_detalle_compra", detalle: JSON.stringify({ entidadId: ambito.entidadId, facturaId, lineas: lineas.length, total: suma.toFixed(2) }) });
    return { facturaId, lineas: lineas.length, repetido: false };
  });
}

/** Disponible por línea (cantidad y monto) con bloqueo opcional; cuenta devoluciones ACTIVA y REVERSANDO. */
async function disponibleTx(c: import("mysql2/promise").PoolConnection, empresaId: number, entidadId: number, facturaId: number, bloquear: boolean) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT d.id, d.linea, d.descripcion, d.cantidad, d.total,
      COALESCE((SELECT SUM(l.cantidad) FROM cxp_devolucion_compra_linea_lab l JOIN cxp_devolucion_compra_lab v ON v.id=l.devolucion_id WHERE l.detalle_id=d.id AND v.estado IN ('ACTIVA','REVERSANDO')),0) devuelta,
      COALESCE((SELECT SUM(l.monto) FROM cxp_devolucion_compra_linea_lab l JOIN cxp_devolucion_compra_lab v ON v.id=l.devolucion_id WHERE l.detalle_id=d.id AND v.estado IN ('ACTIVA','REVERSANDO')),0) monto_devuelto
    FROM cxp_compra_detalle_lab d WHERE d.empresa_id=? AND d.entidad_id=? AND d.factura_id=? ORDER BY d.linea ${bloquear ? "FOR UPDATE" : ""}`, [empresaId, entidadId, facturaId]);
  return r.map(x => ({ id: Number(x.id), linea: Number(x.linea), descripcion: String(x.descripcion), cantidad: new Decimal(String(x.cantidad)), total: new Decimal(String(x.total)), devuelta: new Decimal(String(x.devuelta)), montoDevuelto: new Decimal(String(x.monto_devuelto)) }));
}

export async function registrarDevolucionCompraLab(empresaId: number, ambito: AmbitoContable, d: { facturaId: unknown; fecha: unknown; motivo: unknown; lineas: unknown; claveIdempotencia: unknown }) {
  const facturaId = idv(d.facturaId, "Factura"), fecha = iso(d.fecha), motivo = txt(d.motivo, "Motivo", 3, 300), clave = clv(d.claveIdempotencia);
  if (!Array.isArray(d.lineas) || d.lineas.length < 1 || d.lineas.length > 100) throw new ErrorOperaciones("La devolución debe citar entre 1 y 100 líneas.", "CAMPO_INVALIDO", 400);
  const pedidas = d.lineas.map((l: Record<string, unknown>) => ({ linea: idv(l?.linea, "Línea"), cantidad: cant3(l?.cantidad) }));
  if (new Set(pedidas.map(p => p.linea)).size !== pedidas.length) throw new ErrorOperaciones("Una línea no se repite dentro de la misma devolución.", "LINEA_DUPLICADA", 400);
  const huella = sha([facturaId, fecha, motivo, pedidas.map(p => [p.linea, p.cantidad.toFixed(3)]).sort((a, b) => Number(a[0]) - Number(b[0]))]);
  return conTx(async c => {
    const f = await facturaBloqueada(c, empresaId, ambito.entidadId, facturaId);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
    if (!f) throw new ErrorOperaciones("Factura no encontrada en esta entidad.", "DOCUMENTO_NO_ENCONTRADO", 404);
    const [previa] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cxp_devolucion_compra_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, ambito.entidadId, clave]);
    if (previa.length) { if (previa[0].huella !== huella) throw new ErrorOperaciones("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { devolucionId: Number(previa[0].id), repetido: true }; }
    if (f.estado_admin !== "REGISTRADA") throw new ErrorOperaciones("La factura está anulada.", "FACTURA_ANULADA");
    if (fecha < String(f.fecha)) throw new ErrorOperaciones("La devolución no puede ser anterior a la factura.", "DEVOLUCION_FECHA_ANTERIOR_FACTURA");
    const disp = await disponibleTx(c, empresaId, ambito.entidadId, facturaId, true);
    if (!disp.length) throw new ErrorOperaciones("La factura no tiene detalle de compra declarado: sin él no hay cantidad ni monto que devolver.", "SIN_DETALLE_COMPRA", 409);
    let total = new Decimal(0); const filas: { detalleId: number; cantidad: Decimal; monto: Decimal }[] = [];
    for (const p of pedidas) {
      const l = disp.find(x => x.linea === p.linea);
      if (!l) throw new ErrorOperaciones(`La línea ${p.linea} no existe en el detalle de la compra.`, "LINEA_INEXISTENTE", 404);
      const resta = l.cantidad.minus(l.devuelta);
      if (p.cantidad.gt(resta)) throw new ErrorOperaciones(`La línea ${p.linea} solo tiene ${resta.toFixed(3)} disponibles para devolver (se piden ${p.cantidad.toFixed(3)}).`, "DEVOLUCION_EXCEDE_DISPONIBLE", 409);
      const restaMonto = l.total.minus(l.montoDevuelto);
      const monto = p.cantidad.eq(resta) ? restaMonto : l.total.times(p.cantidad).div(l.cantidad).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (monto.lte(0) || monto.gt(restaMonto)) throw new ErrorOperaciones(`El monto prorrateado de la línea ${p.linea} no es válido.`, "DEVOLUCION_MONTO_INVALIDO", 409);
      filas.push({ detalleId: l.id, cantidad: p.cantidad, monto }); total = total.plus(monto);
    }
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cxp_devolucion_compra_lab (empresa_id, entidad_id, factura_id, proveedor_id, fecha, total, motivo, clave, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, facturaId, f.proveedor_id, fecha, total.toFixed(2), motivo, clave, huella, ambito.usuarioId]);
    const devolucionId = Number(r.insertId);
    for (const x of filas) await c.execute("INSERT INTO cxp_devolucion_compra_linea_lab (devolucion_id, detalle_id, cantidad, monto) VALUES (?,?,?,?)", [devolucionId, x.detalleId, x.cantidad.toFixed(3), x.monto.toFixed(2)]);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "cxp_devolucion_compra", detalle: JSON.stringify({ entidadId: ambito.entidadId, devolucionId, facturaId, total: total.toFixed(2) }) });
    return { devolucionId, total: total.toFixed(2), repetido: false };
  });
}

/** Acredita la devolución con la nota de crédito del proveedor (escritor dueño). A lo sumo una vez: clave determinista y vínculo único. */
export async function acreditarDevolucionCompraLab(empresaId: number, ambito: AmbitoContable, d: { devolucionId: unknown; serie?: unknown; numero: unknown; fecha?: unknown; centroId?: unknown }) {
  const devolucionId = idv(d.devolucionId, "Devolución");
  const [v0] = await getPool().query<RowDataPacket[]>("SELECT factura_id FROM cxp_devolucion_compra_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, devolucionId]);
  // La lectura previa solo localiza la factura (documento primero); todo lo demás se relee bajo bloqueo.
  if (!v0.length) { await conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); }); throw new ErrorOperaciones("Devolución no encontrada en esta entidad.", "DEVOLUCION_NO_ENCONTRADA", 404); }
  const facturaId = Number(v0[0].factura_id), claveNc = `c06-${empresaId}-${ambito.entidadId}-${devolucionId}`;
  const info = await conTx(async c => {
    await facturaBloqueada(c, empresaId, ambito.entidadId, facturaId);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    const [v] = await c.query<RowDataPacket[]>("SELECT id, factura_id, total, estado, nota_credito_id, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, motivo FROM cxp_devolucion_compra_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, devolucionId]);
    if (!v[0]) throw new ErrorOperaciones("Devolución no encontrada en esta entidad.", "DEVOLUCION_NO_ENCONTRADA", 404);
    if (v[0].estado !== "ACTIVA") throw new ErrorOperaciones("La devolución no está activa: no se acredita.", "DEVOLUCION_NO_ACTIVA", 409);
    return { notaId: v[0].nota_credito_id == null ? null : Number(v[0].nota_credito_id), total: new Decimal(String(v[0].total)).toFixed(2), fecha: String(v[0].fecha), motivo: String(v[0].motivo) };
  });
  if (info.notaId) return { devolucionId, notaId: info.notaId, repetido: true };
  const fechaNota = d.fecha == null ? info.fecha : iso(d.fecha);
  // El escritor dueño aplica TODOS sus bloqueos (recepción sin política, retención, moneda, saldo). Si rechaza, la devolución queda solo administrativa.
  const nc = await registrarNotaCreditoCxp(empresaId, ambito, { facturaId, fecha: fechaNota, monto: info.total, serie: d.serie, numero: d.numero, motivo: `Devolución de compra ${devolucionId}: ${info.motivo}`.slice(0, 500), claveIdempotencia: claveNc, centroId: d.centroId });
  return conTx(async c => {
    await facturaBloqueada(c, empresaId, ambito.entidadId, facturaId);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    const [v] = await c.query<RowDataPacket[]>("SELECT estado, nota_credito_id FROM cxp_devolucion_compra_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, devolucionId]);
    if (v[0].nota_credito_id != null) return { devolucionId, notaId: Number(v[0].nota_credito_id), repetido: true, asientoId: undefined as number | undefined };
    await c.execute("UPDATE cxp_devolucion_compra_lab SET nota_credito_id=? WHERE empresa_id=? AND entidad_id=? AND id=?", [nc.notaId, empresaId, ambito.entidadId, devolucionId]);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "cxp_devolucion_acreditada", detalle: JSON.stringify({ entidadId: ambito.entidadId, devolucionId, notaId: nc.notaId }) });
    return { devolucionId, notaId: nc.notaId, repetido: false, asientoId: (nc as { asientoId?: number }).asientoId };
  });
}

/** Reverso autorizado por una segunda persona (A15). Reversa la nota con el escritor dueño y libera cantidades al final. Reintentable. */
export async function revertirDevolucionCompraLab(empresaId: number, ambito: AmbitoContable, d: { devolucionId: unknown; fecha: unknown; motivo: unknown; autorizacionId: unknown }) {
  const devolucionId = idv(d.devolucionId, "Devolución"), fecha = iso(d.fecha), motivo = txt(d.motivo, "Motivo", 3, 300), autorizacionId = Number(d.autorizacionId);
  if (!Number.isSafeInteger(autorizacionId) || autorizacionId < 1) throw new ErrorOperaciones("Autorización inválida.", "CAMPO_INVALIDO", 400);
  const huella = huellaContenidoReversoDevolucion({ devolucionId, fecha, motivo });
  const [v0] = await getPool().query<RowDataPacket[]>("SELECT factura_id FROM cxp_devolucion_compra_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, devolucionId]);
  if (!v0.length) { await conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); }); throw new ErrorOperaciones("Devolución no encontrada en esta entidad.", "DEVOLUCION_NO_ENCONTRADA", 404); }
  const facturaId = Number(v0[0].factura_id);
  // 1) consume la autorización y deja la devolución REVERSANDO (las cantidades siguen reservadas hasta terminar)
  const paso1 = await conTx(async c => {
    await facturaBloqueada(c, empresaId, ambito.entidadId, facturaId);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    const [v] = await c.query<RowDataPacket[]>("SELECT estado, nota_credito_id, DATE_FORMAT(rev_fecha,'%Y-%m-%d') rev_fecha, rev_motivo FROM cxp_devolucion_compra_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, devolucionId]);
    if (!v[0]) throw new ErrorOperaciones("Devolución no encontrada en esta entidad.", "DEVOLUCION_NO_ENCONTRADA", 404);
    if (v[0].estado === "REVERSADA") return { yaReversada: true, notaId: null as number | null };
    if (v[0].estado === "REVERSANDO") {   // reintento: solo con el mismo contenido ya autorizado
      if (v[0].rev_fecha !== fecha || v[0].rev_motivo !== motivo) throw new ErrorOperaciones("El reverso en curso tiene otro contenido.", "REVERSO_OTRO_CONTENIDO", 409);
      return { yaReversada: false, notaId: v[0].nota_credito_id == null ? null : Number(v[0].nota_credito_id) };
    }
    const autorizadoPor = await consumirAutorizacionTx(c, empresaId, ambito.entidadId, autorizacionId, "C06_REVERSO", huella, ambito.usuarioId);
    await c.execute("UPDATE cxp_devolucion_compra_lab SET estado='REVERSANDO', rev_fecha=?, rev_motivo=?, rev_por=?, rev_autorizado_por=? WHERE empresa_id=? AND entidad_id=? AND id=?", [fecha, motivo, ambito.usuarioId, autorizadoPor, empresaId, ambito.entidadId, devolucionId]);
    return { yaReversada: false, notaId: v[0].nota_credito_id == null ? null : Number(v[0].nota_credito_id) };
  });
  if (paso1.yaReversada) return { devolucionId, estado: "REVERSADA" as const, repetido: true };
  // 2) la nota de crédito se reversa con su escritor dueño (idempotente: «ya reversado» no es error aquí)
  if (paso1.notaId) {
    try { await reversarOperacion(empresaId, ambito, { tipoEvento: TIPO_NOTA_CREDITO, origenId: paso1.notaId, fecha, motivo: `Reverso de la devolución de compra ${devolucionId}: ${motivo}` }); }
    catch (e) { if ((e as { codigo?: string }).codigo !== "OPERACION_REVERSADA") throw e; }
  }
  // 3) libera las cantidades
  return conTx(async c => {
    await facturaBloqueada(c, empresaId, ambito.entidadId, facturaId);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    if (paso1.notaId) await revertirDesgloseNotaTx(c, empresaId, ambito.entidadId, "CXP_NOTA_CREDITO", paso1.notaId, ambito.usuarioId);   // MIL-CONSOL-14: libera el tope acumulado de la regla fiscal (idempotente; no-op sin desglose)
    await c.execute("UPDATE cxp_devolucion_compra_lab SET estado='REVERSADA', rev_en=NOW(3) WHERE empresa_id=? AND entidad_id=? AND id=? AND estado='REVERSANDO'", [empresaId, ambito.entidadId, devolucionId]);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "cxp_devolucion_reversada", detalle: JSON.stringify({ entidadId: ambito.entidadId, devolucionId, notaId: paso1.notaId }) });
    return { devolucionId, estado: "REVERSADA" as const, repetido: false };
  });
}

/** Detalle de la compra con disponibles + devoluciones + trazabilidad (obligación, recepción, nota). Solo lectura (B1 de consulta). */
export async function consultarDevolucionesCompraLab(empresaId: number, ambito: AmbitoContable, facturaId: number) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [fs] = await c.query<RowDataPacket[]>("SELECT id, proveedor_id, serie, numero, serie_norm, numero_norm, total_documento, estado_admin FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, facturaId]);
    if (!fs[0]) throw new ErrorOperaciones("Factura no encontrada en esta entidad.", "DOCUMENTO_NO_ENCONTRADO", 404);
    const disp = await disponibleTx(c, empresaId, ambito.entidadId, facturaId, false);
    const [dv] = await c.query<RowDataPacket[]>("SELECT v.id, DATE_FORMAT(v.fecha,'%Y-%m-%d') fecha, v.total, v.motivo, v.estado, v.nota_credito_id, v.creado_por, v.rev_por, v.rev_autorizado_por, n.reversado_en IS NOT NULL nota_reversada FROM cxp_devolucion_compra_lab v LEFT JOIN cxp_nota_credito_lab n ON n.empresa_id=v.empresa_id AND n.entidad_id=v.entidad_id AND n.id=v.nota_credito_id WHERE v.empresa_id=? AND v.entidad_id=? AND v.factura_id=? ORDER BY v.id", [empresaId, ambito.entidadId, facturaId]);
    const [dl] = await c.query<RowDataPacket[]>("SELECT l.devolucion_id, d.linea, l.cantidad, l.monto FROM cxp_devolucion_compra_linea_lab l JOIN cxp_devolucion_compra_lab v ON v.id=l.devolucion_id JOIN cxp_compra_detalle_lab d ON d.id=l.detalle_id WHERE v.empresa_id=? AND v.entidad_id=? AND v.factura_id=? ORDER BY l.id", [empresaId, ambito.entidadId, facturaId]);
    const ob = await obligacionDeFacturaTx(c, empresaId, facturaId, false);
    const rec = await lineasDeFacturaTx(c, empresaId, { proveedorId: Number(fs[0].proveedor_id), serieNorm: String(fs[0].serie_norm), numeroNorm: String(fs[0].numero_norm) }, false);
    return {
      factura: { id: Number(fs[0].id), documento: `${fs[0].serie ? `${fs[0].serie}-` : ""}${fs[0].numero}`, total: new Decimal(String(fs[0].total_documento)).toFixed(2), estado: String(fs[0].estado_admin) },
      trazabilidad: { obligacion: ob ? { tipoEvento: ob.tipoEvento, vigente: ob.vigente, eventoId: ob.eventoId } : null, recepciones: rec.map(r => ({ lineaCompraId: Number(r.id), requerimientoId: Number(r.requerimiento_id) })) },
      detalle: disp.map(l => ({ detalleId: l.id, linea: l.linea, descripcion: l.descripcion, cantidad: l.cantidad.toFixed(3), total: l.total.toFixed(2), devuelta: l.devuelta.toFixed(3), disponible: l.cantidad.minus(l.devuelta).toFixed(3), montoDevuelto: l.montoDevuelto.toFixed(2), montoDisponible: l.total.minus(l.montoDevuelto).toFixed(2) })),
      devoluciones: dv.map(x => ({ id: Number(x.id), fecha: String(x.fecha), total: new Decimal(String(x.total)).toFixed(2), motivo: String(x.motivo), estado: String(x.estado), notaCreditoId: x.nota_credito_id == null ? null : Number(x.nota_credito_id), notaReversada: Boolean(Number(x.nota_reversada)), efectoFinanciero: x.nota_credito_id == null ? "SIN_ACREDITAR" : Number(x.nota_reversada) ? "REVERSADO" : "ACREDITADO", creadoPor: Number(x.creado_por), revertidaPor: x.rev_por == null ? null : Number(x.rev_por), autorizadoPor: x.rev_autorizado_por == null ? null : Number(x.rev_autorizado_por),
        lineas: dl.filter(l => Number(l.devolucion_id) === Number(x.id)).map(l => ({ linea: Number(l.linea), cantidad: new Decimal(String(l.cantidad)).toFixed(3), monto: new Decimal(String(l.monto)).toFixed(2) })) })),
    };
  });
}

/** Conciliación (solo lectura): devoluciones activas acreditadas = notas de crédito vigentes vinculadas; lista las no acreditadas; cantidades devueltas ≤ declaradas. */
export async function conciliarDevolucionesCompraLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [r] = await c.query<RowDataPacket[]>(`SELECT
      COALESCE(SUM(CASE WHEN v.estado='ACTIVA' THEN v.total END),0) activas,
      COALESCE(SUM(CASE WHEN v.estado='ACTIVA' AND v.nota_credito_id IS NOT NULL THEN v.total END),0) acreditadas,
      COALESCE(SUM(CASE WHEN v.estado='ACTIVA' AND v.nota_credito_id IS NULL THEN v.total END),0) sin_acreditar,
      COALESCE(SUM(CASE WHEN v.estado='ACTIVA' AND v.nota_credito_id IS NOT NULL AND n.reversado_en IS NULL THEN n.monto END),0) notas_vigentes,
      COALESCE(SUM(CASE WHEN v.estado='ACTIVA' AND v.nota_credito_id IS NOT NULL AND (n.id IS NULL OR n.reversado_en IS NOT NULL OR n.monto<>v.total) THEN 1 END),0) inconsistentes
      FROM cxp_devolucion_compra_lab v LEFT JOIN cxp_nota_credito_lab n ON n.empresa_id=v.empresa_id AND n.entidad_id=v.entidad_id AND n.id=v.nota_credito_id WHERE v.empresa_id=? AND v.entidad_id=?`, [empresaId, ambito.entidadId]);
    const [ex] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM (SELECT d.id FROM cxp_compra_detalle_lab d JOIN cxp_devolucion_compra_linea_lab l ON l.detalle_id=d.id JOIN cxp_devolucion_compra_lab v ON v.id=l.devolucion_id AND v.estado IN ('ACTIVA','REVERSANDO') WHERE d.empresa_id=? AND d.entidad_id=? GROUP BY d.id, d.cantidad, d.total HAVING SUM(l.cantidad) > d.cantidad OR SUM(l.monto) > d.total) x", [empresaId, ambito.entidadId]);
    const f = (v: unknown) => new Decimal(String(v)).toFixed(2), x = r[0];
    return { activas: f(x.activas), acreditadas: f(x.acreditadas), sinAcreditar: f(x.sin_acreditar), notasVigentesVinculadas: f(x.notas_vigentes), inconsistentes: Number(x.inconsistentes), lineasExcedidas: Number(ex[0].n),
      cuadra: new Decimal(String(x.acreditadas)).eq(new Decimal(String(x.notas_vigentes))) && Number(x.inconsistentes) === 0 && Number(ex[0].n) === 0 };
  });
}
