import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/borradores";
import * as h from "@/lib/reportes-semanales/http-borradores";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function GET_b10(_req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderDetalle(slug, id, deps); }
async function PATCH_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderModificar("editar", slug, id, req, deps); }

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
