import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantGastos, requireTenantGastosAutorizar } from "@/lib/tenant";
import { CATEGORIAS_GASTO, METODOS_PAGO_GASTO } from "@/lib/tms/gastos";
import { CONFIG_FONDOS, respuestaErroresZod, respuestaFalloOperacion, conCuentaMovil } from "@/lib/tms/validacion-fondos-gastos";
import {
  actualizarSolicitudFondo,
  cambiarEstadoSolicitudFondo,
  MENSAJE_FIRMA_REQUERIDA_AUTORIZAR,
  obtenerSolicitudFondo,
} from "@/lib/tms/fondos";
import { leerBytesFirmaGuardada } from "@/lib/firmas/usuario-firmas";

type Ctx = { params: Promise<{ slug: string; id: string }> };

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantGastos(slug, "ver");
  if (guard.error) return guard.error;
  const solicitud = await obtenerSolicitudFondo(guard.empresa.id, Number(id));
  if (!solicitud) return NextResponse.json({ error: "Solicitud no encontrada." }, { status: 404 });
  return NextResponse.json({ solicitud });
}

const lineaSchema = conCuentaMovil(z.object({
  // FONDOS FASE 1 — id de una línea YA guardada de esta solicitud (actualización diferencial). El servidor lo valida contra la solicitud y la
  // empresa; sin id = línea nueva. El origen de la línea NO se acepta del cliente (zod descarta cualquier campo no declarado).
  id: z.number().int().positive().optional(),
  categoria: z.enum(CATEGORIAS_GASTO),
  descripcion: z.string().max(300).nullable().optional(),
  cantidad: z.number().positive().max(999999).optional(),
  monto: z.number().positive().max(9999999999.99),
  fechaViaje: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  empleadoId: z.number().int().positive().nullable().optional(),
  vehiculoId: z.number().int().positive().nullable().optional(),
  clienteId: z.number().int().positive().nullable().optional(),
  planId: z.number().int().positive().nullable().optional(),
  empleadoNombreOverride: z.string().trim().max(200).nullable().optional(),
  cuentaOverride: z.string().trim().max(100).nullable().optional(),
  cargoOverride: z.string().trim().max(150).nullable().optional(),
  // FONDOS-GASTOS-METODO-PAGO-1 — ver fondos/route.ts.
  metodoPago: z.enum(METODOS_PAGO_GASTO).nullable().optional(),
}), "cuentaOverride", false);

const schema = z.object({
  accion: z.enum(["autorizar", "rechazar", "liquidar", "editar"]),
  // autorizar (legado, solo el vínculo RRHH opcional — el nombre/firma
  // real ya NUNCA viene del cliente, ver más abajo) / rechazar
  autorizanteEmpleadoId: z.number().int().positive().nullable().optional(),
  motivoRechazo: z.string().max(300).nullable().optional(),
  // SOLICITUD-FONDOS-REPORTE-1 (pendiente 1 del PR #211) — solo para
  // accion:"editar". Mismas líneas que el POST de creación (fondos/route.ts).
  fechaRequerimiento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  entidadRequirenteId: z.number().int().positive().optional(),
  requirenteEmpleadoId: z.number().int().positive().nullable().optional(),
  requirenteNombre: z.string().max(200).nullable().optional(),
  // SOLICITUD-FONDOS-PDF-AUTORIZADO-1 (§3) — ver POST de creación (fondos/route.ts).
  requirenteUsuarioId: z.number().int().positive().nullable().optional(),
  solicitanteUsuarioId: z.number().int().positive().optional(),
  observaciones: z.string().max(300).nullable().optional(),
  lineas: z.array(lineaSchema).min(1).max(40).optional(),
});

/**
 * accion:"autorizar"|"rechazar"|"liquidar" — decisión administrativa
 * (cambia de estado, nunca toca las líneas).
 * accion:"editar" — edita encabezado y/o REEMPLAZA las líneas MIENTRAS
 * la solicitud está Pendiente (actualizarSolicitudFondo valida el
 * estado; aquí solo se enruta).
 */
async function PATCH_b10(req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return respuestaErroresZod(parsed.error, CONFIG_FONDOS, body);
  }
  // Autorizar y rechazar son decisiones independientes de la edición:
  // ambas exigen "gastos_autorizar", sin fallback a gastos/tms. Liquidar
  // y editar conservan el permiso general existente.
  const guard = parsed.data.accion === "autorizar" || parsed.data.accion === "rechazar"
    ? await requireTenantGastosAutorizar(slug, "editar")
    : await requireTenantGastos(slug, "editar");
  if (guard.error) return guard.error;

  try {
    if (parsed.data.accion === "editar") {
      const { fechaRequerimiento, entidadRequirenteId, requirenteEmpleadoId, requirenteNombre, requirenteUsuarioId, solicitanteUsuarioId, observaciones, lineas } = parsed.data;
      if (!entidadRequirenteId) return NextResponse.json({ error: "Empresa requirente requerida." }, { status: 400 });
      const solicitud = await actualizarSolicitudFondo(guard.empresa.id, Number(id), {
        fechaRequerimiento, entidadRequirenteId, requirenteEmpleadoId, requirenteNombre, requirenteUsuarioId, solicitanteUsuarioId, observaciones, lineas,
      }, guard.session.username);
      if (!solicitud) return NextResponse.json({ error: "Solicitud no encontrada." }, { status: 404 });
      return NextResponse.json({ mensaje: "Solicitud actualizada.", solicitud });
    }

    // SOLICITUD-FONDOS-PDF-AUTORIZADO-1 (§2 del ticket) — autorizar EXIGE
    // la firma manuscrita real de "Mi firma" del usuario de sesión (nunca
    // un nombre/firma que el cliente HTTP pretenda mandar). Se verifica
    // ANTES de llamar a cambiarEstadoSolicitudFondo (falla rápido, sin
    // tocar la base de datos si no hay firma) — mismo criterio que
    // autorizarViatico valida su imagen ANTES de la lib (ver
    // .../viaticos/[id]/autorizar/route.ts).
    let autorizante: { usuarioId: number; nombre: string; rol: string | null; imagen: { bytes: ArrayBuffer; original: string } } | null = null;
    if (parsed.data.accion === "autorizar") {
      const bytes = await leerBytesFirmaGuardada(guard.session.id);
      if (!bytes) {
        return NextResponse.json({ error: MENSAJE_FIRMA_REQUERIDA_AUTORIZAR }, { status: 400 });
      }
      autorizante = {
        usuarioId: guard.session.id,
        nombre: guard.session.nombre || guard.session.username,
        rol: guard.session.rol ?? null,
        imagen: bytes,
      };
    }

    const solicitud = await cambiarEstadoSolicitudFondo(guard.empresa.id, Number(id), parsed.data.accion, {
      usuario: guard.session.username,
      autorizanteEmpleadoId: parsed.data.autorizanteEmpleadoId,
      autorizante,
      motivoRechazo: parsed.data.motivoRechazo,
      // Solo llega aquí tras requireTenantGastosAutorizar: el permiso
      // específico habilita autorizar una solicitud propia.
      permitirAutoautorizacion: parsed.data.accion === "autorizar",
    });
    if (!solicitud) return NextResponse.json({ error: "Solicitud no encontrada." }, { status: 404 });
    return NextResponse.json({ mensaje: "Solicitud actualizada.", solicitud });
  } catch (error) {
    return respuestaFalloOperacion(error, "PATCH tms/fondos/[id]");
  }
}

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
