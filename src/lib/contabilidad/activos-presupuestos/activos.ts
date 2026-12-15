/**
 * Activos fijos BÁSICO (MIL-ACEL-09 §6, laboratorio): registro, ubicación, traslados, mejoras y bajas con historial inmutable, y un cálculo de depreciación **configurable y no aprobado**.
 * NO define el método de depreciación ni la revaluación (decisión contable pendiente): la regla por categoría la configura el usuario, queda marcada `aprobada=false`, el resultado se
 * etiqueta como de laboratorio y NO genera asientos ni modifica el costo. Orden de bloqueos: empresa → entidad → autorización fiscal → activo (por id) → regla.
 */
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { cod, centavos, celdaCsv, dec, ErrorActivos, escritor, fechaIso, idv, lector, txt } from "./comun";

export const METODOS = ["LINEA_RECTA", "SIN_DEPRECIACION"] as const, INICIOS = ["MES_ADQUISICION", "MES_SIGUIENTE"] as const;
const iso = (v: unknown) => { const s = typeof v === "string" ? v.trim().toUpperCase() : ""; if (!/^[A-Z]{3}$/.test(s)) throw new ErrorActivos("Moneda inválida (código ISO de 3 letras).", "CAMPO_INVALIDO", 400); return s; };
const fila = (x: RowDataPacket) => ({ id: Number(x.id), codigo: String(x.codigo), descripcion: String(x.descripcion), categoria: String(x.categoria), ubicacion: String(x.ubicacion), fechaAdquisicion: String(x.f), costo: String(x.costo), moneda: String(x.moneda), estado: String(x.estado), fechaBaja: x.fb == null ? null : String(x.fb), motivoBaja: x.motivo_baja == null ? null : String(x.motivo_baja) });
const COLS = "id, codigo, descripcion, categoria, ubicacion, DATE_FORMAT(fecha_adquisicion,'%Y-%m-%d') f, costo, moneda, estado, DATE_FORMAT(fecha_baja,'%Y-%m-%d') fb, motivo_baja";

export async function crearActivo(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { codigo: unknown; descripcion: unknown; categoria: unknown; ubicacion: unknown; fechaAdquisicion: unknown; costo: unknown; moneda: unknown }) {
  const codigo = cod(d.codigo), descripcion = txt(d.descripcion, "Descripción", 200), categoria = txt(d.categoria, "Categoría", 60), ubicacion = txt(d.ubicacion, "Ubicación", 100), f = fechaIso(d.fechaAdquisicion, "Fecha de adquisición"), costo = centavos(d.costo, "Costo"), moneda = iso(d.moneda);
  return escritor(empresaId, ambito, async c => {
    try { const [m] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_monedas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [empresaId, ambito.entidadId, moneda]); if (!m.length || Number(m[0].activa) !== 1) throw new ErrorActivos(`La moneda ${moneda} no está activa en el catálogo de la entidad.`, "MONEDA_NO_CATALOGADA"); }
    catch (e) { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e; }
    const [ya] = await c.query<RowDataPacket[]>("SELECT id FROM cont_af_activos WHERE empresa_id=? AND entidad_id=? AND codigo=? FOR UPDATE", [empresaId, ambito.entidadId, codigo]);
    if (ya.length) throw new ErrorActivos("Ya existe un activo con ese código en la entidad.", "CODIGO_DUPLICADO");
    const [r] = await c.query<ResultSetHeader>("INSERT INTO cont_af_activos (empresa_id, entidad_id, codigo, descripcion, categoria, ubicacion, fecha_adquisicion, costo, moneda, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, codigo, descripcion, categoria, ubicacion, f, dec(costo), moneda, usuarioId]);
    await c.query("INSERT INTO cont_af_movimientos (empresa_id, entidad_id, activo_id, tipo, fecha, detalle, usuario_id) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, r.insertId, "ALTA", f, JSON.stringify({ costo: dec(costo), moneda, ubicacion, categoria }), usuarioId]);
    return { id: Number(r.insertId) };
  });
}
export const listarActivos = (empresaId: number, ambito: AmbitoContable) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_af_activos WHERE empresa_id=? AND entidad_id=? ORDER BY codigo LIMIT 1000`, [empresaId, ambito.entidadId]);
  return r.map(fila);
});
export const historialActivo = (empresaId: number, ambito: AmbitoContable, activoId: number) => lector(empresaId, ambito, async c => {
  const [a] = await c.query<RowDataPacket[]>("SELECT id FROM cont_af_activos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, activoId]);
  if (!a.length) throw new ErrorActivos("Activo no encontrado en esta entidad.", "ACTIVO_NO_ENCONTRADO", 404);
  const [r] = await c.query<RowDataPacket[]>("SELECT id, tipo, DATE_FORMAT(fecha,'%Y-%m-%d') f, detalle, usuario_id, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado FROM cont_af_movimientos WHERE empresa_id=? AND entidad_id=? AND activo_id=? ORDER BY id", [empresaId, ambito.entidadId, activoId]);
  return r.map(x => ({ id: Number(x.id), tipo: String(x.tipo), fecha: String(x.f), detalle: typeof x.detalle === "string" ? JSON.parse(x.detalle) : x.detalle, usuarioId: Number(x.usuario_id), creadoEn: String(x.creado) }));
});
async function bloquear(c: import("mysql2/promise").PoolConnection, e: number, a: number, id: number) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_af_activos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [e, a, id]);
  if (!r.length) throw new ErrorActivos("Activo no encontrado en esta entidad.", "ACTIVO_NO_ENCONTRADO", 404);
  if (String(r[0].estado) === "BAJA") throw new ErrorActivos("El activo está dado de baja.", "ACTIVO_EN_BAJA");
  return r[0];
}
export const trasladarActivo = async (empresaId: number, usuarioId: number, ambito: AmbitoContable, activoId: number, d: { ubicacion: unknown; fecha: unknown }) => {
  const ub = txt(d.ubicacion, "Ubicación", 100), f = fechaIso(d.fecha);
  return escritor(empresaId, ambito, async c => {
    const a = await bloquear(c, empresaId, ambito.entidadId, idv(activoId, "Activo"));
    if (f < String(a.f)) throw new ErrorActivos("La fecha precede a la adquisición.", "FECHA_INVALIDA");
    if (String(a.ubicacion) === ub) throw new ErrorActivos("La ubicación es la misma.", "SIN_CAMBIO");
    await c.query("UPDATE cont_af_activos SET ubicacion=? WHERE id=?", [ub, a.id]);
    await c.query("INSERT INTO cont_af_movimientos (empresa_id, entidad_id, activo_id, tipo, fecha, detalle, usuario_id) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, a.id, "TRASLADO", f, JSON.stringify({ de: String(a.ubicacion), a: ub }), usuarioId]);
    return { id: Number(a.id), ubicacion: ub };
  });
};
export const mejorarActivo = async (empresaId: number, usuarioId: number, ambito: AmbitoContable, activoId: number, d: { monto: unknown; fecha: unknown; descripcion: unknown }) => {
  const m = centavos(d.monto, "Monto de la mejora"), f = fechaIso(d.fecha), desc = txt(d.descripcion, "Descripción", 200);
  return escritor(empresaId, ambito, async c => {
    const a = await bloquear(c, empresaId, ambito.entidadId, idv(activoId, "Activo"));
    if (f < String(a.f)) throw new ErrorActivos("La fecha precede a la adquisición.", "FECHA_INVALIDA");
    const nuevo = BigInt(String(a.costo).replace(".", "")) + m;
    await c.query("UPDATE cont_af_activos SET costo=? WHERE id=?", [dec(nuevo), a.id]);
    await c.query("INSERT INTO cont_af_movimientos (empresa_id, entidad_id, activo_id, tipo, fecha, detalle, usuario_id) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, a.id, "MEJORA", f, JSON.stringify({ monto: dec(m), descripcion: desc, costoAnterior: String(a.costo), costoNuevo: dec(nuevo) }), usuarioId]);
    return { id: Number(a.id), costo: dec(nuevo) };
  });
};
export const darDeBajaActivo = async (empresaId: number, usuarioId: number, ambito: AmbitoContable, activoId: number, d: { fecha: unknown; motivo: unknown }) => {
  const f = fechaIso(d.fecha), motivo = txt(d.motivo, "Motivo", 300, 3);
  return escritor(empresaId, ambito, async c => {
    const a = await bloquear(c, empresaId, ambito.entidadId, idv(activoId, "Activo"));
    if (f < String(a.f)) throw new ErrorActivos("La fecha precede a la adquisición.", "FECHA_INVALIDA");
    await c.query("UPDATE cont_af_activos SET estado='BAJA', fecha_baja=?, motivo_baja=? WHERE id=?", [f, motivo, a.id]);
    await c.query("INSERT INTO cont_af_movimientos (empresa_id, entidad_id, activo_id, tipo, fecha, detalle, usuario_id) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, a.id, "BAJA", f, JSON.stringify({ motivo, costo: String(a.costo) }), usuarioId]);
    return { id: Number(a.id), estado: "BAJA" };
  });
};

export const definirReglaDepreciacion = async (empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { categoria: unknown; metodo: unknown; vidaMeses: unknown; residual?: unknown; inicioEn: unknown }) => {
  const categoria = txt(d.categoria, "Categoría", 60), metodo = String(d.metodo), inicio = String(d.inicioEn), vida = Number(d.vidaMeses), residual = centavos(d.residual ?? "0", "Valor residual", true);
  if (!(METODOS as readonly string[]).includes(metodo)) throw new ErrorActivos("Método no admitido (configuración de laboratorio).", "METODO_INVALIDO", 400);
  if (!(INICIOS as readonly string[]).includes(inicio)) throw new ErrorActivos("Inicio de depreciación inválido.", "CAMPO_INVALIDO", 400);
  if (!Number.isInteger(vida) || vida < 1 || vida > 1200) throw new ErrorActivos("Vida útil inválida (1–1200 meses).", "CAMPO_INVALIDO", 400);
  return escritor(empresaId, ambito, async c => {
    await c.query("INSERT INTO cont_af_reglas (empresa_id, entidad_id, categoria, metodo, vida_meses, residual, inicio_en, aprobada, actualizado_por) VALUES (?,?,?,?,?,?,?,0,?) ON DUPLICATE KEY UPDATE metodo=VALUES(metodo), vida_meses=VALUES(vida_meses), residual=VALUES(residual), inicio_en=VALUES(inicio_en), aprobada=0, aprobada_por=NULL, aprobada_en=NULL, actualizado_por=VALUES(actualizado_por)", [empresaId, ambito.entidadId, categoria, metodo, vida, dec(residual), inicio, usuarioId]);
    return { categoria, metodo, vidaMeses: vida, residual: dec(residual), inicioEn: inicio, aprobada: false };
  });
};
export const listarReglasDepreciacion = (empresaId: number, ambito: AmbitoContable) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>("SELECT categoria, metodo, vida_meses, residual, inicio_en, aprobada FROM cont_af_reglas WHERE empresa_id=? AND entidad_id=? ORDER BY categoria", [empresaId, ambito.entidadId]);
  return r.map(x => ({ categoria: String(x.categoria), metodo: String(x.metodo), vidaMeses: Number(x.vida_meses), residual: String(x.residual), inicioEn: String(x.inicio_en), aprobada: Number(x.aprobada) === 1 }));
});

export type ParamDep = { costo: bigint; residual: bigint; metodo: string; vidaMeses: number; inicioEn: string; fechaAdquisicion: string };
/** Último día del mes de una fecha AAAA-MM-DD. */
export const finDeMes = (f: string) => { const [y, m] = f.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
/** Último día del mes ANTERIOR al de la fecha. */
export const finMesAnterior = (f: string) => { const [y, m] = f.split("-").map(Number); return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10); };
/** Depreciación acumulada en línea recta al corte `hasta`, en centavos exactos: ⌊(costo − residual) × meses ÷ vida⌋, sin pasar de la base. Función PURA y única (reporte, corrida mensual y baja la comparten). */
export function acumuladaAl(p: ParamDep, hasta: string): { meses: number; acumulada: bigint } {
  const base = p.costo > p.residual ? p.costo - p.residual : BigInt(0);
  const [ya, ma] = p.fechaAdquisicion.split("-").map(Number), [yh, mh] = hasta.split("-").map(Number);
  let meses = (yh - ya) * 12 + (mh - ma) + (p.inicioEn === "MES_ADQUISICION" ? 1 : 0);
  if (meses < 0) meses = 0;
  if (meses > p.vidaMeses) meses = p.vidaMeses;
  return { meses, acumulada: p.metodo === "SIN_DEPRECIACION" ? BigInt(0) : meses >= p.vidaMeses ? base : (base * BigInt(meses)) / BigInt(p.vidaMeses) };
}
/**
 * Depreciación de LABORATORIO al cierre de `hasta`: por activo no dado de baja antes de esa fecha y con regla configurada para su categoría. Línea recta en centavos exactos:
 * acumulada = ⌊(costo − residual) × meses ÷ vida⌋ (sin pasar de la base depreciable). Activos sin regla se informan aparte; nada se contabiliza ni se persiste.
 */
export const calcularDepreciacion = async (empresaId: number, ambito: AmbitoContable, hastaIn: unknown) => {
  const hasta = fechaIso(hastaIn, "Fecha de corte");
  return lector(empresaId, ambito, async c => {
    const [as] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_af_activos WHERE empresa_id=? AND entidad_id=? AND fecha_adquisicion<=? AND (estado='ACTIVO' OR fecha_baja>?) ORDER BY codigo`, [empresaId, ambito.entidadId, hasta, hasta]);
    const [rs] = await c.query<RowDataPacket[]>("SELECT categoria, metodo, vida_meses, residual, inicio_en FROM cont_af_reglas WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    const reglas = new Map(rs.map(x => [String(x.categoria), x]));
    const lineas: { activoId: number; codigo: string; categoria: string; moneda: string; costo: string; baseDepreciable: string; mesesTranscurridos: number; depreciacionAcumulada: string; valorEnLibros: string }[] = [], sinRegla: { activoId: number; codigo: string; categoria: string }[] = [];
    const totales = new Map<string, { costo: bigint; acumulada: bigint }>();
    for (const x of as) {
      const a = fila(x), r = reglas.get(a.categoria);
      if (!r) { sinRegla.push({ activoId: a.id, codigo: a.codigo, categoria: a.categoria }); continue; }
      const costo = BigInt(a.costo.replace(".", "")), residual = BigInt(String(r.residual).replace(".", "")), base = costo > residual ? costo - residual : BigInt(0);
      const { meses, acumulada: acum } = acumuladaAl({ costo, residual, metodo: String(r.metodo), vidaMeses: Number(r.vida_meses), inicioEn: String(r.inicio_en), fechaAdquisicion: a.fechaAdquisicion }, hasta);
      lineas.push({ activoId: a.id, codigo: a.codigo, categoria: a.categoria, moneda: a.moneda, costo: a.costo, baseDepreciable: dec(base), mesesTranscurridos: meses, depreciacionAcumulada: dec(acum), valorEnLibros: dec(costo - acum) });
      const t = totales.get(a.moneda) ?? { costo: BigInt(0), acumulada: BigInt(0) }; t.costo += costo; t.acumulada += acum; totales.set(a.moneda, t);
    }
    return { hasta, aviso: "Cálculo de laboratorio con reglas configurables NO aprobadas: no es el método definitivo, no se contabiliza y no modifica el costo.", lineas, sinRegla, totalesPorMoneda: [...totales].map(([moneda, t]) => ({ moneda, costo: dec(t.costo), depreciacionAcumulada: dec(t.acumulada), valorEnLibros: dec(t.costo - t.acumulada) })) };
  });
};
export const csvDepreciacion = (r: Awaited<ReturnType<typeof calcularDepreciacion>>) => [`# ${r.aviso}`, `# corte=${r.hasta}`, "codigo,categoria,moneda,costo,base_depreciable,meses,depreciacion_acumulada,valor_en_libros", ...r.lineas.map(l => [l.codigo, l.categoria, l.moneda, l.costo, l.baseDepreciable, String(l.mesesTranscurridos), l.depreciacionAcumulada, l.valorEnLibros].map(celdaCsv).join(","))].join("\n") + "\n";
