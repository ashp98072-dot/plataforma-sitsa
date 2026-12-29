import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantRrhh } from "@/lib/tenant";
import {
  crearEntrevista,
  listarEntrevistasPorMes,
} from "@/lib/rrhh/entrevistas";

type Ctx = { params: Promise<{ slug: string }> };

// RRHH-ENTREVISTAS-IDENTIDAD-1 — primer nombre y primer apellido obligatorios; el resto de la identidad es opcional.
// El backend NUNCA confía en un "nombre completo" enviado por el cliente: candidato_nombre se recompone en
// crearEntrevista() a partir de estas partes (ver src/lib/rrhh/entrevistas.ts).
const crearSchema = z.object({
  candidatoPrimerNombre: z.string().trim().min(1),
  candidatoSegundoNombre: z.string().optional().nullable(),
  candidatoTercerNombre: z.string().optional().nullable(),
  candidatoCuartoNombre: z.string().optional().nullable(),
  candidatoPrimerApellido: z.string().trim().min(1),
  candidatoSegundoApellido: z.string().optional().nullable(),
  candidatoApellidoCasada: z.string().optional().nullable(),
  candidatoTelefono: z.string().optional().nullable(),
  candidatoEmail: z.string().email().optional().nullable().or(z.literal("")),
  puesto: z.string().min(1),
  fechaHora: z.string().min(1),
  // ATRACCION-TALENTO-2 (corrección pre-SQL) — una entrevista NUEVA nunca usa el modelo histórico de empleado:
  // deliberadamente este schema NO acepta entrevistadorEmpleadoId. Entrevistador principal/auxiliar son usuarios
  // del sistema (opcionales) — ver crearEntrevista() en entrevistas.ts, que tampoco lo acepta.
  entrevistadorUsuarioId: z.number().int().positive().optional().nullable(),
  auxiliarUsuarioId: z.number().int().positive().optional().nullable(),
  modalidad: z.enum(["Presencial", "Virtual"]).optional(),
  lugarOEnlace: z.string().optional().nullable(),
  notas: z.string().optional().nullable(),
});

/**
 * GET /api/empresas/[slug]/rrhh/entrevistas?anio=2026&mes=8
 * Devuelve todas las entrevistas de ese mes calendario (para el calendario de RRHH).
 * Si no se pasan anio/mes, usa el mes actual.
 */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantRrhh(slug, "entrevistas", "ver");
  if (guard.error) return guard.error;

  const url = new URL(req.url);
  const hoy = new Date();
  const anio = Number(url.searchParams.get("anio")) || hoy.getFullYear();
  const mes = Number(url.searchParams.get("mes")) || hoy.getMonth() + 1;
  if (mes < 1 || mes > 12) {
    return NextResponse.json({ error: "Mes inválido." }, { status: 400 });
  }

  const entrevistas = await listarEntrevistasPorMes(guard.empresa.id, anio, mes);
  return NextResponse.json({ entrevistas });
}

/**
 * POST /api/empresas/[slug]/rrhh/entrevistas
 * Programa una nueva entrevista.
 */
async function POST_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantRrhh(slug, "entrevistas", "editar");
  if (guard.error) return guard.error;

  const parsed = crearSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }

  const creadoPor = guard.session.nombre || guard.session.username || "RRHH";

  const r = await crearEntrevista({
    empresaId: guard.empresa.id,
    candidatoPrimerNombre: parsed.data.candidatoPrimerNombre,
    candidatoSegundoNombre: parsed.data.candidatoSegundoNombre,
    candidatoTercerNombre: parsed.data.candidatoTercerNombre,
    candidatoCuartoNombre: parsed.data.candidatoCuartoNombre,
    candidatoPrimerApellido: parsed.data.candidatoPrimerApellido,
    candidatoSegundoApellido: parsed.data.candidatoSegundoApellido,
    candidatoApellidoCasada: parsed.data.candidatoApellidoCasada,
    candidatoTelefono: parsed.data.candidatoTelefono,
    candidatoEmail: parsed.data.candidatoEmail || null,
    puesto: parsed.data.puesto,
    fechaHora: parsed.data.fechaHora,
    entrevistadorUsuarioId: parsed.data.entrevistadorUsuarioId,
    auxiliarUsuarioId: parsed.data.auxiliarUsuarioId,
    modalidad: parsed.data.modalidad,
    lugarOEnlace: parsed.data.lugarOEnlace,
    notas: parsed.data.notas,
    creadoPor,
  });

  if (!r.ok) {
    return NextResponse.json({ error: r.mensaje }, { status: 400 });
  }
  return NextResponse.json({ mensaje: r.mensaje, id: r.id });
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
