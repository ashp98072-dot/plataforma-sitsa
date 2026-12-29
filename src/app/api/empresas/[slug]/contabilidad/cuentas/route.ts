import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { crearRegistro, errorRegistro } from "@/lib/contabilidad/registros";

import { ambitoDesdeRequest, consultarLibro, errorAmbito } from "@/lib/contabilidad/ambito";

type Ctx = { params: Promise<{ slug: string }> };

async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return guard.error;
  try {
    const rows = await consultarLibro("cuentas", guard.empresa.id, ambitoDesdeRequest(req, guard.session));
    return NextResponse.json({ cuentas: rows }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return errorAmbito(error) ?? NextResponse.json({ error: "No se pudo consultar el libro." }, { status: 500 });
  }
}

async function POST_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantModulo(slug, "contabilidad", true);
  if (guard.error) return guard.error;
  const body = await req.json().catch(() => null);
  try {
    const id = await crearRegistro("cuentas", guard.empresa.id, guard.session.username, body, ambitoDesdeRequest(req, guard.session));
    return NextResponse.json({ id, mensaje: "Cuenta creada." });
  } catch (error) { return errorRegistro(error); }
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
