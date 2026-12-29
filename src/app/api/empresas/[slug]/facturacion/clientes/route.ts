import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireFacturacionConfig } from "@/lib/facturacion/acceso";
import { resumenPerfilesClientes } from "@/lib/facturacion/repository";

type Ctx = { params: Promise<{ slug: string }> };

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireFacturacionConfig(slug, "ver_requisitos");
  if (guard.error) return guard.error;
  const clientes = await resumenPerfilesClientes(guard.empresa.id);
  return NextResponse.json(
    { clientes },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = protegerSaturacion(GET_b10);
