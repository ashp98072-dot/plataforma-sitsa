import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantRrhh } from "@/lib/tenant";
import { infoCodigoParaMarcaje } from "@/lib/rrhh/marcajes";

type Ctx = { params: Promise<{ slug: string }> };

async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantRrhh(slug, "marcajes", "ver");
  if (guard.error) return guard.error;
  const url = new URL(req.url);
  const dpi = url.searchParams.get("dpi") ?? url.searchParams.get("codigo") ?? "";
  const info = await infoCodigoParaMarcaje(guard.empresa.id, dpi);
  return NextResponse.json({ info });
}

export const GET = protegerSaturacion(GET_b10);
