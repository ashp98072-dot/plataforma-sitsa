import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantCotizaciones, requireTenantCotizacionesCosteo } from "@/lib/tenant";
import { actualizarCotizacion, obtenerCotizacion } from "@/lib/tms/cotizaciones";
import { DOCUMENTOS_EMISOR } from "@/lib/tms/cotizacion-documento";
import { ErrorCosteoVersionConflicto } from "@/lib/tms/cotizacion-costeo-db";
import { creditoCombustibleSchema } from "@/lib/tms/cotizacion-credito-combustible-schema";
import { costeoPayloadSchema, mensajeErrorCosteo, prepararCosteo } from "@/lib/tms/cotizacion-costeo-servicio";

type Ctx = { params: Promise<{ slug: string; id: string }> };

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantCotizaciones(slug, "ver");
  if (guard.error) return guard.error;
  const cotizacion = await obtenerCotizacion(guard.empresa.id, Number(id));
  if (!cotizacion) return NextResponse.json({ error: "Cotización no encontrada." }, { status: 404 });
  return NextResponse.json({ cotizacion });
}

// Ruta/destino adicional a la línea principal — mismo criterio de validación que origen/destino/unidad de la cotización.
const lineaAdicionalSchema = z.object({
  origenTexto: z.string().max(300).nullable().optional(),
  destinoTexto: z.string().max(300).nullable().optional(),
  unidadDescripcion: z.string().max(160).nullable().optional(),
  tarifaCotizada: z.number().positive().max(9999999999.99),
});

const schema = z.object({
  clienteId: z.number().int().positive().optional(),
  rutaId: z.number().int().positive().nullable().optional(),
  origenTexto: z.string().max(300).nullable().optional(),
  destinoTexto: z.string().max(300).nullable().optional(),
  tarifaCotizada: z.number().positive().max(9999999999.99).optional(),
  incluyeIva: z.boolean().optional(),
  fechaEmision: z.string().min(1).optional(),
  fechaVencimiento: z.string().nullable().optional(),
  pilotoIncluido: z.boolean().optional(),
  gpsIncluido: z.boolean().optional(),
  seguroMercaderiaIncluido: z.boolean().optional(),
  seguroTercerosIncluido: z.boolean().optional(),
  servicioRefrigerado: z.boolean().optional(),
  kmIncluidos: z.number().nonnegative().nullable().optional(),
  tarifaKmAdicional: z.number().nonnegative().nullable().optional(),
  condicionesAdicionales: z.string().max(2000).nullable().optional(),
  observaciones: z.string().max(2000).nullable().optional(),
  // FASE 6 — documento comercial. La marca es un catálogo cerrado; atención/cargo/unidad son opcionales.
  documentoEmisor: z.enum(DOCUMENTOS_EMISOR).optional(),
  atencionNombre: z.string().max(160).nullable().optional(),
  atencionTratamiento: z.enum(["Sr.", "Sres.", "Sra.", "Srta."]).nullable().optional(),
  atencionCargo: z.string().max(160).nullable().optional(),
  unidadDescripcion: z.string().max(160).nullable().optional(),
  // PRESENTACIÓN COMERCIAL — snapshot editable del texto del PDF; solo cambia si el PATCH lo trae
  // explícito (mismo criterio que atencionNombre/unidadDescripcion). Sin re-resolución de defaults
  // aquí: cambiar de marca en el formulario y no tocar el mensaje NO lo pisa en silencio.
  mensajeComercial: z.string().max(2000).nullable().optional(),
  cierreComercial: z.string().max(2000).nullable().optional(),
  // COTIZACIONES-CREDITO-COMBUSTIBLE — condiciones de crédito + combustible de referencia (snapshot comercial).
  ...creditoCombustibleSchema,
  // Rutas/destinos adicionales: si se omite, las líneas existentes no se tocan; si se manda
  // (incluido vacío []), reemplaza por completo las líneas adicionales guardadas.
  lineasAdicionales: z.array(lineaAdicionalSchema).max(50).optional(),
  // COTIZACIONES-COSTEO: registra una NUEVA versión del costeo (historial; cada versión es inmutable).
  costeo: costeoPayloadSchema.optional(),
});

/** Solo aplica mientras la cotización está en Borrador — ver actualizarCotizacion en cotizaciones.ts. */
async function PATCH_b10(req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantCotizaciones(slug, "editar");
  if (guard.error) return guard.error;

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  const { costeo, ...cambios } = parsed.data;
  try {
    let preparado = null;
    if (costeo) {
      const guardCosteo = await requireTenantCotizacionesCosteo(slug, "editar");
      if (guardCosteo.error) return guardCosteo.error;
      // El contexto comercial (fecha/tarifa/IVA) es el de la cotización tal como quedará tras este PATCH.
      const actual = await obtenerCotizacion(guard.empresa.id, Number(id));
      if (!actual) return NextResponse.json({ error: "Cotización no encontrada." }, { status: 404 });
      preparado = await prepararCosteo(guard.empresa.id, costeo, {
        fechaEmision: cambios.fechaEmision ?? actual.fechaEmision,
        tarifaCotizada: cambios.tarifaCotizada ?? actual.tarifaCotizada,
        incluyeIva: cambios.incluyeIva ?? actual.incluyeIva,
      });
    }
    const cotizacion = await actualizarCotizacion(guard.empresa.id, Number(id), cambios, preparado, guard.session.username);
    if (!cotizacion) return NextResponse.json({ error: "Cotización no encontrada." }, { status: 404 });
    return NextResponse.json({ mensaje: "Cotización actualizada.", cotizacion });
  } catch (error) {
    if (error instanceof ErrorCosteoVersionConflicto) return NextResponse.json({ error: error.message }, { status: 409 });
    const mensajeCosteo = mensajeErrorCosteo(error);
    if (mensajeCosteo) return NextResponse.json({ error: mensajeCosteo }, { status: 400 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo actualizar la cotización." }, { status: 400 });
  }
}

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
