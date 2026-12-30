import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import { responderClientes } from "@/lib/reportes-semanales/http";
import { buscarClientesPorNombre, consultarViajes } from "@/lib/reportes-semanales/viajes-consulta";
import { getPool } from "@/lib/db";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  return responderClientes(slug, new URL(req.url), { guard: requireRepSem, pool: getPool, consultar: consultarViajes, buscar: buscarClientesPorNombre });
}
