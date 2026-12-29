import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFlotaCombustible } from "@/lib/tenant";
import { listarImportaciones } from "@/lib/flota/combustible-importaciones";
import { importarCombustibleHttp } from "@/lib/flota/combustible-importaciones-http";
async function GET_b10(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const g = await requireTenantFlotaCombustible((await ctx.params).slug, "ver"); if (g.error) return g.error;
  return NextResponse.json({ items: await listarImportaciones(g.empresa.id) }, { headers: { "Cache-Control": "private, no-store" } });
}
async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return importarCombustibleHttp(req, (await ctx.params).slug, true); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
