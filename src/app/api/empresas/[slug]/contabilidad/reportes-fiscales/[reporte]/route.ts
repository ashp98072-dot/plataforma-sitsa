import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "@/lib/contabilidad/ambito";
import { conciliacionDocumentoPartida, csvConciliacion, csvRetenciones, libroComprasEntidad, libroVentasEntidad, resumenIva, retencionesIva } from "@/lib/contabilidad/reportes-fiscales";
import { libroACsv } from "@/lib/contabilidad/libros-fiscales";

const NO_STORE = { "Cache-Control": "private, no-store" };
const REPORTES = ["ventas", "compras", "iva", "retenciones", "conciliacion"] as const;
/** Reportes fiscales internos por entidad (MIL-ACEL-08 §7). Empresa y usuario salen de la sesión; la entidad se valida y exige autorización fiscal de consulta. NO es ASISTE LIBROS. */
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string; reporte: string }> }) {
  const { slug, reporte } = await ctx.params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) { guard.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return guard.error; }
  try {
    if (!(REPORTES as readonly string[]).includes(reporte)) return NextResponse.json({ error: "Reporte no encontrado." }, { status: 404, headers: NO_STORE });
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!["desde", "hasta", "entidad", "formato"].includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const formato = sp.get("formato");
    if (formato != null && formato !== "csv") throw new AccesoContable("Formato no admitido.", 400);
    const ambito = ambitoDesdeRequest(req, guard.session), e = guard.empresa.id, d = sp.get("desde"), h = sp.get("hasta");
    let datos: unknown, csv: string | null = null;
    if (reporte === "ventas") { const r = await libroVentasEntidad(e, ambito, d, h); datos = r; csv = libroACsv(r); }
    else if (reporte === "compras") { const r = await libroComprasEntidad(e, ambito, d, h); datos = r; csv = libroACsv(r); }
    else if (reporte === "retenciones") { const r = await retencionesIva(e, ambito, d, h); datos = r; csv = csvRetenciones(r); }
    else if (reporte === "conciliacion") { const r = await conciliacionDocumentoPartida(e, ambito, d, h); datos = r; csv = csvConciliacion(r); }
    else datos = await resumenIva(e, ambito, d, h);
    if (formato === "csv") {
      if (csv == null) throw new AccesoContable("Este reporte no tiene exportación CSV.", 400);
      return new NextResponse(csv, { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="reporte-${reporte}-interno.csv"` } });
    }
    return NextResponse.json({ reporte: datos }, { headers: NO_STORE });
  } catch (e) {
    if (e instanceof AccesoContable) return NextResponse.json({ error: e.message }, { status: e.status, headers: NO_STORE });
    if (["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes(String((e as { code?: string }).code))) return NextResponse.json({ error: "Esquema pendiente para reportes fiscales." }, { status: 503, headers: NO_STORE });
    console.error("[reportes-fiscales]", { code: (e as { code?: string })?.code ?? "desconocido" });
    return NextResponse.json({ error: "No se pudo generar el reporte." }, { status: 500, headers: NO_STORE });
  }
}

export const GET = protegerSaturacion(GET_b10);
