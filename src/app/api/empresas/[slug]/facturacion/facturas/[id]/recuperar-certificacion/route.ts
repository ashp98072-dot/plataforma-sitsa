import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { query } from "@/lib/db";
import { clasificarFacturasLote } from "@/lib/contabilidad/cxc/estado-contable-factura-lab";
import { recuperarFacturaPendienteLab } from "@/lib/facturacion/recuperacion-certificacion-lab";
import { servicioRecuperacionCertificacion } from "@/lib/facturacion/servicio-recuperacion-certificacion";

type Ctx = { params: Promise<{ slug: string; id: string }> };
const NO_STORE = { "Cache-Control": "private, no-store" };

/** GET: ¿está disponible la recuperación (servicio SIMULADO registrado) y qué clase contable tiene la factura? Solo lectura; la empresa sale de la sesión. */
export async function GET(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "emitir");
  if (guard.error) return guard.error;
  const facturaId = Number(id);
  if (!Number.isInteger(facturaId) || facturaId <= 0) return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  if (!servicioRecuperacionCertificacion()) return NextResponse.json({ disponible: false }, { headers: NO_STORE });
  const clase = (await clasificarFacturasLote(async (sql, p) => (await query(sql, p as never)) as never, guard.empresa.id, [facturaId])).get(facturaId) ?? null;
  return NextResponse.json({ disponible: true, clase }, { headers: NO_STORE });
}

/**
 * Recuperación de una factura EMITIDA sin certificar (laboratorio, certificador SIMULADO): certifica y contabiliza con los escritores existentes (un solo evento/asiento).
 * Sin servicio registrado (producción o sin bandera) → 503. Permiso `facturacion:emitir`; B1 lo aplican los escritores reutilizados. Idempotente por clave.
 */
export async function POST(req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "emitir");
  if (guard.error) return guard.error;
  const facturaId = Number(id);
  if (!Number.isInteger(facturaId) || facturaId <= 0) return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  const servicio = servicioRecuperacionCertificacion();
  if (!servicio) return NextResponse.json({ error: "La recuperación de certificación no está disponible en este entorno." }, { status: 503 });
  const cuerpo = (await req.json().catch(() => null)) as { clave?: unknown } | null;
  const clave = typeof cuerpo?.clave === "string" && /^[A-Za-z0-9._:-]{8,64}$/.test(cuerpo.clave) ? cuerpo.clave : `REC-${guard.empresa.id}-${facturaId}`;
  try {
    const r = await recuperarFacturaPendienteLab({ empresaId: guard.empresa.id, usuarioId: guard.session.id, usuario: guard.session.username }, facturaId, servicio, clave);
    const status = r.estado === "BLOQUEADA" ? 409 : r.estado === "RECHAZO_DEFINITIVO" ? 409 : r.estado === "PENDIENTE_CONFIRMACION" ? 202 : r.estado === "FALLO_TEMPORAL" ? 503 : 200;
    return NextResponse.json(r, { status, headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo recuperar la certificación." }, { status: 500, headers: NO_STORE });
  }
}
