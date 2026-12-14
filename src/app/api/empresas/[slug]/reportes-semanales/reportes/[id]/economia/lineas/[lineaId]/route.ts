import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/economia";
import * as h from "@/lib/reportes-semanales/http-economia";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string; id: string; lineaId: string }> };
export async function GET(_req: Request, ctx: Ctx) { const { slug, id, lineaId } = await ctx.params; return h.responderHistorialEco(slug, id, lineaId, deps); }
export async function POST(req: Request, ctx: Ctx) { const { slug, id, lineaId } = await ctx.params; return h.responderCorregir(slug, id, lineaId, req, deps); }
