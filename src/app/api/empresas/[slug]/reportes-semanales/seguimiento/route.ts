import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as seguimiento from "@/lib/reportes-semanales/seguimiento";
import { centroControl } from "@/lib/reportes-semanales/centro-control";
import { responderSeguimiento } from "@/lib/reportes-semanales/http-seguimiento";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio: { ...seguimiento, centroControl } };
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { const { slug } = await ctx.params; return responderSeguimiento(slug, req.url, deps); }

export const GET = protegerSaturacion(GET_b10);
