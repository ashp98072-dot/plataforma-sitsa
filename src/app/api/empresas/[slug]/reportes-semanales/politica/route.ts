import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/aprobacion";
import * as h from "@/lib/reportes-semanales/http-aprobacion";
import { resolverProveedorFiscal } from "@/lib/reportes-semanales/fiscal-tx";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio, fiscal: resolverProveedorFiscal };
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(_req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderPolitica(slug, deps); }
export async function PUT(req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderConfigurarPolitica(slug, req, deps); }
