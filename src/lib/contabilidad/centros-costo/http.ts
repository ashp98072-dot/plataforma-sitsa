import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "../ambito";
import { csv, cuerpo, idRuta, json, manejarError, NO_STORE } from "../http-comun";
import { actualizarCentro, asignarLinea, cambiarDistribucionActiva, crearCentro, csvReportePorCentro, xlsxReportePorCentro, definirDistribucion, lineasAsignables, listarCentros, listarDistribuciones, reportePorCentro } from "./centros";

/**
 * Centros de costo (MIL-ACEL-09 §1, laboratorio). Empresa y usuario salen de la sesión; solo la entidad viene del cliente y se valida. Lecturas: módulo contabilidad + B1 consulta;
 * escrituras: permiso de edición del módulo + B1 gestión revalidada dentro de la transacción. Sin RR. HH.: el vínculo con `centros_costo` de RR. HH. es una referencia lógica de solo lectura.
 */
export async function centrosHttp(req: Request, slug: string, ruta: string[]): Promise<NextResponse> {
  const m = req.method, escribe = m !== "GET";
  const g = await requireTenantModulo(slug, "contabilidad", escribe);
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!["entidad", "desde", "hasta", "formato"].includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id, u = g.session.id, [a, b, c] = ruta;
    if (a === "centros") {
      if (m === "GET" && !b) return json({ centros: await listarCentros(e, ambito) });
      if (m === "POST" && !b) { const x = await cuerpo(req); return json(await crearCentro(e, u, ambito, { codigo: x.codigo, nombre: x.nombre, padreId: x.padreId ?? undefined, rrhhCentroId: x.rrhhCentroId ?? undefined }), 201); }
      if (m === "PUT" && b && !c) { const x = await cuerpo(req); return json(await actualizarCentro(e, ambito, idRuta(b), { nombre: x.nombre, padreId: x.padreId, activo: x.activo })); }
    }
    if (a === "distribuciones") {
      if (m === "GET" && !b) return json({ distribuciones: await listarDistribuciones(e, ambito) });
      if (m === "POST" && !b) { const x = await cuerpo(req); return json(await definirDistribucion(e, u, ambito, { codigo: x.codigo, nombre: x.nombre, lineas: x.lineas }), 201); }
      if (m === "PUT" && b && c === "activa") { const x = await cuerpo(req); if (typeof x.activa !== "boolean") throw new AccesoContable("«activa» debe ser booleano.", 400); return json(await cambiarDistribucionActiva(e, ambito, idRuta(b), x.activa)); }
    }
    if (a === "lineas") {
      if (m === "GET" && !b) return json({ lineas: await lineasAsignables(e, ambito, { desde: sp.get("desde"), hasta: sp.get("hasta") }) });
      if (m === "PUT" && b && !c) { const x = await cuerpo(req); return json(await asignarLinea(e, u, ambito, idRuta(b), { distribucionId: x.distribucionId, asignaciones: x.asignaciones })); }
    }
    if (a === "reporte" && m === "GET" && !b) {
      const f = sp.get("formato"); if (f != null && f !== "csv" && f !== "xlsx") throw new AccesoContable("Formato no admitido.", 400);
      const r = await reportePorCentro(e, ambito, { desde: sp.get("desde"), hasta: sp.get("hasta") });
      if (f === "xlsx") return new NextResponse(new Uint8Array(await xlsxReportePorCentro(r)), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="estado-resultados-por-centro-${r.desde}-${r.hasta}.xlsx"`, ...NO_STORE } });
      return f === "csv" ? csv(csvReportePorCentro(r), "reporte-centros-de-costo-interno.csv") : json({ reporte: r });
    }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (err) { return manejarError(err, "centros-costo"); }
}
