import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantGastos } from "@/lib/tenant";
import { CLAVE_ENVIO_REGEX } from "@/lib/idempotencia/clave-envio";
import { CATEGORIAS_GASTO, METODOS_PAGO_GASTO } from "@/lib/tms/gastos";
import { ESTADOS_FONDO, crearSolicitudFondo, listarSolicitudesFondo } from "@/lib/tms/fondos";
import { CONFIG_FONDOS, respuestaErroresZod, respuestaFalloOperacion, conCuentaMovil } from "@/lib/tms/validacion-fondos-gastos";

type Ctx = { params: Promise<{ slug: string }> };

async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantGastos(slug, "ver");
  if (guard.error) return guard.error;
  const p = new URL(req.url).searchParams;
  const estado = p.get("estado");
  const requirenteUsuarioId = Number(p.get("requirenteUsuarioId"));
  const solicitudes = await listarSolicitudesFondo(guard.empresa.id, {
    estado: estado && (ESTADOS_FONDO as readonly string[]).includes(estado) ? (estado as (typeof ESTADOS_FONDO)[number]) : undefined,
    fechaDesde: p.get("fechaDesde") || undefined,
    fechaHasta: p.get("fechaHasta") || undefined,
    // REPORTES-FONDOS-PDF-TABULAR-1 — mismo filtro que ya usan las
    // exportaciones (ver filtrosReporteGastosDesdeUrl), ahora también en
    // el listado en pantalla.
    requirenteUsuarioId: Number.isInteger(requirenteUsuarioId) && requirenteUsuarioId > 0 ? requirenteUsuarioId : undefined,
  });
  return NextResponse.json(
    { solicitudes, estados: ESTADOS_FONDO },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

const lineaSchema = conCuentaMovil(z.object({
  categoria: z.enum(CATEGORIAS_GASTO),
  descripcion: z.string().max(300).nullable().optional(),
  cantidad: z.number().positive().max(999999).optional(),
  monto: z.number().positive().max(9999999999.99),
  // SOLICITUD-FONDOS-REPORTE-1: relaciones OPCIONALES — el servidor
  // resuelve y congela el snapshot legible (nombre/cargo/placa/cliente),
  // nunca se acepta uno enviado por el cliente HTTP (ver
  // resolverSnapshotLineaTx en fondos.ts).
  fechaViaje: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  empleadoId: z.number().int().positive().nullable().optional(),
  vehiculoId: z.number().int().positive().nullable().optional(),
  clienteId: z.number().int().positive().nullable().optional(),
  planId: z.number().int().positive().nullable().optional(),
  empleadoNombreOverride: z.string().trim().max(200).nullable().optional(),
  cuentaOverride: z.string().trim().max(100).nullable().optional(),
  cargoOverride: z.string().trim().max(150).nullable().optional(),
  // FONDOS-GASTOS-METODO-PAGO-1 — mismo catálogo que Gastos, elegido
  // directamente por línea (no es un override de snapshot). La
  // validación de "Transferencia móvil" (obligatorio, 8-15 dígitos) vive
  // en normalizarDestinoPago (gastos.ts), reutilizada por fondos.ts.
  metodoPago: z.enum(METODOS_PAGO_GASTO).nullable().optional(),
}), "cuentaOverride", false);

const schema = z.object({
  entidadRequirenteId: z.number().int().positive(),
  requirenteEmpleadoId: z.number().int().positive().nullable().optional(),
  requirenteNombre: z.string().max(200).nullable().optional(),
  // SOLICITUD-FONDOS-PDF-AUTORIZADO-1 (§3 del ticket) — requirente
  // OPCIONAL asociado a un usuario real del sistema (seleccionable desde
  // el catálogo, ver /tms/gastos/catalogos): permite que el PDF muestre
  // su nombre real + firma manuscrita. Se valida contra esta empresa y
  // se resuelve del lado del servidor en crearSolicitudFondo — nunca se
  // confía en el nombre/firma que el cliente pretenda asociarle.
  requirenteUsuarioId: z.number().int().positive().nullable().optional(),
  solicitanteUsuarioId: z.number().int().positive(),
  fechaRequerimiento: z.string().min(1),
  observaciones: z.string().max(300).nullable().optional(),
  // Clave de envío (idempotencia): OPCIONAL en la primera ventana de despliegue; el frontend nuevo siempre la envía.
  claveIdempotencia: z.string().regex(CLAVE_ENVIO_REGEX, "La clave de envío no es válida.").optional(),
  lineas: z.array(lineaSchema).min(1).max(40),
});

async function POST_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantGastos(slug, "crear");
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    // Errores claros por campo/línea ("Línea 2 — Monto: debe ser mayor que Q0."); `error` se conserva por compatibilidad.
    return respuestaErroresZod(parsed.error, CONFIG_FONDOS, body);
  }
  try {
    // SOLICITUD-FONDOS-PDF-AUTORIZADO-1 (§1 del ticket) — identidad real
    // de sesión (nunca del cliente): nombre real primero, username solo
    // si el usuario no tiene nombre real cargado, mismo criterio que
    // autorizarViatico. crearSolicitudFondo captura su firma de "Mi
        // "Mi firma" si existe (best-effort, no bloquea la creación si no la tiene).
    const solicitud = await crearSolicitudFondo(guard.empresa.id, parsed.data, guard.session.username);
    return NextResponse.json({ mensaje: "Solicitud de fondo creada.", solicitud });
  } catch (error) {
    return respuestaFalloOperacion(error, "POST tms/fondos");
  }
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
