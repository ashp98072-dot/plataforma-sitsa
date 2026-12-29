import { protegerSaturacion } from "@/lib/saturacion-http";
import { lineaDocumentoRetirar, lineaDocumentoServir } from "@/lib/compras/linea-documentos-api";
type Ctx = { params: Promise<{ slug: string; docId: string }> };
async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, docId } = await ctx.params;
  return lineaDocumentoServir(slug, docId);
}
async function DELETE_b10(req: Request, ctx: Ctx) {
  const { slug, docId } = await ctx.params;
  return lineaDocumentoRetirar(req, slug, docId);
}

export const GET = protegerSaturacion(GET_b10);
export const DELETE = protegerSaturacion(DELETE_b10);
