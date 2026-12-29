import { protegerSaturacion } from "@/lib/saturacion-http";
import { tercerosHttp } from "@/lib/flota/cb2/terceros-http";
type Contexto = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Contexto) { return tercerosHttp(req, (await ctx.params).slug); }
async function POST_b10(req: Request, ctx: Contexto) { return tercerosHttp(req, (await ctx.params).slug); }
async function PATCH_b10(req: Request, ctx: Contexto) { return tercerosHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
