import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "../ambito";
import { csv, cuerpo, idRuta, json, manejarError, NO_STORE } from "../http-comun";
import { calcularDepreciacion, crearActivo, csvDepreciacion, darDeBajaActivo, definirReglaDepreciacion, historialActivo, listarActivos, listarReglasDepreciacion, mejorarActivo, trasladarActivo } from "./activos";
import { csvReporteActivos, desvincularOrigenActivoLab, reporteActivosLab, vincularOrigenActivoLab } from "./activos-origen-lab";
import { avanzarPresupuesto, comparativoPorEntidad, crearPresupuesto, csvDimension, csvEjecucion, definirLineasPresupuesto, ejecucionPorDimension, ejecucionPresupuesto, lineasPresupuesto, listarPresupuestos, trazabilidadPresupuesto } from "./presupuestos";

/** Activos fijos básicos y presupuestos informativos (MIL-ACEL-09 §6, laboratorio). Empresa y usuario salen de la sesión; lecturas B1 consulta, escrituras B1 gestión dentro de la transacción. */
export async function activosPresupuestosHttp(req: Request, slug: string, ruta: string[]): Promise<NextResponse> {
  const m = req.method, g = await requireTenantModulo(slug, "contabilidad", m !== "GET");
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!["entidad", "hasta", "mes", "formato", "por", "mesDesde", "mesHasta", "cuenta", "centro", "codigo"].includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id, u = g.session.id, [a, b, c] = ruta, f = sp.get("formato");
    if (f != null && f !== "csv") throw new AccesoContable("Formato no admitido.", 400);
    if (a === "activos") {
      if (m === "GET" && !b) return json({ activos: await listarActivos(e, ambito) });
      if (m === "POST" && !b) { const x = await cuerpo(req); return json(await crearActivo(e, u, ambito, x as never), 201); }
      if (m === "GET" && b === "reglas") return json({ reglas: await listarReglasDepreciacion(e, ambito) });
      if (m === "PUT" && b === "reglas") { const x = await cuerpo(req); return json(await definirReglaDepreciacion(e, u, ambito, x as never)); }
      if (m === "GET" && b === "depreciacion") { const r = await calcularDepreciacion(e, ambito, sp.get("hasta")); return f === "csv" ? csv(csvDepreciacion(r), "depreciacion-laboratorio.csv") : json({ depreciacion: r }); }
      if (m === "GET" && b === "reporte") { const r = await reporteActivosLab(e, ambito, sp.get("hasta")); return f === "csv" ? csv(csvReporteActivos(r), "activos-reporte-laboratorio.csv") : json({ reporte: r }); }   // MIL-CONSOL-15B F
      if (m === "POST" && b === "origen" && !c) return json(await vincularOrigenActivoLab(e, u, ambito, await cuerpo(req)), 201);
      if (m === "POST" && b === "origen" && c === "anular") return json(await desvincularOrigenActivoLab(e, u, ambito, await cuerpo(req)));
      if (m === "GET" && b && c === "historial") return json({ historial: await historialActivo(e, ambito, idRuta(b)) });
      if (m === "POST" && b && c === "traslado") return json(await trasladarActivo(e, u, ambito, idRuta(b), (await cuerpo(req)) as never));
      if (m === "POST" && b && c === "mejora") return json(await mejorarActivo(e, u, ambito, idRuta(b), (await cuerpo(req)) as never));
      if (m === "POST" && b && c === "baja") return json(await darDeBajaActivo(e, u, ambito, idRuta(b), (await cuerpo(req)) as never));
    }
    if (a === "presupuestos") {
      if (m === "GET" && !b) return json({ presupuestos: await listarPresupuestos(e, ambito) });
      if (m === "POST" && !b) return json(await crearPresupuesto(e, u, ambito, (await cuerpo(req)) as never), 201);
      if (m === "GET" && b && c === "lineas") return json({ lineas: await lineasPresupuesto(e, ambito, idRuta(b)) });
      if (m === "PUT" && b && c === "lineas") { const x = await cuerpo(req); return json(await definirLineasPresupuesto(e, ambito, idRuta(b), x.lineas)); }
      if (m === "PUT" && b && c === "estado") { const x = await cuerpo(req); return json(await avanzarPresupuesto(e, ambito, idRuta(b), x.estado)); }
      if (m === "GET" && b === "comparativo-entidades" && !c) return json({ comparativo: await comparativoPorEntidad(e, u, { codigo: sp.get("codigo"), mesHasta: sp.get("mesHasta") }) });
      if (m === "GET" && b && c === "trazabilidad") return json({ trazabilidad: await trazabilidadPresupuesto(e, ambito, idRuta(b), { cuentaId: sp.get("cuenta"), mes: sp.get("mes") }) });   // MIL-CONSOL-15B F
      if (m === "GET" && b && c === "variaciones") { const r = await ejecucionPorDimension(e, ambito, idRuta(b), { por: sp.get("por") ?? "cuenta", mesDesde: sp.get("mesDesde"), mesHasta: sp.get("mesHasta"), cuentaId: sp.get("cuenta"), centroId: sp.get("centro") }); return f === "csv" ? csv(csvDimension(r), "variaciones-presupuesto-laboratorio.csv") : json({ variaciones: r }); }
      if (m === "GET" && b && c === "ejecucion") { const r = await ejecucionPresupuesto(e, ambito, idRuta(b), sp.get("mes")); return f === "csv" ? csv(csvEjecucion(r), "ejecucion-presupuesto-laboratorio.csv") : json({ ejecucion: r }); }
    }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (err) { return manejarError(err, "activos-presupuestos"); }
}
