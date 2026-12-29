import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { RowDataPacket } from "mysql2";
import { registrarAuditoria } from "@/lib/auditoria";
import { getPool, query } from "@/lib/db";
import { marcarVacacionesDirty } from "@/lib/rrhh/vacaciones-sync-estado";
import type { ResultSetHeader } from "mysql2/promise";
import { requireTenantRrhh } from "@/lib/tenant";
import { contarDiasHabiles } from "@/lib/rrhh/vacaciones";

type Ctx = { params: Promise<{ slug: string }> };

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantRrhh(slug, "incidencias", "ver");
  if (guard.error) return guard.error;

  const rows = await query<RowDataPacket[]>(
    `SELECT i.id, i.tipo, i.fecha_inicio, i.fecha_fin, i.dias_habiles,
            e.codigo AS emp_codigo, e.nombre AS emp_nombre
     FROM incidencias i
     INNER JOIN empleados e ON e.id = i.id_empleado
     WHERE i.empresa_id = ?
     ORDER BY i.fecha_inicio DESC
     LIMIT 300`,
    [guard.empresa.id],
  );
  return NextResponse.json({ incidencias: rows });
}

const fechaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida.")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Fecha inválida.");
const schema = z
  .object({
    empleadoId: z.number().int().positive(),
    tipo: z.string().trim().min(1),
    fechaInicio: fechaSchema,
    fechaFin: fechaSchema,
  })
  .refine((d) => d.fechaFin >= d.fechaInicio, {
    message: "La fecha final no puede ser anterior a la fecha inicial.",
  });

async function POST_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantRrhh(slug, "incidencias", "crear");
  if (guard.error) return guard.error;

  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 },
    );
  }
  const d = parsed.data;
  const emp = await query<RowDataPacket[]>(
    "SELECT id FROM empleados WHERE id = ? AND empresa_id = ? LIMIT 1",
    [d.empleadoId, guard.empresa.id],
  );
  if (!emp[0]) {
    return NextResponse.json({ error: "Empleado no encontrado." }, { status: 404 });
  }

  const diasHabiles = await contarDiasHabiles(
    guard.empresa.id,
    d.fechaInicio,
    d.fechaFin,
  );
  const conn = await getPool().getConnection();
  let result: ResultSetHeader;
  try {
    await conn.beginTransaction();
    [result] = await conn.execute<ResultSetHeader>(
    `INSERT INTO incidencias (empresa_id, id_empleado, tipo, fecha_inicio, fecha_fin, dias_habiles)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      guard.empresa.id,
      d.empleadoId,
      d.tipo,
      d.fechaInicio,
      d.fechaFin,
      diasHabiles,
    ],
    );
    if (["Vacaciones", "A cuenta de Vacaciones"].includes(d.tipo)) await marcarVacacionesDirty(conn, guard.empresa.id, d.empleadoId);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally { conn.release(); }

  await registrarAuditoria({
    empresaId: guard.empresa.id,
    usuario: guard.session.username,
    accion: "crear",
    modulo: "rrhh",
    detalle: `Incidencia #${result.insertId} ${d.tipo}`,
  });

  return NextResponse.json({
    id: result.insertId,
    diasHabiles,
    mensaje: `Incidencia registrada: ${diasHabiles} día(s) hábil(es).`,
  });
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
