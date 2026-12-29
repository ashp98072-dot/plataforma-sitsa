import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getColaboradorSession } from "@/lib/rrhh/colaborador-session";
import {
  crearLecturaVacacionesEmpleado,
} from "@/lib/rrhh/vacaciones";
import {
  crearSolicitudVacaciones,
  listarSolicitudesPorEmpleado,
} from "@/lib/rrhh/solicitudes-vacaciones";

/**
 * La empresa y el solicitante SIEMPRE salen de la sesión del
 * colaborador. POST admite beneficiario opcional, validado contra su equipo
 * en servidor; GET sigue mostrando exclusivamente los datos propios.
 */
async function GET_b10() {
  const session = await getColaboradorSession();
  if (!session) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }

  const lectura = crearLecturaVacacionesEmpleado(session.empresaId, session.empleadoId);
  const [saldo, periodos, solicitudes] = await Promise.all([
    lectura.calcularSaldoTotalDisponible(),
    lectura.obtenerPeriodosDisponibles(),
    listarSolicitudesPorEmpleado(session.empresaId, session.empleadoId),
  ]);

  return NextResponse.json({ saldo, periodos, solicitudes });
}

const schema = z.object({
  empleadoId: z.number().int().positive().optional(),
  fechaInicio: z.iso.date(),
  fechaFin: z.iso.date(),
  tipo: z.enum(["Vacaciones", "A cuenta de Vacaciones"]).default("Vacaciones"),
  comentario: z.string().max(500).optional(),
});

async function POST_b10(req: Request) {
  const session = await getColaboradorSession();
  if (!session) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  const d = parsed.data;

  const r = await crearSolicitudVacaciones({
    empresaId: session.empresaId,
    empleadoId: d.empleadoId ?? session.empleadoId,
    solicitanteId: session.empleadoId,
    fechaInicio: d.fechaInicio,
    fechaFin: d.fechaFin,
    tipo: d.tipo,
    comentario: d.comentario ?? null,
  });
  if (!r.ok) {
    return NextResponse.json({ error: r.mensaje }, { status: 400 });
  }
  return NextResponse.json({ ok: true, mensaje: r.mensaje, id: r.id });
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
