/**
 * MIL-ACEL-CIERRE-01 P1-B (N09, SOLO laboratorio): REPORTES CONTABLES CONFIGURABLES sobre fuentes EXISTENTES y autorizadas — Diario, Mayor, Balance de comprobación, CxC (estado de cuenta) y CxP (estado de cuenta).
 * La configuración es DECLARATIVA y se valida contra un catálogo CERRADO (fuente, parámetros, columnas, operadores): no existe SQL del usuario ni expresiones. No se recalcula nada: se leen los reportes existentes
 * (con su propio aislamiento por empresa/entidad y B1), y solo se eligen/ordenan columnas, se filtran y agrupan filas y se suman las cifras MOSTRADAS. Las plantillas se guardan por ámbito (empresa, entidad).
 * No se declara reproducido ningún reporte real de Milenium: el formato definitivo del negocio no está aprobado.
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { estadoCuentaLab } from "@/lib/contabilidad/cxc/estado-cuenta-lab";
import { obtenerEstadoCuentaCxp } from "@/lib/contabilidad/cxp/estado-cuenta";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { balanceComprobacion, libroDiario, libroMayor } from "./reportes";

export class ErrorReporteConfigurable extends AccesoContable { constructor(message: string, readonly codigo = "CONFIGURACION_INVALIDA", status = 400) { super(message, status); } }
const bad = (m: string, c = "CONFIGURACION_INVALIDA", s = 400) => new ErrorReporteConfigurable(m, c, s);
type Tipo = "texto" | "fecha" | "decimal" | "entero";
const C = (etiqueta: string, tipo: Tipo, sumable = false) => ({ etiqueta, tipo, sumable });
export const FUENTES = {
  DIARIO: { etiqueta: "Libro diario (líneas)", columnas: { asientoId: C("Asiento", "entero"), numero: C("Número", "texto"), fecha: C("Fecha", "fecha"), glosa: C("Glosa", "texto"), usuario: C("Usuario", "texto"), codigo: C("Cuenta (código)", "texto"), cuenta: C("Cuenta", "texto"), debe: C("Debe", "decimal", true), haber: C("Haber", "decimal", true) }, parametros: ["desde", "hasta"] },
  MAYOR: { etiqueta: "Libro mayor", columnas: { asientoId: C("Asiento", "entero"), numero: C("Número", "texto"), fecha: C("Fecha", "fecha"), glosa: C("Glosa", "texto"), debe: C("Debe", "decimal", true), haber: C("Haber", "decimal", true), saldo: C("Saldo acumulado", "decimal") }, parametros: ["cuentaId", "desde", "hasta"] },
  BALANCE: { etiqueta: "Balance de comprobación", columnas: { codigo: C("Código", "texto"), nombre: C("Cuenta", "texto"), tipo: C("Tipo", "texto"), nivel: C("Nivel", "entero"), debito: C("Débito", "decimal", true), credito: C("Crédito", "decimal", true), saldoInicial: C("Saldo inicial", "decimal"), saldoFinal: C("Saldo final", "decimal"), saldoFinalDeudor: C("Saldo deudor", "decimal", true), saldoFinalAcreedor: C("Saldo acreedor", "decimal", true) }, parametros: ["desde", "hasta", "incluirSinMovimiento"] },
  CXC_FACTURAS: { etiqueta: "CxC — facturas del cliente", columnas: { id: C("Id", "entero"), numero_factura: C("Documento", "texto"), fecha: C("Fecha", "fecha"), moneda: C("Moneda", "texto"), estado_admin: C("Estado", "texto"), monto: C("Cargo", "decimal", true), cobradoIndividual: C("Cobros individuales", "decimal", true), cobradoMultiple: C("Cobros múltiples", "decimal", true), anticipoAplicado: C("Anticipos", "decimal", true), ajusteNotas: C("Notas (neto)", "decimal", true), compensado: C("Compensado", "decimal", true), saldo: C("Saldo", "decimal", true) }, parametros: ["clienteId", "moneda", "desde", "hasta"] },
  CXP_FACTURAS: { etiqueta: "CxP — facturas del proveedor", columnas: { documento: C("Documento", "texto"), fechaDocumento: C("Fecha", "fecha"), fechaVencimiento: C("Vencimiento", "fecha"), estado: C("Estado", "texto"), situacion: C("Situación", "texto"), diasVencidos: C("Días vencidos", "entero"), totalDocumento: C("Total", "decimal", true), montoPagadero: C("Pagadero", "decimal", true), pagado: C("Pagado", "decimal", true), saldo: C("Saldo", "decimal", true) }, parametros: ["proveedorId", "desde", "hasta"] },
} as const;
export type Fuente = keyof typeof FUENTES;
const OPS_TEXTO = ["EQ", "CONTIENE"] as const, OPS_ORD = ["EQ", "GT", "GTE", "LT", "LTE"] as const;
export type Configuracion = { fuente: Fuente; parametros: Record<string, string | number | boolean>; columnas: string[]; orden?: { columna: string; direccion: "ASC" | "DESC" }; filtros?: { columna: string; op: string; valor: string }[]; agruparPor?: string; totales?: boolean };
const FECHA = /^\d{4}-\d{2}-\d{2}$/, own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export function validarConfiguracion(x: unknown): Configuracion {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw bad("Configuración ausente.");
  const c = x as Record<string, unknown>, fuente = String(c.fuente ?? ""); if (!own(FUENTES, fuente)) throw bad("Fuente desconocida.");
  const def = FUENTES[fuente as Fuente], cat = def.columnas as Record<string, { tipo: Tipo; sumable: boolean }>;
  if (!Array.isArray(c.columnas) || c.columnas.length < 1 || c.columnas.length > 30) throw bad("Elige entre 1 y 30 columnas.");
  const columnas = c.columnas.map(String); if (new Set(columnas).size !== columnas.length) throw bad("Columnas repetidas.");
  for (const k of columnas) if (!own(cat, k)) throw bad(`Columna no disponible en ${fuente}: ${k.slice(0, 40)}.`);
  const pIn = (c.parametros ?? {}) as Record<string, unknown>, parametros: Configuracion["parametros"] = {};
  if (typeof pIn !== "object" || Array.isArray(pIn)) throw bad("Parámetros inválidos.");
  for (const k of Object.keys(pIn)) if (!(def.parametros as readonly string[]).includes(k)) throw bad(`Parámetro no admitido: ${k.slice(0, 40)}.`);
  for (const k of ["desde", "hasta"]) if (pIn[k] != null && pIn[k] !== "") { const v = String(pIn[k]); if (!FECHA.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw bad(`${k} inválido.`); parametros[k] = v; }
  if (parametros.desde && parametros.hasta && parametros.desde > parametros.hasta) throw bad("desde > hasta.");
  for (const k of ["cuentaId", "clienteId", "proveedorId"]) if (pIn[k] != null) { const n = Number(pIn[k]); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw bad(`${k} inválido.`); parametros[k] = n; }
  if (pIn.moneda != null) { if (pIn.moneda !== "GTQ" && pIn.moneda !== "USD") throw bad("Moneda inválida."); parametros.moneda = pIn.moneda; }
  if (pIn.incluirSinMovimiento != null) { if (typeof pIn.incluirSinMovimiento !== "boolean") throw bad("incluirSinMovimiento debe ser booleano."); parametros.incluirSinMovimiento = pIn.incluirSinMovimiento; }
  const req: Record<string, string[]> = { MAYOR: ["cuentaId"], CXC_FACTURAS: ["clienteId", "moneda"], CXP_FACTURAS: ["proveedorId"] };
  for (const k of req[fuente] ?? []) if (parametros[k] == null) throw bad(`Falta el parámetro ${k}.`);
  const out: Configuracion = { fuente: fuente as Fuente, parametros, columnas, totales: c.totales === true };
  if (c.orden != null) { const o = c.orden as Record<string, unknown>, col = String(o.columna ?? ""), dir = String(o.direccion ?? "ASC"); if (!own(cat, col) || (dir !== "ASC" && dir !== "DESC")) throw bad("Orden inválido."); out.orden = { columna: col, direccion: dir }; }
  if (c.filtros != null) {
    if (!Array.isArray(c.filtros) || c.filtros.length > 8) throw bad("Hasta 8 filtros."); out.filtros = [];
    for (const f of c.filtros as Record<string, unknown>[]) {
      const col = String(f?.columna ?? ""), op = String(f?.op ?? ""), valor = String(f?.valor ?? ""); if (!own(cat, col)) throw bad("Filtro sobre columna no disponible.");
      const t = cat[col].tipo; if (!((t === "texto" ? OPS_TEXTO : OPS_ORD) as readonly string[]).includes(op)) throw bad(`Operador ${op.slice(0, 10)} no admitido para ${col}.`);
      if (valor.length > 80) throw bad("Valor de filtro demasiado largo.");
      if (t === "decimal") { try { new Decimal(valor); } catch { throw bad("Valor decimal inválido en filtro."); } } if (t === "entero" && !/^-?\d{1,10}$/.test(valor)) throw bad("Valor entero inválido en filtro."); if (t === "fecha" && !FECHA.test(valor)) throw bad("Fecha inválida en filtro.");
      out.filtros.push({ columna: col, op, valor });
    }
  }
  if (c.agruparPor != null && c.agruparPor !== "") { const g = String(c.agruparPor); if (!own(cat, g) || cat[g].tipo === "decimal") throw bad("Agrupación inválida (columna no decimal del catálogo)."); if (!columnas.includes(g)) throw bad("La columna de agrupación debe estar entre las columnas."); out.agruparPor = g; }
  return out;
}

type Fila = Record<string, string | number | null>;
const dosDec = (v: unknown) => (v == null ? null : new Decimal(String(v)).toFixed(2));
const sinB1 = () => bad("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);

/** Lee la fuente EXISTENTE (con su aislamiento y su B1) y la lleva a filas planas; no recalcula. */
async function leerFuente(empresaId: number, ambito: AmbitoContable, cfg: Configuracion): Promise<{ filas: Fila[]; fuenteTotales: Record<string, unknown> }> {
  const p = cfg.parametros, f = { desde: p.desde as string | undefined, hasta: p.hasta as string | undefined };
  if (cfg.fuente === "DIARIO") {
    const filas: Fila[] = []; let totales: Record<string, unknown> = {};
    for (let page = 1; page <= 25; page++) {
      const d = await libroDiario(empresaId, ambito.entidadId, { ...f, page }); totales = d.totalesRango;
      for (const a of d.asientos) for (const l of a.lineas) filas.push({ asientoId: a.id, numero: a.numero, fecha: a.fecha, glosa: a.glosa, usuario: a.usuario, codigo: l.codigo, cuenta: l.cuenta, debe: l.debe, haber: l.haber });
      if (page * d.pageSize >= d.totalAsientos) return { filas, fuenteTotales: totales };
    }
    throw bad("El rango tiene demasiados asientos para el reporte configurable: acota las fechas.", "RANGO_EXCESIVO", 422);
  }
  if (cfg.fuente === "MAYOR") { const m = await libroMayor(empresaId, ambito.entidadId, Number(p.cuentaId), f); return { filas: m.movimientos.map(x => ({ asientoId: x.asientoId, numero: x.numero, fecha: x.fecha, glosa: x.glosa, debe: x.debe, haber: x.haber, saldo: x.saldo })), fuenteTotales: { ...m.totales, saldoInicial: m.saldoInicial } }; }
  if (cfg.fuente === "BALANCE") { const b = await balanceComprobacion(empresaId, ambito.entidadId, { ...f, incluirSinMovimiento: p.incluirSinMovimiento === true }); return { filas: b.filas.map(x => ({ codigo: x.codigo, nombre: x.nombre, tipo: x.tipo, nivel: x.nivel, debito: x.debito, credito: x.credito, saldoInicial: x.saldoInicial, saldoFinal: x.saldoFinal, saldoFinalDeudor: x.saldoFinalDeudor, saldoFinalAcreedor: x.saldoFinalAcreedor })), fuenteTotales: b.totales as unknown as Record<string, unknown> }; }
  if (cfg.fuente === "CXC_FACTURAS") {
    return conTx(async c => {
      if (!(await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" })).permitido) throw sinB1();
      if (!(await esLaboratorioTx(c))) throw bad("Laboratorio no disponible.", "LABORATORIO_NO_DISPONIBLE", 404);
      const e = await estadoCuentaLab(c, empresaId, ambito.entidadId, Number(p.clienteId), String(p.moneda), f);
      return { filas: e.facturas.map((x: Record<string, unknown>) => ({ id: Number(x.id), numero_factura: String(x.numero_factura), fecha: String(x.fecha), moneda: String(x.moneda), estado_admin: String(x.estado_admin), monto: dosDec(x.monto), cobradoIndividual: dosDec(x.cobradoIndividual), cobradoMultiple: dosDec(x.cobradoMultiple), anticipoAplicado: dosDec(x.anticipoAplicado), ajusteNotas: dosDec(x.ajusteNotas), compensado: dosDec(x.compensado), saldo: dosDec(x.saldo) })), fuenteTotales: e.totales as unknown as Record<string, unknown> };
    });
  }
  const r = await obtenerEstadoCuentaCxp(empresaId, ambito.entidadId, { proveedorId: Number(p.proveedorId), moneda: "GTQ", incluirPagadas: true, incluirAnuladas: false, ...f, page: 1, pageSize: 500 }, { verPagos: false, verFiscal: false });
  if (r.totalReal > r.filas.length) throw bad("El proveedor tiene más facturas que el máximo del reporte configurable: acota las fechas.", "RANGO_EXCESIVO", 422);
  return { filas: r.filas.map(x => ({ documento: x.documento, fechaDocumento: x.fechaDocumento, fechaVencimiento: x.fechaVencimiento, estado: x.estado, situacion: x.situacion, diasVencidos: x.diasVencidos, totalDocumento: x.totalDocumento, montoPagadero: x.montoPagadero, pagado: x.pagado, saldo: x.saldo })), fuenteTotales: r.totales as unknown as Record<string, unknown> };
}

function comparar(t: Tipo, a: unknown, b: unknown): number { return t === "decimal" ? new Decimal(String(a)).cmp(String(b)) : t === "entero" ? Number(a) - Number(b) : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0; }

/** Transformación pura sobre las filas de la fuente (testeable sin base de datos). */
export function transformar(cfg: Configuracion, origen: Fila[]) {
  const cat = FUENTES[cfg.fuente].columnas as Record<string, { etiqueta: string; tipo: Tipo; sumable: boolean }>;
  let filas = origen.filter(r => (cfg.filtros ?? []).every(f => {
    const v = r[f.columna]; if (v == null) return false; const t = cat[f.columna].tipo;
    if (f.op === "CONTIENE") return String(v).toLowerCase().includes(f.valor.toLowerCase()); const c = comparar(t, v, f.valor);
    return f.op === "EQ" ? c === 0 : f.op === "GT" ? c > 0 : f.op === "GTE" ? c >= 0 : f.op === "LT" ? c < 0 : c <= 0;
  }));
  if (cfg.orden) { const { columna, direccion } = cfg.orden, t = cat[columna].tipo, m = direccion === "ASC" ? 1 : -1;
    filas = filas.map((r, i) => ({ r, i })).sort((a, b) => { const x = a.r[columna], y = b.r[columna]; if (x == null && y == null) return a.i - b.i; if (x == null) return 1; if (y == null) return -1; const c = comparar(t, x, y); return c === 0 ? a.i - b.i : c * m; }).map(z => z.r); }
  const sumables = cfg.columnas.filter(k => cat[k].sumable), suma = (rs: Fila[]) => Object.fromEntries(sumables.map(k => [k, rs.reduce((n, r) => n.plus(r[k] == null ? 0 : new Decimal(String(r[k]))), new Decimal(0)).toFixed(2)]));
  let grupos: { clave: string | number | null; filas: number; sumas: Record<string, string> }[] | undefined;
  if (cfg.agruparPor) { const g = cfg.agruparPor, m = new Map<string, Fila[]>(); for (const r of filas) { const k = r[g] == null ? "\u0000" : String(r[g]); (m.get(k) ?? m.set(k, []).get(k)!).push(r); }
    grupos = [...m.entries()].map(([k, rs]) => ({ clave: k === "\u0000" ? null : rs[0][g], filas: rs.length, sumas: suma(rs) })).sort((a, b) => (a.clave == null ? 1 : b.clave == null ? -1 : comparar(cat[g].tipo, a.clave, b.clave))); }
  return { columnas: cfg.columnas.map(k => ({ clave: k, etiqueta: cat[k].etiqueta, tipo: cat[k].tipo })), filas: filas.map(r => Object.fromEntries(cfg.columnas.map(k => [k, r[k] ?? null]))), grupos, totales: cfg.totales ? suma(filas) : {}, filasFuente: origen.length, filasMostradas: filas.length };
}

export async function ejecutarReporteConfigurableLab(empresaId: number, ambito: AmbitoContable, configuracion: unknown) {
  const cfg = validarConfiguracion(configuracion);
  await conTx(async c => { if (!(await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" })).permitido) throw sinB1(); });
  const { filas, fuenteTotales } = await leerFuente(empresaId, ambito, cfg);
  return { configuracion: cfg, fuente: FUENTES[cfg.fuente].etiqueta, ...transformar(cfg, filas), totalesFuente: fuenteTotales,
    aviso: "Reporte SINTÉTICO de laboratorio sobre fuentes existentes; los totales mostrados suman solo las filas visibles y NO reemplazan los totales de la fuente. No reproduce ningún reporte real de Milenium." };
}

export async function reporteConfigurableAExcel(r: Awaited<ReturnType<typeof ejecutarReporteConfigurableLab>>): Promise<Buffer> {
  const ExcelJS = (await import("exceljs")).default;   // carga dinámica: ExcelJS no se importa de forma estática en los módulos de reportes
  const libro = new ExcelJS.Workbook(), h = libro.addWorksheet("Reporte"); h.addRow([r.fuente]); h.getRow(1).font = { bold: true }; h.addRow([r.aviso]); h.addRow([`Filas mostradas ${r.filasMostradas} de ${r.filasFuente}`]); h.addRow([]);
  h.addRow(r.columnas.map(c => c.etiqueta)).font = { bold: true };
  for (const f of r.filas) h.addRow(r.columnas.map(c => { const v = f[c.clave]; return v == null ? null : c.tipo === "decimal" || c.tipo === "entero" ? Number(v) : String(v); }));
  if (Object.keys(r.totales).length) h.addRow(r.columnas.map((c, i) => (i === 0 ? "Total mostrado" : r.totales[c.clave] != null ? Number(r.totales[c.clave]) : null))).font = { bold: true };
  h.columns = r.columnas.map(() => ({ width: 22 }));
  if (r.grupos) { const g = libro.addWorksheet("Grupos"), cols = Object.keys(r.grupos[0]?.sumas ?? {}); g.addRow([r.configuracion.agruparPor, "Filas", ...cols]).font = { bold: true }; for (const x of r.grupos) g.addRow([x.clave, x.filas, ...cols.map(k => Number(x.sumas[k]))]); }
  const s = libro.addWorksheet("Fuente"); s.addRow(["Totales de la fuente (sin cambios)"]).font = { bold: true }; for (const [k, v] of Object.entries(r.totalesFuente)) s.addRow([k, typeof v === "object" ? JSON.stringify(v) : String(v)]); s.columns = [{ width: 36 }, { width: 70 }];
  return Buffer.from(await libro.xlsx.writeBuffer());
}

// ───────────── plantillas guardadas por ámbito ─────────────
const normalizar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const labTx = async (c: import("mysql2/promise").PoolConnection) => { if (!(await esLaboratorioTx(c))) throw bad("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const histP = (c: import("mysql2/promise").PoolConnection, e: number, ent: number, id: number, accion: string, u: number, d: string | null) => c.execute("INSERT INTO cont_reporte_plantilla_hist_lab (plantilla_id, empresa_id, entidad_id, accion, usuario_id, detalle) VALUES (?,?,?,?,?,?)", [id, e, ent, accion, u, d]);
export async function guardarPlantillaReporteLab(empresaId: number, ambito: AmbitoContable, x: { nombre: unknown; configuracion: unknown }) {
  const nombre = String(x.nombre ?? "").trim().replace(/\s+/g, " "); if (!nombre || nombre.length > 80) throw bad("Nombre de 1 a 80 caracteres.");
  const cfg = validarConfiguracion(x.configuracion);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    try {
      const [r] = await c.execute("INSERT INTO cont_reporte_plantilla_lab (empresa_id, entidad_id, nombre, nombre_norm, fuente, configuracion, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, nombre, normalizar(nombre), cfg.fuente, JSON.stringify(cfg), ambito.usuarioId]) as unknown as [{ insertId: number }];
      await histP(c, empresaId, ambito.entidadId, Number(r.insertId), "GUARDAR", ambito.usuarioId, cfg.fuente); return { plantillaId: Number(r.insertId) };
    } catch (e) { if ((e as { errno?: number }).errno === 1062) throw bad("Ya existe una plantilla con ese nombre en la entidad.", "PLANTILLA_DUPLICADA", 409); throw e; }
  });
}
export async function listarPlantillasReporteLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    if (!(await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" })).permitido) throw sinB1(); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT id, nombre, fuente, estado, version, configuracion FROM cont_reporte_plantilla_lab WHERE empresa_id=? AND entidad_id=? ORDER BY nombre_norm", [empresaId, ambito.entidadId]);
    return { fuentes: Object.fromEntries(Object.entries(FUENTES).map(([k, v]) => [k, { etiqueta: v.etiqueta, columnas: Object.fromEntries(Object.entries(v.columnas).map(([c2, d]) => [c2, d.etiqueta])), parametros: v.parametros }])), plantillas: r.map(x => ({ id: Number(x.id), nombre: String(x.nombre), fuente: String(x.fuente), estado: String(x.estado), version: Number(x.version), configuracion: typeof x.configuracion === "string" ? JSON.parse(x.configuracion) : x.configuracion })) };
  });
}
export async function ejecutarPlantillaReporteLab(empresaId: number, ambito: AmbitoContable, x: { plantillaId: unknown; parametros?: unknown }) {
  const id = Number(x.plantillaId); if (!Number.isSafeInteger(id) || id < 1) throw bad("plantillaId inválido.");
  const cfg = await conTx(async c => {
    if (!(await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" })).permitido) throw sinB1(); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT estado, configuracion FROM cont_reporte_plantilla_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw bad("Plantilla no encontrada en esta entidad.", "PLANTILLA_NO_ENCONTRADA", 404); if (r[0].estado !== "ACTIVA") throw bad("La plantilla está archivada.", "PLANTILLA_ARCHIVADA", 409);
    return typeof r[0].configuracion === "string" ? JSON.parse(r[0].configuracion) : r[0].configuracion;
  });
  return ejecutarReporteConfigurableLab(empresaId, ambito, { ...cfg, parametros: { ...cfg.parametros, ...((x.parametros as object) ?? {}) } });   // se revalida SIEMPRE antes de ejecutar
}
/** Edita una plantilla: la configuración se REVALIDA, la versión sube y queda constancia en el historial. Con `version` esperada se evita pisar una edición concurrente. */
export async function editarPlantillaReporteLab(empresaId: number, ambito: AmbitoContable, x: { plantillaId: unknown; version: unknown; nombre?: unknown; configuracion: unknown }) {
  const id = Number(x.plantillaId), ver = Number(x.version); if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(ver) || ver < 1) throw bad("plantillaId/version inválidos.");
  const cfg = validarConfiguracion(x.configuracion), nombre = x.nombre == null ? null : String(x.nombre).trim().replace(/\s+/g, " "); if (nombre !== null && (!nombre || nombre.length > 80)) throw bad("Nombre de 1 a 80 caracteres.");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT estado, version FROM cont_reporte_plantilla_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw bad("Plantilla no encontrada en esta entidad.", "PLANTILLA_NO_ENCONTRADA", 404); if (r[0].estado !== "ACTIVA") throw bad("La plantilla está archivada.", "PLANTILLA_ARCHIVADA", 409);
    if (Number(r[0].version) !== ver) throw bad("La plantilla cambió: recárgala antes de editar.", "VERSION_DESACTUALIZADA", 409);
    try { await c.execute("UPDATE cont_reporte_plantilla_lab SET fuente=?, configuracion=?, version=version+1" + (nombre ? ", nombre=?, nombre_norm=?" : "") + " WHERE id=?", nombre ? [cfg.fuente, JSON.stringify(cfg), nombre, normalizar(nombre), id] : [cfg.fuente, JSON.stringify(cfg), id]); }
    catch (e) { if ((e as { errno?: number }).errno === 1062) throw bad("Ya existe una plantilla con ese nombre en la entidad.", "PLANTILLA_DUPLICADA", 409); throw e; }
    await histP(c, empresaId, ambito.entidadId, id, "EDITAR", ambito.usuarioId, cfg.fuente); return { plantillaId: id, version: ver + 1 };
  });
}
export async function archivarPlantillaReporteLab(empresaId: number, ambito: AmbitoContable, x: { plantillaId: unknown }) {
  const id = Number(x.plantillaId); if (!Number.isSafeInteger(id) || id < 1) throw bad("plantillaId inválido.");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_reporte_plantilla_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw bad("Plantilla no encontrada en esta entidad.", "PLANTILLA_NO_ENCONTRADA", 404); if (r[0].estado === "ARCHIVADA") return { plantillaId: id, repetido: true };
    await c.execute("UPDATE cont_reporte_plantilla_lab SET estado='ARCHIVADA', version=version+1 WHERE id=?", [id]); await histP(c, empresaId, ambito.entidadId, id, "ARCHIVAR", ambito.usuarioId, null); return { plantillaId: id, repetido: false };
  });
}
