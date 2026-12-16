import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "../ambito";
import { cuerpo, idRuta, json, manejarError, NO_STORE } from "../http-comun";
import { actualizarNumeracion, crearNumeracion, listarNumeraciones, reservarNumero, usosDeNumeracion } from "./numeraciones";

/** Numeraciones configurables (laboratorio). Empresa y usuario salen de la sesión; solo la entidad viene del cliente. Lecturas: B1 consulta; escrituras: edición del módulo + B1 gestión revalidada en la transacción. */
export async function numeracionesHttp(req: Request, slug: string, ruta: string[]): Promise<NextResponse> {
  const m = req.method, escribe = m !== "GET";
  const g = await requireTenantModulo(slug, "contabilidad", escribe);
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    for (const k of new URL(req.url).searchParams.keys()) if (k !== "entidad") throw new AccesoContable("Parámetro no admitido.", 400);
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id, [a, b] = ruta;
    if (a === "series") {
      if (m === "GET" && !b) return json({ series: await listarNumeraciones(e, ambito) });
      if (m === "POST" && !b) { const x = await cuerpo(req); return json(await crearNumeracion(e, g.session.id, g.session.username, ambito, { codigo: x.codigo, nombre: x.nombre, prefijo: x.prefijo, relleno: x.relleno, siguiente: x.siguiente }), 201); }
      if (m === "PUT" && b && ruta.length === 2) { const x = await cuerpo(req); return json(await actualizarNumeracion(e, g.session.username, ambito, idRuta(b), { nombre: x.nombre, prefijo: x.prefijo, relleno: x.relleno, activa: x.activa, siguiente: x.siguiente })); }
      if (m === "GET" && b && ruta[2] === "usos") return json({ usos: await usosDeNumeracion(e, ambito, idRuta(b)) });
    }
    if (a === "reservar" && m === "POST" && !b) { const x = await cuerpo(req); return json(await reservarNumero(e, ambito, x.serie, x.referencia), 201); }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (err) { return manejarError(err, "numeraciones"); }
}
