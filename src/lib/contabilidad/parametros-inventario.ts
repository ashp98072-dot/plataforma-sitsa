import type { RowDataPacket } from "mysql2";
import { query } from "@/lib/db";

/**
 * MIL-CONSOL-17 A11 — Inventario de parámetros por módulo contable, de SOLO LECTURA, generado desde la configuración REAL de la entidad (no es un texto estático).
 * Por cada parámetro: módulo, alcance (empresa o entidad), estado, vigencia, cantidad configurada y lo que falta. NUNCA lee ni devuelve credenciales, claves, tokens, URLs de
 * proveedores ni datos personales: solo cuenta filas y estados. Toda consulta va acotada por empresa_id (y entidad_id cuando el parámetro es por entidad).
 */
export type EstadoParametro = "CONFIGURADO" | "INCOMPLETO" | "SIN_CONFIGURAR" | "NO_INSTALADO";
export type ParametroInventario = { id: string; modulo: string; nombre: string; alcance: "EMPRESA" | "ENTIDAD"; estado: EstadoParametro; cantidad: number; vigencia: string; faltantes: string[]; requerido: boolean; nota: string };

export const ROLES_CUENTA_REQUERIDOS = ["CLIENTES", "VENTAS_SERVICIOS", "VENTAS_BIENES", "IVA_POR_PAGAR", "BANCOS", "TRANSITO_BANCARIO"] as const;
type Def = { id: string; modulo: string; nombre: string; alcance: "EMPRESA" | "ENTIDAD"; requerido: boolean; nota: string; sql: string; usaEntidad: boolean; evaluar: (r: RowDataPacket[]) => { estado: EstadoParametro; cantidad: number; vigencia: string; faltantes: string[] } };
const n = (v: unknown) => Number(v ?? 0);
const simple = (total: (r: RowDataPacket) => number, vigencia: (r: RowDataPacket) => string) => (rows: RowDataPacket[]) => { const t = total(rows[0] ?? {} as RowDataPacket); return { estado: (t > 0 ? "CONFIGURADO" : "SIN_CONFIGURAR") as EstadoParametro, cantidad: t, vigencia: t > 0 ? vigencia(rows[0]) : "—", faltantes: t > 0 ? [] : ["Sin configuración"] }; };

export const DEFINICIONES: Def[] = [
  { id: "libro", modulo: "Contabilidad", nombre: "Libro contable de la entidad (activación)", alcance: "ENTIDAD", requerido: true, usaEntidad: true, nota: "Estado de activación del libro.",
    sql: "SELECT COUNT(*) total, MAX(estado) estado FROM cont_control_libro WHERE empresa_id=? AND entidad_id=?",
    evaluar: rows => { const t = n(rows[0]?.total), activo = String(rows[0]?.estado ?? "") === "ACTIVADO"; return { estado: t === 0 ? "SIN_CONFIGURAR" : activo ? "CONFIGURADO" : "INCOMPLETO", cantidad: t, vigencia: t ? String(rows[0].estado) : "—", faltantes: t === 0 ? ["Control del libro"] : activo ? [] : ["Activar el libro"] }; } },
  { id: "ejercicios", modulo: "Contabilidad", nombre: "Ejercicio y períodos contables", alcance: "ENTIDAD", requerido: true, usaEntidad: true, nota: "Ejercicio con fechas que cubren hoy y períodos abiertos.",
    sql: "SELECT (SELECT COUNT(*) FROM cont_ejercicios WHERE empresa_id=? AND entidad_id=?) total, (SELECT COUNT(*) FROM cont_ejercicios WHERE empresa_id=? AND entidad_id=? AND estado='ABIERTO' AND CURDATE() BETWEEN fecha_inicio AND fecha_fin) vigentes, (SELECT COUNT(*) FROM cont_periodos WHERE empresa_id=? AND entidad_id=? AND estado='ABIERTO') abiertos",
    evaluar: rows => { const r = rows[0] ?? {} as RowDataPacket, t = n(r.total), v = n(r.vigentes); return { estado: t === 0 ? "SIN_CONFIGURAR" : v > 0 ? "CONFIGURADO" : "INCOMPLETO", cantidad: t, vigencia: v > 0 ? `${v} ejercicio(s) abierto(s) cubren la fecha de hoy; ${n(r.abiertos)} período(s) abierto(s)` : t ? "Ningún ejercicio abierto cubre la fecha de hoy" : "—", faltantes: t === 0 ? ["Ejercicio contable"] : v > 0 ? [] : ["Ejercicio abierto vigente"] }; } },
  { id: "roles", modulo: "Contabilidad", nombre: "Cuentas por rol (Clientes, Ventas, IVA, Bancos, Tránsito)", alcance: "ENTIDAD", requerido: true, usaEntidad: true, nota: "Roles contables que el motor usa para contabilizar.",
    sql: "SELECT rol FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND activa=1",
    evaluar: rows => { const tiene = new Set(rows.map(r => String(r.rol))), falta = ROLES_CUENTA_REQUERIDOS.filter(x => !tiene.has(x)); return { estado: tiene.size === 0 ? "SIN_CONFIGURAR" : falta.length ? "INCOMPLETO" : "CONFIGURADO", cantidad: tiene.size, vigencia: `${tiene.size} rol(es) activo(s)`, faltantes: falta.map(x => `Rol ${x}`) }; } },
  { id: "reglas", modulo: "Contabilidad", nombre: "Reglas contables del motor", alcance: "ENTIDAD", requerido: true, usaEntidad: true, nota: "Versiones por tipo de evento; solo cuentan las vigentes (estado distinto de borrador).",
    sql: "SELECT COUNT(*) total, COUNT(DISTINCT tipo_evento) tipos, GROUP_CONCAT(DISTINCT estado) estados FROM cont_reglas WHERE empresa_id=? AND entidad_id=?",
    evaluar: simple(r => n(r.total), r => `${n(r.tipos)} tipo(s) de evento; estados: ${String(r.estados)}`) },
  { id: "numeraciones", modulo: "Contabilidad", nombre: "Numeraciones configurables", alcance: "ENTIDAD", requerido: false, usaEntidad: true, nota: "Series activas.",
    sql: "SELECT COUNT(*) total, SUM(activa=1) activas FROM cont_numeraciones_lab WHERE empresa_id=? AND entidad_id=?",
    evaluar: simple(r => n(r.activas), r => `${n(r.activas)} serie(s) activa(s)`) },
  { id: "tes-politica", modulo: "Tesorería", nombre: "Política de Tesorería de la entidad", alcance: "ENTIDAD", requerido: true, usaEntidad: true, nota: "Segregación, vigencia de cheques y contabilización; se indica si la política es provisional.",
    sql: "SELECT COUNT(*) total, MAX(politica_provisional) provisional, MAX(contabilizacion) contabilizacion FROM tes_politica_entidad WHERE empresa_id=? AND entidad_id=?",
    evaluar: rows => { const t = n(rows[0]?.total), prov = n(rows[0]?.provisional) === 1; return { estado: t === 0 ? "SIN_CONFIGURAR" : prov ? "INCOMPLETO" : "CONFIGURADO", cantidad: t, vigencia: t ? (prov ? "Política PROVISIONAL (pendiente de aprobación)" : "Política definitiva") : "—", faltantes: t === 0 ? ["Política de Tesorería"] : prov ? ["Aprobación de la política definitiva"] : [] }; } },
  { id: "cxc-condiciones", modulo: "Cuentas por cobrar", nombre: "Condiciones de pago por cliente", alcance: "ENTIDAD", requerido: false, usaEntidad: true, nota: "Condiciones acreditadas (contado/crédito y días).",
    sql: "SELECT COUNT(*) total, COUNT(DISTINCT cliente_id) clientes FROM cxc_condicion_lab WHERE empresa_id=? AND entidad_id=?",
    evaluar: simple(r => n(r.total), r => `${n(r.clientes)} cliente(s) con condición`) },
  { id: "cxc-credito", modulo: "Cuentas por cobrar", nombre: "Políticas de crédito aprobadas", alcance: "ENTIDAD", requerido: false, usaEntidad: true, nota: "Se cuentan solo las aprobadas y no revocadas.",
    sql: "SELECT COUNT(*) total FROM cxc_limite_politica_lab WHERE empresa_id=? AND entidad_id=? AND estado='APROBADA'",
    evaluar: simple(r => n(r.total), r => `${n(r.total)} política(s) aprobada(s)`) },
  { id: "fel-emisor", modulo: "Facturación electrónica", nombre: "Emisor FEL y ambiente (sin credenciales)", alcance: "ENTIDAD", requerido: false, usaEntidad: true, nota: "Solo se cuenta el emisor y el ambiente activo; no se leen datos de acceso del proveedor.",
    sql: "SELECT COUNT(DISTINCT e.id) total, COUNT(a.id) ambientes, MAX(e.modo) modo FROM fel_emisores e LEFT JOIN fel_emisor_ambientes a ON a.empresa_id=e.empresa_id AND a.emisor_id=e.id AND a.activo=1 WHERE e.empresa_id=? AND e.entidad_id=? AND e.activo=1",
    evaluar: rows => { const t = n(rows[0]?.total), a = n(rows[0]?.ambientes); return { estado: t === 0 ? "SIN_CONFIGURAR" : a > 0 ? "CONFIGURADO" : "INCOMPLETO", cantidad: t, vigencia: t ? `${a} ambiente(s) activo(s); modo ${String(rows[0].modo)}` : "—", faltantes: t === 0 ? ["Emisor FEL"] : a > 0 ? [] : ["Ambiente activo del emisor"] }; } },
  { id: "b1", modulo: "Autorización fiscal (B1)", nombre: "Asignaciones fiscales vigentes", alcance: "ENTIDAD", requerido: true, usaEntidad: true, nota: "Cantidad de personas con asignación vigente; no se listan identidades.",
    sql: "SELECT SUM(vigente=1) vigentes, SUM(vigente=1 AND puede_gestionar=1) gestores, SUM(vigente=1 AND puede_aprobar=1) aprobadores FROM cont_fiscal_asignaciones WHERE empresa_id=? AND entidad_id=?",
    evaluar: rows => { const v = n(rows[0]?.vigentes), g = n(rows[0]?.gestores), a = n(rows[0]?.aprobadores); return { estado: v === 0 ? "SIN_CONFIGURAR" : g > 0 && a > 0 ? "CONFIGURADO" : "INCOMPLETO", cantidad: v, vigencia: `${g} con gestión; ${a} con aprobación`, faltantes: v === 0 ? ["Asignación fiscal vigente"] : [...(g > 0 ? [] : ["Alguien con gestión"]), ...(a > 0 ? [] : ["Alguien con aprobación"])] }; } },
  { id: "b1-reportes", modulo: "Autorización fiscal (B1)", nombre: "Estado de los reportes fiscales de la empresa", alcance: "EMPRESA", requerido: true, usaEntidad: false, nota: "Habilitación empresarial de reportes con fuente fiscal.",
    sql: "SELECT COUNT(*) total, MAX(estado) estado FROM cont_fiscal_estado_reportes WHERE empresa_id=?",
    evaluar: rows => { const t = n(rows[0]?.total), h = String(rows[0]?.estado ?? "") === "HABILITADO"; return { estado: t === 0 ? "SIN_CONFIGURAR" : h ? "CONFIGURADO" : "INCOMPLETO", cantidad: t, vigencia: t ? String(rows[0].estado) : "—", faltantes: t === 0 ? ["Estado de reportes fiscales"] : h ? [] : ["Habilitar los reportes fiscales"] }; } },
];

/** Cada consulta recibe empresa y entidad en el orden de sus «?» (ejercicios usa el par tres veces). */
const parametrosDe = (d: Def, empresaId: number, entidadId: number) => d.usaEntidad ? (d.id === "ejercicios" ? [empresaId, entidadId, empresaId, entidadId, empresaId, entidadId] : [empresaId, entidadId]) : [empresaId];

export async function inventarioParametros(empresaId: number, entidadId: number): Promise<{ generadoDe: string; resumen: Record<EstadoParametro, number>; parametros: ParametroInventario[] }> {
  const parametros: ParametroInventario[] = [];
  for (const d of DEFINICIONES) {
    const base = { id: d.id, modulo: d.modulo, nombre: d.nombre, alcance: d.alcance, requerido: d.requerido, nota: d.nota };
    try {
      const rows = await query<RowDataPacket[]>(d.sql, parametrosDe(d, empresaId, entidadId) as never[]);
      parametros.push({ ...base, ...d.evaluar(rows) });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== "ER_NO_SUCH_TABLE" && code !== "ER_BAD_FIELD_ERROR") throw e;
      parametros.push({ ...base, estado: "NO_INSTALADO", cantidad: 0, vigencia: "—", faltantes: ["Esquema no instalado en esta base"] });
    }
  }
  const resumen = { CONFIGURADO: 0, INCOMPLETO: 0, SIN_CONFIGURAR: 0, NO_INSTALADO: 0 } as Record<EstadoParametro, number>;
  for (const p of parametros) resumen[p.estado]++;
  return { generadoDe: "Configuración real de la base de datos (solo lectura)", resumen, parametros };
}
