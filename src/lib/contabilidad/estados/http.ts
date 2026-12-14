import { NextResponse } from "next/server";
import { requireTenantContReporte } from "@/lib/tenant";
import { ambitoDesdeRequest, errorAmbito } from "../ambito";
import { auxiliarCuenta, compararEstado, consultarEstado, generarEstado, guardarClasificacion, leerClasificacion, leerEstado, listarEstados, verificarEstado, ErrorEstados } from "./estados";
import { EstadoInvalido } from "./calculo";

const NO_STORE = { "Cache-Control": "private, no-store" };
const MSG = "Sin permiso para ver los estados financieros.";
const json = (d: unknown, status = 200) => NextResponse.json(d, { status, headers: NO_STORE });
const id = (v: string | undefined) => { if (!v || !/^[1-9]\d{0,9}$/.test(v)) throw new ErrorEstados("Identificador inválido.", "CAMPO_INVALIDO", 400); return Number(v); };

/**
 * Estados financieros. Permisos: se reutiliza «contabilidad_balance»; las operaciones que ESCRIBEN (guardar estado, clasificación) además exigen autorización fiscal de gestión
 * VIGENTE dentro de la transacción (se revalida contra la base, no contra la sesión). Empresa, usuario y permisos salen de la sesión; solo la entidad viene del cliente y se valida.
 */
export async function estadosHttp(req: Request, slug: string, ruta: string[]) {
  const g = await requireTenantContReporte(slug, "contabilidad_balance", MSG);
  if (g.error) return g.error;
  try {
    const ambito = ambitoDesdeRequest(req, g.session), sp = new URL(req.url).searchParams, m = req.method, empresaId = g.empresa.id, usuario = g.session.username;
    const [a, b] = ruta;
    if (m === "GET" && a === "vivo" && ruta.length === 1) {
      const e = await consultarEstado(empresaId, ambito.entidadId, { tipo: sp.get("tipo"), desde: sp.get("desde"), hasta: sp.get("hasta") });
      if (sp.get("formato") === "xlsx") {
        const { exportarEstadoXlsx } = await import("./exportar");
        return new NextResponse(new Uint8Array(await exportarEstadoXlsx(e)), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="estado-${e.tipo.toLowerCase()}.xlsx"`, ...NO_STORE } });
      }
      return json(e);
    }
    if (m === "GET" && a === "comparar" && ruta.length === 1) return json(await compararEstado(empresaId, ambito.entidadId, { tipo: sp.get("tipo"), a: { desde: sp.get("adesde"), hasta: sp.get("ahasta") }, b: { desde: sp.get("bdesde"), hasta: sp.get("bhasta") } }));
    if (m === "GET" && a === "auxiliar" && ruta.length === 1) return json(await auxiliarCuenta(empresaId, ambito.entidadId, { cuentaId: sp.get("cuentaId"), desde: sp.get("desde"), hasta: sp.get("hasta") }));
    if (a === "clasificacion" && ruta.length === 1) {
      if (m === "GET") return json(await leerClasificacion(empresaId, ambito.entidadId));
      if (m === "PUT") { const body = await req.json().catch(() => null); return json(await guardarClasificacion(empresaId, usuario, ambito, body?.items)); }
    }
    if (a === "guardados") {
      if (m === "GET" && !b) return json({ estados: await listarEstados(empresaId, ambito.entidadId, { tipo: sp.get("tipo") ?? undefined }) });
      if (m === "GET" && b && ruta.length === 2) return json(sp.get("verificar") === "1" ? await verificarEstado(empresaId, ambito.entidadId, id(b)) : await leerEstado(empresaId, ambito.entidadId, id(b)));
      if (m === "POST" && !b) { const body = await req.json().catch(() => null); return json(await generarEstado(empresaId, usuario, ambito, { tipo: body?.tipo, desde: body?.desde, hasta: body?.hasta }), 201); }
    }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (e) {
    if (e instanceof ErrorEstados) return NextResponse.json({ error: e.message, codigo: e.codigo }, { status: e.status, headers: NO_STORE });
    if (e instanceof EstadoInvalido) return json({ error: e.message, codigo: e.codigo }, 409);
    const acceso = errorAmbito(e);
    if (acceso) return acceso;
    console.error("[contabilidad-estados]", { code: (e as { code?: string })?.code ?? "desconocido" });
    return json({ error: "No se pudo completar la operación." }, 500);
  }
}
