import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantRrhh } from "@/lib/tenant";
import {
  actualizarEstadoPeriodo,
  calcularCuadre,
  cancelarPeriodo,
  generarLineasPeriodo,
  listarLineas,
  marcarPagos,
  obtenerPeriodo,
  autorizarPeriodoPlanilla,
} from "@/lib/rrhh/planillas";
import { normalizarFormaPago } from "@/lib/rrhh/contratos-pago";
import { listarCuotasAplicadasPeriodoDetalle } from "@/lib/rrhh/descuentos";

type Ctx = { params: Promise<{ slug: string; id: string }> };

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantRrhh(slug, "planillas", "ver");
  if (guard.error) return guard.error;
  const periodoId = Number(id);
  if (!Number.isFinite(periodoId)) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }
  const periodo = await obtenerPeriodo(guard.empresa.id, periodoId);
  if (!periodo) {
    return NextResponse.json({ error: "Periodo no encontrado." }, { status: 404 });
  }
  const [lineas, descuentosDetallePorEmpleado] = await Promise.all([
    listarLineas(guard.empresa.id, periodoId),
    listarCuotasAplicadasPeriodoDetalle(guard.empresa.id, periodoId),
  ]);
  for (const l of lineas) {
    if (l.conceptosSnapshot) descuentosDetallePorEmpleado[l.empleadoId] = [...l.conceptosSnapshot.cuotas, ...l.conceptosSnapshot.manuales, ...l.conceptosSnapshot.descuentosLegado, ...(l.conceptosSnapshot.faltas ?? [])];
  }
  return NextResponse.json({
    periodo,
    lineas,
    descuentosDetallePorEmpleado,
    cuadre: calcularCuadre(lineas),
  });
}

const patchSchema = z.object({
  accion: z.enum([
    "generar",
    "marcar_pagados",
    "marcar_pendientes",
    "cerrar",
    "autorizar",
    "reabrir",
    "cancelar",
  ]),
  formaPago: z
    .enum(["efectivo", "cheque", "transferencia", "todas"])
    .optional(),
  conservarPagos: z.boolean().optional(),
  // Obligatorio al cancelar o reabrir, también validado en el servicio.
  motivo: z.string().trim().max(1000).optional(),
});

async function POST_b10(req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantRrhh(slug, "planillas", "editar");
  if (guard.error) return guard.error;
  const periodoId = Number(id);
  if (!Number.isFinite(periodoId)) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Acción inválida." }, { status: 400 });
  }
  const periodo = await obtenerPeriodo(guard.empresa.id, periodoId);
  if (!periodo) {
    return NextResponse.json({ error: "Periodo no encontrado." }, { status: 404 });
  }

  try {
    const { accion } = parsed.data;
    if (accion === "generar") {
      const r = await generarLineasPeriodo(guard.empresa.id, periodoId, {
        conservarPagos: parsed.data.conservarPagos !== false,
        usuario: guard.session.username,
      });
      const [lineas, descuentosDetallePorEmpleado] = await Promise.all([
        listarLineas(guard.empresa.id, periodoId),
        listarCuotasAplicadasPeriodoDetalle(guard.empresa.id, periodoId),
      ]);
      for (const l of lineas) {
        if (l.conceptosSnapshot) descuentosDetallePorEmpleado[l.empleadoId] = [...l.conceptosSnapshot.cuotas, ...l.conceptosSnapshot.manuales, ...l.conceptosSnapshot.descuentosLegado, ...(l.conceptosSnapshot.faltas ?? [])];
      }
      return NextResponse.json({
        mensaje:
          `Planilla generada: ${r.generadas} empleado(s).` +
          (r.cuotasAplicadas > 0
            ? ` ${r.cuotasAplicadas} cuota(s) de descuento aplicada(s) (Q${r.totalCuotasAplicado.toFixed(2)}).`
            : "") +
          (r.horasExtraAplicadas > 0
            ? ` ${r.horasExtraAplicadas} registro(s) de horas extra aplicado(s) (${r.totalHorasExtraHoras.toFixed(2)}h, Q${r.totalHorasExtraMonto.toFixed(2)}).`
            : "") +
          (r.empleadosSinIgssQ1 > 0
            ? ` Aviso: ${r.empleadosSinIgssQ1} empleado(s) sin primera quincena generada; se aplicó la mitad mensual en esta segunda quincena.`
            : ""),
        generadas: r.generadas,
        cuotasAplicadas: r.cuotasAplicadas,
        totalCuotasAplicado: r.totalCuotasAplicado,
        empleadosSinIgssQ1: r.empleadosSinIgssQ1,
        horasExtraAplicadas: r.horasExtraAplicadas,
        totalHorasExtraHoras: r.totalHorasExtraHoras,
        totalHorasExtraMonto: r.totalHorasExtraMonto,
        periodo: await obtenerPeriodo(guard.empresa.id, periodoId),
        lineas,
        descuentosDetallePorEmpleado,
        cuadre: calcularCuadre(lineas),
      });
    }
    if (accion === "marcar_pagados" || accion === "marcar_pendientes") {
      const forma =
        parsed.data.formaPago && parsed.data.formaPago !== "todas"
          ? normalizarFormaPago(parsed.data.formaPago)
          : "todas";
      const n = await marcarPagos(guard.empresa.id, periodoId, {
        formaPago: forma,
        estadoPago: accion === "marcar_pagados" ? "Pagado" : "Pendiente",
        soloPendientes: accion === "marcar_pagados",
      });
      const lineas = await listarLineas(guard.empresa.id, periodoId);
      return NextResponse.json({
        mensaje: `${n} línea(s) actualizada(s).`,
        lineas,
        cuadre: calcularCuadre(lineas),
      });
    }
    if (accion === "autorizar" || accion === "cerrar") {
      await autorizarPeriodoPlanilla(guard.empresa.id, periodoId, guard.session.username);
      return NextResponse.json({
        mensaje: "Planilla autorizada y cerrada.",
        periodo: await obtenerPeriodo(guard.empresa.id, periodoId),
      });
    }
    if (accion === "reabrir") {
      await actualizarEstadoPeriodo(guard.empresa.id, periodoId, "Generada", {
        usuario: guard.session.username,
        motivo: parsed.data.motivo,
      });
      return NextResponse.json({
        mensaje: "Planilla reabierta.",
        periodo: await obtenerPeriodo(guard.empresa.id, periodoId),
      });
    }
    if (accion === "cancelar") {
      const r = await cancelarPeriodo(
        guard.empresa.id,
        periodoId,
        parsed.data.motivo ?? "",
        guard.session.username,
      );
      if (!r.ok) {
        const status = r.motivo === "no_encontrado" ? 404 : 409;
        return NextResponse.json({ error: r.mensaje }, { status });
      }
      return NextResponse.json({
        mensaje: "Periodo cancelado. Sus cuotas y horas extra no pagadas vuelven a estar disponibles; las líneas se conservan como histórico.",
        periodo: await obtenerPeriodo(guard.empresa.id, periodoId),
      });
    }
    return NextResponse.json({ error: "Acción no soportada." }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Error en planilla.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
