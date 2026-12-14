import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/aprobacion";
import * as h from "@/lib/reportes-semanales/http-aprobacion";
import { resolverProveedorFiscal } from "@/lib/reportes-semanales/fiscal-tx";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio, fiscal: resolverProveedorFiscal };
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function GET(_req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderRevision(slug, id, deps); }
export async function POST(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderOperacion(slug, id, req, deps); }
