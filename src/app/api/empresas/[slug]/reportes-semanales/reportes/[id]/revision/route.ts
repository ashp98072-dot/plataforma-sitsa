import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/aprobacion";
import * as h from "@/lib/reportes-semanales/http-aprobacion";
import { resolverProveedorFiscal } from "@/lib/reportes-semanales/fiscal-tx";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio, fiscal: resolverProveedorFiscal };
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(_req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderRevision(slug, id, deps); }
async function POST_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderOperacion(slug, id, req, deps); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
