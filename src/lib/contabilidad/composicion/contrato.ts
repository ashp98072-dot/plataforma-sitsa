/**
 * Contrato de composición con CxC/CxP (MIL-ACEL-09 §5). NO modifica ni importa los escritores de Codex: fija el orden global de bloqueos que ambos lados deben respetar y ofrece
 * verificaciones de SOLO LECTURA para detectar divergencias entre la autorización fiscal B1 (cont_fiscal_asignaciones) y la autorización fiscal sintética de CxP
 * (cont_fiscal_autorizacion_lab, SHA df061877), y monedas usadas por CxP que no existen en el catálogo contable de la entidad.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx } from "@/lib/contabilidad/estados/estados";

/** Orden global de bloqueos (de primero a último). Todo escritor que toque varios de estos niveles debe adquirirlos en este orden y NUNCA volver a un nivel anterior. */
export const ORDEN_BLOQUEOS_GLOBAL = [
  "documento (factura/anticipo/devolución/desembolso)",
  "empresa (empresas)",
  "entidad (cont_entidades)",
  "autorización fiscal (usuarios → usuario_empresa → asignaciones/autorización)",
  "permisos de módulo (usuario_modulo) y reglas/roles contables",
  "período (cont_periodos)",
  "cuentas / asiento / evento",
] as const;

/** Tablas de CxP con columna `moneda` (esquema publicado en la rama de Codex df061877); se verifican solo si existen. Lista fija: nunca se interpolan nombres del cliente. */
export const TABLAS_MONEDA_CXP = ["cxp_anticipo_lab", "cxp_anticipo_aplicacion_lab", "cxp_anticipo_devolucion_lab", "cxp_factura_moneda_lab"] as const;

const existe = async (c: PoolConnection, tabla: string) => { const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?", [tabla]); return Number(r[0].n) === 1; };
const consulta = <T>(e: number, a: AmbitoContable, fn: (c: PoolConnection) => Promise<T>) => conTx(async c => {
  const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" });
  if (!r.permitido) throw new AccesoContable("El usuario no tiene autorización fiscal vigente para esta entidad.", 403);
  return fn(c);
});

export interface DivergenciaAutorizacion { usuarioId: number; b1Consulta: boolean; b1Gestion: boolean; b1Aprobacion: boolean; cxpLabVigente: boolean; divergencia: "SOLO_CXP_LAB" | "SOLO_B1" | "GRADO_DISTINTO" }
/**
 * Compara, por usuario, la autorización B1 vigente con la autorización sintética de CxP. Hasta que CxP use B1 (decisión de Codex/negocio), una baja en un lado NO se refleja en el otro:
 * esta lectura lo hace visible. Devuelve `cxpLabInstalada=false` si la tabla de CxP no existe en la base.
 */
export const divergenciaAutorizacion = (empresaId: number, ambito: AmbitoContable) => consulta(empresaId, ambito, async c => {
  const [b1] = await c.query<RowDataPacket[]>("SELECT usuario_id, puede_consultar c, puede_gestionar g, puede_aprobar a FROM cont_fiscal_asignaciones WHERE empresa_id=? AND entidad_id=? AND vigente=1", [empresaId, ambito.entidadId]);
  if (!(await existe(c, "cont_fiscal_autorizacion_lab"))) return { cxpLabInstalada: false as const, divergencias: [] as DivergenciaAutorizacion[] };
  const [lab] = await c.query<RowDataPacket[]>("SELECT usuario_id FROM cont_fiscal_autorizacion_lab WHERE empresa_id=? AND entidad_id=? AND vigente=1", [empresaId, ambito.entidadId]);
  const mapaB1 = new Map(b1.map(r => [Number(r.usuario_id), { c: Number(r.c) === 1, g: Number(r.g) === 1, a: Number(r.a) === 1 }])), enLab = new Set(lab.map(r => Number(r.usuario_id)));
  const ids = [...new Set([...mapaB1.keys(), ...enLab])].sort((x, y) => x - y), out: DivergenciaAutorizacion[] = [];
  for (const id of ids) {
    const x = mapaB1.get(id), l = enLab.has(id), tieneB1 = !!x && (x.c || x.g || x.a);
    const divergencia = l && !tieneB1 ? "SOLO_CXP_LAB" : !l && tieneB1 ? "SOLO_B1" : l && x && !(x.c && x.g) ? "GRADO_DISTINTO" : null;   // CxP escribe: equivale a consulta+gestión en B1
    if (divergencia) out.push({ usuarioId: id, b1Consulta: !!x?.c, b1Gestion: !!x?.g, b1Aprobacion: !!x?.a, cxpLabVigente: l, divergencia });
  }
  return { cxpLabInstalada: true as const, divergencias: out };
});

/** Monedas usadas por CxP (por tabla) que no existen o están inactivas en el catálogo contable de la entidad. Solo lectura; las tablas ausentes se informan como `omitidas`. */
export const monedasCxpSinCatalogo = (empresaId: number, ambito: AmbitoContable) => consulta(empresaId, ambito, async c => {
  const sin: { tabla: string; moneda: string }[] = [], omitidas: string[] = [];
  let catalogo: Set<string>;
  try { const [m] = await c.query<RowDataPacket[]>("SELECT codigo FROM cont_monedas WHERE empresa_id=? AND entidad_id=? AND activa=1", [empresaId, ambito.entidadId]); catalogo = new Set(m.map(r => String(r.codigo))); }
  catch (e) { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e; throw new AccesoContable("El catálogo de monedas no está instalado.", 503); }
  for (const t of TABLAS_MONEDA_CXP) {
    if (!(await existe(c, t))) { omitidas.push(t); continue; }
    const [r] = await c.query<RowDataPacket[]>(`SELECT DISTINCT moneda FROM ${t} WHERE empresa_id=? AND entidad_id=?`, [empresaId, ambito.entidadId]);
    for (const x of r) if (!catalogo.has(String(x.moneda))) sin.push({ tabla: t, moneda: String(x.moneda) });
  }
  return { sinCatalogo: sin, omitidas };
});
