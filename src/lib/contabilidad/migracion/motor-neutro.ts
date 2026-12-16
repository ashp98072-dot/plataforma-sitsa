/**
 * Motor de migración NEUTRAL (MIL-ACEL-17 §A): validación, previsualización, importación transaccional, conciliación, reversión y manifiesto sobre formatos NEUTRO-* (provisionales y
 * sintéticos). Recibe una `Tabla` ya leída por un adaptador de archivo (CSV/Excel) y no conoce ningún formato real de Milenium. Solo laboratorio; no usa datos productivos.
 * Reutiliza las tablas de lotes/registros y los helpers del importador sintético; las partidas de saldos iniciales se escriben con la MISMA rutina que SINT-PARTIDAS-1 (en Borrador).
 * Orden de bloqueos: empresa → entidad → autorización fiscal → lote → destino. Todo o nada.
 */
import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { huella } from "./csv";
import type { Tabla } from "./adaptadores";
import { DEFINICIONES, FORMATOS_NEUTROS, columnasPlantilla, ejemploPlantilla, type FormatoNeutro } from "./formatos-neutros";
import { plantillaCsv, plantillaXlsx } from "./adaptadores";
import { ErrorMigracion, TIPOS_CUENTA, cent, dec, escritor, evaluar, insertarPartidasTx, lector, lote, resumenLote, sumasDestino, type Reg } from "./importador";

export interface OpcionesNeutro { formato: FormatoNeutro; tabla: Tabla; mapeo?: Record<string, string>; mapaTipos?: Record<string, string>; nombreOrigen?: string }
interface Fila { f: string[]; n: number }
interface Ctx { c: PoolConnection; e: number; a: number; usuarioId: number; ambito: AmbitoContable; o: OpcionesNeutro; g: (f: string[], campo: string) => string }
interface Sumas { registros: number; monto: string; debe: string; haber: string }
interface Manejador {
  evaluar(x: Ctx, filas: Fila[]): Promise<Reg[]>;
  escribir(x: Ctx, loteId: number, reg: RowDataPacket[]): Promise<void>;
  sumas(c: PoolConnection, e: number, a: number, ids: number[]): Promise<Sumas>;
  revertir(c: PoolConnection, e: number, a: number, loteId: number, ids: number[]): Promise<void>;
}
export const esFormatoNeutro = (f: string): f is FormatoNeutro => (FORMATOS_NEUTROS as readonly string[]).includes(f);
const CERO = "0.00";

// ── Normalización y validación de campos ──
const cod = (s: string) => s.toUpperCase();
const fechaOk = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
/** Importe: acepta «Q» y separador de miles con coma bien formado; rechaza cualquier otra cosa (p. ej. coma decimal). Devuelve «n.nn» o null. */
export function normalizarImporte(bruto: string, o: { negativo?: boolean } = {}): string | null {
  let t = bruto.replace(/^Q\s*/i, "").replace(/\s/g, "");
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replaceAll(",", "");
  const m = /^(-)?(\d{1,14})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m || (m[1] && !o.negativo)) return null;
  const v = `${m[2]}.${(m[3] ?? "").padEnd(2, "0")}`;
  return m[1] && v !== CERO ? `-${v}` : v;
}
const centSigned = (v: string) => (v.startsWith("-") ? -(cent(v.slice(1)) ?? BigInt(0)) : (cent(v) ?? BigInt(0)));
const decSigned = (c: bigint) => (c < BigInt(0) ? `-${dec(-c)}` : dec(c));
const sn = (s: string, defecto: boolean): boolean | null => { const t = s.toUpperCase(); if (!t) return defecto; if (["S", "SI", "SÍ", "1", "TRUE"].includes(t)) return true; if (["N", "NO", "0", "FALSE"].includes(t)) return false; return null; };
const rech = (clave: string, filas: string, motivo: string, datos: Record<string, unknown> = {}): Reg => ({ clave: clave || `fila ${filas}`, filas, estado: "RECHAZADO", motivo, datos });
const tablaExiste = async <T>(fn: () => Promise<T>, vacio: T): Promise<T> => { try { return await fn(); } catch (e) { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return vacio; throw e; } };

async function preparados(c: PoolConnection, e: number, a: number, clase: string) {
  const [r] = await c.query<RowDataPacket[]>("SELECT clave, datos FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase=?", [e, a, clase]);
  return new Map(r.map(x => [String(x.clave), typeof x.datos === "string" ? JSON.parse(x.datos) : x.datos as Record<string, unknown>]));
}
const cuentasDestino = async (c: PoolConnection, e: number, a: number) => {
  const [r] = await c.query<RowDataPacket[]>("SELECT c.id, c.codigo, c.nivel, c.activa, COALESCE(j.imputable, 1) imputable, (j.cuenta_id IS NOT NULL) con_jer FROM cont_cuentas c LEFT JOIN cont_cuentas_jerarquia_lab j ON j.empresa_id=c.empresa_id AND j.entidad_id=c.entidad_id AND j.cuenta_id=c.id WHERE c.empresa_id=? AND c.entidad_id=?", [e, a]);
  return new Map(r.map(x => [String(x.codigo).toUpperCase(), { id: Number(x.id), nivel: Number(x.nivel), imputable: Number(x.imputable) === 1, activa: Number(x.activa) === 1, conJerarquia: Number(x.con_jer) === 1 }]));
};

// ── Jerarquías (cuentas y centros de costo) ──
const MAX_NIVEL = { cuentas: 8, centros: 6 };
async function evaluarJerarquia(x: Ctx, filas: Fila[], clase: "cuentas" | "centros"): Promise<Reg[]> {
  const { c, e, a, o, g } = x, regs = new Map<number, Reg>();
  const tabla = clase === "cuentas" ? "cont_cuentas" : "cont_centros_costo";
  const [ex] = await c.query<RowDataPacket[]>(`SELECT codigo, nivel FROM ${tabla} WHERE empresa_id=? AND entidad_id=?`, [e, a]);
  const dest = new Map(ex.map(r => [String(r.codigo).toUpperCase(), Number(r.nivel)]));
  /** Solo las cuentas del destino con jerarquía conocida; las demás (anteriores a la migración neutral) no tienen «imputable» definido y no se objetan. */
  const imputDest = clase === "cuentas" ? new Map([...(await cuentasDestino(c, e, a))].filter(([, v]) => v.conJerarquia).map(([k, v]) => [k, v.imputable])) : new Map<string, boolean>();
  interface Nodo { fila: Fila; codigo: string; nombre: string; tipo: string; padre: string; imputable: boolean; activo: boolean }
  const nodos = new Map<string, Nodo>();
  for (const fila of filas) {
    const { f, n } = fila, codigo = cod(g(f, "codigo")), nombre = g(f, "nombre"), bruto = g(f, "tipo"), tipo = o.mapaTipos?.[bruto] ?? bruto, padre = cod(g(f, "codigo_padre"));
    const r = (m: string) => regs.set(n, rech(codigo, String(n), m, { fila: f }));
    if (!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(codigo)) { r("Código inválido."); continue; }
    if (!nombre || nombre.length > 200) { r("Nombre inválido."); continue; }
    if (clase === "cuentas" && !(TIPOS_CUENTA as readonly string[]).includes(tipo)) { r(`Tipo «${bruto}» sin equivalencia definida.`); continue; }
    const imp = clase === "cuentas" ? sn(g(f, "imputable"), true) : true, act = clase === "centros" ? sn(g(f, "activo"), true) : true;
    if (imp == null) { r("Valor de «imputable» inválido (S/N)."); continue; }
    if (act == null) { r("Valor de «activo» inválido (S/N)."); continue; }
    if (nodos.has(codigo)) { r("Código repetido dentro del archivo."); continue; }
    nodos.set(codigo, { fila, codigo, nombre, tipo, padre, imputable: imp, activo: act });
  }
  const memo = new Map<string, { ok: true; nivel: number } | { ok: false; motivo: string }>(), visita = new Set<string>();
  const resolver = (k: string): { ok: true; nivel: number } | { ok: false; motivo: string } => {
    const m = memo.get(k); if (m) return m;
    const nd = nodos.get(k)!, fin = (r: { ok: true; nivel: number } | { ok: false; motivo: string }) => { memo.set(k, r); return r; };
    if (!nd.padre) return fin({ ok: true, nivel: 1 });
    if (nd.padre === k) return fin({ ok: false, motivo: "La cuenta no puede ser su propio padre." });
    if (visita.has(k)) return { ok: false, motivo: "Ciclo en la jerarquía." };
    visita.add(k);
    let res: { ok: true; nivel: number } | { ok: false; motivo: string };
    const pn = nodos.get(nd.padre);
    if (dest.has(nd.padre)) {
      // el padre ya existe en el destino: manda lo que el destino diga (aunque el archivo lo repita)
      res = { ok: true, nivel: (dest.get(nd.padre) as number) + 1 };
      if (imputDest.get(nd.padre) === true) res = { ok: false, motivo: "La cuenta padre del destino es imputable." };
    } else if (pn) {
      const rp = resolver(nd.padre);
      res = !rp.ok ? { ok: false, motivo: rp.motivo === "Ciclo en la jerarquía." ? rp.motivo : "La cuenta padre fue rechazada." } : { ok: true, nivel: rp.nivel + 1 };
      if (res.ok && clase === "cuentas" && pn.imputable) res = { ok: false, motivo: "La cuenta padre es imputable: debe ser agrupadora (imputable=N)." };
    } else res = { ok: false, motivo: "La cuenta padre no existe." };
    visita.delete(k);
    if (res.ok && res.nivel > MAX_NIVEL[clase]) res = { ok: false, motivo: `Excede el nivel máximo (${MAX_NIVEL[clase]}).` };
    return fin(res);
  };
  for (const [k, nd] of nodos) {
    const r = resolver(k), n = nd.fila.n;
    if (!r.ok) { regs.set(n, rech(k, String(n), r.motivo, { fila: nd.fila.f })); continue; }
    const existe = dest.has(k);
    regs.set(n, { clave: k, filas: String(n), estado: existe ? "DUPLICADO" : "ACEPTADO", motivo: existe ? "Ya existe en la entidad." : null,
      datos: { codigo: k, nombre: nd.nombre, tipo: nd.tipo, padre: nd.padre, imputable: nd.imputable, activo: nd.activo, nivel: r.nivel } });
  }
  return [...regs.entries()].sort((p, q) => p[0] - q[0]).map(([, v]) => v);
}
const ordenNivel = (reg: RowDataPacket[]) => reg.map(r => ({ r, d: typeof r.datos === "string" ? JSON.parse(r.datos) : r.datos })).sort((p, q) => p.d.nivel - q.d.nivel || Number(p.r.id) - Number(q.r.id));

const MCuentas: Manejador = {
  evaluar: (x, filas) => evaluarJerarquia(x, filas, "cuentas"),
  async escribir(x, loteId, reg) {
    const { c, e, a } = x;
    const [ya] = await c.query<RowDataPacket[]>("SELECT codigo FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo IN (?) FOR UPDATE", [e, a, reg.map(r => String(r.clave_origen))]);
    if (ya.length) throw new ErrorMigracion("Cambió el destino desde la previsualización (cuentas ya existentes).", "LOTE_DESACTUALIZADO");
    const ids = new Map<string, number>();
    const [pad] = await c.query<RowDataPacket[]>("SELECT id, codigo FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? FOR UPDATE", [e, a]);
    for (const p of pad) ids.set(String(p.codigo).toUpperCase(), Number(p.id));
    for (const { r, d } of ordenNivel(reg)) {
      if (d.padre && !ids.has(d.padre)) throw new ErrorMigracion("Cambió el destino desde la previsualización (padre inexistente).", "LOTE_DESACTUALIZADO");
      const [i] = await c.query<ResultSetHeader>("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo, nivel) VALUES (?,?,?,?,?,?)", [e, a, d.codigo, d.nombre, d.tipo, d.nivel]);
      ids.set(d.codigo, Number(i.insertId));
      await c.query("INSERT INTO cont_cuentas_jerarquia_lab (empresa_id, entidad_id, cuenta_id, padre_id, imputable, lote_id) VALUES (?,?,?,?,?,?)", [e, a, i.insertId, d.padre ? ids.get(d.padre) : null, d.imputable ? 1 : 0, loteId]);
      await c.query("UPDATE cont_mig_registros SET destino_tipo='CUENTA', destino_id=? WHERE id=?", [i.insertId, r.id]);
    }
  },
  async sumas(c, e, a, ids) {
    if (!ids.length) return { registros: 0, monto: CERO, debe: CERO, haber: CERO };
    const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_cuentas c JOIN cont_cuentas_jerarquia_lab j ON j.empresa_id=c.empresa_id AND j.entidad_id=c.entidad_id AND j.cuenta_id=c.id WHERE c.empresa_id=? AND c.entidad_id=? AND c.id IN (?)", [e, a, ids]);
    return { registros: Number(r[0].n), monto: CERO, debe: CERO, haber: CERO };
  },
  async revertir(c, e, a, loteId, ids) {
    if (!ids.length) return;
    const [uso] = await c.query<RowDataPacket[]>("SELECT DISTINCT cuenta_id FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND cuenta_id IN (?) FOR UPDATE", [e, a, ids]);
    if (uso.length) throw new ErrorMigracion(`${uso.length} cuenta(s) ya tienen movimientos: revierte primero las partidas que las usan.`, "REVERSION_BLOQUEADA");
    const [hij] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_cuentas_jerarquia_lab WHERE empresa_id=? AND entidad_id=? AND padre_id IN (?) AND (lote_id IS NULL OR lote_id<>?)", [e, a, ids, loteId]);
    if (Number(hij[0].n)) throw new ErrorMigracion("Otras cuentas (de otro lote) dependen de estas como agrupadoras: revierte primero ese lote.", "REVERSION_BLOQUEADA");
    await c.query("UPDATE cont_cuentas_jerarquia_lab SET padre_id=NULL WHERE empresa_id=? AND entidad_id=? AND cuenta_id IN (?)", [e, a, ids]);
    await c.query("DELETE FROM cont_cuentas_jerarquia_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_id IN (?)", [e, a, ids]);
    try { await c.query("DELETE FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [e, a, ids]); }
    catch (er) { if ((er as { errno?: number }).errno === 1451) throw new ErrorMigracion("Las cuentas están referenciadas por otros registros (roles, bancos…): no se revierte.", "REVERSION_BLOQUEADA"); throw er; }
  },
};
const MCentros: Manejador = {
  evaluar: (x, filas) => evaluarJerarquia(x, filas, "centros"),
  async escribir(x, _loteId, reg) {
    const { c, e, a, usuarioId } = x;
    const [ya] = await c.query<RowDataPacket[]>("SELECT codigo FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND codigo IN (?) FOR UPDATE", [e, a, reg.map(r => String(r.clave_origen))]);
    if (ya.length) throw new ErrorMigracion("Cambió el destino desde la previsualización (centros ya existentes).", "LOTE_DESACTUALIZADO");
    const [pad] = await c.query<RowDataPacket[]>("SELECT id, codigo FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? FOR UPDATE", [e, a]);
    const ids = new Map(pad.map(p => [String(p.codigo).toUpperCase(), Number(p.id)]));
    for (const { r, d } of ordenNivel(reg)) {
      if (d.padre && !ids.has(d.padre)) throw new ErrorMigracion("Cambió el destino desde la previsualización (padre inexistente).", "LOTE_DESACTUALIZADO");
      const [i] = await c.query<ResultSetHeader>("INSERT INTO cont_centros_costo (empresa_id, entidad_id, codigo, nombre, padre_id, nivel, activo, creado_por) VALUES (?,?,?,?,?,?,?,?)", [e, a, d.codigo, d.nombre, d.padre ? ids.get(d.padre) : null, d.nivel, d.activo ? 1 : 0, usuarioId]);
      ids.set(d.codigo, Number(i.insertId));
      await c.query("UPDATE cont_mig_registros SET destino_tipo='CENTRO', destino_id=? WHERE id=?", [i.insertId, r.id]);
    }
  },
  async sumas(c, e, a, ids) {
    if (!ids.length) return { registros: 0, monto: CERO, debe: CERO, haber: CERO };
    const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [e, a, ids]);
    return { registros: Number(r[0].n), monto: CERO, debe: CERO, haber: CERO };
  },
  async revertir(c, e, a, _l, ids) {
    if (!ids.length) return;
    const [hij] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND padre_id IN (?) AND id NOT IN (?)", [e, a, ids, ids]);
    if (Number(hij[0].n)) throw new ErrorMigracion("Otros centros (de otro lote) dependen de estos como padre: revierte primero ese lote.", "REVERSION_BLOQUEADA");
    await c.query("UPDATE cont_centros_costo SET padre_id=NULL WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [e, a, ids]);
    try { await c.query("DELETE FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [e, a, ids]); }
    catch (er) { if ((er as { errno?: number }).errno === 1451) throw new ErrorMigracion("Los centros están en uso (asignaciones/distribuciones): no se revierte.", "REVERSION_BLOQUEADA"); throw er; }
  },
};

// ── Registros PREPARADOS ──
type Clase = "CLIENTE" | "PROVEEDOR" | "PERIODO" | "SALDO_BANCARIO" | "CHEQUE_PENDIENTE" | "DOC_CXP" | "CXC_ABIERTO";
/** Dependencias entre clases preparadas (para validar referencias cruzadas y bloquear reversiones que dejarían huérfanos). */
const DEPENDIENTES: Record<string, { clase: Clase; campo: string; conClave?: (k: string) => string }[]> = {
  PROVEEDOR: [{ clase: "DOC_CXP", campo: "proveedor" }],
  CLIENTE: [{ clase: "CXC_ABIERTO", campo: "cliente" }],
  SALDO_BANCARIO: [{ clase: "CHEQUE_PENDIENTE", campo: "cuenta" }],
};
function preparado(clase: Clase, tipoDestino: string, evalFn: (x: Ctx, filas: Fila[], reg: (f: Fila, clave: string, datos: Record<string, unknown>, monto?: string, yaEnDestino?: string) => void, rechazar: (f: Fila, clave: string, m: string) => void) => Promise<void>, refs?: (x: Ctx, d: Record<string, unknown>) => Promise<string | null>): Manejador {
  return {
    async evaluar(x, filas) {
      const salida = new Map<number, Reg>(), existentes = await preparados(x.c, x.e, x.a, clase), vistos = new Set<string>();
      const reg = (f: Fila, clave: string, datos: Record<string, unknown>, monto = CERO, yaEnDestino?: string) => {
        if (vistos.has(clave)) { salida.set(f.n, rech(clave, String(f.n), "Registro repetido dentro del archivo.", { fila: f.f })); return; }
        vistos.add(clave);
        const dup = existentes.has(clave) || Boolean(yaEnDestino);
        salida.set(f.n, { clave, filas: String(f.n), estado: dup ? "DUPLICADO" : "ACEPTADO", motivo: dup ? (yaEnDestino ?? "Ya está preparado en la entidad.") : null, datos: { ...datos, monto } });
      };
      await evalFn(x, filas, reg, (f, clave, m) => { salida.set(f.n, rech(clave, String(f.n), m, { fila: f.f })); });
      return [...salida.entries()].sort((p, q) => p[0] - q[0]).map(([, v]) => v);
    },
    async escribir(x, loteId, rows) {
      const { c, e, a } = x;
      for (const r of rows) {
        const d = typeof r.datos === "string" ? JSON.parse(r.datos) : r.datos;
        if (refs) { const m = await refs(x, d); if (m) throw new ErrorMigracion(`Cambió el destino desde la previsualización (${m}).`, "LOTE_DESACTUALIZADO"); }
        try {
          const [i] = await c.query<ResultSetHeader>("INSERT INTO cont_mig_preparados_lab (empresa_id, entidad_id, lote_id, clase, clave, datos, monto) VALUES (?,?,?,?,?,?,?)", [e, a, loteId, clase, String(r.clave_origen), JSON.stringify(d), d.monto ?? CERO]);
          await c.query("UPDATE cont_mig_registros SET destino_tipo=?, destino_id=? WHERE id=?", [tipoDestino, i.insertId, r.id]);
        } catch (er) { if ((er as { errno?: number }).errno === 1062) throw new ErrorMigracion("Cambió el destino desde la previsualización (registro ya preparado).", "LOTE_DESACTUALIZADO"); throw er; }
      }
    },
    async sumas(c, e, a, ids) {
      if (!ids.length) return { registros: 0, monto: CERO, debe: CERO, haber: CERO };
      const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n, COALESCE(SUM(monto),0) m FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase=? AND id IN (?)", [e, a, clase, ids]);
      return { registros: Number(r[0].n), monto: decSigned(centSigned(String(r[0].m).replace(/(\.\d{2})\d*$/, "$1"))), debe: CERO, haber: CERO };
    },
    async revertir(c, e, a, _l, ids) {
      if (!ids.length) return;
      const [pr] = await c.query<RowDataPacket[]>("SELECT clave, promovido FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase=? AND id IN (?) FOR UPDATE", [e, a, clase, ids]);
      if (pr.some(p => Number(p.promovido) === 1)) throw new ErrorMigracion("Hay registros ya promovidos a su módulo: no se revierte el lote.", "REVERSION_BLOQUEADA");
      for (const dep of DEPENDIENTES[clase] ?? []) {
        const [h] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase=? AND JSON_UNQUOTE(JSON_EXTRACT(datos, '$.${dep.campo}')) IN (?)`, [e, a, dep.clase, pr.map(p => String(p.clave).split("|")[0])]);
        if (Number(h[0].n)) throw new ErrorMigracion(`Hay ${dep.clase === "DOC_CXP" ? "documentos de CxP" : dep.clase === "CXC_ABIERTO" ? "documentos abiertos de CxC" : "cheques pendientes"} preparados que dependen de estos registros: revierte primero ese lote.`, "REVERSION_BLOQUEADA");
      }
      await c.query("DELETE FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase=? AND id IN (?)", [e, a, clase, ids]);
    },
  };
}
const terceros = (clase: "CLIENTE" | "PROVEEDOR") => preparado(clase, clase, async (x, filas, reg, rechazar) => {
  const ex = await preparados(x.c, x.e, x.a, clase), nitDe = new Map<string, string>();
  for (const [k, d] of ex) if (d.nit) nitDe.set(String(d.nit), k);
  const nitFile = new Map<string, string>();
  for (const fila of filas) {
    const { f } = fila, codigo = cod(x.g(f, "codigo")), nombre = x.g(f, "nombre"), nit = cod(x.g(f, "nit")).replace(/[\s-]/g, ""), estado = cod(x.g(f, "estado")) || "ACTIVO";
    if (!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(codigo)) { rechazar(fila, codigo, "Código inválido."); continue; }
    if (!nombre || nombre.length > 200) { rechazar(fila, codigo, "Nombre inválido."); continue; }
    if (nit && !/^[A-Z0-9]{1,20}$/.test(nit)) { rechazar(fila, codigo, "NIT inválido."); continue; }
    if (!["ACTIVO", "INACTIVO"].includes(estado)) { rechazar(fila, codigo, "Estado inválido (ACTIVO/INACTIVO)."); continue; }
    if (nit && nit !== "CF") {
      const otro = nitFile.get(nit) ?? nitDe.get(nit);
      if (otro && otro !== codigo) { rechazar(fila, codigo, `NIT repetido con el ${clase === "CLIENTE" ? "cliente" : "proveedor"} «${otro}» (posible duplicado).`); continue; }
      nitFile.set(nit, codigo);
    }
    reg(fila, codigo, { codigo, nombre, nit, estado });
  }
});
const rangos = (r: [string, string][], i: string, f: string) => r.some(([a, b]) => i <= b && a <= f);
const MPeriodos = preparado("PERIODO", "PERIODO", async (x, filas, reg, rechazar) => {
  const prep = [...(await preparados(x.c, x.e, x.a, "PERIODO")).keys()].map(k => k.split("|") as [string, string]);
  const reales = await tablaExiste(async () => (await x.c.query<RowDataPacket[]>("SELECT DATE_FORMAT(fecha_inicio,'%Y-%m-%d') i, DATE_FORMAT(fecha_fin,'%Y-%m-%d') f FROM cont_periodos WHERE empresa_id=? AND entidad_id=?", [x.e, x.a]))[0].map(r => [String(r.i), String(r.f)] as [string, string]), [] as [string, string][]);
  const propios: [string, string][] = [];
  for (const fila of filas) {
    const { f } = fila, i = x.g(f, "fecha_inicio"), fin = x.g(f, "fecha_fin"), est = cod(x.g(f, "estado")) || "ABIERTO", clave = `${i}|${fin}`;
    if (!fechaOk(i) || !fechaOk(fin)) { rechazar(fila, clave, "Fecha inválida (use AAAA-MM-DD)."); continue; }
    if (i > fin) { rechazar(fila, clave, "La fecha inicial es posterior a la final."); continue; }
    if (est !== "ABIERTO") { rechazar(fila, clave, "Solo se preparan períodos ABIERTOS: el estado histórico de cierre exige evidencia y lo opera el escritor de períodos."); continue; }
    if (reales.some(([a, b]) => a === i && b === fin)) { reg(fila, clave, { fecha_inicio: i, fecha_fin: fin, estado: est }, CERO, "El período ya existe en la entidad."); continue; }
    if (prep.some(([a, b]) => a === i && b === fin)) { reg(fila, clave, { fecha_inicio: i, fecha_fin: fin, estado: est }); continue; }
    if (rangos(propios, i, fin) || rangos(prep, i, fin) || rangos(reales, i, fin)) { rechazar(fila, clave, "El período se traslapa con otro."); continue; }
    propios.push([i, fin]); reg(fila, clave, { fecha_inicio: i, fecha_fin: fin, estado: est });
  }
});
const MSaldosBancarios = preparado("SALDO_BANCARIO", "SALDO_BANCARIO", async (x, filas, reg, rechazar) => {
  const cuentas = await cuentasDestino(x.c, x.e, x.a);
  for (const fila of filas) {
    const { f } = fila, cuenta = cod(x.g(f, "cuenta")), fecha = x.g(f, "fecha_corte"), saldo = normalizarImporte(x.g(f, "saldo"), { negativo: true }), moneda = cod(x.g(f, "moneda")) || "GTQ", clave = `${cuenta}|${fecha}`;
    const cu = cuentas.get(cuenta);
    if (!cu) { rechazar(fila, clave, `La cuenta «${cuenta}» no existe en la entidad.`); continue; }
    if (!cu.imputable) { rechazar(fila, clave, "La cuenta es agrupadora: un saldo bancario debe ir a una cuenta imputable."); continue; }
    if (!fechaOk(fecha)) { rechazar(fila, clave, "Fecha de corte inválida (use AAAA-MM-DD)."); continue; }
    if (saldo == null) { rechazar(fila, clave, "Saldo inválido."); continue; }
    if (moneda !== "GTQ") { rechazar(fila, clave, "Moneda distinta de GTQ: requiere la política multimoneda (pendiente)."); continue; }
    reg(fila, clave, { cuenta, fecha_corte: fecha, saldo, moneda }, saldo);
  }
}, async (x, d) => ((await cuentasDestino(x.c, x.e, x.a)).has(String(d.cuenta)) ? null : "la cuenta bancaria ya no existe"));
const MCheques = preparado("CHEQUE_PENDIENTE", "CHEQUE", async (x, filas, reg, rechazar) => {
  const bancos = new Set([...(await preparados(x.c, x.e, x.a, "SALDO_BANCARIO")).keys()].map(k => k.split("|")[0]));
  for (const fila of filas) {
    const { f } = fila, cuenta = cod(x.g(f, "cuenta")), numero = cod(x.g(f, "numero")), fecha = x.g(f, "fecha_emision"), monto = normalizarImporte(x.g(f, "monto")), ben = x.g(f, "beneficiario"), estado = cod(x.g(f, "estado")) || "EMITIDO_NO_COBRADO", clave = `${cuenta}|${numero}`;
    if (!bancos.has(cuenta)) { rechazar(fila, clave, `La cuenta «${cuenta}» no tiene saldo bancario preparado en la entidad.`); continue; }
    if (!/^[A-Z0-9]{1,20}$/.test(numero)) { rechazar(fila, clave, "Número de cheque inválido."); continue; }
    if (!fechaOk(fecha)) { rechazar(fila, clave, "Fecha de emisión inválida (use AAAA-MM-DD)."); continue; }
    if (monto == null || monto === CERO) { rechazar(fila, clave, "Monto inválido (debe ser mayor que cero)."); continue; }
    if (ben.length > 150) { rechazar(fila, clave, "Beneficiario demasiado largo."); continue; }
    if (!["NO_ENTREGADO", "EMITIDO_NO_COBRADO"].includes(estado)) { rechazar(fila, clave, "Estado inválido."); continue; }
    reg(fila, clave, { cuenta, numero, fecha_emision: fecha, beneficiario: ben, estado }, monto);
  }
}, async (x, d) => { const [r] = await x.c.query<RowDataPacket[]>("SELECT 1 FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase='SALDO_BANCARIO' AND clave LIKE ? LIMIT 1", [x.e, x.a, `${String(d.cuenta).replace(/[%_\\]/g, "\\$&")}|%`]); return r.length ? null : "la cuenta ya no tiene saldo bancario preparado"; });
const MCxp = preparado("DOC_CXP", "DOC_CXP", async (x, filas, reg, rechazar) => {
  const provs = await preparados(x.c, x.e, x.a, "PROVEEDOR");
  for (const fila of filas) {
    const { f } = fila, prov = cod(x.g(f, "proveedor")), doc = cod(x.g(f, "documento")), fecha = x.g(f, "fecha"), ven = x.g(f, "vencimiento"), saldo = normalizarImporte(x.g(f, "saldo")), moneda = cod(x.g(f, "moneda")) || "GTQ", clave = `${prov}|${doc}`;
    if (!provs.has(prov)) { rechazar(fila, clave, `El proveedor «${prov}» no está preparado en la entidad.`); continue; }
    if (!/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(doc)) { rechazar(fila, clave, "Número de documento inválido."); continue; }
    if (!fechaOk(fecha)) { rechazar(fila, clave, "Fecha inválida (use AAAA-MM-DD)."); continue; }
    if (ven && (!fechaOk(ven) || ven < fecha)) { rechazar(fila, clave, "Vencimiento inválido o anterior a la fecha."); continue; }
    if (saldo == null || saldo === CERO) { rechazar(fila, clave, "Saldo inválido (debe ser mayor que cero)."); continue; }
    if (moneda !== "GTQ") { rechazar(fila, clave, "Moneda distinta de GTQ: requiere la política multimoneda (pendiente)."); continue; }
    reg(fila, clave, { proveedor: prov, documento: doc, fecha, vencimiento: ven, moneda }, saldo);
  }
}, async (x, d) => ((await preparados(x.c, x.e, x.a, "PROVEEDOR")).has(String(d.proveedor)) ? null : "el proveedor ya no está preparado"));

const MCxc = preparado("CXC_ABIERTO", "CXC_ABIERTO", async (x, filas, reg, rechazar) => {
  const clientes = await preparados(x.c, x.e, x.a, "CLIENTE");
  for (const fila of filas) {
    const { f } = fila, cli = cod(x.g(f, "cliente")), doc = cod(x.g(f, "documento")), fecha = x.g(f, "fecha"), ven = x.g(f, "vencimiento"), saldo = normalizarImporte(x.g(f, "saldo")), moneda = cod(x.g(f, "moneda")) || "GTQ", clave = `${cli}|${doc}`;
    if (!clientes.has(cli)) { rechazar(fila, clave, `El cliente «${cli}» no está preparado en la entidad.`); continue; }
    if (cli.length > 40) { rechazar(fila, clave, "Código de cliente demasiado largo (máx. 40)."); continue; }
    if (!/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(doc)) { rechazar(fila, clave, "Número de documento inválido."); continue; }
    if (!fechaOk(fecha)) { rechazar(fila, clave, "Fecha inválida (use AAAA-MM-DD)."); continue; }
    if (!ven || !fechaOk(ven) || ven < fecha) { rechazar(fila, clave, "Vencimiento obligatorio, válido y no anterior a la fecha (no se inventa un plazo)."); continue; }
    if (saldo == null || saldo === CERO) { rechazar(fila, clave, "Saldo inválido (debe ser mayor que cero, máximo dos decimales)."); continue; }
    if (moneda !== "GTQ") { rechazar(fila, clave, "Moneda distinta de GTQ: requiere la política multimoneda (pendiente)."); continue; }
    reg(fila, clave, { cliente: cli, documento: doc, fecha, vencimiento: ven, moneda, identidad: `CXCA:${clave}` }, saldo);
  }
}, async (x, d) => ((await preparados(x.c, x.e, x.a, "CLIENTE")).has(String(d.cliente)) ? null : "el cliente ya no está preparado"));

// ── Saldos contables iniciales: una partida en Borrador por fecha de corte, con la misma rutina que SINT-PARTIDAS-1 ──
const MSaldosContables: Manejador = {
  async evaluar(x, filas) {
    const regs: Reg[] = [], malas = new Map<string, string>(), buenas: { n: number; fecha: string; cuenta: string; debe: string; haber: string }[] = [];
    for (const { f, n } of filas) {
      const fecha = x.g(f, "fecha_corte"), cuenta = cod(x.g(f, "cuenta")), d = x.g(f, "saldo_deudor") || "0", h = x.g(f, "saldo_acreedor") || "0", nd = normalizarImporte(d), nh = normalizarImporte(h);
      if (!fechaOk(fecha)) { regs.push(rech("", String(n), "Fecha de corte inválida (use AAAA-MM-DD).", { fila: f })); continue; }
      const mal = (m: string) => { if (!malas.has(fecha)) malas.set(fecha, `Fila ${n}: ${m}`); };
      if (!cuenta) mal("falta la cuenta.");
      else if (nd == null || nh == null) mal("importe inválido.");
      else if ((nd !== CERO) === (nh !== CERO)) mal("debe indicar un saldo deudor O acreedor (no ambos ni ninguno).");
      else buenas.push({ n, fecha, cuenta, debe: nd, haber: nh });
    }
    for (const [fecha, m] of malas) regs.push(rech(`SI-${fecha}`, "0", m));
    const lim = buenas.filter(b => !malas.has(b.fecha));
    const sint = lim.map(b => [`SI-${b.fecha}`, b.fecha, b.cuenta, b.debe, b.haber, "Saldo inicial"]);
    const idx = { documento: 0, fecha: 1, cuenta: 2, debe: 3, haber: 4, glosa: 5 };
    const ev = await evaluar(x.c, x.e, x.a, { formato: "SINT-PARTIDAS-1", texto: "", mapeo: {} }, sint, idx);
    const cuentas = await cuentasDestino(x.c, x.e, x.a), porId = new Map([...cuentas].map(([k, v]) => [v.id, { k, ...v }]));
    for (const r of ev) {
      if (r.estado === "ACEPTADO") {
        const agr = (r.datos.lineas as { cuentaId: number }[]).map(l => porId.get(l.cuentaId)).find(v => v && !v.imputable);
        if (agr) { regs.push({ ...r, estado: "RECHAZADO", motivo: `La cuenta «${agr.k}» es agrupadora: un saldo inicial debe ir a una cuenta imputable.` }); continue; }
      }
      if (r.estado !== "RECHAZADO") r.datos.lineas = (r.datos.lineas as { cuentaId: number }[]).map(l => ({ ...l, cuenta: porId.get(l.cuentaId)?.k })); // el código identifica la cuenta de forma estable entre ensayos
      regs.push(r);
    }
    return regs;
  },
  async escribir(x, loteId, reg) {
    const { c, e, a } = x;
    const [ex] = await c.query<RowDataPacket[]>("SELECT numero FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND numero IN (?) FOR UPDATE", [e, a, reg.map(r => `MIG-${r.clave_origen}`)]);
    if (ex.length) throw new ErrorMigracion("Cambió el destino desde la previsualización (saldos ya importados).", "LOTE_DESACTUALIZADO");
    await insertarPartidasTx(c, e, x.usuarioId, x.ambito, loteId, reg, "Saldos iniciales (migración neutral)");
  },
  async sumas(c, e, a, ids) { const s = await sumasDestino(c, e, a, "SINT-PARTIDAS-1", ids); return { registros: s.registros, monto: CERO, debe: s.debe, haber: s.haber }; },
  async revertir(c, e, a, _l, ids) {
    if (!ids.length) return;
    const [as] = await c.query<RowDataPacket[]>("SELECT id, estado FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND id IN (?) FOR UPDATE", [e, a, ids]);
    if (as.some(r => r.estado !== "Borrador")) throw new ErrorMigracion("Hay partidas que ya no están en Borrador: no se revierte el lote.", "REVERSION_BLOQUEADA");
    await c.query("DELETE FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id IN (?)", [e, a, ids]);
    await c.query("DELETE FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [e, a, ids]);
  },
};

const MANEJADORES: Record<FormatoNeutro, Manejador> = {
  "NEUTRO-CUENTAS-1": MCuentas, "NEUTRO-CENTROS-1": MCentros, "NEUTRO-PERIODOS-1": MPeriodos, "NEUTRO-CLIENTES-1": terceros("CLIENTE"), "NEUTRO-PROVEEDORES-1": terceros("PROVEEDOR"),
  "NEUTRO-SALDOS-BANCARIOS-1": MSaldosBancarios, "NEUTRO-SALDOS-CONTABLES-1": MSaldosContables, "NEUTRO-CHEQUES-PENDIENTES-1": MCheques, "NEUTRO-CXP-ABIERTOS-1": MCxp, "NEUTRO-CXC-ABIERTOS-1": MCxc,
};

// ── Mapeo ──
function validarMapeo(o: OpcionesNeutro) {
  if (!esFormatoNeutro(o.formato)) throw new ErrorMigracion("Formato de migración neutral no admitido.", "FORMATO_INVALIDO", 400);
  const def = DEFINICIONES[o.formato], idx: Record<string, number> = {}, cols = o.tabla.columnas.map(x => x.toLowerCase());
  for (const k of Object.keys(o.mapeo ?? {})) if (!def.campos.some(x => x.nombre === k)) throw new ErrorMigracion(`Campo destino desconocido «${k}».`, "MAPEO_INVALIDO", 400);
  for (const campo of def.campos) {
    const col = (o.mapeo?.[campo.nombre] ?? campo.nombre).toLowerCase(), i = cols.indexOf(col);
    if (i < 0) { if (campo.obligatorio) throw new ErrorMigracion(o.mapeo?.[campo.nombre] ? `La columna «${o.mapeo[campo.nombre]}» no existe en la fuente.` : `Falta la columna obligatoria «${campo.nombre}».`, o.mapeo?.[campo.nombre] ? "COLUMNA_INEXISTENTE" : "MAPEO_INCOMPLETO", 400); continue; }
    idx[campo.nombre] = i;
  }
  for (const v of Object.values(o.mapaTipos ?? {})) if (!(TIPOS_CUENTA as readonly string[]).includes(v)) throw new ErrorMigracion(`Tipo de cuenta destino no admitido «${v}».`, "MAPEO_INVALIDO", 400);
  return idx;
}
const ctxDe = (c: PoolConnection, e: number, usuarioId: number, ambito: AmbitoContable, o: OpcionesNeutro, idx: Record<string, number>): Ctx =>
  ({ c, e, a: ambito.entidadId, usuarioId, ambito, o, g: (f, campo) => (idx[campo] == null ? "" : (f[idx[campo]] ?? "").trim()) });

/** Paso 1–3: valida y previsualiza (no escribe en el destino). Misma fuente+mapeo ⇒ mismo lote (idempotente). */
export async function previsualizarNeutro(empresaId: number, usuarioId: number, ambito: AmbitoContable, o: OpcionesNeutro) {
  const idx = validarMapeo(o), h = huella(o.tabla.huella, JSON.stringify({ f: o.formato, m: o.mapeo ?? {}, t: o.mapaTipos ?? {} }));
  return escritor(empresaId, ambito, async c => {
    const [ya] = await c.query<RowDataPacket[]>("SELECT id FROM cont_mig_lotes WHERE empresa_id=? AND entidad_id=? AND formato=? AND huella=? AND estado<>'REVERTIDO' ORDER BY id LIMIT 1 FOR UPDATE", [empresaId, ambito.entidadId, o.formato, h]);
    if (ya.length) return { ...(await resumenLote(c, empresaId, ambito.entidadId, Number(ya[0].id))), repetido: true };
    const irregulares = new Set(o.tabla.anchosIrregulares), regs: Reg[] = [], filas: Fila[] = [];
    o.tabla.filas.forEach((f, i) => { const n = i + 2; if (irregulares.has(n)) regs.push(rech("", String(n), "Fila de ancho distinto del encabezado.", { fila: f })); else filas.push({ f, n }); });
    regs.push(...(await MANEJADORES[o.formato].evaluar(ctxDe(c, empresaId, usuarioId, ambito, o, idx), filas)));
    const cuenta = (s: Reg["estado"]) => regs.filter(r => r.estado === s).length;
    const [l] = await c.query<ResultSetHeader>("INSERT INTO cont_mig_lotes (empresa_id, entidad_id, formato, huella, nombre_origen, total_filas, aceptados, rechazados, duplicados, resumen_origen, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, o.formato, h, o.nombreOrigen?.slice(0, 200) ?? null, o.tabla.filas.length, cuenta("ACEPTADO"), cuenta("RECHAZADO"), cuenta("DUPLICADO"), JSON.stringify({ columnas: o.tabla.columnas, filas: o.tabla.filas.length, huellaFuente: o.tabla.huella, anchosIrregulares: o.tabla.anchosIrregulares }), usuarioId]);
    for (let i = 0; i < regs.length; i += 500) await c.query("INSERT INTO cont_mig_registros (lote_id, empresa_id, entidad_id, clave_origen, filas, estado, motivo, datos) VALUES ?", [regs.slice(i, i + 500).map(r => [l.insertId, empresaId, ambito.entidadId, r.clave.slice(0, 120), r.filas, r.estado, r.motivo?.slice(0, 300) ?? null, JSON.stringify(r.datos)])]);
    return { ...(await resumenLote(c, empresaId, ambito.entidadId, Number(l.insertId))), repetido: false };
  });
}
async function loteNeutro(c: PoolConnection, e: number, a: number, id: number, bloquear = false) {
  const l = await lote(c, e, a, id, bloquear);
  if (!esFormatoNeutro(String(l.formato))) throw new ErrorMigracion("Este lote no es de un formato neutral.", "LOTE_NO_NEUTRAL", 409);
  return Object.assign(l, { fmt: String(l.formato) as FormatoNeutro });
}
const num = (d: unknown) => (d == null ? CERO : String(d));
async function conciliacion(c: PoolConnection, e: number, a: number, id: number) {
  const l = await loteNeutro(c, e, a, id);
  const [ok] = await c.query<RowDataPacket[]>("SELECT destino_id, datos FROM cont_mig_registros WHERE lote_id=? AND estado='ACEPTADO'", [id]);
  const ds = ok.map(r => (typeof r.datos === "string" ? JSON.parse(r.datos) : r.datos) as Record<string, unknown>);
  const suma = (k: string) => decSigned(ds.reduce((s, d) => s + centSigned(num(d[k])), BigInt(0)));
  const esperado: Sumas = { registros: ok.length, monto: suma("monto"), debe: suma("debe"), haber: suma("haber") };
  if (String(l.estado) !== "IMPORTADO") return { estado: String(l.estado), esperado, enDestino: null as Sumas | null, conciliado: false, rechazadosOmitidos: 0 };
  const real = await MANEJADORES[l.fmt].sumas(c, e, a, ok.map(r => Number(r.destino_id)).filter(Boolean));
  const [rej] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_mig_registros WHERE lote_id=? AND estado<>'ACEPTADO'", [id]);
  return { estado: "IMPORTADO", esperado, enDestino: real as Sumas | null, rechazadosOmitidos: Number(rej[0].n), conciliado: real.registros === esperado.registros && real.monto === esperado.monto && real.debe === esperado.debe && real.haber === esperado.haber };
}
export const conciliarNeutro = (empresaId: number, ambito: AmbitoContable, loteId: number) => lector(empresaId, ambito, c => conciliacion(c, empresaId, ambito.entidadId, loteId));

/** Paso 4: importación transaccional (todo o nada), conciliada. Repetir sobre un lote importado no escribe nada. */
export async function importarNeutro(empresaId: number, usuarioId: number, ambito: AmbitoContable, loteId: number) {
  return escritor(empresaId, ambito, async c => {
    const l = await loteNeutro(c, empresaId, ambito.entidadId, loteId, true);
    if (String(l.estado) === "IMPORTADO") return { loteId, repetido: true, conciliacion: await conciliacion(c, empresaId, ambito.entidadId, loteId) };
    if (String(l.estado) === "REVERTIDO") throw new ErrorMigracion("El lote fue revertido; previsualiza de nuevo la fuente.", "LOTE_REVERTIDO");
    const [reg] = await c.query<RowDataPacket[]>("SELECT id, clave_origen, datos FROM cont_mig_registros WHERE lote_id=? AND estado='ACEPTADO' ORDER BY id FOR UPDATE", [loteId]);
    try { await MANEJADORES[l.fmt].escribir(ctxDe(c, empresaId, usuarioId, ambito, { formato: l.fmt, tabla: { columnas: [], filas: [], huella: "", anchosIrregulares: [] } }, {}), loteId, reg); }
    catch (er) {
      if (er instanceof ErrorMigracion) throw er;
      if ((er as { sqlState?: string }).sqlState === "45000") throw new ErrorMigracion("La importación choca con un período cerrado u otra guarda contable; no se importó nada.", "GUARDA_CONTABLE");
      throw er;
    }
    await c.query("UPDATE cont_mig_lotes SET estado='IMPORTADO', importado_en=NOW() WHERE id=?", [loteId]);
    const conc = await conciliacion(c, empresaId, ambito.entidadId, loteId);
    await c.query("UPDATE cont_mig_lotes SET conciliacion=? WHERE id=?", [JSON.stringify(conc), loteId]);
    if (!conc.conciliado) throw new ErrorMigracion("La conciliación no cuadra; se deshizo la importación.", "CONCILIACION_FALLIDA");
    await c.query("UPDATE cont_mig_lotes SET importado_por=? WHERE id=?", [usuarioId, loteId]);
    return { loteId, repetido: false, conciliacion: conc };
  }, "aprobacion");
}
/** Reversión CONTROLADA: bloquea si hay dependientes, movimientos, partidas contabilizadas o registros promovidos. Todo o nada; el historial del lote se conserva. */
export async function revertirNeutro(empresaId: number, usuarioId: number, ambito: AmbitoContable, loteId: number) {
  return escritor(empresaId, ambito, async c => {
    const l = await loteNeutro(c, empresaId, ambito.entidadId, loteId, true);
    if (String(l.estado) === "REVERTIDO") return { loteId, repetido: true, eliminados: 0 };
    if (String(l.estado) !== "IMPORTADO") throw new ErrorMigracion("Solo se revierten lotes importados.", "LOTE_NO_IMPORTADO");
    const [reg] = await c.query<RowDataPacket[]>("SELECT destino_id FROM cont_mig_registros WHERE lote_id=? AND estado='ACEPTADO' AND destino_id IS NOT NULL FOR UPDATE", [loteId]);
    const ids = reg.map(r => Number(r.destino_id));
    await MANEJADORES[l.fmt].revertir(c, empresaId, ambito.entidadId, loteId, ids);
    await c.query("UPDATE cont_mig_lotes SET estado='REVERTIDO', revertido_en=NOW(), revertido_por=? WHERE id=?", [usuarioId, loteId]);
    return { loteId, repetido: false, eliminados: ids.length };
  }, "aprobacion");
}

// ── Manifiesto ──
/** Serialización canónica sin ids sustitutos (`cuentaId`): la huella debe depender del contenido, no de la base. */
const estable = (v: unknown): string => (v && typeof v === "object" && !Array.isArray(v) ? `{${Object.keys(v as object).filter(k => k !== "cuentaId").sort().map(k => `${JSON.stringify(k)}:${estable((v as Record<string, unknown>)[k])}`).join(",")}}` : Array.isArray(v) ? `[${v.map(estable).join(",")}]` : JSON.stringify(v));
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/**
 * Manifiesto del lote: qué se leyó, qué se aceptó/rechazó/duplicó, totales de control y conciliación, y quién/cuándo. `huellaContenido` depende SOLO de la fuente y del resultado
 * de la validación (no de ids ni de fechas), de modo que dos ensayos con la misma fuente producen la misma huella.
 */
export const manifiestoNeutro = (empresaId: number, ambito: AmbitoContable, loteId: number) => lector(empresaId, ambito, async c => {
  const l = await loteNeutro(c, empresaId, ambito.entidadId, loteId), def = DEFINICIONES[l.fmt];
  const [t] = await c.query<RowDataPacket[]>("SELECT nombre_origen, resumen_origen, creado_por, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado, importado_por, DATE_FORMAT(importado_en,'%Y-%m-%d %H:%i:%s') importado, revertido_por, DATE_FORMAT(revertido_en,'%Y-%m-%d %H:%i:%s') revertido FROM cont_mig_lotes WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, loteId]);
  const [rg] = await c.query<RowDataPacket[]>("SELECT clave_origen, estado, motivo, datos FROM cont_mig_registros WHERE lote_id=? ORDER BY clave_origen, filas", [loteId]);
  const origen = typeof t[0].resumen_origen === "string" ? JSON.parse(t[0].resumen_origen) : t[0].resumen_origen;
  const registros = rg.map(r => ({ clave: String(r.clave_origen), estado: String(r.estado), motivo: r.motivo == null ? null : String(r.motivo), huella: sha(estable(typeof r.datos === "string" ? JSON.parse(r.datos) : r.datos)).slice(0, 16) }));
  const conc = await conciliacion(c, empresaId, ambito.entidadId, loteId);
  const huellaContenido = sha(estable({ formato: l.fmt, plantilla: 1, fuente: origen.huellaFuente, registros }));
  return {
    version: "MANIFIESTO-NEUTRO-1", provisional: true, formato: l.fmt, titulo: def.titulo, destino: def.destino, loteId, empresaId, entidadId: ambito.entidadId, estado: String(l.estado),
    fuente: { nombre: t[0].nombre_origen == null ? null : String(t[0].nombre_origen), columnas: origen.columnas as string[], filas: Number(origen.filas), huella: String(origen.huellaFuente) },
    conteos: { total: Number(l.total_filas), aceptados: Number(l.aceptados), rechazados: Number(l.rechazados), duplicados: Number(l.duplicados) },
    control: { esperado: conc.esperado, enDestino: conc.enDestino, conciliado: conc.conciliado },
    trazabilidad: { creadoPor: Number(t[0].creado_por), creadoEn: String(t[0].creado), importadoPor: t[0].importado_por == null ? null : Number(t[0].importado_por), importadoEn: t[0].importado == null ? null : String(t[0].importado), revertidoPor: t[0].revertido_por == null ? null : Number(t[0].revertido_por), revertidoEn: t[0].revertido == null ? null : String(t[0].revertido) },
    registros, huellaContenido,
  };
});
/** Plantilla de carga (encabezado + fila de ejemplo sintética) en CSV o Excel. */
export async function plantillaNeutra(formato: FormatoNeutro, tipo: "csv" | "xlsx"): Promise<string | Uint8Array> {
  return tipo === "csv" ? plantillaCsv(columnasPlantilla(formato), ejemploPlantilla(formato)) : plantillaXlsx(formato, columnasPlantilla(formato), ejemploPlantilla(formato));
}
