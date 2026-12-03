import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantProgramacion } from "@/lib/tenant";
import { reconocerVinculacion } from "@/lib/integrations/pricesmart/operacion/ops-view";

const schema = z.object({ id: z.string().regex(/^[0-9A-Fa-f]{32}$/) }).strict();

/**
 * PRICESMART API-13 / CIERRE-02 — «Reconocer» una vinculación pendiente o fallida. Solo deja constancia (usuario, fecha y auditoría en la misma transacción); no reintenta ni toca
 * solicitudes, planes ni viajes. Disponible en el laboratorio local y en el sandbox de homologación verificado; nunca en producción. Permiso: Programación (editar); empresa de la sesión.
 */
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const guard = await requireTenantProgramacion(slug, "editar");
  if (guard.error) return guard.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  const r = await reconocerVinculacion(guard.empresa.id, parsed.data.id, guard.session.username);
  if (r === "DESHABILITADO") return NextResponse.json({ error: "No disponible." }, { status: 404 });
  if (r === "NO_ENCONTRADA") return NextResponse.json({ error: "Vinculación no encontrada." }, { status: 404 });
  if (r === "YA_RECONOCIDA") return NextResponse.json({ error: "La vinculación ya fue reconocida." }, { status: 409 });
  if (r === "ESCRITURA_BLOQUEADA") return NextResponse.json({ error: "No se puede registrar ahora: hay (o no se pudo descartar) una operación administrativa en curso en el sandbox." }, { status: 409 });
  return NextResponse.json({ mensaje: "Vinculación reconocida." });
}
