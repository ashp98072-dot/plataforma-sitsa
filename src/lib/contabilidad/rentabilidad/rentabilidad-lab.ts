/**
 * MIL-ACEL-CIERRE-02 B3 (M02, SOLO laboratorio): REPORTES DE RENTABILIDAD configurables sobre fuentes ACREDITADAS — Contabilidad (cont_asientos/detalle clasificados INGRESO/GASTO por
 * cont_estado_clasificacion), centros de costo (cont_cc_asignaciones) y dimensiones A07 (departamento/proyecto asociados a asientos). Indicadores sintéticos: ingresos, costos, gastos,
 * resultado, margen y comparación de periodos, por entidad / centro de costo / departamento / proyecto.
 * - Lo NO atribuido se muestra aparte («SIN_ATRIBUIR»): no se reparte ningún monto automáticamente (no hay política de distribución aprobada).
 * - «Costos» = gastos cuyas SECCIONES elige el usuario en la configuración (no se inventa qué es costo); sin elección, costos = 0 y todo va a gastos.
 * - Todo se concilia contra el Estado de Resultados oficial del mismo periodo. Solo lectura (B1 de consulta); no escribe nada.
 */
import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { calcularEstadoTx, conTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorRentabilidad extends AccesoContable { constructor(message: string, readonly codigo = "CONFIGURACION_INVALIDA", status = 400) { super(message, status); } }
const bad = (m: string, c = "CONFIGURACION_INVALIDA", s = 400) => new ErrorRentabilidad(m, c, s);
export const AGRUPACIONES = ["ENTIDAD", "CENTRO", "DEPARTAMENTO", "PROYECTO"] as const;
export type Agrupacion = (typeof AGRUPACIONES)[number];
const FECHA = /^[1-9]\d{3}-\d{2}-\d{2}$/;
const fecha = (v: unknown, campo: string) => { const s = String(v ?? ""); if (!FECHA.test(s) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw bad(`${campo} inválida (AAAA-MM-DD).`); return s; };
const rango = (x: unknown, nombre: string) => { if (!x || typeof x !== "object") throw bad(`Falta el periodo ${nombre}.`); const r = x as Record<string, unknown>, desde = fecha(r.desde, `${nombre}.desde`), hasta = fecha(r.hasta, `${nombre}.hasta`); if (desde > hasta) throw bad(`${nombre}: «desde» no puede ser posterior a «hasta».`); return { desde, hasta }; };
const cent = (v: string | number): bigint => { const t = String(v), neg = t.startsWith("-"), [e, f = ""] = (neg ? t.slice(1) : t).split("."); const m = BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); return neg ? -m : m; };
const dec = (c: bigint) => { const neg = c < BigInt(0); const a = neg ? -c : c; return `${neg ? "-" : ""}${a / BigInt(100)}.${String(a % BigInt(100)).padStart(2, "0")}`; };
type Acum = { ing: bigint; costos: bigint; gastos: bigint };
const cero = (): Acum => ({ ing: BigInt(0), costos: BigInt(0), gastos: BigInt(0) });
const fila = (a: Acum) => { const res = a.ing - a.costos - a.gastos; return { ingresos: dec(a.ing), costos: dec(a.costos), gastos: dec(a.gastos), resultado: dec(res), margenPct: a.ing === BigInt(0) ? null : new Decimal(dec(res)).div(dec(a.ing)).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) }; };

export type ConfigRentabilidad = { agrupar: Agrupacion; periodo: { desde: string; hasta: string }; comparar?: { desde: string; hasta: string }; costoSecciones: string[] };
export function validarConfigRentabilidad(x: unknown): ConfigRentabilidad {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw bad("Configuración ausente.");
  const c = x as Record<string, unknown>, agrupar = String(c.agrupar ?? "ENTIDAD");
  if (!(AGRUPACIONES as readonly string[]).includes(agrupar)) throw bad("Agrupación inválida (ENTIDAD, CENTRO, DEPARTAMENTO o PROYECTO).");
  const cs = c.costoSecciones ?? []; if (!Array.isArray(cs) || cs.length > 20) throw bad("costoSecciones: lista de hasta 20 secciones.");
  const costoSecciones = cs.map(s => { const t = String(s).trim(); if (!t || t.length > 80) throw bad("Sección de costo inválida."); return t; });
  return { agrupar: agrupar as Agrupacion, periodo: rango(c.periodo, "periodo"), ...(c.comparar ? { comparar: rango(c.comparar, "comparar") } : {}), costoSecciones: [...new Set(costoSecciones)] };
}

type Linea = { detalle: number; asiento: number; grupo: string; seccion: string; debe: string; haber: string };
async function lineas(c: PoolConnection, e: number, ent: number, desde: string, hasta: string): Promise<Linea[]> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT d.id detalle, a.id asiento, k.grupo, k.seccion, d.debe, d.haber FROM cont_asientos a JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
    JOIN cont_estado_clasificacion k ON k.empresa_id=d.empresa_id AND k.entidad_id=d.entidad_id AND k.cuenta_id=d.cuenta_id AND k.grupo IN ('INGRESO','GASTO')
    LEFT JOIN cont_cierres ci ON ci.empresa_id=a.empresa_id AND ci.entidad_id=a.entidad_id AND (ci.asiento_cierre_id=a.id OR ci.asiento_reverso_id=a.id)
    WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND a.fecha>=? AND a.fecha<=? AND ci.id IS NULL`, [e, ent, desde, hasta]);
  return r.map(x => ({ detalle: Number(x.detalle), asiento: Number(x.asiento), grupo: String(x.grupo), seccion: String(x.seccion), debe: String(x.debe), haber: String(x.haber) }));
}
function suma(a: Acum, l: Linea, monto: bigint, debito: boolean, costos: Set<string>) {
  if (l.grupo === "INGRESO") a.ing += debito ? -monto : monto;
  else { const v = debito ? monto : -monto; if (costos.has(l.seccion)) a.costos += v; else a.gastos += v; }
}

async function calcular(c: PoolConnection, e: number, ent: number, cfg: ConfigRentabilidad, desde: string, hasta: string) {
  const costos = new Set(cfg.costoSecciones), ls = await lineas(c, e, ent, desde, hasta);
  const total = cero(), por = new Map<string, Acum>(), sin = cero();
  const clave = new Map<number, string>();   // asiento→dimensión o detalle→centros
  const asig = new Map<number, { centro: number; monto: string }[]>();
  if (cfg.agrupar === "CENTRO" && ls.length) {
    const [a] = await c.query<RowDataPacket[]>(`SELECT detalle_id, centro_id, monto FROM cont_cc_asignaciones WHERE empresa_id=? AND entidad_id=? AND detalle_id IN (${ls.map(l => l.detalle).join(",")})`, [e, ent]);
    for (const x of a) asig.set(Number(x.detalle_id), [...(asig.get(Number(x.detalle_id)) ?? []), { centro: Number(x.centro_id), monto: String(x.monto) }]);
  }
  if ((cfg.agrupar === "DEPARTAMENTO" || cfg.agrupar === "PROYECTO") && ls.length) {
    const [a] = await c.query<RowDataPacket[]>(`SELECT origen_id, dimension_id FROM cont_dimension_asoc_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? AND origen_tipo='ASIENTO' AND activa=1 AND origen_id IN (${[...new Set(ls.map(l => l.asiento))].join(",")})`, [e, ent, cfg.agrupar]);
    for (const x of a) clave.set(Number(x.origen_id), String(x.dimension_id));
  }
  for (const l of ls) {
    const debito = Number(l.debe) > 0, monto = cent(debito ? l.debe : l.haber);
    suma(total, l, monto, debito, costos);
    if (cfg.agrupar === "ENTIDAD") continue;
    if (cfg.agrupar === "CENTRO") {
      const as = asig.get(l.detalle) ?? [];
      if (!as.length) suma(sin, l, monto, debito, costos); else for (const x of as) { const k = String(x.centro), acc = por.get(k) ?? cero(); suma(acc, l, cent(x.monto), debito, costos); por.set(k, acc); }
    } else {
      const k = clave.get(l.asiento);
      if (k == null) suma(sin, l, monto, debito, costos); else { const acc = por.get(k) ?? cero(); suma(acc, l, monto, debito, costos); por.set(k, acc); }
    }
  }
  return { total, por, sin };
}

export async function rentabilidadLab(empresaId: number, ambito: AmbitoContable, entrada: unknown) {
  const cfg = validarConfigRentabilidad(entrada);
  return conTx(async c => {
    const b1 = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b1.permitido) throw bad("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    if (!(await esLaboratorioTx(c))) throw bad("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
    // etiquetas de los grupos
    const etiquetas = new Map<string, { codigo: string; nombre: string }>();
    if (cfg.agrupar === "CENTRO") { const [r] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]); for (const x of r) etiquetas.set(String(x.id), { codigo: String(x.codigo), nombre: String(x.nombre) }); }
    if (cfg.agrupar === "DEPARTAMENTO" || cfg.agrupar === "PROYECTO") { const [r] = await c.query<RowDataPacket[]>("SELECT id, codigo, descripcion FROM cont_dimension_lab WHERE empresa_id=? AND entidad_id=? AND tipo=?", [empresaId, ambito.entidadId, cfg.agrupar]); for (const x of r) etiquetas.set(String(x.id), { codigo: String(x.codigo), nombre: String(x.descripcion) }); }
    const periodos = [cfg.periodo, ...(cfg.comparar ? [cfg.comparar] : [])];
    const res = [];
    for (const p of periodos) {
      const r = await calcular(c, empresaId, ambito.entidadId, cfg, p.desde, p.hasta);
      const oficial = (await calcularEstadoTx(c, empresaId, ambito.entidadId, "ESTADO_RESULTADOS", p)).resultado as unknown as { resultado: string };
      const grupos = [...r.por.entries()].map(([k, a]) => ({ clave: k, codigo: etiquetas.get(k)?.codigo ?? k, nombre: etiquetas.get(k)?.nombre ?? "", ...fila(a) })).sort((x, y) => x.codigo.localeCompare(y.codigo));
      const atribuido = [...r.por.values()].reduce((s, a) => ({ ing: s.ing + a.ing, costos: s.costos + a.costos, gastos: s.gastos + a.gastos }), cero());
      const resultadoTotal = r.total.ing - r.total.costos - r.total.gastos;
      res.push({ periodo: p, total: fila(r.total), grupos, sinAtribuir: cfg.agrupar === "ENTIDAD" ? null : fila(r.sin), atribuido: fila(atribuido),
        conciliacion: { resultadoEstadoResultados: oficial.resultado, resultadoReporte: dec(resultadoTotal), conciliado: dec(resultadoTotal) === dec(cent(oficial.resultado)), gruposMasSinAtribuirIgualTotal: cfg.agrupar === "ENTIDAD" ? true : dec(atribuido.ing + r.sin.ing) === dec(r.total.ing) && dec(atribuido.gastos + atribuido.costos + r.sin.gastos + r.sin.costos) === dec(r.total.gastos + r.total.costos) } });
    }
    const comparacion = res.length === 2 ? (() => {
      const a = res[0].total, b = res[1].total, d = (x: string, y: string) => new Decimal(x).minus(y).toFixed(2);
      return { ingresos: d(a.ingresos, b.ingresos), costos: d(a.costos, b.costos), gastos: d(a.gastos, b.gastos), resultado: d(a.resultado, b.resultado), margenPuntos: a.margenPct != null && b.margenPct != null ? d(a.margenPct, b.margenPct) : null };
    })() : null;
    return { entidadId: ambito.entidadId, agrupar: cfg.agrupar, costoSecciones: cfg.costoSecciones, periodos: res, comparacion,
      aviso: "Indicadores sintéticos de laboratorio sobre fuentes acreditadas. Los montos sin atribución se muestran aparte y NO se reparten: no hay política de distribución de costos aprobada. «Costos» = secciones elegidas por el usuario." };
  });
}

const csvCelda = (v: unknown) => { const t = String(v ?? "").replace(/\r?\n/g, " "), seguro = /^[=+\-@\t]/.test(t) ? `'${t}` : t; return /[",;]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro; };
export function filasRentabilidad(r: Awaited<ReturnType<typeof rentabilidadLab>>) {
  const out: (string | null)[][] = [["Periodo", "Grupo", "Código", "Nombre", "Ingresos", "Costos", "Gastos", "Resultado", "Margen %"]];
  for (const p of r.periodos) {
    const per = `${p.periodo.desde}..${p.periodo.hasta}`;
    for (const g of p.grupos) out.push([per, r.agrupar, g.codigo, g.nombre, g.ingresos, g.costos, g.gastos, g.resultado, g.margenPct]);
    if (p.sinAtribuir) out.push([per, r.agrupar, "SIN_ATRIBUIR", "No atribuido", p.sinAtribuir.ingresos, p.sinAtribuir.costos, p.sinAtribuir.gastos, p.sinAtribuir.resultado, p.sinAtribuir.margenPct]);
    out.push([per, "TOTAL", "", "Total de la entidad", p.total.ingresos, p.total.costos, p.total.gastos, p.total.resultado, p.total.margenPct]);
  }
  return out;
}
export const csvRentabilidad = (r: Awaited<ReturnType<typeof rentabilidadLab>>) => `\uFEFF${filasRentabilidad(r).map(f => f.map(csvCelda).join(",")).join("\r\n")}\r\n`;
export async function xlsxRentabilidad(r: Awaited<ReturnType<typeof rentabilidadLab>>): Promise<Buffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Rentabilidad");
  for (const f of filasRentabilidad(r)) ws.addRow(f.map(v => (typeof v === "string" && /^[=+\-@\t]/.test(v) ? `'${v}` : v)));
  ws.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
