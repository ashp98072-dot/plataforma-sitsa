import { listarAjustesLab, registrarAjusteLab, revertirAjusteLab } from "@/lib/contabilidad/ajustes-contables-lab";
import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "../ambito";
import { aprobarReglaLaboratorio, conciliarActivos, contabilizarBaja, depreciarPeriodo } from "../activos-presupuestos/contabilidad-activos";
import { cuerpo, idRuta, json, manejarError, NO_STORE } from "../http-comun";
import { contabilizarObligacionCxp, listarObligacionesCxp } from "../cxp/obligacion";
import { pagarFacturasConDesembolsoCxp } from "../cxp/pago-tesoreria";
import { listarNotasCreditoCxp, registrarNotaCreditoCxp } from "../cxp/nota-credito";
import { generarReporteCxp, reporteCxpAExcel } from "../cxp/reportes-cxp";
import { calendarioPagosCxp, crearProgramacionPagos, listarProgramacionesPagos, transicionarProgramacionPagos, vincularPagoProgramacion } from "../cxp/programacion-pagos";
import { trazabilidadCompra } from "./compras";
import { catalogoPublico, configurarRol, contabilizarOperacion, habilitarOperacion, listarDocumentos, reversarOperacion, rolesRequeridos, sembrarReglasSinteticas } from "./operaciones";

/** Operaciones empresariales → Contabilidad (MIL-ACEL-10, laboratorio). Empresa y usuario salen de la sesión; los importes los lee el servidor del documento; B1 revalidada dentro de cada transacción. */
export async function operacionesHttp(req: Request, slug: string, ruta: string[]): Promise<NextResponse> {
  const m = req.method, g = await requireTenantModulo(slug, "contabilidad", m !== "GET");
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!["entidad", "tipo", "hasta", "linea", "desde", "proveedor", "corte", "moneda", "formato"].includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const [a, b, c] = ruta;
    if (a === "catalogo" && m === "GET") return json({ catalogo: catalogoPublico() });
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id;
    if (a === "documentos" && m === "GET") return json(await listarDocumentos(e, ambito, sp.get("tipo")));
    if (a === "contabilizar" && m === "POST") { const x = await cuerpo(req); return json(await contabilizarOperacion(e, ambito, { tipoEvento: x.tipoEvento, origenId: x.origenId, centroId: x.centroId, confirmarEntidad: x.confirmarEntidad }), 201); }
    if (a === "reversar" && m === "POST") { const x = await cuerpo(req); return json(await reversarOperacion(e, ambito, { tipoEvento: x.tipoEvento, origenId: x.origenId, fecha: x.fecha, motivo: x.motivo })); }
    if (a === "habilitar" && m === "PUT") { const x = await cuerpo(req); return json(await habilitarOperacion(e, ambito, x.tipoEvento, x.habilitada)); }
    if (a === "reglas-sinteticas" && m === "POST") return json(await sembrarReglasSinteticas(e, ambito), 201);
    if (a === "roles" && m === "GET") return json({ roles: await rolesRequeridos(e, ambito) });
    if (a === "roles" && m === "PUT" && b) { const x = await cuerpo(req); return json(await configurarRol(e, ambito, b, x.cuentaId)); }
    if (a === "compras" && b === "trazabilidad" && m === "GET") return json({ trazabilidad: await trazabilidadCompra(e, ambito, sp.get("linea")) });
    if (a === "cxp" && b === "obligaciones" && m === "GET") return json({ obligaciones: await listarObligacionesCxp(e, ambito) });
    if (a === "cxp" && b === "obligacion" && m === "POST") { const x = await cuerpo(req); return json(await contabilizarObligacionCxp(e, ambito, { facturaId: x.facturaId, centroId: x.centroId, sinRecepcion: x.sinRecepcion }), 201); }
    if (a === "cxp" && b === "notas-credito" && m === "GET") return json({ notas: await listarNotasCreditoCxp(e, ambito) });
    if (a === "cxp" && b === "nota-credito" && m === "POST") { const x = await cuerpo(req); return json(await registrarNotaCreditoCxp(e, ambito, { facturaId: x.facturaId, fecha: x.fecha, monto: x.monto, serie: x.serie, numero: x.numero, motivo: x.motivo, claveIdempotencia: x.claveIdempotencia, centroId: x.centroId }), 201); }
    if (a === "cxp" && b === "pago-desembolso" && m === "POST") { const x = await cuerpo(req); return json(await pagarFacturasConDesembolsoCxp(e, ambito, { desembolsoId: x.desembolsoId, aplicaciones: x.aplicaciones, claveIdempotencia: x.claveIdempotencia, observaciones: x.observaciones }), 201); }
    if (a === "cxp" && b === "reporte" && m === "GET") {
      const r = await generarReporteCxp(e, ambito, sp.get("tipo"), { proveedorId: sp.get("proveedor"), desde: sp.get("desde"), hasta: sp.get("hasta"), corte: sp.get("corte"), moneda: sp.get("moneda") });
      if (sp.get("formato") === "xlsx") return new NextResponse(new Uint8Array(await reporteCxpAExcel(r)), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="cxp-${r.tipo}-entidad-${ambito.entidadId}.xlsx"`, "Cache-Control": "no-store" } });
      return json(r);
    }
    if (a === "cxp" && b === "programaciones" && m === "GET") return json({ programaciones: await listarProgramacionesPagos(e, ambito) });
    if (a === "cxp" && b === "calendario" && m === "GET") return json(await calendarioPagosCxp(e, ambito, { desde: sp.get("desde") ?? undefined, hasta: sp.get("hasta") ?? undefined }));
    if (a === "cxp" && b === "programacion" && m === "POST" && !c) { const x = await cuerpo(req); return json(await crearProgramacionPagos(e, ambito, { referencia: x.referencia, fechaProgramada: x.fechaProgramada, claveIdempotencia: x.claveIdempotencia, lineas: x.lineas }), 201); }
    if (a === "cxp" && b === "programacion" && c === "transicion" && m === "POST") { const x = await cuerpo(req); return json(await transicionarProgramacionPagos(e, ambito, { programacionId: x.programacionId, accion: x.accion, version: x.version, motivo: x.motivo })); }
    if (a === "cxp" && b === "programacion" && c === "vincular-pago" && m === "POST") { const x = await cuerpo(req); return json(await vincularPagoProgramacion(e, ambito, { programacionId: x.programacionId, facturaId: x.facturaId, pagoId: x.pagoId })); }
    if (a === "ajustes" && !b && m === "GET") return json({ ajustes: await listarAjustesLab(e, ambito) });
    if (a === "ajustes" && !b && m === "POST") { const x = await cuerpo(req); return json(await registrarAjusteLab(e, g.session.username, ambito, { tipo: x.tipo, fecha: x.fecha, motivo: x.motivo, respaldoRef: x.respaldoRef, respaldoSha256: x.respaldoSha256, lineas: x.lineas, autorizadoPor: x.autorizadoPor, clave: x.clave }), 201); }
    if (a === "ajustes" && b === "revertir" && m === "POST") { const x = await cuerpo(req); return json(await revertirAjusteLab(e, g.session.username, ambito, { ajusteId: x.ajusteId, fecha: x.fecha, motivo: x.motivo, autorizadoPor: x.autorizadoPor })); }
    if (a === "activos") {
      if (b === "aprobar-regla" && m === "POST") { const x = await cuerpo(req); return json(await aprobarReglaLaboratorio(e, ambito, x.categoria)); }
      if (b === "depreciar" && m === "POST") { const x = await cuerpo(req); return json(await depreciarPeriodo(e, ambito, { periodo: x.periodo, centroId: x.centroId, confirmarEntidad: x.confirmarEntidad }), 201); }
      if (b === "baja" && m === "POST" && c) { const x = await cuerpo(req); return json(await contabilizarBaja(e, ambito, { activoId: idRuta(c), centroId: x.centroId }), 201); }
      if (b === "conciliacion" && m === "GET") { const r = await conciliarActivos(e, ambito, sp.get("hasta")); return json({ conciliacion: r }); }
    }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (err) { return manejarError(err, "operaciones"); }
}
