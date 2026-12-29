import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "@/lib/contabilidad/ambito";
import { libroACsv, libroCompras, libroVentas } from "@/lib/contabilidad/libros-fiscales";

const NO_STORE = { "Cache-Control": "private, no-store" };
/** Consulta de libros fiscales (formato interno sintético; NO es ASISTE LIBROS). Empresa y usuario salen de la sesión; compras exige `?entidad=` validada. */
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string; libro: string }> }) {
  const { slug, libro } = await ctx.params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) { guard.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return guard.error; }
  try {
    if (libro !== "ventas" && libro !== "compras") return NextResponse.json({ error: "Libro no encontrado." }, { status: 404, headers: NO_STORE });
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!["desde", "hasta", "entidad", "formato"].includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const resultado = libro === "ventas"
      ? await libroVentas(guard.empresa.id, sp.get("desde"), sp.get("hasta"))
      : await libroCompras(guard.empresa.id, ambitoDesdeRequest(req, guard.session).entidadId, sp.get("desde"), sp.get("hasta"));
    if (sp.get("formato") === "csv") return new NextResponse(libroACsv(resultado), { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="libro-${libro}-interno-sintetico.csv"` } });
    return NextResponse.json({ libro: resultado }, { headers: NO_STORE });
  } catch (e) {
    if (e instanceof AccesoContable) return NextResponse.json({ error: e.message }, { status: e.status, headers: NO_STORE });
    if (["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes(String((e as { code?: string }).code))) return NextResponse.json({ error: "Esquema pendiente para libros fiscales." }, { status: 503, headers: NO_STORE });
    console.error("[libros-fiscales]", { code: (e as { code?: string })?.code ?? "desconocido" });
    return NextResponse.json({ error: "No se pudo generar el libro." }, { status: 500, headers: NO_STORE });
  }
}

export const GET = protegerSaturacion(GET_b10);
