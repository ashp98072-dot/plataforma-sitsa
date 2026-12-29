import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/trazabilidad";
import { responderConsistencia } from "@/lib/reportes-semanales/http-trazabilidad";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { const { slug } = await ctx.params; return responderConsistencia(slug, req.url, deps); }

export const GET = protegerSaturacion(GET_b10);
