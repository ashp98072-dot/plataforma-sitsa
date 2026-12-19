/**
 * Monedas y tipos de cambio (MIL-ACEL-08 §6, laboratorio). Catálogo por empresa+entidad fiscal, moneda funcional vs operativa, tipos de cambio por fecha INMUTABLES con
 * procedencia, conversiones trazables y regla explícita de diferencia cambiaria. NADA se convierte automáticamente: cada conversión la pide el llamador con una tasa
 * identificable. No toca cont_cxc/cont_cxp (ver docs/MIL-ACEL/MIL-ACEL-08-02-CONTRATO-MULTIMONEDA.md). Orden de bloqueos: empresa → entidad → autorización fiscal → monedas → tipos de cambio.
 */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { aEscalado, convertirMonto, diferenciaCambio, equivalenteCoincide, ErrorAritmetica, validarModo, type Redondeo } from "./aritmetica";

export class ErrorMonedas extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
export const TIPOS_FUENTE = ["MANUAL", "OFICIAL", "SINTETICO", "IMPORTADO"] as const;
const iso = (v: unknown) => { const s = typeof v === "string" ? v.trim().toUpperCase() : ""; if (!/^[A-Z]{3}$/.test(s)) throw new ErrorMonedas("Código de moneda inválido (3 letras ISO).", "CAMPO_INVALIDO", 400); return s; };
const fecha = (v: unknown) => { const s = String(v ?? ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + "T00:00:00Z")) || new Date(s + "T00:00:00Z").toISOString().slice(0, 10) !== s) throw new ErrorMonedas("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); return s; };
const id = (v: unknown, c: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw new ErrorMonedas(`${c} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const aritm = <T>(f: () => T): T => { try { return f(); } catch (e) { if (e instanceof ErrorAritmetica) throw new ErrorMonedas(e.message, e.codigo, 400); throw e; } };
const escritor = <T>(e: number, a: AmbitoContable, fn: (c: PoolConnection) => Promise<T>) => conTx(async c => { await exigirGestionTx(c, e, a, "gestion"); return fn(c); });
const lector = <T>(e: number, a: AmbitoContable, fn: (c: PoolConnection) => Promise<T>) => conTx(async c => {
  const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" });
  if (!r.permitido) throw new ErrorMonedas("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
  return fn(c);
});
async function historial(c: PoolConnection, e: number, a: number, u: number, objeto: string, referencia: string, accion: string, detalle: Record<string, unknown>) {
  await c.query("INSERT INTO cont_moneda_historial (empresa_id, entidad_id, objeto, referencia, accion, detalle, usuario_id) VALUES (?,?,?,?,?,?,?)", [e, a, objeto, referencia.slice(0, 60), accion, JSON.stringify(detalle), u]);
}
async function moneda(c: PoolConnection, e: number, a: number, codigo: string, lock = false) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT codigo, nombre, decimales, activa FROM cont_monedas WHERE empresa_id=? AND entidad_id=? AND codigo=?${lock ? " FOR UPDATE" : ""}`, [e, a, codigo]);
  if (!r.length) throw new ErrorMonedas(`La moneda ${codigo} no está definida en esta entidad.`, "MONEDA_NO_ENCONTRADA", 404);
  return { codigo: String(r[0].codigo), decimales: Number(r[0].decimales), activa: Number(r[0].activa) === 1 };
}

export async function definirMoneda(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { codigo: unknown; nombre: unknown; decimales?: unknown; activa?: unknown }) {
  const codigo = iso(d.codigo), nombre = String(d.nombre ?? "").trim();
  const dec = d.decimales == null ? 2 : Number(d.decimales);
  if (!nombre || nombre.length > 80) throw new ErrorMonedas("Nombre inválido.", "CAMPO_INVALIDO", 400);
  if (!Number.isInteger(dec) || dec < 0 || dec > 4) throw new ErrorMonedas("Decimales entre 0 y 4.", "CAMPO_INVALIDO", 400);
  return escritor(empresaId, ambito, async c => {
    const [r] = await c.query<RowDataPacket[]>("SELECT decimales FROM cont_monedas WHERE empresa_id=? AND entidad_id=? AND codigo=? FOR UPDATE", [empresaId, ambito.entidadId, codigo]);
    const existia = r.length > 0;
    if (r.length) {
      if (Number(r[0].decimales) !== dec) { const [u] = await c.query<RowDataPacket[]>("SELECT 1 FROM cont_tipos_cambio WHERE empresa_id=? AND entidad_id=? AND (moneda_origen=? OR moneda_destino=?) LIMIT 1", [empresaId, ambito.entidadId, codigo, codigo]); if (u.length) throw new ErrorMonedas("No se pueden cambiar los decimales de una moneda con tipos de cambio registrados.", "DECIMALES_INMUTABLES"); }
      await c.query("UPDATE cont_monedas SET nombre=?, decimales=?, activa=? WHERE empresa_id=? AND entidad_id=? AND codigo=?", [nombre, dec, d.activa === false ? 0 : 1, empresaId, ambito.entidadId, codigo]);
    } else await c.query("INSERT INTO cont_monedas (empresa_id, entidad_id, codigo, nombre, decimales, activa, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, codigo, nombre, dec, d.activa === false ? 0 : 1, usuarioId]);
    await historial(c, empresaId, ambito.entidadId, usuarioId, "MONEDA", codigo, existia ? "MODIFICAR" : "CREAR", { nombre, decimales: dec, activa: d.activa !== false });
    return moneda(c, empresaId, ambito.entidadId, codigo);
  });
}
export const listarMonedas = (empresaId: number, ambito: AmbitoContable) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>("SELECT codigo, nombre, decimales, activa FROM cont_monedas WHERE empresa_id=? AND entidad_id=? ORDER BY codigo", [empresaId, ambito.entidadId]);
  return r.map(x => ({ codigo: String(x.codigo), nombre: String(x.nombre), decimales: Number(x.decimales), activa: Number(x.activa) === 1 }));
});
/** La funcional rige el registro contable; la operativa es la de trabajo cotidiano. Pueden coincidir. */
export async function configurarMonedas(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { funcional: unknown; operativa: unknown }) {
  const f = iso(d.funcional), o = iso(d.operativa);
  return escritor(empresaId, ambito, async c => {
    for (const k of [f, o]) if (!(await moneda(c, empresaId, ambito.entidadId, k, true)).activa) throw new ErrorMonedas(`La moneda ${k} está inactiva.`, "MONEDA_INACTIVA");
    await c.query("INSERT INTO cont_moneda_config (empresa_id, entidad_id, moneda_funcional, moneda_operativa, actualizado_por) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE moneda_funcional=VALUES(moneda_funcional), moneda_operativa=VALUES(moneda_operativa), actualizado_por=VALUES(actualizado_por), actualizado_en=CURRENT_TIMESTAMP", [empresaId, ambito.entidadId, f, o, usuarioId]);
    await historial(c, empresaId, ambito.entidadId, usuarioId, "CONFIG", "funcional-operativa", "CONFIGURAR", { funcional: f, operativa: o });
    return { funcional: f, operativa: o };
  });
}
export const obtenerConfiguracion = (empresaId: number, ambito: AmbitoContable) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>("SELECT moneda_funcional f, moneda_operativa o FROM cont_moneda_config WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
  return r.length ? { funcional: String(r[0].f), operativa: String(r[0].o) } : null;
});

/** Los tipos de cambio son inmutables: registrar de nuevo la misma fecha crea una VERSIÓN nueva; las consultas usan la última. */
export async function registrarTipoCambio(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { origen: unknown; destino: unknown; fecha: unknown; tasa: unknown; tipoFuente: unknown; fuente: unknown; referencia?: unknown }) {
  const o = iso(d.origen), t = iso(d.destino), f = fecha(d.fecha), tasa = String(d.tasa ?? "");
  const fuente = String(d.fuente ?? "").trim();
  if (o === t) throw new ErrorMonedas("Origen y destino deben ser distintos.", "MONEDAS_IGUALES", 400);
  if (!(TIPOS_FUENTE as readonly string[]).includes(String(d.tipoFuente))) throw new ErrorMonedas("Tipo de fuente inválido.", "FUENTE_INVALIDA", 400);
  if (fuente.length < 3 || fuente.length > 120) throw new ErrorMonedas("Toda tasa debe declarar su procedencia (fuente).", "FUENTE_REQUERIDA", 400);
  if (aritm(() => aEscalado(tasa, 10)) <= BigInt(0)) throw new ErrorMonedas("La tasa debe ser positiva.", "TASA_INVALIDA", 400);
  return escritor(empresaId, ambito, async c => {
    await moneda(c, empresaId, ambito.entidadId, o, true); await moneda(c, empresaId, ambito.entidadId, t, true);
    const [v] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(version),0) v FROM cont_tipos_cambio WHERE empresa_id=? AND entidad_id=? AND moneda_origen=? AND moneda_destino=? AND fecha=? FOR UPDATE", [empresaId, ambito.entidadId, o, t, f]);
    const version = Number(v[0].v) + 1;
    const [r] = await c.query<ResultSetHeader>("INSERT INTO cont_tipos_cambio (empresa_id, entidad_id, moneda_origen, moneda_destino, fecha, version, tasa, tipo_fuente, fuente, referencia, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, o, t, f, version, tasa, d.tipoFuente, fuente, d.referencia == null ? null : String(d.referencia).slice(0, 120), usuarioId]);
    await historial(c, empresaId, ambito.entidadId, usuarioId, "TASA", `${o}>${t}@${f}`, version > 1 ? "NUEVA_VERSION" : "CREAR", { tasa, version, tipoFuente: d.tipoFuente, fuente });
    return { id: Number(r.insertId), version };
  });
}
export interface TasaResuelta { id: number; origen: string; destino: string; fechaTasa: string; version: number; tasa: string; tipoFuente: string; fuente: string; }
/** Tasa de una fecha. `EXACTA` exige tasa de esa fecha; `ANTERIOR` admite la más reciente anterior dentro de `maxDias` (obligatorio: no hay tolerancia implícita). */
async function resolverTasa(c: PoolConnection, e: number, a: number, o: string, t: string, f: string, politica: "EXACTA" | "ANTERIOR", maxDias?: number): Promise<TasaResuelta> {
  const sql = `SELECT id, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, version, tasa, tipo_fuente, fuente FROM cont_tipos_cambio WHERE empresa_id=? AND entidad_id=? AND moneda_origen=? AND moneda_destino=? AND fecha${politica === "EXACTA" ? "=?" : " BETWEEN DATE_SUB(?, INTERVAL ? DAY) AND ?"} ORDER BY fecha DESC, version DESC LIMIT 1`;
  if (politica === "ANTERIOR" && (!Number.isInteger(maxDias) || (maxDias as number) < 0 || (maxDias as number) > 31)) throw new ErrorMonedas("La política ANTERIOR exige maxDias explícito (0–31).", "MAXDIAS_REQUERIDO", 400);
  const [r] = await c.query<RowDataPacket[]>(sql, politica === "EXACTA" ? [e, a, o, t, f] : [e, a, o, t, f, maxDias, f]);
  if (!r.length) throw new ErrorMonedas(`No hay tipo de cambio ${o}→${t} para ${f} (política ${politica}).`, "TASA_NO_ENCONTRADA", 404);
  return { id: Number(r[0].id), origen: o, destino: t, fechaTasa: String(r[0].fecha), version: Number(r[0].version), tasa: String(r[0].tasa), tipoFuente: String(r[0].tipo_fuente), fuente: String(r[0].fuente) };
}
export const obtenerTasa = (empresaId: number, ambito: AmbitoContable, d: { origen: unknown; destino: unknown; fecha: unknown; politica?: "EXACTA" | "ANTERIOR"; maxDias?: number }) =>
  lector(empresaId, ambito, c => resolverTasa(c, empresaId, ambito.entidadId, iso(d.origen), iso(d.destino), fecha(d.fecha), d.politica ?? "EXACTA", d.maxDias));

/**
 * Conversión explícita y TRAZABLE: guarda monto original, equivalente, tipo de cambio exacto (id+versión) y modo de redondeo. Si se declara `equivalenteDeclarado`
 * debe coincidir exactamente con el cálculo (validación de redondeo); si no, se rechaza sin guardar.
 */
export async function registrarConversion(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { monto: unknown; origen: unknown; destino: unknown; fecha: unknown; politica?: "EXACTA" | "ANTERIOR"; maxDias?: number; redondeo?: unknown; equivalenteDeclarado?: unknown; referenciaTipo?: unknown; referenciaId?: unknown }) {
  const o = iso(d.origen), t = iso(d.destino), f = fecha(d.fecha), modo: Redondeo = aritm(() => validarModo(d.redondeo ?? "HALF_UP"));
  return escritor(empresaId, ambito, async c => {
    const mo = await moneda(c, empresaId, ambito.entidadId, o, true), md = await moneda(c, empresaId, ambito.entidadId, t, true);
    if (!mo.activa || !md.activa) throw new ErrorMonedas("Moneda inactiva.", "MONEDA_INACTIVA");
    const tc = await resolverTasa(c, empresaId, ambito.entidadId, o, t, f, d.politica ?? "EXACTA", d.maxDias);
    const monto = String(d.monto ?? "");
    const eq = aritm(() => convertirMonto(monto, mo.decimales, tc.tasa.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), md.decimales, modo));
    if (d.equivalenteDeclarado != null && !aritm(() => equivalenteCoincide(monto, mo.decimales, tc.tasa.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), md.decimales, modo, String(d.equivalenteDeclarado)))) throw new ErrorMonedas(`El equivalente declarado no coincide con el calculado (${eq}).`, "REDONDEO_NO_COINCIDE");
    const [r] = await c.query<ResultSetHeader>("INSERT INTO cont_conversiones (empresa_id, entidad_id, moneda_origen, monto_original, moneda_destino, monto_equivalente, tipo_cambio_id, redondeo, referencia_tipo, referencia_id, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, o, monto, t, eq, tc.id, modo, d.referenciaTipo == null ? null : String(d.referenciaTipo).slice(0, 40), d.referenciaId == null ? null : String(d.referenciaId).slice(0, 60), usuarioId]);
    await historial(c, empresaId, ambito.entidadId, usuarioId, "CONVERSION", String(r.insertId), "REGISTRAR", { origen: o, destino: t, monto, equivalente: eq, tipoCambioId: tc.id, version: tc.version, redondeo: modo });
    return { id: Number(r.insertId), original: monto, equivalente: eq, tasa: tc };
  });
}
export const listarConversiones = (empresaId: number, ambito: AmbitoContable, ref?: { tipo: string; id: string }) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>(`SELECT v.id, v.moneda_origen o, v.monto_original mo, v.moneda_destino d, v.monto_equivalente me, v.tipo_cambio_id tc, t.version, t.tasa, t.fuente, v.redondeo FROM cont_conversiones v JOIN cont_tipos_cambio t ON t.id=v.tipo_cambio_id WHERE v.empresa_id=? AND v.entidad_id=?${ref ? " AND v.referencia_tipo=? AND v.referencia_id=?" : ""} ORDER BY v.id`, ref ? [empresaId, ambito.entidadId, ref.tipo, ref.id] : [empresaId, ambito.entidadId]);
  return r.map(x => ({ id: Number(x.id), origen: String(x.o), original: String(x.mo), destino: String(x.d), equivalente: String(x.me), tipoCambioId: Number(x.tc), version: Number(x.version), tasa: String(x.tasa), fuente: String(x.fuente), redondeo: String(x.redondeo) }));
});

export async function definirReglaDiferenciaCambio(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { cuentaGananciaId: unknown; cuentaPerdidaId: unknown; redondeo?: unknown; activa?: unknown }) {
  const g = id(d.cuentaGananciaId, "Cuenta de ganancia"), p = id(d.cuentaPerdidaId, "Cuenta de pérdida"), modo = aritm(() => validarModo(d.redondeo ?? "HALF_UP"));
  return escritor(empresaId, ambito, async c => {
    const [cu] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id IN (?,?) FOR UPDATE", [empresaId, ambito.entidadId, g, p]);
    if (cu.length !== new Set([g, p]).size) throw new ErrorMonedas("Las cuentas deben existir en esta entidad.", "CUENTA_NO_ENCONTRADA", 404);
    await c.query("INSERT INTO cont_dif_cambio_reglas (empresa_id, entidad_id, cuenta_ganancia_id, cuenta_perdida_id, redondeo, activa, actualizado_por) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE cuenta_ganancia_id=VALUES(cuenta_ganancia_id), cuenta_perdida_id=VALUES(cuenta_perdida_id), redondeo=VALUES(redondeo), activa=VALUES(activa), actualizado_por=VALUES(actualizado_por), actualizado_en=CURRENT_TIMESTAMP", [empresaId, ambito.entidadId, g, p, modo, d.activa === false ? 0 : 1, usuarioId]);
    await historial(c, empresaId, ambito.entidadId, usuarioId, "REGLA_DIF", "diferencia-cambiaria", "DEFINIR", { cuentaGananciaId: g, cuentaPerdidaId: p, redondeo: modo, activa: d.activa !== false });
    return { cuentaGananciaId: g, cuentaPerdidaId: p, redondeo: modo };
  });
}
/** Calcula (sin contabilizar) la diferencia cambiaria entre la tasa del documento y la de la liquidación. Sin regla ACTIVA se rechaza: no hay política implícita. */
export async function calcularDiferenciaCambioTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, d: { monto: unknown; origen: unknown; fechaDocumento: unknown; fechaLiquidacion: unknown; naturaleza: unknown; maxDias?: number }) {
  const o = iso(d.origen);
  const [rg] = await c.query<RowDataPacket[]>("SELECT cuenta_ganancia_id g, cuenta_perdida_id p, redondeo, activa FROM cont_dif_cambio_reglas WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
  if (!rg.length || Number(rg[0].activa) !== 1) throw new ErrorMonedas("No hay una regla activa de diferencia cambiaria para esta entidad.", "REGLA_NO_DEFINIDA");
  if (d.naturaleza !== "ACTIVO" && d.naturaleza !== "PASIVO") throw new ErrorMonedas("Naturaleza inválida (ACTIVO|PASIVO).", "CAMPO_INVALIDO", 400);
  const [cf] = await c.query<RowDataPacket[]>("SELECT moneda_funcional f FROM cont_moneda_config WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
  if (!cf.length) throw new ErrorMonedas("Falta configurar la moneda funcional.", "CONFIG_FALTANTE");
  const fun = String(cf[0].f); if (fun === o) throw new ErrorMonedas("La moneda original es la funcional: no hay diferencia cambiaria.", "MONEDAS_IGUALES", 400);
  const mo = await moneda(c, empresaId, ambito.entidadId, o), mf = await moneda(c, empresaId, ambito.entidadId, fun);
  const pol = d.maxDias == null ? "EXACTA" : "ANTERIOR";
  const t1 = await resolverTasa(c, empresaId, ambito.entidadId, o, fun, fecha(d.fechaDocumento), pol, d.maxDias), t2 = await resolverTasa(c, empresaId, ambito.entidadId, o, fun, fecha(d.fechaLiquidacion), pol, d.maxDias);
  const dif = aritm(() => diferenciaCambio(String(d.monto ?? ""), mo.decimales, t1.tasa.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), t2.tasa.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), mf.decimales, d.naturaleza as "ACTIVO" | "PASIVO", String(rg[0].redondeo) as Redondeo));
  const n = aEscalado(dif, mf.decimales);
  return { diferencia: dif, resultado: n === BigInt(0) ? "SIN_DIFERENCIA" : n > BigInt(0) ? "GANANCIA" : "PERDIDA", cuentaId: n === BigInt(0) ? null : n > BigInt(0) ? Number(rg[0].g) : Number(rg[0].p), monedaFuncional: fun, tasaDocumento: t1, tasaLiquidacion: t2 };
}
/**
 * MIL-CONSOL-08 (E12): valor FUNCIONAL de un principal en moneda extranjera a la tasa EXACTA de una fecha, con el redondeo de la regla activa de diferencia cambiaria (misma aritmética que `calcularDiferenciaCambioTx`).
 * No autoriza la tasa: quien lo consume (diferencia-cambiaria.ts) exige la autorización independiente. Sin tasa o sin regla → error y nada se convierte.
 */
export async function valorFuncionalTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, d: { monto: unknown; origen: unknown; fecha: unknown }) {
  const o = iso(d.origen);
  const [rg] = await c.query<RowDataPacket[]>("SELECT redondeo, activa FROM cont_dif_cambio_reglas WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
  if (!rg.length || Number(rg[0].activa) !== 1) throw new ErrorMonedas("No hay una regla activa de diferencia cambiaria para esta entidad.", "REGLA_NO_DEFINIDA");
  const [cf] = await c.query<RowDataPacket[]>("SELECT moneda_funcional f FROM cont_moneda_config WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
  if (!cf.length) throw new ErrorMonedas("Falta configurar la moneda funcional.", "CONFIG_FALTANTE");
  const fun = String(cf[0].f); if (fun === o) throw new ErrorMonedas("La moneda original es la funcional.", "MONEDAS_IGUALES", 400);
  const mo = await moneda(c, empresaId, ambito.entidadId, o), mf = await moneda(c, empresaId, ambito.entidadId, fun);
  const t = await resolverTasa(c, empresaId, ambito.entidadId, o, fun, fecha(d.fecha), "EXACTA");
  const valor = aritm(() => convertirMonto(String(d.monto ?? ""), mo.decimales, t.tasa.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), mf.decimales, String(rg[0].redondeo) as Redondeo));
  return { valor, monedaFuncional: fun, tasa: t, redondeo: String(rg[0].redondeo) };
}
export const calcularDiferenciaCambio = (empresaId: number, ambito: AmbitoContable, d: { monto: unknown; origen: unknown; fechaDocumento: unknown; fechaLiquidacion: unknown; naturaleza: unknown; maxDias?: number }) => lector(empresaId, ambito, c => calcularDiferenciaCambioTx(c, empresaId, ambito, d));

/** Tipos de cambio registrados (todas las versiones, la más reciente primero) con su procedencia. */
export const listarTiposCambio = (empresaId: number, ambito: AmbitoContable, f: { origen?: unknown; destino?: unknown; desde?: unknown; hasta?: unknown } = {}) => lector(empresaId, ambito, async c => {
  const w: string[] = ["empresa_id=? AND entidad_id=?"], p: unknown[] = [empresaId, ambito.entidadId];
  if (f.origen) { w.push("moneda_origen=?"); p.push(iso(f.origen)); } if (f.destino) { w.push("moneda_destino=?"); p.push(iso(f.destino)); }
  if (f.desde) { w.push("fecha>=?"); p.push(fecha(f.desde)); } if (f.hasta) { w.push("fecha<=?"); p.push(fecha(f.hasta)); }
  const [r] = await c.query<RowDataPacket[]>(`SELECT id, moneda_origen o, moneda_destino d, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, version, tasa, tipo_fuente tf, fuente, referencia, creado_por FROM cont_tipos_cambio WHERE ${w.join(" AND ")} ORDER BY fecha DESC, moneda_origen, moneda_destino, version DESC LIMIT 500`, p);
  const ult = new Set<string>();
  return r.map(x => { const k = `${x.o}>${x.d}@${x.fecha}`, vigente = !ult.has(k); ult.add(k); return { id: Number(x.id), origen: String(x.o), destino: String(x.d), fecha: String(x.fecha), version: Number(x.version), tasa: String(x.tasa), tipoFuente: String(x.tf), fuente: String(x.fuente), referencia: x.referencia == null ? null : String(x.referencia), usuarioId: Number(x.creado_por), vigente }; });
});
export const obtenerReglaDiferencia = (empresaId: number, ambito: AmbitoContable) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>("SELECT g.cuenta_ganancia_id gid, p.codigo pc, q.codigo gc, g.cuenta_perdida_id pid, g.redondeo, g.activa FROM cont_dif_cambio_reglas g JOIN cont_cuentas q ON q.id=g.cuenta_ganancia_id JOIN cont_cuentas p ON p.id=g.cuenta_perdida_id WHERE g.empresa_id=? AND g.entidad_id=?", [empresaId, ambito.entidadId]);
  return r.length ? { cuentaGananciaId: Number(r[0].gid), cuentaGanancia: String(r[0].gc), cuentaPerdidaId: Number(r[0].pid), cuentaPerdida: String(r[0].pc), redondeo: String(r[0].redondeo), activa: Number(r[0].activa) === 1 } : null;
});
export const listarHistorialMonedas = (empresaId: number, ambito: AmbitoContable, limite = 200) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>("SELECT id, objeto, referencia, accion, detalle, usuario_id, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') fecha FROM cont_moneda_historial WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT ?", [empresaId, ambito.entidadId, Math.min(Math.max(limite, 1), 500)]);
  return r.map(x => ({ id: Number(x.id), objeto: String(x.objeto), referencia: String(x.referencia), accion: String(x.accion), detalle: typeof x.detalle === "string" ? JSON.parse(x.detalle) : x.detalle, usuarioId: Number(x.usuario_id), fecha: String(x.fecha) }));
});
/** Reporte monetario: por par de monedas, conversiones del rango con totales exactos (BigInt) y tasa mínima/máxima aplicada. No recalcula ni revalúa nada. */
export const reporteMonetario = async (empresaId: number, ambito: AmbitoContable, d: { desde: unknown; hasta: unknown }) => {
  const desde = fecha(d.desde), hasta = fecha(d.hasta); if (desde > hasta) throw new ErrorMonedas("«desde» no puede ser posterior a «hasta».", "FECHA_INVALIDA", 400);
  return lector(empresaId, ambito, async c => {
    const [r] = await c.query<RowDataPacket[]>(`SELECT v.moneda_origen o, v.moneda_destino d, v.monto_original mo, v.monto_equivalente me, t.tasa FROM cont_conversiones v JOIN cont_tipos_cambio t ON t.id=v.tipo_cambio_id WHERE v.empresa_id=? AND v.entidad_id=? AND DATE(v.creado_en) BETWEEN ? AND ? ORDER BY v.id`, [empresaId, ambito.entidadId, desde, hasta]);
    const pares = new Map<string, { n: number; orig: bigint; eq: bigint; min: bigint; max: bigint }>();
    for (const x of r) { const k = `${x.o}>${x.d}`, t = aEscalado(String(x.tasa), 10), z = pares.get(k) ?? { n: 0, orig: BigInt(0), eq: BigInt(0), min: t, max: t };
      z.n++; z.orig += aEscalado(String(x.mo), 4); z.eq += aEscalado(String(x.me), 4); if (t < z.min) z.min = t; if (t > z.max) z.max = t; pares.set(k, z); }
    const fmt = (v: bigint, dd: number) => { const neg = v < BigInt(0), a = neg ? -v : v, s = a.toString().padStart(dd + 1, "0"); return `${neg ? "-" : ""}${s.slice(0, s.length - dd)}.${s.slice(s.length - dd)}`; };
    return { desde, hasta, aviso: "Reporte interno de laboratorio sobre conversiones registradas; no es revaluación ni estado financiero.", pares: [...pares].map(([k, z]) => { const [o, dd] = k.split(">"); return { origen: o, destino: dd, conversiones: z.n, totalOriginal: fmt(z.orig, 4), totalEquivalente: fmt(z.eq, 4), tasaMinima: fmt(z.min, 10), tasaMaxima: fmt(z.max, 10) }; }) };
  });
};
const celdaCsv = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvTiposCambio = (l: Awaited<ReturnType<typeof listarTiposCambio>>) => ["# Reporte interno de laboratorio: tasas con su procedencia declarada.", "origen,destino,fecha,version,tasa,tipo_fuente,fuente,referencia,vigente", ...l.map(x => [x.origen, x.destino, x.fecha, String(x.version), x.tasa, x.tipoFuente, x.fuente, x.referencia ?? "", x.vigente ? "SI" : "NO"].map(celdaCsv).join(","))].join("\n") + "\n";
export const csvReporteMonetario = (r: Awaited<ReturnType<typeof reporteMonetario>>) => [`# ${r.aviso}`, `# desde=${r.desde} hasta=${r.hasta}`, "origen,destino,conversiones,total_original,total_equivalente,tasa_minima,tasa_maxima", ...r.pares.map(x => [x.origen, x.destino, String(x.conversiones), x.totalOriginal, x.totalEquivalente, x.tasaMinima, x.tasaMaxima].map(celdaCsv).join(","))].join("\n") + "\n";
