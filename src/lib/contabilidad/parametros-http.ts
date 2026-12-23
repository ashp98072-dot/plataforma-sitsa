import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { query } from "@/lib/db";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest, errorAmbito } from "./ambito";
import { consultarAccesos, registrarAcceso } from "./acceso-log";
import { inventarioParametros } from "./parametros-inventario";

const H = { "Cache-Control": "private, no-store" };
const entero = (v: string | null) => (v && /^[1-9]\d{0,9}$/.test(v) ? Number(v) : null);
async function entidadDeEmpresa(empresaId: number, entidadId: number) {
  const r = await query<RowDataPacket[]>("SELECT id FROM cont_entidades WHERE empresa_id = ? AND id = ?", [empresaId, entidadId]);
  if (!r.length) throw new AccesoContable("Libro no disponible.", 404);
}

/** A11: inventario de parámetros (solo lectura). Permiso: módulo Contabilidad. La entidad debe pertenecer a la empresa de la sesión. Cada lectura queda en la bitácora de accesos (R04). */
export async function inventarioParametrosGet(req: Request, slug: string) {
  const g = await requireTenantModulo(slug, "contabilidad");
  if (g.error) { g.error.headers.set("Cache-Control", "private, no-store"); return g.error; }
  let entidadId: number | null = null;
  try {
    const a = ambitoDesdeRequest(req, g.session); entidadId = a.entidadId;
    await entidadDeEmpresa(g.empresa.id, a.entidadId);
    const datos = await inventarioParametros(g.empresa.id, a.entidadId);
    await registrarAcceso({ empresaId: g.empresa.id, entidadId, usuarioId: g.session.id, modulo: "contabilidad", recurso: "parametros-inventario", resultado: "PERMITIDO" });
    return NextResponse.json(datos, { headers: H });
  } catch (e) {
    if (e instanceof AccesoContable && e.status === 404) await registrarAcceso({ empresaId: g.empresa.id, entidadId, usuarioId: g.session.id, modulo: "contabilidad", recurso: "parametros-inventario", resultado: "DENEGADO" });
    const k = errorAmbito(e); if (k) { k.headers.set("Cache-Control", "private, no-store"); return k; }
    return NextResponse.json({ error: "No se pudo generar el inventario." }, { status: 500, headers: H });
  }
}

/** R04: consulta de la bitácora de accesos. Solo Administradores de la plataforma; siempre acotada a la empresa de la sesión. La propia consulta se registra. */
export async function accesosGet(req: Request, slug: string) {
  const g = await requireTenantModulo(slug, "contabilidad");
  if (g.error) { g.error.headers.set("Cache-Control", "private, no-store"); return g.error; }
  if (g.session.rol !== "Admin") return NextResponse.json({ error: "Sin permiso para consultar la bitácora de accesos." }, { status: 403, headers: H });
  try {
    const sp = new URL(req.url).searchParams;
    const entidad = entero(sp.get("entidad"));
    if (entidad) await entidadDeEmpresa(g.empresa.id, entidad);
    const r = await consultarAccesos(g.empresa.id, { entidadId: entidad, usuarioId: entero(sp.get("usuario")), modulo: sp.get("modulo"), desde: sp.get("desde"), hasta: sp.get("hasta"), limite: Number(sp.get("limite") ?? 100) });
    await registrarAcceso({ empresaId: g.empresa.id, entidadId: entidad, usuarioId: g.session.id, modulo: "contabilidad", recurso: "accesos", resultado: "PERMITIDO" });
    return NextResponse.json({ ...r, retencion: "La retención es un parámetro de la organización; la aplicación no purga ni modifica este historial." }, { headers: H });
  } catch (e) {
    const k = errorAmbito(e); if (k) { k.headers.set("Cache-Control", "private, no-store"); return k; }
    return NextResponse.json({ error: "No se pudo consultar la bitácora." }, { status: 500, headers: H });
  }
}
