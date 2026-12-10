import { NextResponse } from "next/server";
import { requireRepSem, autorizarRepSem } from "./autorizacion";
import { puedeGestionarBorradores } from "./http-borradores";
import { buscarClientesPorNombre, consultarViajes, type PoolLectura } from "./viajes-consulta";
import { validarFiltrosViajes } from "./validacion";
import { requireSession } from "@/lib/api-guard";
import { empresasParaUsuario } from "@/lib/empresas";

/** REP-SEM-04 (F2) — respuestas HTTP de solo lectura. Dependencias inyectables para probar sin base ni sesión. */
export type DepsHttp = {
  guard: typeof requireRepSem;
  pool: () => PoolLectura;
  consultar: typeof consultarViajes;
  buscar: typeof buscarClientesPorNombre;
};

const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (cuerpo: unknown, status = 200) => NextResponse.json(cuerpo, { status, headers: NO_STORE });

export async function responderViajes(slug: string, url: URL, deps: DepsHttp): Promise<Response> {
  const guard = await deps.guard(slug, "ver_viajes");
  if (guard.error) return guard.error;
  const v = validarFiltrosViajes(url.searchParams);
  if (!v.ok) return json({ error: "Filtros no válidos.", errores: v.errores }, 400);
  try {
    const r = await deps.consultar(deps.pool(), guard.empresa.id, v.filtros);
    // Mismo mensaje para «no existe» y «es de otra empresa»: no se revela la existencia de ids ajenos.
    if (r.estado === "CLIENTE_NO_ENCONTRADO") return json({ error: "Cliente no encontrado." }, 404);
    const { estado: _estado, ...cuerpo } = r;
    void _estado;
    // La interfaz muestra «crear borrador» solo a quien puede gestionarlos; el servidor lo exige igualmente en la escritura.
    return json({ ...cuerpo, permisos: { gestionar: await puedeGestionarBorradores(slug, deps.guard) } });
  } catch (e) {
    console.error("[reportes-semanales] viajes:", e instanceof Error ? e.message : "error");
    return json({ error: "No se pudo consultar los viajes." }, 500);
  }
}

export async function responderClientes(slug: string, url: URL, deps: DepsHttp): Promise<Response> {
  const guard = await deps.guard(slug, "ver_viajes");
  if (guard.error) return guard.error;
  const q = url.searchParams.get("q") ?? "";
  if (q.length > 80) return json({ error: "La búsqueda no puede superar 80 caracteres." }, 400);
  try {
    return json({ clientes: await deps.buscar(deps.pool(), guard.empresa.id, q) });
  } catch (e) {
    console.error("[reportes-semanales] clientes:", e instanceof Error ? e.message : "error");
    return json({ error: "No se pudo consultar los clientes." }, 500);
  }
}

/** Empresas a las que el usuario tiene acceso Y para las que el puerto lo autoriza (las demás no se mencionan). */
export async function responderEmpresas(): Promise<Response> {
  const s = await requireSession();
  if (s.error) return s.error;
  const todas = await empresasParaUsuario({ usuarioId: s.user.id, rol: s.user.rol, accesoTodas: Boolean(s.user.accesoTodas) });
  const autorizadas = [];
  for (const e of todas) {
    if (!e.activa) continue;
    const d = await autorizarRepSem({ usuarioId: s.user.id, rol: s.user.rol, empresaId: e.id, accion: "ver_viajes" });
    if (d.permitido) autorizadas.push({ slug: e.slug, nombre: e.nombre, codigo: e.codigo });
  }
  return json({ empresas: autorizadas });
}
