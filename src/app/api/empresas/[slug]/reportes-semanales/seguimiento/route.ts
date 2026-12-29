import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/seguimiento";
import { responderSeguimiento } from "@/lib/reportes-semanales/http-seguimiento";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) { const { slug } = await ctx.params; return responderSeguimiento(slug, req.url, deps); }
