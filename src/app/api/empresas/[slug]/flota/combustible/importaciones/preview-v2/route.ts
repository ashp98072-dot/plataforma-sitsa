import { protegerSaturacion } from "@/lib/saturacion-http";
import { previewProveedorV2Http, proveedoresPreviewV2Http } from "@/lib/flota/combustible-preview-v2-http";

async function GET_b10(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  return proveedoresPreviewV2Http((await ctx.params).slug);
}

async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  return previewProveedorV2Http(req, (await ctx.params).slug);
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
