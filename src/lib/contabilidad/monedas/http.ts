import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "../ambito";
import { cerrarVigenciaMonedaEmpresa, conciliarEntidadConEmpresa, definirMonedaEmpresa, historialMonedasEmpresa, listarMonedasEmpresa } from "./monedas-empresa";
import { csv, cuerpo, json, manejarError, NO_STORE } from "../http-comun";
import { calcularDiferenciaCambio, configurarMonedas, csvReporteMonetario, csvTiposCambio, definirMoneda, definirReglaDiferenciaCambio, listarConversiones, listarHistorialMonedas, listarMonedas, listarTiposCambio, obtenerConfiguracion, obtenerReglaDiferencia, obtenerTasa, registrarConversion, registrarTipoCambio, reporteMonetario } from "./monedas";

/**
 * Multimoneda (MIL-ACEL-09 §2, laboratorio). Empresa y usuario salen de la sesión; solo la entidad viene del cliente y se valida. Lecturas: módulo + B1 consulta; escrituras: edición del módulo +
 * B1 gestión revalidada en la transacción. No hay conversión automática de obligaciones ni tasas inventadas: toda tasa se registra con tipo de fuente y fuente declaradas.
 */
const PARAMS = ["entidad", "desde", "hasta", "formato", "origen", "destino", "fecha", "politica", "maxDias", "monto", "todas"];
export async function monedasHttp(req: Request, slug: string, ruta: string[]): Promise<NextResponse> {
  const m = req.method, g = await requireTenantModulo(slug, "contabilidad", m !== "GET");
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!PARAMS.includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id, u = g.session.id, [a, b] = ruta, f = sp.get("formato");
    if (f != null && f !== "csv") throw new AccesoContable("Formato no admitido.", 400);
    const maxDias = sp.get("maxDias") == null ? undefined : Number(sp.get("maxDias")), pol = sp.get("politica");
    if (pol != null && pol !== "EXACTA" && pol !== "ANTERIOR") throw new AccesoContable("Política inválida.", 400);
    const politica = (pol ?? undefined) as "EXACTA" | "ANTERIOR" | undefined;
    if (a === "catalogo" && !b) {
      if (m === "GET") return json({ monedas: await listarMonedas(e, ambito), configuracion: await obtenerConfiguracion(e, ambito) });
      if (m === "POST") { const x = await cuerpo(req); return json(await definirMoneda(e, u, ambito, { codigo: x.codigo, nombre: x.nombre, decimales: x.decimales, activa: x.activa }), 201); }
    }
    // B10 / A03: catálogo de monedas POR EMPRESA con vigencia. El usuario de auditoría es SIEMPRE el de la sesión (cualquier `usuarioId` del cuerpo se ignora); no infiere monedas ni toca la configuración por entidad.
    if (a === "empresa") {
      if (!b && m === "GET") { const todas = sp.get("todas") === "1"; return json({ monedas: await listarMonedasEmpresa(e, ambito, todas ? { todas: true } : { fecha: sp.get("fecha") ?? new Date().toISOString().slice(0, 10) }) }); }
      if (!b && m === "POST") { const x = await cuerpo(req); return json(await definirMonedaEmpresa(e, u, ambito, { codigo: x.codigo, nombre: x.nombre, decimales: x.decimales, vigenteDesde: x.vigenteDesde, vigenteHasta: x.vigenteHasta }), 201); }
      if (b === "cerrar" && m === "POST") { const x = await cuerpo(req); return json(await cerrarVigenciaMonedaEmpresa(e, u, ambito, { codigo: x.codigo, vigenteHasta: x.vigenteHasta })); }
      if (b === "historial" && m === "GET") return json({ historial: await historialMonedasEmpresa(e, ambito) });
      if (b === "conciliacion" && m === "GET") return json(await conciliarEntidadConEmpresa(e, ambito, sp.get("fecha") ?? new Date().toISOString().slice(0, 10)));
    }
    if (a === "configuracion" && !b && m === "PUT") { const x = await cuerpo(req); return json(await configurarMonedas(e, u, ambito, { funcional: x.funcional, operativa: x.operativa })); }
    if (a === "tasas" && !b) {
      if (m === "GET") { const l = await listarTiposCambio(e, ambito, { origen: sp.get("origen"), destino: sp.get("destino"), desde: sp.get("desde"), hasta: sp.get("hasta") }); return f === "csv" ? csv(csvTiposCambio(l), "tipos-de-cambio-interno.csv") : json({ tasas: l }); }
      if (m === "POST") { const x = await cuerpo(req); return json(await registrarTipoCambio(e, u, ambito, { origen: x.origen, destino: x.destino, fecha: x.fecha, tasa: x.tasa, tipoFuente: x.tipoFuente, fuente: x.fuente, referencia: x.referencia }), 201); }
    }
    if (a === "consulta" && m === "GET" && !b) return json({ tasa: await obtenerTasa(e, ambito, { origen: sp.get("origen"), destino: sp.get("destino"), fecha: sp.get("fecha"), politica, maxDias }) });
    if (a === "conversiones" && !b) {
      if (m === "GET") return json({ conversiones: await listarConversiones(e, ambito) });
      if (m === "POST") { const x = await cuerpo(req); return json(await registrarConversion(e, u, ambito, { monto: x.monto, origen: x.origen, destino: x.destino, fecha: x.fecha, politica: x.politica as "EXACTA" | "ANTERIOR" | undefined, maxDias: x.maxDias as number | undefined, redondeo: x.redondeo, equivalenteDeclarado: x.equivalenteDeclarado, referenciaTipo: x.referenciaTipo, referenciaId: x.referenciaId }), 201); }
    }
    if (a === "diferencia-cambio" && !b) {
      if (m === "GET") return json({ regla: await obtenerReglaDiferencia(e, ambito) });
      if (m === "PUT") { const x = await cuerpo(req); return json(await definirReglaDiferenciaCambio(e, u, ambito, { cuentaGananciaId: x.cuentaGananciaId, cuentaPerdidaId: x.cuentaPerdidaId, redondeo: x.redondeo, activa: x.activa })); }
      if (m === "POST") { const x = await cuerpo(req); return json({ diferencia: await calcularDiferenciaCambio(e, ambito, { monto: x.monto, origen: x.origen, fechaDocumento: x.fechaDocumento, fechaLiquidacion: x.fechaLiquidacion, naturaleza: x.naturaleza, maxDias: x.maxDias as number | undefined }) }); }
    }
    if (a === "historial" && m === "GET" && !b) return json({ historial: await listarHistorialMonedas(e, ambito) });
    if (a === "reporte" && m === "GET" && !b) { const r = await reporteMonetario(e, ambito, { desde: sp.get("desde"), hasta: sp.get("hasta") }); return f === "csv" ? csv(csvReporteMonetario(r), "reporte-monetario-interno.csv") : json({ reporte: r }); }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (err) { return manejarError(err, "monedas"); }
}
