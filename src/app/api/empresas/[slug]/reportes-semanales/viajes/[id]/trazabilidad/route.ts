import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/trazabilidad";
import { responderTrazabilidad } from "@/lib/reportes-semanales/http-trazabilidad";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
async function GET_b10(_req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) { const { slug, id } = await ctx.params; return responderTrazabilidad(slug, id, deps); }

export const GET = protegerSaturacion(GET_b10);
