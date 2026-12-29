import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireFacturacionConfig } from "@/lib/facturacion/acceso";
import { CUESTIONARIO_EMPRESA } from "@/lib/facturacion/cuestionario";
import {
  guardarPerfilEmpresa,
  obtenerPerfilEmpresa,
} from "@/lib/facturacion/repository";

type Ctx = { params: Promise<{ slug: string }> };

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireFacturacionConfig(slug, "ver_empresa");
  if (guard.error) return guard.error;
  const perfil = await obtenerPerfilEmpresa(guard.empresa.id);
  return NextResponse.json({
    cuestionario: CUESTIONARIO_EMPRESA,
    ...perfil,
    empresa: {
      id: guard.empresa.id,
      nombre: guard.empresa.nombre,
      slug: guard.empresa.slug,
    },
  });
}

const schema = z.object({
  respuestas: z.record(
    z.string(),
    z.union([
      z.string(),
      z.number(),
      z.boolean(),
      z.array(z.string()),
      z.null(),
    ]),
  ),
});

async function PUT_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireFacturacionConfig(slug, "editar_empresa");
  if (guard.error) return guard.error;
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  const r = await guardarPerfilEmpresa(
    guard.empresa.id,
    parsed.data.respuestas,
    guard.session.id,
  );
  return NextResponse.json({
    mensaje: "Perfil de facturación de la empresa guardado.",
    completadoPct: r.completadoPct,
  });
}

export const GET = protegerSaturacion(GET_b10);
export const PUT = protegerSaturacion(PUT_b10);
