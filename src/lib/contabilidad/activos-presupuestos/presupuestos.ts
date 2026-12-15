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
  const [r] = await c.query<RowDataPacket[]>("SELECT l.cuenta_id, cu.codigo, cu.nombre, l.mes, l.monto FROM cont_pres_lineas l JOIN cont_pres_presupuestos p ON p.id=l.presupuesto_id JOIN cont_cuentas cu ON cu.empresa_id=p.empresa_id AND cu.entidad_id=p.entidad_id AND cu.id=l.cuenta_id WHERE p.empresa_id=? AND p.entidad_id=? AND p.id=? ORDER BY cu.codigo, l.mes", [empresaId, ambito.entidadId, idv(id, "Presupuesto")]);
  return r.map(x => ({ cuentaId: Number(x.cuenta_id), cuenta: `${x.codigo} ${x.nombre}`, mes: Number(x.mes), monto: String(x.monto) }));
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
  const ls = lineas.map(l => { const o = (l ?? {}) as Record<string, unknown>, cuenta = idv(o.cuentaId, "Cuenta"), mes = Number(o.mes); if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new ErrorActivos("Mes inválido (1–12).", "CAMPO_INVALIDO", 400); const k = `${cuenta}-${mes}`; if (vistas.has(k)) throw new ErrorActivos("Cuenta y mes repetidos.", "LINEA_DUPLICADA", 400); vistas.add(k); return { cuenta, mes, monto: centavos(o.monto, "Monto", true) }; });
  return escritor(empresaId, ambito, async c => {
    const p = await bloquear(c, empresaId, ambito.entidadId, idv(presupuestoId, "Presupuesto"));
    if (String(p.estado) !== "BORRADOR") throw new ErrorActivos("Solo se editan presupuestos en BORRADOR.", "PRESUPUESTO_NO_EDITABLE");
    const cuentas = [...new Set(ls.map(l => l.cuenta))];
    const [ok] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_estado_clasificacion WHERE empresa_id=? AND entidad_id=? AND grupo IN ('INGRESO','GASTO') AND cuenta_id IN (?)", [empresaId, ambito.entidadId, cuentas]);
    const validas = new Set(ok.map(x => Number(x.cuenta_id)));
    for (const k of cuentas) if (!validas.has(k)) throw new ErrorActivos(`La cuenta ${k} no es de ingreso/gasto en esta entidad.`, "CUENTA_NO_PRESUPUESTABLE");
    await c.query("DELETE FROM cont_pres_lineas WHERE presupuesto_id=?", [p.id]);
    for (const l of ls) await c.query("INSERT INTO cont_pres_lineas (presupuesto_id, empresa_id, entidad_id, cuenta_id, mes, monto) VALUES (?,?,?,?,?,?)", [p.id, empresaId, ambito.entidadId, l.cuenta, l.mes, dec(l.monto)]);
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
