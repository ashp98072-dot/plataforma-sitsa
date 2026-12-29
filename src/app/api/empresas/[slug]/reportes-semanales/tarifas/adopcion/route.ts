import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/tarifas";
import * as h from "@/lib/reportes-semanales/http-tarifas";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string }> };
async function POST_b10(req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderAdoptar(slug, req, deps); }

export const POST = protegerSaturacion(POST_b10);
