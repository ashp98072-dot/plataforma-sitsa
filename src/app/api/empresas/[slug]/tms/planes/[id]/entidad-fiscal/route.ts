import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { RowDataPacket } from "mysql2/promise";
import { requireTenantProgramacion } from "@/lib/tenant";
import { AccesoFiscalB1, conAccionFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { asignarEntidadFiscalViaje, ErrorAtribucionFiscalViaje } from "@/lib/tms/atribucion-fiscal-viaje";
import { ErrorTransaccionFiscal } from "@/lib/contabilidad/fiscal-transaccion";

type Ctx = { params: Promise<{ slug: string; id: string }> };
const esquema = z.object({ entidadId: z.number().int().positive(), motivo: z.string().trim().min(1).max(500) });
// Bloqueo de desarrollo: retirar solo tras acreditar todos los escritores económicos.
const ESCRITURA_INTEGRADA = false;

async function PATCH_b10(req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantProgramacion(slug, "editar");
  if (guard.error) return guard.error;
  const planId = Number(id), parsed = esquema.safeParse(await req.json().catch(() => null));
  if (!Number.isSafeInteger(planId) || planId <= 0 || !parsed.success) return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  if (!ESCRITURA_INTEGRADA) return NextResponse.json({ error: "La atribución fiscal aún no está disponible.", codigo: "INTEGRACION_PENDIENTE" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  try {
    await asignarEntidadFiscalViaje({ empresaId: guard.empresa.id, usuarioId: guard.session.id, planId, ...parsed.data });
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: "Sin autorización fiscal." }, { status: 403 });
    if (e instanceof ErrorAtribucionFiscalViaje) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof ErrorTransaccionFiscal) {
      const status = e.codigo === "NO_AUTORIZADO" ? 403 : e.codigo === "ENTRADA_INVALIDA" ? 400 : e.codigo === "CONFLICTO" ? 409 : 503;
      return NextResponse.json({ error: e.message, codigo: e.codigo }, { status });
    }
    return NextResponse.json({ error: "No se pudo asignar la entidad fiscal." }, { status: 503 });
  }
}

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantProgramacion(slug, "ver");
  if (guard.error) return guard.error;
  const planId = Number(id);
  if (!Number.isSafeInteger(planId) || planId <= 0) return NextResponse.json({ error: "Viaje inválido." }, { status: 400 });
  try {
    return await conAccionFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, accion: "gestion" }, async (ids, conn) => {
      const [planes] = await conn.query<RowDataPacket[]>("SELECT entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id=? AND id=? FOR UPDATE", [guard.empresa.id, planId]);
      if (!planes.length || (planes[0].entidad_fiscal_id != null && !ids.includes(Number(planes[0].entidad_fiscal_id)))) throw new AccesoFiscalB1();
      const marcadores = ids.map(() => "?").join(",");
      const [historial] = await conn.query<RowDataPacket[]>(`SELECT entidad_anterior_id,entidad_nueva_id,motivo,usuario_id,creado_en
        FROM tms_viaje_atribucion_fiscal_historial WHERE empresa_id=? AND plan_id=?
        AND (entidad_anterior_id IS NULL OR entidad_anterior_id IN (${marcadores}))
        AND (entidad_nueva_id IS NULL OR entidad_nueva_id IN (${marcadores})) ORDER BY id DESC`, [guard.empresa.id, planId, ...ids, ...ids]);
      return NextResponse.json({ entidadId: planes[0].entidad_fiscal_id, historial }, { headers: { "Cache-Control": "private, no-store" } });
    });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: "Sin autorización fiscal." }, { status: 403 });
    return NextResponse.json({ error: "No se pudo consultar la atribución fiscal." }, { status: 503 });
  }
}

export const PATCH = protegerSaturacion(PATCH_b10);
export const GET = protegerSaturacion(GET_b10);
