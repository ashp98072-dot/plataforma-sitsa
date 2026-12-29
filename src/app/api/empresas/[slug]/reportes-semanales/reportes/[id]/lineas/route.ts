import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/borradores";
import * as h from "@/lib/reportes-semanales/http-borradores";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function POST_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderModificar("incorporar", slug, id, req, deps); }

export const POST = protegerSaturacion(POST_b10);
