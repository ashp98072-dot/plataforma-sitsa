import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { registrarAccesoRespuesta } from "@/lib/contabilidad/acceso-log";
import { requireTenantFacturacion } from "@/lib/tenant";
import { listarCuentasPorCobrar } from "@/lib/facturacion/cuentas-por-cobrar";
import { filtrosDesdeParams } from "@/lib/facturacion/cuentas-por-cobrar-shared";
import { listarEntidadesEmisoras } from "@/lib/facturacion/contexto-factura";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { filtroEntidadFiscal } from "@/lib/facturacion/filtro-entidad-fiscal";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * M-2a — Cuentas por cobrar INFORMATIVA (Cartera abierta / Historial). SOLO LECTURA: este archivo exporta únicamente GET.
 * Permiso: `facturacion:ver` (el mismo de las facturas); la empresa sale de la sesión, nunca de la query string.
 * Fuente única: fact_facturas + fact_pagos (+ confirmaciones como atributo). `cont_cxc` no participa.
 */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;
  const params = new URL(req.url).searchParams;
  const entidad = filtroEntidadFiscal(params);
  if (!entidad.ok) return NextResponse.json({ error: "Entidad inválida o sin autorización fiscal." }, { status: entidad.status });
  const filtros = filtrosDesdeParams(params);
  try {
    const [resultado, entidades] = await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId: entidad.entidadId }, async ids => {
      const [datos, todas] = await Promise.all([listarCuentasPorCobrar(guard.empresa.id, { ...filtros, entidadesPermitidas: ids }), listarEntidadesEmisoras(guard.empresa.id)]);
      return [datos, todas.filter(e => ids.includes(e.id))] as const;
    });
    await registrarAccesoRespuesta(req, { empresaId: guard.empresa.id, entidadId: entidad.entidadId ?? null, usuarioId: guard.session.id, modulo: "facturacion" }, 200);
    return NextResponse.json({ ...resultado, entidades }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) { await registrarAccesoRespuesta(req, { empresaId: guard.empresa.id, entidadId: entidad.entidadId ?? null, usuarioId: guard.session.id, modulo: "facturacion" }, 403); return NextResponse.json({ error: e.message, codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403 }); }
    return NextResponse.json({ error: "No se pudo consultar la cartera." }, { status: 503 });
  }
}

export const GET = protegerSaturacion(GET_b10);
