import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/borradores";
import { responderListaCsv } from "@/lib/reportes-semanales/http-trazabilidad";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) { const { slug } = await ctx.params; return responderListaCsv(slug, req.url, deps); }
