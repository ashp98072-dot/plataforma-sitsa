import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2/promise";
import { requireTenantProgramacion } from "@/lib/tenant";
import { AccesoFiscalB1, conAccionFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantProgramacion(slug, "ver");
  if (guard.error) return guard.error;
  const cliente = Number(new URL(req.url).searchParams.get("clienteId"));
  if (!Number.isSafeInteger(cliente) || cliente <= 0) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
  try {
    return await conAccionFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, accion: "gestion" }, async (ids, conn) => {
      const [rows] = await conn.query<RowDataPacket[]>(`SELECT e.id,e.nombre FROM tms_cliente_entidad_fiscal v
        JOIN tms_clientes c ON c.empresa_id=v.empresa_id AND c.id=v.cliente_id
        JOIN cont_entidades e ON e.empresa_id=v.empresa_id AND e.id=v.entidad_id AND e.activa=1
        WHERE v.empresa_id=? AND v.cliente_id=? AND v.vigente=1 AND v.entidad_id IN (${ids.map(() => "?").join(",")}) ORDER BY e.nombre,e.id`,
      [guard.empresa.id, cliente, ...ids]);
      return NextResponse.json({ entidades: rows.map(r => ({ id: Number(r.id), nombre: String(r.nombre) })) }, { headers: { "Cache-Control": "private, no-store" } });
    });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: "Sin autorización fiscal." }, { status: 403 });
    return NextResponse.json({ error: "No se pudo consultar la atribución fiscal." }, { status: 503 });
  }
}

export const GET = protegerSaturacion(GET_b10);
