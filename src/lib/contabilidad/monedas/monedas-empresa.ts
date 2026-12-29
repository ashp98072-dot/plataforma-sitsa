/**
 * NOVALVION B09 / A03 — Catálogo de monedas POR EMPRESA con VIGENCIA temporal (laboratorio). Convive con el catálogo por entidad (`monedas.ts`), que NO se altera:
 * cada entidad conserva su configuración funcional/operativa. Aquí solo se declara qué monedas existen para la empresa y desde/hasta cuándo.
 * NO infiere monedas ni tasas, NO convierte y NO toca movimientos históricos. Cada versión es inmutable (solo se puede cerrar su vigencia, una vez); historial insert-only.
 * Autorización: escribe quien tiene gestión fiscal B1 en una entidad de la empresa; lee quien tiene consulta B1 en una entidad de la empresa (otra empresa nunca ve nada).
 * Orden de bloqueos: empresa → entidad → autorización fiscal → catálogo de empresa.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";

export class ErrorMonedaEmpresa extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const iso = (v: unknown) => { const s = typeof v === "string" ? v.trim().toUpperCase() : ""; if (!/^[A-Z]{3}$/.test(s)) throw new ErrorMonedaEmpresa("Código de moneda inválido (3 letras ISO).", "CAMPO_INVALIDO", 400); return s; };
const fecha = (v: unknown, campo: string) => { const s = String(v ?? ""); const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T00:00:00Z") : null; if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new ErrorMonedaEmpresa(`${campo}: fecha inválida (AAAA-MM-DD).`, "FECHA_INVALIDA", 400); return s; };
const diaAntes = (f: string) => { const d = new Date(f + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
/** El usuario de auditoría SIEMPRE es el del ámbito autenticado: un `usuarioId` distinto se rechaza (nunca se confía en un dato del cliente). */
const mismoUsuario = (u: number, a: AmbitoContable) => { if (u !== a.usuarioId) throw new ErrorMonedaEmpresa("El usuario de auditoría debe ser el de la sesión.", "AUDITORIA_INCONSISTENTE", 403); };
/** Orden de bloqueos: autorización fiscal B1 → fila de la empresa (serializa a los escritores del catálogo de ESA empresa; el disparador no ve filas no confirmadas de otra transacción). */
const escritor = <T>(e: number, a: AmbitoContable, fn: (c: PoolConnection) => Promise<T>) => conTx(async c => { await exigirGestionTx(c, e, a, "gestion"); await c.query("SELECT id FROM empresas WHERE id=? FOR UPDATE", [e]); return fn(c); });
const lector = <T>(e: number, a: AmbitoContable, fn: (c: PoolConnection) => Promise<T>) => conTx(async c => {
  const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" });
  if (!r.permitido) throw new ErrorMonedaEmpresa("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
  return fn(c);
});
const hist = (c: PoolConnection, e: number, u: number, ref: string, accion: string, detalle: Record<string, unknown>) =>
  c.query("INSERT INTO cont_moneda_empresa_historial (empresa_id, referencia, accion, detalle, usuario_id) VALUES (?,?,?,?,?)", [e, ref.slice(0, 60), accion, JSON.stringify(detalle), u]);
export interface VersionMonedaEmpresa { id: number; codigo: string; nombre: string; decimales: number; vigenteDesde: string; vigenteHasta: string | null }
const mapa = (x: RowDataPacket): VersionMonedaEmpresa => ({ id: Number(x.id), codigo: String(x.codigo), nombre: String(x.nombre), decimales: Number(x.decimales), vigenteDesde: String(x.desde), vigenteHasta: x.hasta == null ? null : String(x.hasta) });
const COLS = "id, codigo, nombre, decimales, DATE_FORMAT(vigente_desde,'%Y-%m-%d') desde, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') hasta";

/** Declara una VERSIÓN de la moneda en la empresa desde `vigenteDesde`. Si existe una versión abierta anterior, su vigencia se cierra el día previo (único cambio permitido a una versión). */
export async function definirMonedaEmpresa(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { codigo: unknown; nombre: unknown; decimales?: unknown; vigenteDesde: unknown; vigenteHasta?: unknown }) {
  const codigo = iso(d.codigo), nombre = String(d.nombre ?? "").trim(), desde = fecha(d.vigenteDesde, "Vigente desde");
  const hasta = d.vigenteHasta == null || d.vigenteHasta === "" ? null : fecha(d.vigenteHasta, "Vigente hasta");
  const dec = d.decimales == null ? 2 : Number(d.decimales);
  if (!nombre || nombre.length > 80) throw new ErrorMonedaEmpresa("Nombre inválido.", "CAMPO_INVALIDO", 400);
  if (!Number.isInteger(dec) || dec < 0 || dec > 4) throw new ErrorMonedaEmpresa("Decimales entre 0 y 4.", "CAMPO_INVALIDO", 400);
  if (hasta && hasta < desde) throw new ErrorMonedaEmpresa("La vigencia final no puede ser anterior a la inicial.", "VIGENCIA_INVALIDA", 400);
  mismoUsuario(usuarioId, ambito);
  return escritor(empresaId, ambito, async c => {
    const [vs] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_monedas_empresa WHERE empresa_id=? AND codigo=? ORDER BY vigente_desde FOR UPDATE`, [empresaId, codigo]);
    const abierta = vs.find(v => v.hasta == null);
    if (abierta && String(abierta.desde) < desde) { await c.query("UPDATE cont_monedas_empresa SET vigente_hasta=? WHERE id=?", [diaAntes(desde), abierta.id]); await hist(c, empresaId, usuarioId, codigo, "CERRAR_VIGENCIA", { id: Number(abierta.id), vigenteHasta: diaAntes(desde), motivo: "nueva versión" }); }
    for (const v of vs) { const vh = v.hasta == null ? "9999-12-31" : String(v.hasta); if (desde <= vh && (hasta ?? "9999-12-31") >= String(v.desde) && !(abierta && v.id === abierta.id && String(v.desde) < desde)) throw new ErrorMonedaEmpresa(`La vigencia se solapa con la versión ${v.desde}…${v.hasta ?? "abierta"} de ${codigo}.`, "VIGENCIA_SOLAPADA"); }
    const [r] = await c.query<import("mysql2/promise").ResultSetHeader>("INSERT INTO cont_monedas_empresa (empresa_id, codigo, nombre, decimales, vigente_desde, vigente_hasta, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, codigo, nombre, dec, desde, hasta, usuarioId]);
    await hist(c, empresaId, usuarioId, codigo, "CREAR_VERSION", { id: r.insertId, nombre, decimales: dec, vigenteDesde: desde, vigenteHasta: hasta });
    const [n] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_monedas_empresa WHERE id=?`, [r.insertId]);
    return mapa(n[0]);
  });
}
/** Cierra (una sola vez) la vigencia de la versión abierta de la moneda. Nunca borra ni edita otros campos. */
export async function cerrarVigenciaMonedaEmpresa(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { codigo: unknown; vigenteHasta: unknown }) {
  const codigo = iso(d.codigo), hasta = fecha(d.vigenteHasta, "Vigente hasta");
  mismoUsuario(usuarioId, ambito);
  return escritor(empresaId, ambito, async c => {
    const [vs] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_monedas_empresa WHERE empresa_id=? AND codigo=? AND vigente_hasta IS NULL FOR UPDATE`, [empresaId, codigo]);
    if (!vs.length) throw new ErrorMonedaEmpresa(`No hay una versión abierta de ${codigo}.`, "SIN_VERSION_ABIERTA", 404);
    if (hasta < String(vs[0].desde)) throw new ErrorMonedaEmpresa("La vigencia final no puede ser anterior a la inicial.", "VIGENCIA_INVALIDA", 400);
    await c.query("UPDATE cont_monedas_empresa SET vigente_hasta=? WHERE id=?", [hasta, vs[0].id]);
    await hist(c, empresaId, usuarioId, codigo, "CERRAR_VIGENCIA", { id: Number(vs[0].id), vigenteHasta: hasta });
    return { ...mapa(vs[0]), vigenteHasta: hasta };
  });
}
/** Monedas vigentes en `fecha` (por defecto, todas las versiones de la empresa si `todas`). Solo lectura. */
export const listarMonedasEmpresa = (empresaId: number, ambito: AmbitoContable, o: { fecha?: unknown; todas?: boolean } = {}) => lector(empresaId, ambito, async c => {
  if (o.todas) { const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_monedas_empresa WHERE empresa_id=? ORDER BY codigo, vigente_desde`, [empresaId]); return r.map(mapa); }
  const f = fecha(o.fecha, "Fecha");
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_monedas_empresa WHERE empresa_id=? AND vigente_desde<=? AND (vigente_hasta IS NULL OR vigente_hasta>=?) ORDER BY codigo`, [empresaId, f, f]);
  return r.map(mapa);
});
export const historialMonedasEmpresa = (empresaId: number, ambito: AmbitoContable) => lector(empresaId, ambito, async c => {
  const [r] = await c.query<RowDataPacket[]>("SELECT id, referencia, accion, detalle, usuario_id FROM cont_moneda_empresa_historial WHERE empresa_id=? ORDER BY id", [empresaId]);
  return r.map(x => ({ id: Number(x.id), referencia: String(x.referencia), accion: String(x.accion), detalle: typeof x.detalle === "string" ? JSON.parse(x.detalle) : x.detalle, usuarioId: Number(x.usuario_id) }));
});
/** ¿Está la moneda vigente en la empresa en `fecha`? (para validaciones de llamadores; no infiere nada). */
export async function monedaVigenteEnEmpresaTx(c: PoolConnection, empresaId: number, codigo: string, f: string) {
  const [r] = await c.query<RowDataPacket[]>("SELECT 1 FROM cont_monedas_empresa WHERE empresa_id=? AND codigo=? AND vigente_desde<=? AND (vigente_hasta IS NULL OR vigente_hasta>=?) LIMIT 1", [empresaId, codigo, f, f]);
  return r.length > 0;
}
/** Informe de conciliación SOLO LECTURA: monedas activas en la entidad que no están vigentes en el catálogo de la empresa hoy (no corrige, no infiere). */
export const conciliarEntidadConEmpresa = (empresaId: number, ambito: AmbitoContable, hoy: unknown) => lector(empresaId, ambito, async c => {
  const f = fecha(hoy, "Fecha");
  const [r] = await c.query<RowDataPacket[]>("SELECT m.codigo FROM cont_monedas m WHERE m.empresa_id=? AND m.entidad_id=? AND m.activa=1 AND NOT EXISTS (SELECT 1 FROM cont_monedas_empresa e WHERE e.empresa_id=m.empresa_id AND e.codigo=m.codigo AND e.vigente_desde<=? AND (e.vigente_hasta IS NULL OR e.vigente_hasta>=?)) ORDER BY m.codigo", [empresaId, ambito.entidadId, f, f]);
  return { entidadId: ambito.entidadId, fecha: f, sinVigenciaEnEmpresa: r.map(x => String(x.codigo)) };
});
