import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/aprobacion";
import * as h from "@/lib/reportes-semanales/http-aprobacion";
import { resolverProveedorFiscal } from "@/lib/reportes-semanales/fiscal-tx";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio, fiscal: resolverProveedorFiscal };
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(_req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderPolitica(slug, deps); }
async function PUT_b10(req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderConfigurarPolitica(slug, req, deps); }

export const GET = protegerSaturacion(GET_b10);
export const PUT = protegerSaturacion(PUT_b10);
