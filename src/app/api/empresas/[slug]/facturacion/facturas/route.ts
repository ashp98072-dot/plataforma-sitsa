import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { registrarAccesoRespuesta } from "@/lib/contabilidad/acceso-log";
import { z } from "zod";
import { requireTenantFacturacion } from "@/lib/tenant";
import { crearFactura, listarFacturas, type EstadoAdminFactura } from "@/lib/facturacion/facturas";
import { fact4CamposSchema, resolverEntradaFact4 } from "@/lib/facturacion/entrada-fact4";
import { AccesoFiscalB1, conAccionFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { filtroEntidadFiscal } from "@/lib/facturacion/filtro-entidad-fiscal";
import { listarCuentasBancarias } from "@/lib/facturacion/contexto-factura";

type Ctx = { params: Promise<{ slug: string }> };

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const ESTADOS: EstadoAdminFactura[] = ["Borrador", "Emitida", "Anulada"];

const lineaSchema = z.object({
  planId: z.number().int().positive(),
  montoAsignado: z.number().nonnegative().optional(),
  // Tratamiento de IVA de ESTA línea (true = ya incluido en la tarifa, false = se agrega). Explícito y por línea: una misma
  // factura puede mezclar ambos. Sin valor por defecto en el servidor.
  precioIncluyeIva: z.boolean(),
});
const crearSchema = z.object({
  clienteId: z.number().int().positive(),
  planes: z.array(lineaSchema).min(1),
  numeroFactura: z.string().trim().max(60).optional().nullable(),
  fechaEmision: z.string().regex(FECHA_RE).optional().nullable(),
  observaciones: z.string().trim().max(2000).optional().nullable(),
  // FACT-4: líneas agrupables, condición de pago, banco, entidad y retención. Todo opcional por compatibilidad.
  ...fact4CamposSchema,
});

/** FACT-1 — lectura: facturacion:ver. Nunca requiere tms:ver. */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;

  const p = new URL(req.url).searchParams;
  const entidad = filtroEntidadFiscal(p);
  if (!entidad.ok) return NextResponse.json({ error: "Entidad inválida o sin autorización fiscal." }, { status: entidad.status });
  const clienteId = Number(p.get("clienteId"));
  const estadoAdmin = p.get("estadoAdmin");
  const page = Number(p.get("page"));
  const pageSize = Number(p.get("pageSize"));
  try {
  const resultado = await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId: entidad.entidadId }, ids => listarFacturas(guard.empresa.id, {
    entidadesPermitidas: ids,
    clienteId: Number.isInteger(clienteId) && clienteId > 0 ? clienteId : undefined,
    estadoAdmin: estadoAdmin && (ESTADOS as string[]).includes(estadoAdmin) ? (estadoAdmin as EstadoAdminFactura) : undefined,
    fechaDesde: p.get("fechaDesde") && FECHA_RE.test(p.get("fechaDesde")!) ? p.get("fechaDesde")! : undefined,
    fechaHasta: p.get("fechaHasta") && FECHA_RE.test(p.get("fechaHasta")!) ? p.get("fechaHasta")! : undefined,
    page: Number.isInteger(page) && page > 0 ? page : undefined,
    pageSize: Number.isInteger(pageSize) && pageSize > 0 ? pageSize : undefined,
  }));
  await registrarAccesoRespuesta(req, { empresaId: guard.empresa.id, entidadId: entidad.entidadId ?? null, usuarioId: guard.session.id, modulo: "facturacion" }, 200);   // R04 (laboratorio)
  return NextResponse.json(
    { facturas: resultado.items, totalReal: resultado.totalReal, page: resultado.page, pageSize: resultado.pageSize },
    { headers: { "Cache-Control": "private, no-store" } },
  );
  } catch (e) {
    if (e instanceof AccesoFiscalB1) { await registrarAccesoRespuesta(req, { empresaId: guard.empresa.id, entidadId: entidad.entidadId ?? null, usuarioId: guard.session.id, modulo: "facturacion" }, 403); return NextResponse.json({ error: e.message, codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403 }); }
    return NextResponse.json({ error: "No se pudo consultar las facturas." }, { status: 503 });
  }
}

/** Crea SIEMPRE como Borrador. facturacion:crear. */
async function POST_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "crear");
  if (guard.error) return guard.error;

  const parsed = crearSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  const d = parsed.data;

  let fact4: Awaited<ReturnType<typeof resolverEntradaFact4>>;
  try {
    fact4 = await conAccionFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, accion: "gestion" }, async ids => {
      const r = await resolverEntradaFact4({ slug, empresaId: guard.empresa.id, clienteId: d.clienteId, entrada: d });
      if (!r.ok) return r;
      const destino = r.datos.entidadId ?? (r.datos.cuentaBancariaId == null ? null :
        (await listarCuentasBancarias(guard.empresa.id)).find(c => c.id === r.datos.cuentaBancariaId)?.entidadId ?? null);
      if (destino == null || !ids.includes(destino)) throw new AccesoFiscalB1();
      return r;
    });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: "Sin autorización fiscal." }, { status: 403 });
    return NextResponse.json({ error: "No se pudo preparar la factura." }, { status: 503 });
  }
  if (!fact4.ok) return NextResponse.json({ error: fact4.error }, { status: fact4.status });

  const resultado = await crearFactura(
    { empresaId: guard.empresa.id, usuarioId: guard.session.id, usuario: guard.session.username },
    {
      clienteId: d.clienteId,
      planes: d.planes,
      numeroFactura: d.numeroFactura ?? null,
      fechaEmision: d.fechaEmision ?? null,
      observaciones: d.observaciones ?? null,
      ...fact4.datos,
    },
  );
  if (!resultado.ok) {
    return NextResponse.json({ error: resultado.error }, { status: resultado.status });
  }
  return NextResponse.json({ id: resultado.facturaId, mensaje: "Factura creada como Borrador." }, { status: 201 });
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
