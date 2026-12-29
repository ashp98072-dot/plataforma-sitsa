import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantMultas } from "@/lib/tenant";
import { crearRevision, listarRevisiones } from "@/lib/multas/backend";
import { errorMultas } from "@/lib/multas/http";

type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) {
  try {
    const { slug } = await ctx.params;
    const guard = await requireTenantMultas(slug, "ver");
    if (guard.error) return guard.error;
    return NextResponse.json(await listarRevisiones(guard.empresa.id, Object.fromEntries(new URL(req.url).searchParams)), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorMultas(error); }
}
async function POST_b10(req: Request, ctx: Ctx) {
  try {
    const { slug } = await ctx.params;
    const guard = await requireTenantMultas(slug, "crear");
    if (guard.error) return guard.error;
    return NextResponse.json(await crearRevision({ empresaId: guard.empresa.id, usuarioId: guard.session.id,
      usuario: guard.session.username }, await req.json()), { status: 201 });
  } catch (error) { return errorMultas(error); }
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
