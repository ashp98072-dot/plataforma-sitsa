import { protegerSaturacion } from "@/lib/saturacion-http";
import { documentoHttp } from "@/lib/flota/cb2/documentos-http";
export const runtime = "nodejs";
type Contexto = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(req: Request, ctx: Contexto) { const p = await ctx.params; return documentoHttp(req, p.slug, p.id); }
async function PATCH_b10(req: Request, ctx: Contexto) { const p = await ctx.params; return documentoHttp(req, p.slug, p.id); }

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
