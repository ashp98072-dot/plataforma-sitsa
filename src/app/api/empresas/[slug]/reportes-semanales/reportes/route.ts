import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/borradores";
import * as h from "@/lib/reportes-semanales/http-borradores";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderLista(slug, new URL(req.url), deps); }
async function POST_b10(req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderCrear(slug, req, deps); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
