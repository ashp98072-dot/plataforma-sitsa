import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/economia";
import * as h from "@/lib/reportes-semanales/http-economia";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function POST(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderCalcular(slug, id, req, deps); }
