import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { query } from "@/lib/db";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest, errorAmbito } from "./ambito";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "./autorizacion-fiscal-b1";
import { FiltroAccesoInvalido, consultarAccesos, diagnosticoAccesoLog, registrarAcceso } from "./acceso-log";
import { inventarioParametros } from "./parametros-inventario";

const H = { "Cache-Control": "private, no-store" };
const entero = (v: string | null) => (v && /^[1-9]\d{0,9}$/.test(v) && Number(v) <= 2147483647 ? Number(v) : null);
async function entidadDeEmpresa(empresaId: number, entidadId: number) {
  const r = await query<RowDataPacket[]>("SELECT id FROM cont_entidades WHERE empresa_id = ? AND id = ?", [empresaId, entidadId]);
  if (!r.length) throw new AccesoContable("Libro no disponible.", 404);
}
const fiscal403 = () => NextResponse.json({ error: "Sin autorización fiscal vigente para la entidad.", codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403, headers: H });

/**
 * A11: inventario de parámetros (solo lectura). Permiso: módulo Contabilidad Y autorización fiscal B1 vigente (consulta) sobre ESA entidad: pertenecer a la empresa no sustituye B1.
 * Identidad, empresa y permisos salen de la sesión. Cada lectura (permitida o denegada) queda en la bitácora de accesos (R04, laboratorio).
 */
export async function inventarioParametrosGet(req: Request, slug: string) {
  const g = await requireTenantModulo(slug, "contabilidad");
  if (g.error) { g.error.headers.set("Cache-Control", "private, no-store"); return g.error; }
  const base = { empresaId: g.empresa.id, usuarioId: g.session.id, modulo: "contabilidad", recurso: "parametros-inventario" };
  let entidadId: number | null = null;
  try {
    entidadId = ambitoDesdeRequest(req, g.session).entidadId;
    await entidadDeEmpresa(g.empresa.id, entidadId);
    const datos = await conConsultaFiscalB1({ empresaId: g.empresa.id, usuarioId: g.session.id, entidadId }, () => inventarioParametros(g.empresa.id, entidadId!));
    await registrarAcceso({ ...base, entidadId, resultado: "PERMITIDO" });
    return NextResponse.json(datos, { headers: H });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) { await registrarAcceso({ ...base, entidadId, resultado: "DENEGADO" }); return fiscal403(); }
    if (e instanceof AccesoContable && e.status === 404) await registrarAcceso({ ...base, entidadId, resultado: "DENEGADO" });
    const k = errorAmbito(e); if (k) { k.headers.set("Cache-Control", "private, no-store"); return k; }
    return NextResponse.json({ error: "No se pudo generar el inventario." }, { status: 500, headers: H });
  }
}

/**
 * R04: consulta de la bitácora de accesos. Solo Administradores de la plataforma Y con autorización fiscal B1 (consulta) vigente: el usuario ve ÚNICAMENTE las entidades en las que está
 * expresamente autorizado (con ?entidad= se exige que esté entre ellas). NO existe auditoría global: requeriría un permiso explícito y un contrato que hoy no están definidos.
 * Filtros y paginación se validan (400 si son inválidos). La consulta propia también se registra.
 */
export async function accesosGet(req: Request, slug: string) {
  const g = await requireTenantModulo(slug, "contabilidad");
  if (g.error) { g.error.headers.set("Cache-Control", "private, no-store"); return g.error; }
  const base = { empresaId: g.empresa.id, usuarioId: g.session.id, modulo: "contabilidad", recurso: "accesos" };
  if (g.session.rol !== "Admin") { await registrarAcceso({ ...base, entidadId: null, resultado: "DENEGADO" }); return NextResponse.json({ error: "Sin permiso para consultar la bitácora de accesos." }, { status: 403, headers: H }); }
  let entidad: number | null = null;
  try {
    const sp = new URL(req.url).searchParams;
    if (sp.has("entidad")) { entidad = entero(sp.get("entidad")); if (!entidad) throw new FiltroAccesoInvalido("Entidad inválida."); await entidadDeEmpresa(g.empresa.id, entidad); }
    const numero = (k: string, def: number) => { const v = sp.get(k); if (v === null) return def; if (!/^[1-9]\d{0,5}$/.test(v)) throw new FiltroAccesoInvalido(`Parámetro ${k} inválido.`); return Number(v); };
    const usuarioRaw = sp.get("usuario"), usuario = usuarioRaw === null ? null : entero(usuarioRaw);
    if (usuarioRaw !== null && usuario === null) throw new FiltroAccesoInvalido("Usuario inválido.");
    const resultado = await conConsultaFiscalB1({ empresaId: g.empresa.id, usuarioId: g.session.id, ...(entidad ? { entidadId: entidad } : {}) }, async autorizadas =>
      consultarAccesos(g.empresa.id, { entidadIds: autorizadas, usuarioId: usuario, modulo: sp.get("modulo"), resultado: sp.get("resultado"), desde: sp.get("desde"), hasta: sp.get("hasta"), pagina: numero("pagina", 1), tamano: numero("tamano", 50) }));
    await registrarAcceso({ ...base, entidadId: entidad, resultado: "PERMITIDO" });
    return NextResponse.json({ ...resultado, persistencia: diagnosticoAccesoLog(), retencion: "La retención es un parámetro de la organización; la aplicación no purga ni modifica este historial." }, { headers: H });
  } catch (e) {
    if (e instanceof FiltroAccesoInvalido) return NextResponse.json({ error: e.message, codigo: "FILTRO_INVALIDO" }, { status: 400, headers: H });
    if (e instanceof AccesoFiscalB1) { await registrarAcceso({ ...base, entidadId: entidad, resultado: "DENEGADO" }); return fiscal403(); }
    if (e instanceof AccesoContable && e.status === 404) await registrarAcceso({ ...base, entidadId: entidad, resultado: "DENEGADO" });
    const k = errorAmbito(e); if (k) { k.headers.set("Cache-Control", "private, no-store"); return k; }
    return NextResponse.json({ error: "No se pudo consultar la bitácora." }, { status: 500, headers: H });
  }
}
