import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/exportacion";
import * as h from "@/lib/reportes-semanales/http-exportacion";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function GET(_req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderHistorialExportaciones(slug, id, deps); }
