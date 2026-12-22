/**
 * Presupuestos INFORMATIVOS (MIL-ACEL-09 §6, laboratorio): presupuesto por cuenta de ingreso/gasto y mes, y comparativo contra lo REGISTRADO en partidas. No define el método
 * presupuestario definitivo ni bloquea operaciones (control = NINGUNO | ADVERTENCIA, solo informativo). El real excluye partidas de cierre; el signo sale de la clasificación
 * (GASTO = debe − haber; INGRESO = haber − debe). Orden de bloqueos: empresa → entidad → autorización fiscal → presupuesto (por id) → líneas.
 */
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { cod, centavos, celdaCsv, dec, ErrorActivos, escritor, idv, lector, txt } from "./comun";

const parse = (s: string) => { const neg = s.startsWith("-"), [e, f = ""] = (neg ? s.slice(1) : s).split("."); const m = BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); return neg ? -m : m; };
const CONTROLES = ["NINGUNO", "ADVERTENCIA"];

export async function crearPresupuesto(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { codigo: unknown; nombre: unknown; ejercicio: unknown; control?: unknown }) {
  const codigo = cod(d.codigo), nombre = txt(d.nombre, "Nombre", 150), ej = Number(d.ejercicio), control = String(d.control ?? "NINGUNO");
  if (!Number.isInteger(ej) || ej < 2000 || ej > 2100) throw new ErrorActivos("Ejercicio inválido.", "CAMPO_INVALIDO", 400);
  if (!CONTROLES.includes(control)) throw new ErrorActivos("Control no admitido.", "CAMPO_INVALIDO", 400);
  return escritor(empresaId, ambito, async c => {
    const [ya] = await c.query<RowDataPacket[]>("SELECT id FROM cont_pres_presupuestos WHERE empresa_id=? AND entidad_id=? AND codigo=? FOR UPDATE", [empresaId, ambito.entidadId, codigo]);
    if (ya.length) throw new ErrorActivos("Ya existe un presupuesto con ese código.", "CODIGO_DUPLICADO");
    const [r] = await c.query<ResultSetHeader>("INSERT INTO cont_pres_presupuestos (empresa_id, entidad_id, codigo, nombre, ejercicio, control, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, codigo, nombre, ej, control, usuarioId]);
    return { id: Number(r.insertId) };
  });
}
export const listarPresupuestos = (empresaId: number, ambito: AmbitoContable) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>("SELECT p.id, p.codigo, p.nombre, p.ejercicio, p.estado, p.control, (SELECT COALESCE(SUM(l.monto),0) FROM cont_pres_lineas l WHERE l.presupuesto_id=p.id) total FROM cont_pres_presupuestos p WHERE p.empresa_id=? AND p.entidad_id=? ORDER BY p.ejercicio DESC, p.codigo", [empresaId, ambito.entidadId]);
  return r.map(x => ({ id: Number(x.id), codigo: String(x.codigo), nombre: String(x.nombre), ejercicio: Number(x.ejercicio), estado: String(x.estado), control: String(x.control), total: dec(parse(String(x.total))) }));
});
export const lineasPresupuesto = (empresaId: number, ambito: AmbitoContable, id: number) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>("SELECT l.cuenta_id, cu.codigo, cu.nombre, l.mes, l.centro_id, l.monto FROM cont_pres_lineas l JOIN cont_pres_presupuestos p ON p.id=l.presupuesto_id JOIN cont_cuentas cu ON cu.empresa_id=p.empresa_id AND cu.entidad_id=p.entidad_id AND cu.id=l.cuenta_id WHERE p.empresa_id=? AND p.entidad_id=? AND p.id=? ORDER BY cu.codigo, l.mes, l.centro_id", [empresaId, ambito.entidadId, idv(id, "Presupuesto")]);
  return r.map(x => ({ cuentaId: Number(x.cuenta_id), cuenta: `${x.codigo} ${x.nombre}`, mes: Number(x.mes), centroId: Number(x.centro_id), monto: String(x.monto) }));
});
async function bloquear(c: import("mysql2/promise").PoolConnection, e: number, a: number, id: number) {
  const [r] = await c.query<RowDataPacket[]>("SELECT id, ejercicio, estado, control FROM cont_pres_presupuestos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, a, id]);
  if (!r.length) throw new ErrorActivos("Presupuesto no encontrado en esta entidad.", "PRESUPUESTO_NO_ENCONTRADO", 404);
  return r[0];
}
/** Reemplaza las líneas de un presupuesto en BORRADOR. Cada cuenta debe ser de INGRESO o GASTO (clasificación de estados) de la misma entidad. */
export const definirLineasPresupuesto = async (empresaId: number, ambito: AmbitoContable, presupuestoId: number, lineas: unknown) => {
  if (!Array.isArray(lineas) || lineas.length < 1 || lineas.length > 1200) throw new ErrorActivos("Líneas inválidas (1–1200).", "CAMPO_INVALIDO", 400);
  const vistas = new Set<string>();
  const ls = lineas.map(l => { const o = (l ?? {}) as Record<string, unknown>, cuenta = idv(o.cuentaId, "Cuenta"), mes = Number(o.mes), centro = o.centroId == null || o.centroId === "" || o.centroId === 0 ? 0 : idv(o.centroId, "Centro de costo"); if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new ErrorActivos("Mes inválido (1–12).", "CAMPO_INVALIDO", 400); const k = `${cuenta}-${mes}-${centro}`; if (vistas.has(k)) throw new ErrorActivos("Cuenta y mes repetidos.", "LINEA_DUPLICADA", 400); vistas.add(k); return { cuenta, mes, centro, monto: centavos(o.monto, "Monto", true) }; });
  return escritor(empresaId, ambito, async c => {
    const p = await bloquear(c, empresaId, ambito.entidadId, idv(presupuestoId, "Presupuesto"));
    if (String(p.estado) !== "BORRADOR") throw new ErrorActivos("Solo se editan presupuestos en BORRADOR.", "PRESUPUESTO_NO_EDITABLE");
    const cuentas = [...new Set(ls.map(l => l.cuenta))];
    const [ok] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_estado_clasificacion WHERE empresa_id=? AND entidad_id=? AND grupo IN ('INGRESO','GASTO') AND cuenta_id IN (?)", [empresaId, ambito.entidadId, cuentas]);
    const validas = new Set(ok.map(x => Number(x.cuenta_id)));
    for (const k of cuentas) if (!validas.has(k)) throw new ErrorActivos(`La cuenta ${k} no es de ingreso/gasto en esta entidad.`, "CUENTA_NO_PRESUPUESTABLE");
    for (const k of [...new Set(ls.map(l => l.centro).filter(x => x !== 0))].sort((a, b) => a - b)) {
      const [ct] = await c.query<RowDataPacket[]>("SELECT activo FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, k]);
      if (!ct.length) throw new ErrorActivos(`El centro de costo ${k} no existe en esta entidad.`, "CENTRO_NO_ENCONTRADO", 404);
      if (!Number(ct[0].activo)) throw new ErrorActivos(`El centro de costo ${k} está inactivo.`, "CENTRO_INACTIVO");
    }
    await c.query("DELETE FROM cont_pres_lineas WHERE presupuesto_id=?", [p.id]);
    for (const l of ls) await c.query("INSERT INTO cont_pres_lineas (presupuesto_id, empresa_id, entidad_id, cuenta_id, mes, centro_id, monto) VALUES (?,?,?,?,?,?,?)", [p.id, empresaId, ambito.entidadId, l.cuenta, l.mes, l.centro, dec(l.monto)]);
    return { id: Number(p.id), lineas: ls.length, total: dec(ls.reduce((s, l) => s + l.monto, BigInt(0))) };
  });
};
const SIG: Record<string, string> = { BORRADOR: "VIGENTE", VIGENTE: "CERRADO" };
export const avanzarPresupuesto = (empresaId: number, ambito: AmbitoContable, id: number, hacia: unknown) => escritor(empresaId, ambito, async c => {
  const p = await bloquear(c, empresaId, ambito.entidadId, idv(id, "Presupuesto"));
  if (SIG[String(p.estado)] !== hacia) throw new ErrorActivos(`Transición no permitida de ${p.estado} a ${String(hacia)}.`, "TRANSICION_INVALIDA");
  if (hacia === "VIGENTE") { const [n] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_pres_lineas WHERE presupuesto_id=?", [p.id]); if (Number(n[0].n) === 0) throw new ErrorActivos("No se puede dejar vigente un presupuesto sin líneas.", "SIN_LINEAS"); }
  await c.query("UPDATE cont_pres_presupuestos SET estado=? WHERE id=?", [hacia, p.id]);
  return { id: Number(p.id), estado: String(hacia) };
});

/** Comparativo presupuesto vs. registrado por cuenta y mes (hasta el mes `hastaMes`, 1–12). Informativo: no bloquea ni contabiliza. */
export const ejecucionPresupuesto = async (empresaId: number, ambito: AmbitoContable, id: number, hastaMesIn: unknown) => {
  const hastaMes = hastaMesIn == null || hastaMesIn === "" ? 12 : Number(hastaMesIn);
  if (!Number.isInteger(hastaMes) || hastaMes < 1 || hastaMes > 12) throw new ErrorActivos("Mes de corte inválido.", "CAMPO_INVALIDO", 400);
  return lector(empresaId, ambito, async c => {
    const [ps] = await c.query<RowDataPacket[]>("SELECT id, codigo, ejercicio, estado, control FROM cont_pres_presupuestos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, idv(id, "Presupuesto")]);
    if (!ps.length) throw new ErrorActivos("Presupuesto no encontrado en esta entidad.", "PRESUPUESTO_NO_ENCONTRADO", 404);
    const ej = Number(ps[0].ejercicio);
    const [pr] = await c.query<RowDataPacket[]>("SELECT l.cuenta_id, cu.codigo, cu.nombre, k.grupo, SUM(l.monto) presupuestado FROM cont_pres_lineas l JOIN cont_cuentas cu ON cu.empresa_id=l.empresa_id AND cu.entidad_id=l.entidad_id AND cu.id=l.cuenta_id JOIN cont_estado_clasificacion k ON k.empresa_id=l.empresa_id AND k.entidad_id=l.entidad_id AND k.cuenta_id=l.cuenta_id WHERE l.presupuesto_id=? AND l.mes<=? GROUP BY l.cuenta_id, cu.codigo, cu.nombre, k.grupo ORDER BY cu.codigo", [ps[0].id, hastaMes]);
    const [re] = await c.query<RowDataPacket[]>(`SELECT d.cuenta_id, SUM(d.debe) debe, SUM(d.haber) haber FROM cont_asientos a JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
      LEFT JOIN cont_cierres ci ON ci.empresa_id=a.empresa_id AND ci.entidad_id=a.entidad_id AND (ci.asiento_cierre_id=a.id OR ci.asiento_reverso_id=a.id)
      WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND ci.id IS NULL AND a.fecha BETWEEN ? AND LAST_DAY(?) GROUP BY d.cuenta_id`, [empresaId, ambito.entidadId, `${ej}-01-01`, `${ej}-${String(hastaMes).padStart(2, "0")}-01`]);
    const real = new Map(re.map(x => [Number(x.cuenta_id), x]));
    let tp = BigInt(0), tr = BigInt(0);
    const lineas = pr.map(x => {
      const p = parse(String(x.presupuestado)), r = real.get(Number(x.cuenta_id)), debe = r ? parse(String(r.debe)) : BigInt(0), haber = r ? parse(String(r.haber)) : BigInt(0);
      const reg = String(x.grupo) === "GASTO" ? debe - haber : haber - debe; tp += p; tr += reg;
      return { cuenta: `${x.codigo} ${x.nombre}`, grupo: String(x.grupo), presupuestado: dec(p), registrado: dec(reg), diferencia: dec(reg - p), excedido: String(x.grupo) === "GASTO" && reg > p };
    });
    return { presupuesto: { id: Number(ps[0].id), codigo: String(ps[0].codigo), ejercicio: ej, estado: String(ps[0].estado), control: String(ps[0].control) }, hastaMes, aviso: "Comparativo informativo de laboratorio: no bloquea operaciones ni define el método presupuestario definitivo.", lineas, totales: { presupuestado: dec(tp), registrado: dec(tr), diferencia: dec(tr - tp) }, advertencias: String(ps[0].control) === "ADVERTENCIA" ? lineas.filter(l => l.excedido).map(l => `Gasto excedido: ${l.cuenta}`) : [] };
  });
};
export const csvEjecucion = (r: Awaited<ReturnType<typeof ejecucionPresupuesto>>) => [`# ${r.aviso}`, `# presupuesto=${r.presupuesto.codigo} ejercicio=${r.presupuesto.ejercicio} hasta_mes=${r.hastaMes}`, "cuenta,grupo,presupuestado,registrado,diferencia", ...r.lineas.map(l => [l.cuenta, l.grupo, l.presupuestado, l.registrado, l.diferencia].map(celdaCsv).join(",")), ["TOTAL", "", r.totales.presupuestado, r.totales.registrado, r.totales.diferencia].map(celdaCsv).join(",")].join("\n") + "\n";

// ───────────── MIL-ACEL-10 §5: comparativos por cuenta, período, centro de costo y entidad fiscal; ejecución y variaciones (informativo) ─────────────
type Cx = import("mysql2/promise").PoolConnection;
export const DIMENSIONES = ["cuenta", "periodo", "centro"] as const;
const bp = (num: bigint, den: bigint): string | null => {   // porcentaje con 2 decimales, mitad hacia arriba lejos de cero, en BigInt
  if (den <= BigInt(0)) return null;
  const x = num * BigInt(10000), neg = x < BigInt(0), a = neg ? -x : x; let q = a / den; if ((a % den) * BigInt(2) >= den) q += BigInt(1);
  return `${neg && q > BigInt(0) ? "-" : ""}${q / BigInt(100)}.${String(q % BigInt(100)).padStart(2, "0")}`;
};
type Celda = { cuenta: number; mes: number; centro: number; grupo: string; pres: bigint; real: bigint };
/** Núcleo SOLO LECTURA: presupuesto y registrado por (cuenta, mes, centro). El registrado sale de partidas Registradas (sin cierre) del ejercicio; lo no asignado a un centro queda en el centro 0. */
async function celdas(c: Cx, empresaId: number, entidadId: number, presupuestoId: number, ej: number, mesDesde: number, mesHasta: number) {
  const m = new Map<string, Celda>();
  const toma = (cu: number, mes: number, ce: number, grupo: string) => { const k = `${cu}|${mes}|${ce}`; let x = m.get(k); if (!x) { x = { cuenta: cu, mes, centro: ce, grupo, pres: BigInt(0), real: BigInt(0) }; m.set(k, x); } return x; };
  const [pl] = await c.query<RowDataPacket[]>("SELECT l.cuenta_id, l.mes, l.centro_id, l.monto, k.grupo FROM cont_pres_lineas l JOIN cont_estado_clasificacion k ON k.empresa_id=l.empresa_id AND k.entidad_id=l.entidad_id AND k.cuenta_id=l.cuenta_id WHERE l.presupuesto_id=? AND l.mes BETWEEN ? AND ?", [presupuestoId, mesDesde, mesHasta]);
  for (const x of pl) toma(Number(x.cuenta_id), Number(x.mes), Number(x.centro_id), String(x.grupo)).pres += parse(String(x.monto));
  const cuentas = [...new Set(pl.map(x => Number(x.cuenta_id)))];
  if (!cuentas.length) return [...m.values()];
  const base = `FROM cont_asientos a JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
    JOIN cont_estado_clasificacion k ON k.empresa_id=d.empresa_id AND k.entidad_id=d.entidad_id AND k.cuenta_id=d.cuenta_id
    LEFT JOIN cont_cierres ci ON ci.empresa_id=a.empresa_id AND ci.entidad_id=a.entidad_id AND (ci.asiento_cierre_id=a.id OR ci.asiento_reverso_id=a.id)`;
  const cond = "WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND ci.id IS NULL AND YEAR(a.fecha)=? AND MONTH(a.fecha) BETWEEN ? AND ? AND d.cuenta_id IN (?)";
  const par = [empresaId, entidadId, ej, mesDesde, mesHasta, cuentas];
  const sgn = "CASE WHEN k.grupo='GASTO' THEN (CASE WHEN d.debe>0 THEN 1 ELSE -1 END) ELSE (CASE WHEN d.haber>0 THEN 1 ELSE -1 END) END";
  const [tot] = await c.query<RowDataPacket[]>(`SELECT d.cuenta_id, MONTH(a.fecha) mes, k.grupo, SUM(CASE WHEN k.grupo='GASTO' THEN d.debe-d.haber ELSE d.haber-d.debe END) neto ${base} ${cond} GROUP BY d.cuenta_id, MONTH(a.fecha), k.grupo`, par);
  const [asg] = await c.query<RowDataPacket[]>(`SELECT d.cuenta_id, MONTH(a.fecha) mes, s.centro_id, k.grupo, SUM(s.monto * (${sgn})) neto ${base} JOIN cont_cc_asignaciones s ON s.detalle_id=d.id ${cond} GROUP BY d.cuenta_id, MONTH(a.fecha), s.centro_id, k.grupo`, par);
  const asignado = new Map<string, bigint>();
  for (const x of asg) { const v = parse(String(x.neto)); toma(Number(x.cuenta_id), Number(x.mes), Number(x.centro_id), String(x.grupo)).real += v; const k = `${x.cuenta_id}|${x.mes}`; asignado.set(k, (asignado.get(k) ?? BigInt(0)) + v); }
  for (const x of tot) { const resto = parse(String(x.neto)) - (asignado.get(`${x.cuenta_id}|${x.mes}`) ?? BigInt(0)); if (resto !== BigInt(0)) toma(Number(x.cuenta_id), Number(x.mes), 0, String(x.grupo)).real += resto; }
  return [...m.values()];
}
const etiquetaCuentas = async (c: Cx, e: number, a: number, ids: number[]) => { if (!ids.length) return new Map<number, string>(); const [r] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [e, a, ids]); return new Map(r.map(x => [Number(x.id), `${x.codigo} ${x.nombre}`])); };
const etiquetaCentros = async (c: Cx, e: number, a: number, ids: number[]) => { const q = ids.filter(i => i > 0); if (!q.length) return new Map<number, string>(); const [r] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [e, a, q]); return new Map(r.map(x => [Number(x.id), `${x.codigo} ${x.nombre}`])); };
const filaVar = (clave: string, etiqueta: string, p: bigint, r: bigint, grupo: string) => { const v = r - p; return { clave, etiqueta, presupuestado: dec(p), registrado: dec(r), variacion: dec(v), variacionPct: bp(v, p), desfavorable: grupo === "GASTO" ? r > p : grupo === "INGRESO" ? r < p : false }; };

/** Ejecución y variaciones por dimensión (cuenta | periodo | centro) con filtros opcionales de cuenta, centro y rango de meses. Informativo: no bloquea ni exige autorización empresarial. */
export const ejecucionPorDimension = async (empresaId: number, ambito: AmbitoContable, id: number, o: { por: unknown; mesDesde?: unknown; mesHasta?: unknown; cuentaId?: unknown; centroId?: unknown }) => {
  const por = String(o.por ?? "cuenta"); if (!(DIMENSIONES as readonly string[]).includes(por)) throw new ErrorActivos("Dimensión no admitida (cuenta, periodo, centro).", "CAMPO_INVALIDO", 400);
  const mes = (v: unknown, d: number) => { const n = v == null || v === "" ? d : Number(v); if (!Number.isInteger(n) || n < 1 || n > 12) throw new ErrorActivos("Mes inválido (1–12).", "CAMPO_INVALIDO", 400); return n; };
  const md = mes(o.mesDesde, 1), mh = mes(o.mesHasta, 12); if (md > mh) throw new ErrorActivos("«mesDesde» no puede ser posterior a «mesHasta».", "CAMPO_INVALIDO", 400);
  const fc = o.cuentaId == null || o.cuentaId === "" ? null : idv(o.cuentaId, "Cuenta"), fk = o.centroId == null || o.centroId === "" ? null : Number(o.centroId);
  if (fk != null && (!Number.isSafeInteger(fk) || fk < 0)) throw new ErrorActivos("Centro inválido.", "CAMPO_INVALIDO", 400);
  return lector(empresaId, ambito, async c => {
    const [ps] = await c.query<RowDataPacket[]>("SELECT id, codigo, ejercicio, estado, control FROM cont_pres_presupuestos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, idv(id, "Presupuesto")]);
    if (!ps.length) throw new ErrorActivos("Presupuesto no encontrado en esta entidad.", "PRESUPUESTO_NO_ENCONTRADO", 404);
    const cs = (await celdas(c, empresaId, ambito.entidadId, Number(ps[0].id), Number(ps[0].ejercicio), md, mh)).filter(x => (fc == null || x.cuenta === fc) && (fk == null || x.centro === fk));
    const clave = (x: Celda) => por === "cuenta" ? String(x.cuenta) : por === "periodo" ? String(x.mes) : String(x.centro);
    const grupos = new Map<string, { p: bigint; r: bigint; g: string }>();
    for (const x of cs) { const k = clave(x), a = grupos.get(k) ?? { p: BigInt(0), r: BigInt(0), g: x.grupo }; a.p += x.pres; a.r += x.real; if (a.g !== x.grupo) a.g = "MIXTO"; grupos.set(k, a); }
    const cu = await etiquetaCuentas(c, empresaId, ambito.entidadId, por === "cuenta" ? [...grupos.keys()].map(Number) : []), ce = await etiquetaCentros(c, empresaId, ambito.entidadId, por === "centro" ? [...grupos.keys()].map(Number) : []);
    const MESES = ["", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
    const filas = [...grupos].sort(([a], [b]) => Number(a) - Number(b)).map(([k, v]) => filaVar(k, por === "cuenta" ? cu.get(Number(k)) ?? k : por === "periodo" ? MESES[Number(k)] : Number(k) === 0 ? "Sin centro" : ce.get(Number(k)) ?? k, v.p, v.r, v.g));
    const tp = [...grupos.values()].reduce((s, v) => s + v.p, BigInt(0)), tr = [...grupos.values()].reduce((s, v) => s + v.r, BigInt(0));
    return { presupuesto: { id: Number(ps[0].id), codigo: String(ps[0].codigo), ejercicio: Number(ps[0].ejercicio), estado: String(ps[0].estado) }, por, mesDesde: md, mesHasta: mh,
      aviso: "Comparativo informativo de laboratorio: no bloquea operaciones; el excedente no requiere autorización empresarial ni la sustituye.", filas, totales: { presupuestado: dec(tp), registrado: dec(tr), variacion: dec(tr - tp), variacionPct: bp(tr - tp, tp) } };
  });
};
export const csvDimension = (r: Awaited<ReturnType<typeof ejecucionPorDimension>>) => [`# ${r.aviso}`, `# presupuesto=${r.presupuesto.codigo} por=${r.por} meses=${r.mesDesde}-${r.mesHasta}`, "clave,etiqueta,presupuestado,registrado,variacion,variacion_pct,desfavorable",
  ...r.filas.map(f => [f.clave, f.etiqueta, f.presupuestado, f.registrado, f.variacion, f.variacionPct ?? "", f.desfavorable ? "SI" : "NO"].map(celdaCsv).join(",")), ["TOTAL", "", r.totales.presupuestado, r.totales.registrado, r.totales.variacion, r.totales.variacionPct ?? "", ""].map(celdaCsv).join(",")].join("\n") + "\n";

/** Comparativo por ENTIDAD FISCAL: el mismo código de presupuesto en cada entidad activa donde el usuario tiene autorización de consulta (B1 por entidad). Las demás se cuentan, sin nombrarlas. */
export const comparativoPorEntidad = async (empresaId: number, usuarioId: number, d: { codigo: unknown; mesHasta?: unknown }) => {
  const codigo = cod(d.codigo), mh = d.mesHasta == null || d.mesHasta === "" ? 12 : Number(d.mesHasta);
  if (!Number.isInteger(mh) || mh < 1 || mh > 12) throw new ErrorActivos("Mes inválido (1–12).", "CAMPO_INVALIDO", 400);
  const { getPool } = await import("@/lib/db");
  const [ents] = await getPool().query<RowDataPacket[]>("SELECT id, codigo, nombre FROM cont_entidades WHERE empresa_id=? AND activa=1 ORDER BY id", [empresaId]);
  const filas: { entidadId: number; entidad: string; presupuesto: string; presupuestado: string; registrado: string; variacion: string; variacionPct: string | null }[] = []; let sinAcceso = 0, sinPresupuesto = 0;
  for (const e of ents) {
    const amb = { entidadId: Number(e.id), usuarioId, admin: false };
    try {
      const r = await lector(empresaId, amb, async c => { const [p] = await c.query<RowDataPacket[]>("SELECT id FROM cont_pres_presupuestos WHERE empresa_id=? AND entidad_id=? AND codigo=?", [empresaId, amb.entidadId, codigo]); return p.length ? Number(p[0].id) : null; });
      if (r == null) { sinPresupuesto++; continue; }
      const x = await ejecucionPorDimension(empresaId, amb, r, { por: "cuenta", mesHasta: mh });
      filas.push({ entidadId: amb.entidadId, entidad: `${e.codigo} ${e.nombre}`, presupuesto: x.presupuesto.codigo, presupuestado: x.totales.presupuestado, registrado: x.totales.registrado, variacion: x.totales.variacion, variacionPct: x.totales.variacionPct });
    } catch (err) { if ((err as { codigo?: string }).codigo === "SIN_AUTORIZACION_FISCAL") sinAcceso++; else throw err; }
  }
  const sum = (k: "presupuestado" | "registrado") => filas.reduce((s, f) => s + parse(f[k]), BigInt(0));
  const tp = sum("presupuestado"), tr = sum("registrado");
  return { codigo, mesHasta: mh, aviso: "Comparativo informativo: solo incluye entidades con autorización fiscal de consulta; no consolida entre monedas ni elimina operaciones entre entidades.", filas, entidadesSinAcceso: sinAcceso, entidadesSinPresupuesto: sinPresupuesto, totales: { presupuestado: dec(tp), registrado: dec(tr), variacion: dec(tr - tp), variacionPct: bp(tr - tp, tp) } };
};

/** MIL-CONSOL-15B F (M01): trazabilidad de la ejecución. Partidas registradas (sin cierre) que componen el real de una cuenta del presupuesto en un mes. Solo lectura; la suma coincide con la ejecución. */
export const trazabilidadPresupuesto = async (empresaId: number, ambito: AmbitoContable, id: number, o: { cuentaId: unknown; mes: unknown }) => {
  const cuentaId = idv(o.cuentaId, "Cuenta"), mes = Number(o.mes);
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new ErrorActivos("Mes inválido.", "CAMPO_INVALIDO", 400);
  return lector(empresaId, ambito, async c => {
    const [ps] = await c.query<RowDataPacket[]>("SELECT ejercicio FROM cont_pres_presupuestos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, idv(id, "Presupuesto")]);
    if (!ps.length) throw new ErrorActivos("Presupuesto no encontrado en esta entidad.", "PRESUPUESTO_NO_ENCONTRADO", 404);
    const [k] = await c.query<RowDataPacket[]>("SELECT grupo FROM cont_estado_clasificacion WHERE empresa_id=? AND entidad_id=? AND cuenta_id=?", [empresaId, ambito.entidadId, cuentaId]);
    if (!k.length) throw new ErrorActivos("La cuenta no está clasificada como ingreso o gasto.", "CUENTA_NO_CLASIFICADA", 404);
    const gasto = String(k[0].grupo) === "GASTO";
    const [r] = await c.query<RowDataPacket[]>(`SELECT a.id asiento_id, a.numero, DATE_FORMAT(a.fecha,'%Y-%m-%d') f, a.glosa, d.id detalle_id, d.debe, d.haber FROM cont_asientos a JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
      LEFT JOIN cont_cierres ci ON ci.empresa_id=a.empresa_id AND ci.entidad_id=a.entidad_id AND (ci.asiento_cierre_id=a.id OR ci.asiento_reverso_id=a.id)
      WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND ci.id IS NULL AND YEAR(a.fecha)=? AND MONTH(a.fecha)=? AND d.cuenta_id=? ORDER BY a.fecha, a.id, d.id LIMIT 2000`, [empresaId, ambito.entidadId, Number(ps[0].ejercicio), mes, cuentaId]);
    let total = BigInt(0);
    const partidas = r.map(x => { const neto = gasto ? parse(String(x.debe)) - parse(String(x.haber)) : parse(String(x.haber)) - parse(String(x.debe)); total += neto; return { asientoId: Number(x.asiento_id), numero: String(x.numero), fecha: String(x.f), glosa: String(x.glosa ?? ""), detalleId: Number(x.detalle_id), monto: dec(neto) }; });
    return { cuentaId, mes, grupo: gasto ? "GASTO" : "INGRESO", aviso: "Trazabilidad informativa de laboratorio: partidas registradas que componen el real de la cuenta y el mes.", partidas, total: dec(total) };
  });
};
