import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable } from "@/lib/contabilidad/ambito";
import { json, manejarError, NO_STORE } from "@/lib/contabilidad/http-comun";
import { estadosEntreEntidadesAExcel, estadosEntreEntidadesLab, parsearSelecciones } from "@/lib/contabilidad/estados/entre-entidades-lab";

/** MIL-CONSOL-12 N05 (laboratorio): estados financieros entre entidades expresamente seleccionadas. Usuario y permisos salen de la sesión; cada entidad exige B1 de consulta vigente. */
const PARAMS = ["tipo", "desde", "hasta", "entidades", "modo", "concepto", "formato"];
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const g = await requireTenantModulo(slug, "contabilidad", false);
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!PARAMS.includes(k) || sp.getAll(k).length !== 1) throw new AccesoContable("Parámetro no admitido o repetido.", 400);
    const fo = sp.get("formato"); if (fo != null && fo !== "xlsx") throw new AccesoContable("Formato de salida no admitido.", 400);
    const r = await estadosEntreEntidadesLab({ usuarioId: g.session.id }, { tipo: sp.get("tipo"), desde: sp.get("desde"), hasta: sp.get("hasta"), entidades: parsearSelecciones(sp.get("entidades")), modo: sp.get("modo") ?? "INDIVIDUAL", concepto: sp.get("concepto") ?? undefined });
    if (fo === "xlsx") return new NextResponse(new Uint8Array(await estadosEntreEntidadesAExcel(r)), { headers: { ...NO_STORE, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="estados-entre-entidades-${r.tipo.toLowerCase()}.xlsx"` } });
    return json(r);
  } catch (e) {
    const x = e as { compatibilidad?: unknown; codigo?: string; status?: number; message?: string };
    if (x.codigo === "AGREGACION_NO_COMPATIBLE") return json({ error: x.message, codigo: x.codigo, compatibilidad: x.compatibilidad }, 409);
    return manejarError(e, "estados-entre-entidades");
  }
}

export const GET = protegerSaturacion(GET_b10);
