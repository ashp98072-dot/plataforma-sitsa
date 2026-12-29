import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantProgramacionOTms } from "@/lib/tenant";
import { listarCerradosPendientesLiquidacion } from "@/lib/tms/cargos-adicionales";
import { respuestaDeExcepcion } from "@/lib/validacion-formulario";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * LIQUIDACIÓN DE VIAJES, FASE 4 — vista «Cerrados pendientes de liquidación» de Ajustes rápidos: viajes `Cerrado` con liquidación
 * `REPORTE_RECIBIDO` o `EN_AJUSTE` (y, opcionalmente con `?incluirLiquidados=1`, los `LIQUIDADO` de los últimos 30 días, con cargos
 * bloqueados). Acotada (máx. 200 filas) y por empresa de la sesión; NO devuelve el histórico Cerrado ni altera la lista normal de
 * Programación. Solo lectura; misma visibilidad que el listado de viajes.
 */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantProgramacionOTms(slug, "ver");
  if (guard.error) return guard.error;
  if (process.env.MIL06_ESTADOS_LAB === "si") return NextResponse.json({ error: "Resumen financiero no disponible sin autorización fiscal individual." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
  const incluirLiquidados = new URL(req.url).searchParams.get("incluirLiquidados") === "1";
  try {
    return NextResponse.json(await listarCerradosPendientesLiquidacion(guard.empresa.id, { incluirLiquidados }));
  } catch (e) {
    const f = respuestaDeExcepcion(e);
    return NextResponse.json(f.cuerpo, { status: f.status });
  }
}

export const GET = protegerSaturacion(GET_b10);
