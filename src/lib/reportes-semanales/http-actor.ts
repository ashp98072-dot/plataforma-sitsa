import { NextResponse } from "next/server";
import type { requireRepSem, AccionRepSem } from "./autorizacion";
import { resolverProveedorFiscal, type ProveedorFiscalTx } from "./fiscal-tx";

/**
 * Actor de una operación que exige VARIOS permisos. El alcance de entidades es la INTERSECCIÓN de las entidades que cada permiso autoriza (no la del último evaluado):
 * un permiso sobre la entidad A y otro sobre la B no concede nada sobre ninguna. Intersección vacía ⇒ 403 `SIN_AUTORIZACION_ENTIDAD` y el servicio no se invoca.
 * Una acción de alcance solo-empresa (entidadIds vacío, p. ej. `ver_viajes`) no restringe la intersección.
 */
export type ActorHttp = { usuarioId: number; empresaId: number; entidadIds: number[]; /** Puerto fiscal con el que se opera bajo el protocolo común (producción: bloqueado ⇒ deniega). Sin él, las operaciones económicas fallan cerradas. */ fiscal: ProveedorFiscalTx };
export function denegado(codigo: string, mensaje: string) { return NextResponse.json({ error: mensaje, codigo }, { status: 403, headers: { "Cache-Control": "private, no-store" } }); }

export async function actorInterseccion(slug: string, acciones: readonly AccionRepSem[], guard: typeof requireRepSem): Promise<{ actor: ActorHttp } | { error: Response }> {
  let base = null as { usuarioId: number; empresaId: number } | null;
  let alcance = null as Set<number> | null;
  for (const accion of acciones) {
    const g = await guard(slug, accion);
    if (g.error) return { error: g.error };
    base = { usuarioId: g.session.id, empresaId: g.empresa.id };
    if (g.entidadIds.length === 0 && accion === "ver_viajes") continue;
    const propias = new Set(g.entidadIds);
    alcance = alcance === null ? propias : new Set([...alcance].filter((e) => propias.has(e)));
  }
  const entidadIds = alcance ? [...alcance] : [];
  if (!base || entidadIds.length === 0) return { error: denegado("SIN_AUTORIZACION_ENTIDAD", "No tienes autorización fiscal común para todos los permisos que esta operación requiere.") };
  return { actor: { ...base, entidadIds, fiscal: await resolverProveedorFiscal() } };
}

/** ¿Puede el usuario TODAS las acciones sobre ESA entidad concreta? (para los indicadores de la interfaz; el servidor vuelve a exigirlo en cada operación). */
export async function puedeEnEntidad(slug: string, acciones: readonly AccionRepSem[], entidadId: number, guard: typeof requireRepSem): Promise<boolean> {
  try {
    for (const accion of acciones) {
      const g = await guard(slug, accion, entidadId);
      if (g.error || !g.entidadIds.includes(entidadId)) return false;
    }
    return true;
  } catch { return false; }
}
