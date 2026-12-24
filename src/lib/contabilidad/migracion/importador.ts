import { AsyncLocalStorage } from "node:async_hooks";
/**
 * Importador de LABORATORIO sobre formatos SINTÉTICOS (MIL-ACEL-08 §8): inventario de fuente → mapeo de campos → previsualización con validación, detección de duplicados y
 * rechazos → importación idempotente → conciliación → reversión controlada. NO conoce formatos reales de Milenium (están pendientes de recibir y aprobar) y NO se ejecuta contra
 * datos reales. Las partidas se importan en estado Borrador (no se contabilizan). Orden de bloqueos: empresa → entidad → autorización fiscal → lote → cuentas/asientos.
 */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { ErrorCsv, huella, inventariar, parsearCsv, type Inventario } from "./csv";

export class ErrorMigracion extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
export const FORMATOS = ["SINT-CUENTAS-1", "SINT-PARTIDAS-1"] as const;
export type Formato = (typeof FORMATOS)[number];
const CAMPOS: Record<Formato, { obligatorios: string[]; opcionales: string[] }> = {
  "SINT-CUENTAS-1": { obligatorios: ["codigo", "nombre", "tipo"], opcionales: [] },
  "SINT-PARTIDAS-1": { obligatorios: ["documento", "fecha", "cuenta", "debe", "haber"], opcionales: ["glosa"] },
};
/** Tipos de cuenta aceptados por el laboratorio; la lista definitiva depende del catálogo aprobado (decisión pendiente). */
export const TIPOS_CUENTA = ["Activo", "Pasivo", "Patrimonio", "Ingreso", "Gasto", "Costo"] as const;
/** CIERRE-08: conexión de la transacción de un cierre acreditable en curso. Los lectores canónicos la reutilizan (el cierre ya conserva el mutex de empresa/entidad y ya autorizó a la persona), evitando el autobloqueo de abrir otra transacción. */
export const conexionDeCierre = new AsyncLocalStorage<PoolConnection>();
export const lector = <T>(e: number, a: AmbitoContable, fn: (c: PoolConnection) => Promise<T>) => { const propia = conexionDeCierre.getStore(); return propia ? fn(propia) : conTx(async c => {
  const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" });
  if (!r.permitido) throw new ErrorMigracion("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
  return fn(c);
}); };
export const escritor = <T>(e: number, a: AmbitoContable, fn: (c: PoolConnection) => Promise<T>, accion: "gestion" | "aprobacion" = "gestion") => conTx(async c => { await exigirGestionTx(c, e, a, accion); return fn(c); });
/** Campos destino de cada formato sintético (para que la pantalla ofrezca el mapeo). */
export const camposDeFormato = (f: Formato) => CAMPOS[f];
export const cent = (v: string): bigint | null => { const t = v.trim(); if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null; const [e, f = ""] = t.split("."); return BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); };
export const dec = (c: bigint) => `${c / BigInt(100)}.${String(c % BigInt(100)).padStart(2, "0")}`;
const fechaOk = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;

export interface Opciones { formato: Formato; texto: string; delimitador?: string; mapeo: Record<string, string>; mapaTipos?: Record<string, string>; nombreOrigen?: string }
export interface Reg { clave: string; filas: string; estado: "ACEPTADO" | "RECHAZADO" | "DUPLICADO"; motivo: string | null; datos: Record<string, unknown> }

/** Paso 1: inventario de la fuente (sin escribir nada). */
export function inventarioFuente(texto: string, delimitador = ","): Inventario { try { return inventariar(texto, delimitador); } catch (e) { if (e instanceof ErrorCsv) throw new ErrorMigracion(e.message, e.codigo, 400); throw e; } }

function validarMapeo(o: Opciones, inv: Inventario) {
  if (!(FORMATOS as readonly string[]).includes(o.formato)) throw new ErrorMigracion("Formato de migración no admitido (solo formatos sintéticos).", "FORMATO_INVALIDO", 400);
  const def = CAMPOS[o.formato], idx: Record<string, number> = {};
  for (const campo of [...def.obligatorios, ...def.opcionales]) {
    const col = o.mapeo?.[campo];
    if (col == null) { if (def.obligatorios.includes(campo)) throw new ErrorMigracion(`Falta mapear el campo «${campo}».`, "MAPEO_INCOMPLETO", 400); continue; }
    const i = inv.columnas.findIndex(c => c.toLowerCase() === String(col).trim().toLowerCase());
    if (i < 0) throw new ErrorMigracion(`La columna «${col}» no existe en la fuente.`, "COLUMNA_INEXISTENTE", 400);
    idx[campo] = i;
  }
  for (const k of Object.keys(o.mapeo ?? {})) if (!def.obligatorios.includes(k) && !def.opcionales.includes(k)) throw new ErrorMigracion(`Campo destino desconocido «${k}».`, "MAPEO_INVALIDO", 400);
  for (const v of Object.values(o.mapaTipos ?? {})) if (!(TIPOS_CUENTA as readonly string[]).includes(v)) throw new ErrorMigracion(`Tipo de cuenta destino no admitido «${v}».`, "MAPEO_INVALIDO", 400);
  return idx;
}

export async function evaluar(c: PoolConnection, empresaId: number, entidadId: number, o: Opciones, filas: string[][], idx: Record<string, number>): Promise<Reg[]> {
  const g = (f: string[], campo: string) => (idx[campo] == null ? "" : (f[idx[campo]] ?? "").trim());
  const regs: Reg[] = [];
  if (o.formato === "SINT-CUENTAS-1") {
    const [ex] = await c.query<RowDataPacket[]>("SELECT codigo FROM cont_cuentas WHERE empresa_id=? AND entidad_id=?", [empresaId, entidadId]);
    const existentes = new Set(ex.map(r => String(r.codigo).toUpperCase())), vistos = new Set<string>();
    filas.forEach((f, i) => {
      const n = String(i + 2), codigo = g(f, "codigo"), nombre = g(f, "nombre"), bruto = g(f, "tipo"), tipo = o.mapaTipos?.[bruto] ?? bruto;
      const rechazo = (m: string): Reg => ({ clave: codigo || `fila ${n}`, filas: n, estado: "RECHAZADO", motivo: m, datos: { fila: f } });
      if (f.length !== Object.keys(idx).length && f.length < Math.max(...Object.values(idx)) + 1) { regs.push(rechazo("Fila incompleta.")); return; }
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(codigo)) { regs.push(rechazo("Código de cuenta inválido.")); return; }
      if (!nombre || nombre.length > 200) { regs.push(rechazo("Nombre inválido.")); return; }
      if (!(TIPOS_CUENTA as readonly string[]).includes(tipo)) { regs.push(rechazo(`Tipo «${bruto}» sin equivalencia definida.`)); return; }
      const k = codigo.toUpperCase();
      if (vistos.has(k)) { regs.push(rechazo("Código repetido dentro del archivo.")); return; }
      vistos.add(k);
      regs.push({ clave: codigo, filas: n, estado: existentes.has(k) ? "DUPLICADO" : "ACEPTADO", motivo: existentes.has(k) ? "La cuenta ya existe en la entidad." : null, datos: { codigo, nombre, tipo } });
    });
    return regs;
  }
  // SINT-PARTIDAS-1: una partida por «documento»; debe cuadrar, cuentas existentes y fecha válida.
  const [cu] = await c.query<RowDataPacket[]>("SELECT id, codigo FROM cont_cuentas WHERE empresa_id=? AND entidad_id=?", [empresaId, entidadId]);
  const cuentas = new Map(cu.map(r => [String(r.codigo).toUpperCase(), Number(r.id)]));
  const [as] = await c.query<RowDataPacket[]>("SELECT numero FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND numero LIKE 'MIG-%'", [empresaId, entidadId]);
  const numeros = new Set(as.map(r => String(r.numero)));
  let cerrados: { desde: string; hasta: string }[] = [];
  try { const [pc] = await c.query<RowDataPacket[]>("SELECT DATE_FORMAT(fecha_inicio,'%Y-%m-%d') d, DATE_FORMAT(fecha_fin,'%Y-%m-%d') h FROM cont_periodos WHERE empresa_id=? AND entidad_id=? AND estado='CERRADO'", [empresaId, entidadId]); cerrados = pc.map(r => ({ desde: String(r.d), hasta: String(r.h) })); }
  catch (e) { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e; }
  const grupos = new Map<string, { filas: number[]; lineas: { fila: number; fecha: string; cuentaId: number | null; cuenta: string; debe: string; haber: string; glosa: string }[] }>();
  filas.forEach((f, i) => { const doc = g(f, "documento"), gr = grupos.get(doc) ?? { filas: [], lineas: [] }; gr.filas.push(i + 2); gr.lineas.push({ fila: i + 2, fecha: g(f, "fecha"), cuentaId: cuentas.get(g(f, "cuenta").toUpperCase()) ?? null, cuenta: g(f, "cuenta"), debe: g(f, "debe") || "0", haber: g(f, "haber") || "0", glosa: g(f, "glosa") }); grupos.set(doc, gr); });
  for (const [doc, gr] of grupos) {
    const filasTxt = gr.filas.join(","), rechazo = (m: string): Reg => ({ clave: doc || "(sin documento)", filas: filasTxt.slice(0, 60), estado: "RECHAZADO", motivo: m, datos: { filas: gr.filas } });
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(doc)) { regs.push(rechazo("Número de documento inválido (hasta 36 caracteres).")); continue; }
    const fechas = new Set(gr.lineas.map(l => l.fecha));
    if (fechas.size !== 1 || !fechaOk([...fechas][0])) { regs.push(rechazo("Fecha inválida o distinta entre líneas del mismo documento.")); continue; }
    const fecha0 = [...fechas][0];
    if (cerrados.some(pc => pc.desde <= fecha0 && fecha0 <= pc.hasta)) { regs.push(rechazo("La fecha cae en un período contable cerrado.")); continue; }
    let d = BigInt(0), h = BigInt(0), malo: string | null = null;
    for (const l of gr.lineas) {
      const dc = cent(l.debe), hc = cent(l.haber);
      if (l.cuentaId == null) { malo = `Fila ${l.fila}: la cuenta «${l.cuenta}» no existe en la entidad.`; break; }
      if (dc == null || hc == null) { malo = `Fila ${l.fila}: importe inválido.`; break; }
      if ((dc > BigInt(0)) === (hc > BigInt(0))) { malo = `Fila ${l.fila}: debe indicar un importe en el debe O en el haber.`; break; }
      d += dc; h += hc;
    }
    if (malo) { regs.push(rechazo(malo)); continue; }
    if (gr.lineas.length < 2) { regs.push(rechazo("Una partida necesita al menos dos líneas.")); continue; }
    if (d !== h) { regs.push(rechazo(`La partida no cuadra: debe ${dec(d)} ≠ haber ${dec(h)}.`)); continue; }
    const dup = numeros.has(`MIG-${doc}`);
    regs.push({ clave: doc, filas: filasTxt.slice(0, 60), estado: dup ? "DUPLICADO" : "ACEPTADO", motivo: dup ? "La partida ya fue importada." : null,
      datos: { documento: doc, fecha: [...fechas][0], debe: dec(d), haber: dec(h), lineas: gr.lineas.map(l => ({ cuentaId: l.cuentaId, debe: dec(cent(l.debe) as bigint), haber: dec(cent(l.haber) as bigint), glosa: l.glosa.slice(0, 200) })) } });
  }
  return regs;
}

/** Paso 2–3: mapeo + previsualización (valida, detecta duplicados y rechazos) y crea el lote. Misma fuente+mapeo ⇒ mismo lote (idempotente). No toca cuentas ni partidas. */
export async function previsualizar(empresaId: number, usuarioId: number, ambito: AmbitoContable, o: Opciones) {
  const inv = inventarioFuente(o.texto, o.delimitador ?? ","), idx = validarMapeo(o, inv);
  const h = huella(o.texto, JSON.stringify({ f: o.formato, d: o.delimitador ?? ",", m: o.mapeo, t: o.mapaTipos ?? {} }));
  return escritor(empresaId, ambito, async c => {
    const [ya] = await c.query<RowDataPacket[]>("SELECT id FROM cont_mig_lotes WHERE empresa_id=? AND entidad_id=? AND formato=? AND huella=? AND estado<>'REVERTIDO' ORDER BY id LIMIT 1 FOR UPDATE", [empresaId, ambito.entidadId, o.formato, h]);
    if (ya.length) return { ...(await resumenLote(c, empresaId, ambito.entidadId, Number(ya[0].id))), repetido: true };
    const filas = parsearCsv(o.texto, o.delimitador ?? ",").slice(1);
    const regs = await evaluar(c, empresaId, ambito.entidadId, o, filas, idx);
    const cuenta = (e: Reg["estado"]) => regs.filter(r => r.estado === e).length;
    const [l] = await c.query<ResultSetHeader>("INSERT INTO cont_mig_lotes (empresa_id, entidad_id, formato, huella, nombre_origen, total_filas, aceptados, rechazados, duplicados, resumen_origen, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, o.formato, h, o.nombreOrigen?.slice(0, 200) ?? null, filas.length, cuenta("ACEPTADO"), cuenta("RECHAZADO"), cuenta("DUPLICADO"), JSON.stringify({ columnas: inv.columnas, filas: inv.filas, huellaFuente: inv.huella, anchosIrregulares: inv.anchosIrregulares }), usuarioId]);
    for (let i = 0; i < regs.length; i += 500) {
      const trozo = regs.slice(i, i + 500);
      await c.query("INSERT INTO cont_mig_registros (lote_id, empresa_id, entidad_id, clave_origen, filas, estado, motivo, datos) VALUES ?", [trozo.map(r => [l.insertId, empresaId, ambito.entidadId, r.clave.slice(0, 120), r.filas, r.estado, r.motivo?.slice(0, 300) ?? null, JSON.stringify(r.datos)])]);
    }
    return { ...(await resumenLote(c, empresaId, ambito.entidadId, Number(l.insertId))), repetido: false };
  });
}
export async function lote(c: PoolConnection, e: number, a: number, id: number, bloquear = false) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT id, formato, estado, total_filas, aceptados, rechazados, duplicados, conciliacion FROM cont_mig_lotes WHERE empresa_id=? AND entidad_id=? AND id=?${bloquear ? " FOR UPDATE" : ""}`, [e, a, id]);
  if (!r.length) throw new ErrorMigracion("Lote no encontrado en esta entidad.", "LOTE_NO_ENCONTRADO", 404);
  return r[0];
}
export async function resumenLote(c: PoolConnection, e: number, a: number, id: number) {
  const l = await lote(c, e, a, id);
  return { loteId: Number(l.id), formato: String(l.formato) as Formato, estado: String(l.estado), totalFilas: Number(l.total_filas), aceptados: Number(l.aceptados), rechazados: Number(l.rechazados), duplicados: Number(l.duplicados) };
}
/** Detalle del lote: conteos, totales de control de los registros aceptados (debe/haber para partidas) y trazabilidad (quién y cuándo). */
export const consultarLote = (empresaId: number, ambito: AmbitoContable, loteId: number) => lector(empresaId, ambito, async c => {
  const base = await resumenLote(c, empresaId, ambito.entidadId, loteId), conc = await conciliacion(c, empresaId, ambito.entidadId, loteId);
  const [t] = await c.query<RowDataPacket[]>("SELECT nombre_origen, resumen_origen, creado_por, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado, importado_por, DATE_FORMAT(importado_en,'%Y-%m-%d %H:%i:%s') importado, revertido_por, DATE_FORMAT(revertido_en,'%Y-%m-%d %H:%i:%s') revertido FROM cont_mig_lotes WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, loteId]);
  const o = typeof t[0].resumen_origen === "string" ? JSON.parse(t[0].resumen_origen) : t[0].resumen_origen;
  return { ...base, nombreOrigen: t[0].nombre_origen == null ? null : String(t[0].nombre_origen), control: conc.esperado, conciliacion: conc.estado === "IMPORTADO" ? conc : null, origen: { columnas: o.columnas, filas: o.filas, huellaFuente: String(o.huellaFuente ?? "").slice(0, 16) },
    trazabilidad: { creadoPor: Number(t[0].creado_por), creadoEn: String(t[0].creado), importadoPor: t[0].importado_por == null ? null : Number(t[0].importado_por), importadoEn: t[0].importado == null ? null : String(t[0].importado), revertidoPor: t[0].revertido_por == null ? null : Number(t[0].revertido_por), revertidoEn: t[0].revertido == null ? null : String(t[0].revertido) } };
});
/** Historial de lotes de la entidad (más recientes primero). */
export const listarLotes = (empresaId: number, ambito: AmbitoContable) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>("SELECT id, formato, estado, nombre_origen, total_filas, aceptados, rechazados, duplicados, creado_por, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado FROM cont_mig_lotes WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200", [empresaId, ambito.entidadId]);
  return r.map(x => ({ loteId: Number(x.id), formato: String(x.formato), estado: String(x.estado), nombreOrigen: x.nombre_origen == null ? null : String(x.nombre_origen), totalFilas: Number(x.total_filas), aceptados: Number(x.aceptados), rechazados: Number(x.rechazados), duplicados: Number(x.duplicados), creadoPor: Number(x.creado_por), creadoEn: String(x.creado) }));
});
const celdaCsv = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvRechazos = (loteId: number, l: { clave: string; filas: string; estado: string; motivo: string }[]) => [`# Rechazos y duplicados del lote ${loteId} (migración sintética de laboratorio)`, "clave_origen,filas,estado,motivo", ...l.map(x => [x.clave, x.filas, x.estado, x.motivo].map(celdaCsv).join(","))].join("\n") + "\n";
/** Registros rechazados y duplicados con su motivo (para corregir la fuente). */
export const rechazosDelLote = (empresaId: number, ambito: AmbitoContable, loteId: number) => lector(empresaId, ambito, async c => {
  await lote(c, empresaId, ambito.entidadId, loteId);
  const [r] = await c.query<RowDataPacket[]>("SELECT clave_origen, filas, estado, motivo FROM cont_mig_registros WHERE lote_id=? AND estado<>'ACEPTADO' ORDER BY id", [loteId]);
  return r.map(x => ({ clave: String(x.clave_origen), filas: String(x.filas), estado: String(x.estado), motivo: String(x.motivo ?? "") }));
});

export const sumasDestino = async (c: PoolConnection, e: number, a: number, formato: string, ids: number[]) => {
  if (!ids.length) return { registros: 0, debe: "0.00", haber: "0.00" };
  if (formato === "SINT-CUENTAS-1") { const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [e, a, ids]); return { registros: Number(r[0].n), debe: "0.00", haber: "0.00" }; }
  const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(DISTINCT x.id) n, COALESCE(SUM(d.debe),0) d, COALESCE(SUM(d.haber),0) h FROM cont_asientos x JOIN cont_asiento_detalle d ON d.empresa_id=x.empresa_id AND d.entidad_id=x.entidad_id AND d.asiento_id=x.id WHERE x.empresa_id=? AND x.entidad_id=? AND x.id IN (?)", [e, a, ids]);
  return { registros: Number(r[0].n), debe: dec(cent(String(r[0].d)) ?? BigInt(0)), haber: dec(cent(String(r[0].h)) ?? BigInt(0)) };
};
async function conciliacion(c: PoolConnection, e: number, a: number, id: number) {
  const l = await lote(c, e, a, id);
  const [ok] = await c.query<RowDataPacket[]>("SELECT destino_id, datos FROM cont_mig_registros WHERE lote_id=? AND estado='ACEPTADO'", [id]);
  const esp = { registros: ok.length, debe: dec(ok.reduce((s, r) => s + (cent(String((typeof r.datos === "string" ? JSON.parse(r.datos) : r.datos).debe ?? "0")) ?? BigInt(0)), BigInt(0))), haber: dec(ok.reduce((s, r) => s + (cent(String((typeof r.datos === "string" ? JSON.parse(r.datos) : r.datos).haber ?? "0")) ?? BigInt(0)), BigInt(0))) };
  if (String(l.estado) !== "IMPORTADO") return { estado: String(l.estado), esperado: esp, enDestino: null, conciliado: false };
  const real = await sumasDestino(c, e, a, String(l.formato), ok.map(r => Number(r.destino_id)).filter(Boolean));
  const [rej] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_mig_registros WHERE lote_id=? AND estado<>'ACEPTADO'", [id]);
  return { estado: "IMPORTADO", esperado: esp, enDestino: real, rechazadosOmitidos: Number(rej[0].n), conciliado: real.registros === esp.registros && real.debe === esp.debe && real.haber === esp.haber };
}
export const conciliarLote = (empresaId: number, ambito: AmbitoContable, loteId: number) => lector(empresaId, ambito, async c => { await soloSinteticoLegado(c, empresaId, ambito.entidadId, loteId); return conciliacion(c, empresaId, ambito.entidadId, loteId); });
/** Los lotes NEUTRO-* los opera `motor-neutro.ts`; estas rutas heredadas no deben tocarlos (escribirían partidas por error). */
async function soloSinteticoLegado(c: PoolConnection, e: number, a: number, id: number) {
  const l = await lote(c, e, a, id);
  if (String(l.formato).startsWith("NEUTRO-")) throw new ErrorMigracion("Este lote usa un formato neutral: opéralo con el motor de migración neutral.", "LOTE_NEUTRAL", 409);
}


/** Inserta las partidas ACEPTADAS del lote como asientos en Borrador (compartido con el motor neutral de saldos iniciales). */
export async function insertarPartidasTx(c: PoolConnection, empresaId: number, usuarioId: number, ambito: AmbitoContable, loteId: number, reg: RowDataPacket[], prefijoGlosa = "Migración sintética") {
        for (const r of reg) {
          const d = typeof r.datos === "string" ? JSON.parse(r.datos) : r.datos;
          const [cu] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id IN (?) FOR UPDATE", [empresaId, ambito.entidadId, [...new Set(d.lineas.map((x: { cuentaId: number }) => x.cuentaId))]]);
          if (cu.length !== new Set(d.lineas.map((x: { cuentaId: number }) => x.cuentaId)).size) throw new ErrorMigracion("Cambió el destino desde la previsualización (cuentas inexistentes).", "LOTE_DESACTUALIZADO");
          const [a] = await c.query<ResultSetHeader>("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, glosa, estado, creado_por) VALUES (?,?,?,?,?, 'Borrador', ?)", [empresaId, ambito.entidadId, d.fecha, `MIG-${d.documento}`, `${prefijoGlosa} lote ${loteId}`, `usuario:${usuarioId}`]);
          for (const x of d.lineas) await c.query("INSERT INTO cont_asiento_detalle (empresa_id, entidad_id, asiento_id, cuenta_id, debe, haber) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, a.insertId, x.cuentaId, x.debe, x.haber]);
          await c.query("UPDATE cont_mig_registros SET destino_tipo='ASIENTO', destino_id=? WHERE id=?", [a.insertId, r.id]);
        }
}

/** Paso 4: importa los registros ACEPTADOS (todo o nada). Repetir sobre un lote ya importado no escribe nada. Si desde la previsualización cambió el destino, exige previsualizar de nuevo. */
export async function importarLote(empresaId: number, usuarioId: number, ambito: AmbitoContable, loteId: number) {
  return escritor(empresaId, ambito, async c => {
    const l = await lote(c, empresaId, ambito.entidadId, loteId, true);
    if (String(l.formato).startsWith("NEUTRO-")) throw new ErrorMigracion("Este lote usa un formato neutral: opéralo con el motor de migración neutral.", "LOTE_NEUTRAL", 409);
    if (String(l.estado) === "IMPORTADO") return { loteId, repetido: true, conciliacion: await conciliacion(c, empresaId, ambito.entidadId, loteId) };
    if (String(l.estado) === "REVERTIDO") throw new ErrorMigracion("El lote fue revertido; previsualiza de nuevo la fuente.", "LOTE_REVERTIDO");
    const [reg] = await c.query<RowDataPacket[]>("SELECT id, clave_origen, datos FROM cont_mig_registros WHERE lote_id=? AND estado='ACEPTADO' ORDER BY id FOR UPDATE", [loteId]);
    const formato = String(l.formato) as Formato;
    try {
      if (formato === "SINT-CUENTAS-1") {
        const [ex] = await c.query<RowDataPacket[]>("SELECT codigo FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo IN (?) FOR UPDATE", [empresaId, ambito.entidadId, reg.map(r => String(r.clave_origen))]);
        if (ex.length) throw new ErrorMigracion("Cambió el destino desde la previsualización (cuentas ya existentes).", "LOTE_DESACTUALIZADO");
        for (const r of reg) { const d = typeof r.datos === "string" ? JSON.parse(r.datos) : r.datos; const [i] = await c.query<ResultSetHeader>("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (?,?,?,?,?)", [empresaId, ambito.entidadId, d.codigo, d.nombre, d.tipo]); await c.query("UPDATE cont_mig_registros SET destino_tipo='CUENTA', destino_id=? WHERE id=?", [i.insertId, r.id]); }
      } else {
        const [ex] = await c.query<RowDataPacket[]>("SELECT numero FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND numero IN (?) FOR UPDATE", [empresaId, ambito.entidadId, reg.map(r => `MIG-${r.clave_origen}`)]);
        if (ex.length) throw new ErrorMigracion("Cambió el destino desde la previsualización (partidas ya existentes).", "LOTE_DESACTUALIZADO");
        await insertarPartidasTx(c, empresaId, usuarioId, ambito, loteId, reg);
      }
    } catch (e) {
      if (e instanceof ErrorMigracion) throw e;
      if ((e as { sqlState?: string }).sqlState === "45000") throw new ErrorMigracion("La importación choca con un período cerrado u otra guarda contable; no se importó nada.", "GUARDA_CONTABLE");
      throw e;
    }
    await c.query("UPDATE cont_mig_lotes SET estado='IMPORTADO', importado_en=NOW() WHERE id=?", [loteId]);
    const conc = await conciliacion(c, empresaId, ambito.entidadId, loteId);
    await c.query("UPDATE cont_mig_lotes SET conciliacion=? WHERE id=?", [JSON.stringify(conc), loteId]);
    if (!conc.conciliado) throw new ErrorMigracion("La conciliación no cuadra; se deshizo la importación.", "CONCILIACION_FALLIDA");
    await c.query("UPDATE cont_mig_lotes SET importado_por=? WHERE id=?", [usuarioId, loteId]);
    return { loteId, repetido: false, conciliacion: conc };
  }, "aprobacion");
}

/**
 * Reversión CONTROLADA: solo lotes IMPORTADOS; las partidas deben seguir en Borrador y las cuentas no deben tener movimientos ajenos al lote. Todo o nada. El lote queda
 * REVERTIDO con su historial (los registros se conservan para trazabilidad) y la misma fuente puede previsualizarse de nuevo.
 */
export async function revertirLote(empresaId: number, usuarioId: number, ambito: AmbitoContable, loteId: number) {
  return escritor(empresaId, ambito, async c => {
    const l = await lote(c, empresaId, ambito.entidadId, loteId, true);
    if (String(l.formato).startsWith("NEUTRO-")) throw new ErrorMigracion("Este lote usa un formato neutral: opéralo con el motor de migración neutral.", "LOTE_NEUTRAL", 409);
    if (String(l.estado) === "REVERTIDO") return { loteId, repetido: true, eliminados: 0 };
    if (String(l.estado) !== "IMPORTADO") throw new ErrorMigracion("Solo se revierten lotes importados.", "LOTE_NO_IMPORTADO");
    const [reg] = await c.query<RowDataPacket[]>("SELECT destino_id FROM cont_mig_registros WHERE lote_id=? AND estado='ACEPTADO' AND destino_id IS NOT NULL FOR UPDATE", [loteId]);
    const ids = reg.map(r => Number(r.destino_id));
    if (ids.length) {
      if (String(l.formato) === "SINT-CUENTAS-1") {
        const [uso] = await c.query<RowDataPacket[]>("SELECT DISTINCT cuenta_id FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND cuenta_id IN (?) FOR UPDATE", [empresaId, ambito.entidadId, ids]);
        if (uso.length) throw new ErrorMigracion(`${uso.length} cuenta(s) ya tienen movimientos: revierte primero las partidas que las usan.`, "REVERSION_BLOQUEADA");
        await c.query("DELETE FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [empresaId, ambito.entidadId, ids]);
      } else {
        const [as] = await c.query<RowDataPacket[]>("SELECT id, estado FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND id IN (?) FOR UPDATE", [empresaId, ambito.entidadId, ids]);
        if (as.some(x => x.estado !== "Borrador")) throw new ErrorMigracion("Hay partidas que ya no están en Borrador: no se revierte el lote.", "REVERSION_BLOQUEADA");
        await c.query("DELETE FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id IN (?)", [empresaId, ambito.entidadId, ids]);
        await c.query("DELETE FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND id IN (?)", [empresaId, ambito.entidadId, ids]);
      }
    }
    await c.query("UPDATE cont_mig_lotes SET estado='REVERTIDO', revertido_en=NOW(), revertido_por=? WHERE id=?", [usuarioId, loteId]);
    return { loteId, repetido: false, eliminados: ids.length };
  }, "aprobacion");
}
