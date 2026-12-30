import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/borradores";
import * as h from "@/lib/reportes-semanales/http-borradores";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderLista(slug, new URL(req.url), deps); }
export async function POST(req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderCrear(slug, req, deps); }
