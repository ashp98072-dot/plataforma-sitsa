import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/borradores";
import * as h from "@/lib/reportes-semanales/http-borradores";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function GET(_req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderDetalle(slug, id, deps); }
export async function PATCH(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderModificar("editar", slug, id, req, deps); }
