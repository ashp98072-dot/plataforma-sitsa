import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import * as servicio from "@/lib/reportes-semanales/exportacion";
import * as h from "@/lib/reportes-semanales/http-exportacion";
import { getPool } from "@/lib/db";
const deps = { guard: requireRepSem, pool: getPool, servicio };
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const { slug } = await ctx.params; return h.responderPlantillasCliente(slug, new URL(req.url).searchParams.get("clienteId"), deps); }

export const GET = protegerSaturacion(GET_b10);
