import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantGastos } from "@/lib/tenant";
import { CATEGORIAS_GASTO, METODOS_PAGO_GASTO, actualizarGasto, obtenerGasto } from "@/lib/tms/gastos";
import { CONFIG_GASTOS, respuestaErroresZod, respuestaFalloOperacion, conCuentaMovil } from "@/lib/tms/validacion-fondos-gastos";

type Ctx = { params: Promise<{ slug: string; id: string }> };

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantGastos(slug, "ver");
  if (guard.error) return guard.error;
  const gasto = await obtenerGasto(guard.empresa.id, Number(id));
  if (!gasto) return NextResponse.json({ error: "Gasto no encontrado." }, { status: 404 });
  return NextResponse.json({ gasto });
}

/** GASTOS-MULTIPLES-LINEAS-1 — mismo schema de línea que el POST de creación (gastos/route.ts). */
const lineaSchema = conCuentaMovil(z.object({
  categoria: z.enum(CATEGORIAS_GASTO),
  descripcion: z.string().max(300).nullable().optional(),
  cantidad: z.number().positive().max(999999).optional(),
  monto: z.number().positive().max(9999999999.99),
  metodoPago: z.enum(METODOS_PAGO_GASTO).nullable().optional(),
  numeroCuentaPago: z.string().max(80).nullable().optional(),
  fechaViaje: z.string().nullable().optional(),
  empleadoId: z.number().int().positive().nullable().optional(),
  vehiculoId: z.number().int().positive().nullable().optional(),
  clienteId: z.number().int().positive().nullable().optional(),
  planId: z.number().int().positive().nullable().optional(),
}), "numeroCuentaPago", true);

const schema = z.object({
  fechaSolicitud: z.string().min(1).optional(),
  fechaViaje: z.string().nullable().optional(),
  empleadoId: z.number().int().positive().nullable().optional(),
  vehiculoId: z.number().int().positive().nullable().optional(),
  clienteId: z.number().int().positive().nullable().optional(),
  planId: z.number().int().positive().nullable().optional(),
  categoria: z.enum(CATEGORIAS_GASTO).optional(),
  descripcion: z.string().max(300).nullable().optional(),
  cantidad: z.number().positive().max(999999).optional(),
  monto: z.number().positive().max(9999999999.99).optional(),
  metodoPago: z.enum(METODOS_PAGO_GASTO).nullable().optional(),
  numeroCuentaPago: z.string().max(80).nullable().optional(),
  tieneFactura: z.boolean().optional(),
  observaciones: z.string().max(300).nullable().optional(),
  activo: z.boolean().optional(),
  /** GASTOS-ADMINISTRATIVO-1 (Fase 3) — ver POST de creación (gastos/route.ts). */
  entidadRequirenteId: z.number().int().positive().optional(),
  requirenteEmpleadoId: z.number().int().positive().nullable().optional(),
  requirenteNombre: z.string().max(200).nullable().optional(),
  requirenteUsuarioId: z.number().int().positive().nullable().optional(),
  solicitanteUsuarioId: z.number().int().positive().nullable().optional(),
  /**
   * GASTOS-MULTIPLES-LINEAS-1 — semántica de PATCH (decisión #2,
   * aprobada): ausente = no modificar líneas; con elementos = reemplazo
   * total transaccional (actualizarGasto); `.min(1)` rechaza aquí mismo
   * un array vacío como error de validación — NUNCA se interpreta como
   * "borrar todas las líneas silenciosamente" (esa conversión no se
   * implementa en esta fase).
   */
  lineas: z.array(lineaSchema).min(1).optional(),
});

async function PATCH_b10(req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantGastos(slug, "editar");
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return respuestaErroresZod(parsed.error, CONFIG_GASTOS, body);
  }
  try {
    const gasto = await actualizarGasto(guard.empresa.id, Number(id), parsed.data);
    if (!gasto) return NextResponse.json({ error: "Gasto no encontrado." }, { status: 404 });
    return NextResponse.json({ mensaje: "Gasto actualizado.", gasto });
  } catch (error) {
    return respuestaFalloOperacion(error, "PATCH tms/gastos/[id]");
  }
}

/** "Eliminar" = desactivar (activo=0) — nunca DELETE físico, mismo criterio que contactos/rutas. */
async function DELETE_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantGastos(slug, "eliminar");
  if (guard.error) return guard.error;
  const gasto = await actualizarGasto(guard.empresa.id, Number(id), { activo: false });
  if (!gasto) return NextResponse.json({ error: "Gasto no encontrado." }, { status: 404 });
  return NextResponse.json({ mensaje: "Gasto desactivado.", gasto });
}

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
export const DELETE = protegerSaturacion(DELETE_b10);
