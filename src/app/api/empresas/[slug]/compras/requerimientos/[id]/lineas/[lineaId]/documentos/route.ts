import { protegerSaturacion } from "@/lib/saturacion-http";
import { lineaDocumentosGet, lineaDocumentoSubir } from "@/lib/compras/linea-documentos-api";
type Ctx = { params: Promise<{ slug: string; id: string; lineaId: string }> };
async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id, lineaId } = await ctx.params;
  return lineaDocumentosGet(slug, id, lineaId);
}
async function POST_b10(req: Request, ctx: Ctx) {
  const { slug, id, lineaId } = await ctx.params;
  return lineaDocumentoSubir(req, slug, id, lineaId);
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
