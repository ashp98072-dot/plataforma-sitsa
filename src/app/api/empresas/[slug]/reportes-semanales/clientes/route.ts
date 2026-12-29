import { protegerSaturacion } from "@/lib/saturacion-http";
import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import { responderClientes } from "@/lib/reportes-semanales/http";
import { buscarClientesPorNombre, consultarViajes } from "@/lib/reportes-semanales/viajes-consulta";
import { getPool } from "@/lib/db";

type Ctx = { params: Promise<{ slug: string }> };

async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  return responderClientes(slug, new URL(req.url), { guard: requireRepSem, pool: getPool, consultar: consultarViajes, buscar: buscarClientesPorNombre });
}

export const GET = protegerSaturacion(GET_b10);
