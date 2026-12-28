import { listarProveedoresParaDesembolso, prepararDesembolsoDesdeProgramacion } from "./desembolso-programacion";
import { historialImportaciones, importarExtractoMapeado, previsualizarExtracto } from "./importar-extracto-mapeado";
import { registrarAccesoRespuesta } from "@/lib/contabilidad/acceso-log";
import { autorizarPosfechado, cancelarPosfechado, configurarPoliticaPosfechados, declararPosfechado, historialPosfechado, listarPosfechados, obtenerPoliticaPosfechados, rechazarPosfechado, reponerPosfechado } from "./cheques-posfechados";
import { NextResponse } from "next/server";
import { requireTenantTes } from "@/lib/tenant";
import { ambitoDesdeRequest, errorAmbito } from "@/lib/contabilidad/ambito";
import { activarSerie, anularVoucher, auditarNumeracion, autorizarVoucher, crearSerie, csvVouchers, desactivarSerie, generarVoucher, historialVoucher, listarSeries, listarVouchers, reimprimirVoucher } from "./vouchers";
import { ErrorTes } from "./errores";
import { actualizarCuentaBancaria, crearCuentaBancaria, listarCuentasBancarias } from "./cuentas";
import { anularNumero, cambiarEstadoChequera, consumirNumero, crearChequera, inutilizarNumero, listarChequeras, listarEventos, listarNumeros } from "./chequeras";
import { guardarPolitica, obtenerPolitica } from "./politica";
import { anularDesembolso, autorizarDesembolso, huellaDesembolsoParaAutorizar, crearDesembolso, devolverDesembolso, emitirTransferencia, listarDesembolsos, obtenerDesembolso, solicitarDesembolso } from "./desembolsos";
import { anularCheque, emitirCheque, entregarCheque, imprimirCheque, listarCheques } from "./cheques";
import { conciliarAutomatico, conciliarManual, deshacerConciliacion, importarExtracto, listarExtractos, listarLineas, obtenerExtracto, resumenConciliacion } from "./conciliacion";
import { conciliacionesIngresoDeExtracto, conciliarIngresoManual, conciliarIngresosAutomatico, deshacerConciliacionIngreso, historialConciliacionesIngreso, listarIngresos } from "./conciliacion-ingresos";
import { chequesPendientes, controlCorrelativos, csvCorrelativos, csvPendientes } from "./reportes-cheques";
import { reimprimirComprobante, listarReimpresiones, reimpresionPdf } from "./comprobante-reimpresion";
import { comprobanteEgreso, comprobanteEgresoPdf } from "./comprobante-egreso";
import { chequesAnulados, csvChequesAnulados, csvLibroBancos, guardarTipotr, libroBancos, listarTipotr, xlsxChequesAnulados, xlsxLibroBancos } from "./libro-bancos";
import { comprobanteIngreso, comprobanteIngresoPdf, listarReimpresionesIngreso, reimprimirComprobanteIngreso } from "./comprobante-ingreso";
import { entero } from "./nucleo";
import { autorizarTransferencia, conciliarExtremo, csvTransferencias, desconciliarExtremo, ejecutarTransferencia, historialTransferencia, listarTransferencias, revertirTransferencia, saldosCuentasPropias, solicitarTransferencia } from "./transferencias";
import { autorizarMovimiento, conciliarMovimiento, configurarReglaMovimiento, contabilizarMovimiento, csvMovimientos, desconciliarMovimiento, historialMovimiento, listarMovimientos, rechazarMovimiento, revertirMovimiento, solicitarMovimiento } from "./movimientos";
import { csvDisponibilidad, disponibilidadBancaria } from "./disponibilidad";
import { acreditarChequeRecibido, cancelarChequeRecibido, configurarVigenciaChequeRecibido, confirmarConsignacion, csvChequesRecibidos, custodiarChequeRecibido, historialChequeRecibido, listarChequesRecibidos, rechazarChequeRecibido, registrarChequeRecibido, solicitarConsignacion } from "./cheques-recibidos";
import { aprobarFormatoCheque, crearFormatoCheque, historialFormatoCheque, listarFormatosCheque, retirarFormatoCheque, verificarFormatoCheque, vistaPreviaFormatoCheque } from "./formatos-cheque";
import { chequesConObligaciones, csvChequesObligaciones } from "./cheques-obligaciones";
import { confirmarTransito, csvTransitos, desconciliarTransito, historialTransito, liquidarTransito, listarTransitos, prepararTransito, registrarTransito, resumenTransitos, revertirTransito } from "./transitos";

import { descargarAdjuntoLab, historialAdjuntoLab, listarAdjuntosLab, retirarAdjuntoLab, subirAdjuntoLab } from "./adjuntos-lab";
const NO_STORE = { "Cache-Control": "private, no-store" };
type Fila = Parameters<typeof requireTenantTes>[1];
type Contexto = { req: Request; empresaId: number; entidadId: number; actor: { id: number }; sp: URLSearchParams };

const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: NO_STORE });
function responderError(e: unknown) {
  if (e instanceof ErrorTes) return NextResponse.json({ error: e.message, codigo: e.codigo }, { status: e.status, headers: NO_STORE });
  const ambito = errorAmbito(e);
  if (ambito) return ambito;
  const code = (e as { code?: string })?.code;
  if (code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_FIELD_ERROR") {
    return NextResponse.json({ error: "Esquema de Tesorería pendiente. Aplica la migración de Tesorería antes de usar el módulo.", codigo: "MIGRACION_PENDIENTE" }, { status: 503, headers: NO_STORE });
  }
  console.error("[tesoreria]", { code: code ?? "desconocido" });
  return NextResponse.json({ error: "No se pudo completar la operación. Intenta nuevamente." }, { status: 500, headers: NO_STORE });
}
const cuerpo = async (req: Request) => {
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new ErrorTes("Cuerpo de la solicitud inválido.", 400, "CUERPO_INVALIDO");
  return b as Record<string, unknown>;
};
/** Identidad, empresa y permisos salen de la sesión del servidor; el único dato del cliente es la entidad pedida, que se valida contra la empresa de la sesión. */
async function proteger(req: Request, slug: string, fila: Fila, accion: "ver" | "editar", fn: (c: Contexto) => Promise<NextResponse>) {
  const g = await requireTenantTes(slug, fila, accion, "Sin permiso para esta operación de Tesorería.");
  if (g.error) return g.error;
  try {
    const { entidadId } = ambitoDesdeRequest(req, g.session);
    const r = await fn({ req, empresaId: g.empresa.id, entidadId, actor: { id: g.session.id }, sp: new URL(req.url).searchParams });
    if (accion === "ver") await registrarAccesoRespuesta(req, { empresaId: g.empresa.id, entidadId, usuarioId: g.session.id, modulo: "tesoreria" }, r.status);   // R04 (laboratorio)
    return r;
  } catch (e) {
    const r = responderError(e);
    if (accion === "ver") { const v = new URL(req.url).searchParams.getAll("entidad"); await registrarAccesoRespuesta(req, { empresaId: g.empresa.id, entidadId: v.length === 1 && /^[1-9]\d{0,9}$/.test(v[0]) ? Number(v[0]) : null, usuarioId: g.session.id, modulo: "tesoreria" }, r.status); }
    return r;
  }
}
const amb = (c: Contexto) => ({ empresaId: c.empresaId, entidadId: c.entidadId });

export const listarCuentasHttp = (req: Request, slug: string) => proteger(req, slug, "tes_bancos", "ver", async c => json({ cuentas: await listarCuentasBancarias(amb(c)) }));
export const crearCuentaHttp = (req: Request, slug: string) => proteger(req, slug, "tes_bancos", "editar", async c => json({ cuenta: await crearCuentaBancaria(amb(c), c.actor, await cuerpo(req)) }, 201));
export const actualizarCuentaHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_bancos", "editar", async c => json({ cuenta: await actualizarCuentaBancaria(amb(c), c.actor, entero(id, "Cuenta bancaria"), await cuerpo(req)) }));
export const listarChequerasHttp = (req: Request, slug: string) => proteger(req, slug, "tes_chequeras", "ver", async c => {
  const cuenta = c.sp.get("cuenta");
  return json({ chequeras: await listarChequeras(amb(c), cuenta ? entero(cuenta, "Cuenta bancaria") : undefined) });
});
export const crearChequeraHttp = (req: Request, slug: string) => proteger(req, slug, "tes_chequeras", "editar", async c => json({ chequera: await crearChequera(amb(c), c.actor, await cuerpo(req)) }, 201));
export const estadoChequeraHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_chequeras", "editar", async c => json({ chequera: await cambiarEstadoChequera(amb(c), c.actor, entero(id, "Chequera"), await cuerpo(req)) }));
export const listarNumerosHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_chequeras", "ver", async c => json({ numeros: await listarNumeros(amb(c), entero(id, "Chequera")) }));
export const numerarHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_numeros", "editar", async c => {
  const b = await cuerpo(req);
  if (b.accion === "CONSUMIR") return json(await consumirNumero(amb(c), c.actor, entero(id, "Chequera"), b), 201);
  if (b.accion === "INUTILIZAR") return json(await inutilizarNumero(amb(c), c.actor, entero(id, "Chequera"), b), 201);
  throw new ErrorTes("Acción inválida.", 400, "CAMPO_INVALIDO");
});
export const anularNumeroHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_numeros", "editar", async c => json({ numero: await anularNumero(amb(c), c.actor, entero(id, "Número"), await cuerpo(req)) }));
export const obtenerPoliticaHttp = (req: Request, slug: string) => proteger(req, slug, "tes_politica", "ver", async c => json({ politica: await obtenerPolitica(amb(c)) }));
export const guardarPoliticaHttp = (req: Request, slug: string) => proteger(req, slug, "tes_politica", "editar", async c => json({ politica: await guardarPolitica(amb(c), c.actor, await cuerpo(req)) }));
export const listarEventosHttp = (req: Request, slug: string) => proteger(req, slug, "tes_bitacora", "ver", async c => {
  const objeto = c.sp.get("objeto"), oid = c.sp.get("id");
  if (objeto && !["CUENTA", "POLITICA", "CHEQUERA", "NUMERO", "DESEMBOLSO", "CHEQUE"].includes(objeto)) throw new ErrorTes("Objeto inválido.", 400, "CAMPO_INVALIDO");
  return json({ eventos: await listarEventos(amb(c), { objeto: objeto ?? undefined, objetoId: oid ? entero(oid, "Id") : undefined }) });
});

// ── T2: desembolsos ──────────────────────────────────────────────────────────
export const listarDesembolsosHttp = (req: Request, slug: string) => proteger(req, slug, "tes_desembolsos", "ver", async c => {
  const cuenta = c.sp.get("cuenta");
  return json({ desembolsos: await listarDesembolsos(amb(c), { estado: c.sp.get("estado") ?? undefined, cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined }) });
});
export const crearDesembolsoHttp = (req: Request, slug: string) => proteger(req, slug, "tes_desembolsos", "editar", async c => {
  const r = await crearDesembolso(amb(c), c.actor, await cuerpo(req));
  return json({ desembolso: r, repetido: r.repetido }, r.repetido ? 200 : 201);
});
export const desembolsoDesdeProgramacionHttp = (req: Request, slug: string) => proteger(req, slug, "tes_desembolsos", "editar", async c => {
  const r = await prepararDesembolsoDesdeProgramacion(amb(c), c.actor, await cuerpo(req));
  return json({ desembolso: r, repetido: r.repetido }, r.repetido ? 200 : 201);
});
export const proveedoresDesembolsoHttp = (req: Request, slug: string) => proteger(req, slug, "tes_desembolsos", "ver", async c => json({ proveedores: await listarProveedoresParaDesembolso(amb(c), c.sp.get("q") ?? "") }));
export const obtenerDesembolsoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_desembolsos", "ver", async c => json({ desembolso: await obtenerDesembolso(amb(c), entero(id, "Desembolso")) }));
export const solicitarDesembolsoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_desembolsos", "editar", async c => json({ desembolso: await solicitarDesembolso(amb(c), c.actor, entero(id, "Desembolso"), await cuerpo(req)) }));
export const devolverDesembolsoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_autorizar", "editar", async c => json({ desembolso: await devolverDesembolso(amb(c), c.actor, entero(id, "Desembolso"), await cuerpo(req)) }));
export const autorizarDesembolsoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_autorizar", "editar", async c => json({ desembolso: await autorizarDesembolso(amb(c), c.actor, entero(id, "Desembolso"), { ...(await cuerpo(req)), aplicarPoliticaAut: true }) }));
export const huellaDesembolsoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_autorizar", "editar", async c => { const b = await cuerpo(req); return json(await huellaDesembolsoParaAutorizar(amb(c), entero(id, "Desembolso"), String(b.accion ?? ""), b.motivo)); });
export const anularDesembolsoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_desembolsos", "editar", async c => json({ desembolso: await anularDesembolso(amb(c), c.actor, entero(id, "Desembolso"), { ...(await cuerpo(req)), aplicarPoliticaAut: true }) }));
/** Emitir es una operación de tesorería (tes_cheques): cheque → número + registro de cheque; transferencia → referencia bancaria. */
export const emitirDesembolsoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_cheques", "editar", async c => {
  const did = entero(id, "Desembolso"), b = await cuerpo(req), d = await obtenerDesembolso(amb(c), did);
  if (d.instrumento === "CHEQUE") return json({ cheque: await emitirCheque(amb(c), c.actor, did, b) }, 201);
  return json({ desembolso: await emitirTransferencia(amb(c), c.actor, did, b) });
});
// ── T3: cheques ──────────────────────────────────────────────────────────────
export const listarChequesHttp = (req: Request, slug: string) => proteger(req, slug, "tes_cheques", "ver", async c => {
  const cuenta = c.sp.get("cuenta");
  return json({ cheques: await listarCheques(amb(c), { estado: c.sp.get("estado") ?? undefined, cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined }) });
});
export const imprimirChequeHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_cheques", "editar", async c => {
  const r = await imprimirCheque(amb(c), c.actor, entero(id, "Cheque"), await cuerpo(req));
  return new NextResponse(new Uint8Array(r.pdf), { status: 200, headers: { ...NO_STORE, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="cheque-${r.cheque.numero}-sintetico.pdf"`,
    "X-Impresion-Secuencia": String(r.secuencia), "X-Impresion-Huella": r.huella, "X-Cheque-Version": String(r.cheque.version) } });
});
export const entregarChequeHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_cheques", "editar", async c => json({ cheque: await entregarCheque(amb(c), c.actor, entero(id, "Cheque"), await cuerpo(req)) }));
export const anularChequeHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_cheques", "editar", async c => json({ cheque: await anularCheque(amb(c), c.actor, entero(id, "Cheque"), await cuerpo(req)) }));
// ── T4: extractos y conciliación (formato SINTÉTICO) ──────────────────────────
export const listarExtractosHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "ver", async c => {
  const cuenta = c.sp.get("cuenta");
  return json({ extractos: await listarExtractos(amb(c), { cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined }) });
});
export const importarExtractoHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => {
  const r = await importarExtracto(amb(c), c.actor, await cuerpo(req));
  return json({ extracto: r, repetido: r.repetido }, r.repetido ? 200 : 201);
});
// ── MIL-CONSOL-11 G11: importación CSV/Excel con mapeo explícito (laboratorio) ──
export const previsualizarImportacionHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => { const { lineas, ...p } = await previsualizarExtracto(amb(c), await cuerpo(req)); void lineas; return json({ previsualizacion: p }); });
export const importarMapeadoHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => { const r = await importarExtractoMapeado(amb(c), c.actor, await cuerpo(req)); return json(r, r.repetido ? 200 : 201); });
export const historialImportacionesHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "ver", async c => { const cu = c.sp.get("cuenta"); return json({ importaciones: await historialImportaciones(amb(c), cu ? entero(cu, "Cuenta bancaria") : undefined) }); });
export const obtenerExtractoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_conciliacion", "ver", async c => {
  const eid = entero(id, "Extracto");
  // Conciliaciones de ingresos (esquema T6 de laboratorio): si la tabla no existe, la pantalla sigue funcionando solo con débitos.
  const ingresos = await conciliacionesIngresoDeExtracto(amb(c), eid).catch((e: { code?: string }) => { if (e?.code === "ER_NO_SUCH_TABLE") return {}; throw e; });
  return json({ extracto: await obtenerExtracto(amb(c), eid), lineas: await listarLineas(amb(c), eid, { estado: c.sp.get("estado") ?? undefined }), resumen: await resumenConciliacion(amb(c), eid), conciliacionesIngreso: ingresos });
});
export const conciliarAutomaticoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => json({ resultado: await conciliarAutomatico(amb(c), c.actor, entero(id, "Extracto")) }));
export const conciliarManualHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => json(await conciliarManual(amb(c), c.actor, await cuerpo(req)), 201));
export const deshacerConciliacionHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => { await deshacerConciliacion(amb(c), c.actor, entero(id, "Conciliación"), await cuerpo(req)); return json({ ok: true }); });

// ── MIL-ACEL-13: conciliación de INGRESOS (créditos del extracto; laboratorio) ──
export const listarIngresosHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "ver", async c => {
  const cuenta = c.sp.get("cuenta");
  return json({ ingresos: await listarIngresos(amb(c), { cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined, conciliacion: c.sp.get("conciliacion") ?? undefined, estado: c.sp.get("estado") ?? undefined }) });
});
export const historialConciliacionesIngresoHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "ver", async c => {
  const ingreso = c.sp.get("ingreso");
  return json({ conciliaciones: await historialConciliacionesIngreso(amb(c), { ingresoId: ingreso ? entero(ingreso, "Ingreso") : undefined }) });
});
export const conciliarIngresosAutomaticoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => json({ resultado: await conciliarIngresosAutomatico(amb(c), c.actor, entero(id, "Extracto")) }));
export const conciliarIngresoManualHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => json(await conciliarIngresoManual(amb(c), c.actor, await cuerpo(req)), 201));
export const deshacerConciliacionIngresoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => { await deshacerConciliacionIngreso(amb(c), c.actor, entero(id, "Conciliación"), await cuerpo(req)); return json({ ok: true }); });

// ── Reportes de cheques y control de correlativos (MIL-ACEL-15, laboratorio) ──
const csvRespuesta = (t: string, nombre: string) => new NextResponse(t, { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${nombre}"` } });
export const chequesPendientesHttp = (req: Request, slug: string) => proteger(req, slug, "tes_cheques", "ver", async c => {
  const cuenta = c.sp.get("cuenta");
  const r = await chequesPendientes(amb(c), { cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined, corte: c.sp.get("corte") ?? undefined });
  return c.sp.get("formato") === "csv" ? csvRespuesta(csvPendientes(r), `cheques-pendientes-${r.corte}.csv`) : json({ reporte: r });
});
export const controlCorrelativosHttp = (req: Request, slug: string) => proteger(req, slug, "tes_cheques", "ver", async c => {
  const cuenta = c.sp.get("cuenta");
  const r = await controlCorrelativos(amb(c), { cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined });
  return c.sp.get("formato") === "csv" ? csvRespuesta(csvCorrelativos(r), "control-correlativos.csv") : json({ reporte: r });
});
export const reimprimirComprobanteHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_desembolsos", "editar", async c => {
  const { reimpresion, comprobante } = await reimprimirComprobante(amb(c), c.actor, entero(id, "Desembolso"), await cuerpo(req));
  if (c.sp.get("formato") !== "pdf") return json({ reimpresion, comprobante }, 201);
  return new NextResponse(new Uint8Array(await reimpresionPdf(comprobante, reimpresion, await listarReimpresiones(amb(c), entero(id, "Desembolso")))), { status: 201, headers: { ...NO_STORE, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="reimpresion-${reimpresion.secuencia}-${reimpresion.numeroVoucher}.pdf"` } });
});
export const listarReimpresionesHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_desembolsos", "ver", async c => json({ reimpresiones: await listarReimpresiones(amb(c), entero(id, "Desembolso")) }));
export const comprobanteEgresoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_desembolsos", "ver", async c => {
  const comp = await comprobanteEgreso(amb(c), entero(id, "Desembolso"));
  if (c.sp.get("formato") !== "pdf") return json({ comprobante: comp });
  const lista = await listarReimpresiones(amb(c), entero(id, "Desembolso")), n = c.sp.get("reimpresion");
  const sello = n == null ? undefined : lista.find(r => r.secuencia === Number(n));
  if (n != null && !sello) return json({ error: "Reimpresión no encontrada para este comprobante." }, 404);
  return new NextResponse(new Uint8Array(await comprobanteEgresoPdf(comp, sello, lista)), { headers: { ...NO_STORE, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${sello ? `reimpresion-${sello.secuencia}-` : "comprobante-"}${comp.desembolso.numeroVoucher ?? comp.desembolso.id}.pdf"` } });
});

// ── Libro de bancos neutral, TIPOTR configurable, cheques anulados y comprobante de ingreso (MIL-ACEL-17 C, laboratorio) ──
const xlsxRespuesta = (b: Buffer, nombre: string) => new NextResponse(new Uint8Array(b), { headers: { ...NO_STORE, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${nombre}"` } });
export const libroBancosHttp = (req: Request, slug: string) => proteger(req, slug, "tes_conciliacion", "ver", async c => {
  const r = await libroBancos(amb(c), { cuentaBancariaId: entero(c.sp.get("cuenta"), "Cuenta bancaria"), desde: c.sp.get("desde") ?? "", hasta: c.sp.get("hasta") ?? "", saldoInicialDeclarado: c.sp.get("saldoInicial") });
  const f = c.sp.get("formato");
  if (f === "csv") return csvRespuesta(csvLibroBancos(r), `libro-bancos-${r.cuentaBancariaId}-${r.desde}-${r.hasta}.csv`);
  if (f === "xlsx") return xlsxRespuesta(await xlsxLibroBancos(r), `libro-bancos-${r.cuentaBancariaId}-${r.desde}-${r.hasta}.xlsx`);
  return json({ reporte: r });
});
export const listarTipotrHttp = (req: Request, slug: string) => proteger(req, slug, "tes_politica", "ver", async c => json(await listarTipotr(amb(c))));
export const guardarTipotrHttp = (req: Request, slug: string) => proteger(req, slug, "tes_politica", "editar", async c => json(await guardarTipotr(amb(c), c.actor, await cuerpo(req))));
export const chequesAnuladosHttp = (req: Request, slug: string) => proteger(req, slug, "tes_cheques", "ver", async c => {
  const cuenta = c.sp.get("cuenta");
  const r = await chequesAnulados(amb(c), { cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined, desde: c.sp.get("desde") ?? undefined, hasta: c.sp.get("hasta") ?? undefined });
  const f = c.sp.get("formato");
  if (f === "csv") return csvRespuesta(csvChequesAnulados(r), "cheques-anulados.csv");
  if (f === "xlsx") return xlsxRespuesta(await xlsxChequesAnulados(r), "cheques-anulados.xlsx");
  return json({ reporte: r });
});
export const comprobanteIngresoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_conciliacion", "ver", async c => {
  const comp = await comprobanteIngreso(amb(c), entero(id, "Ingreso"));
  if (c.sp.get("formato") !== "pdf") return json({ comprobante: comp });
  const lista = await listarReimpresionesIngreso(amb(c), entero(id, "Ingreso")), n = c.sp.get("reimpresion");
  const sello = n == null ? undefined : lista.find(r => r.secuencia === Number(n));
  if (n != null && !sello) return json({ error: "Reimpresión no encontrada para este comprobante." }, 404);
  return new NextResponse(new Uint8Array(await comprobanteIngresoPdf(comp, sello, lista)), { headers: { ...NO_STORE, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${sello ? `reimpresion-${sello.secuencia}-` : "comprobante-"}${comp.ingreso.numero}.pdf"` } });
});
export const reimprimirComprobanteIngresoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_conciliacion", "editar", async c => {
  const { reimpresion, comprobante } = await reimprimirComprobanteIngreso(amb(c), c.actor, entero(id, "Ingreso"), await cuerpo(req));
  if (c.sp.get("formato") !== "pdf") return json({ reimpresion, comprobante }, 201);
  return new NextResponse(new Uint8Array(await comprobanteIngresoPdf(comprobante, reimpresion, await listarReimpresionesIngreso(amb(c), entero(id, "Ingreso")))), { status: 201, headers: { ...NO_STORE, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="reimpresion-${reimpresion.secuencia}-${comprobante.ingreso.numero}.pdf"` } });
});
export const listarReimpresionesIngresoHttp = (req: Request, slug: string, id: string) => proteger(req, slug, "tes_conciliacion", "ver", async c => json({ reimpresiones: await listarReimpresionesIngreso(amb(c), entero(id, "Ingreso")) }));

// ── G04: depósitos y traslados en tránsito (laboratorio). Permisos existentes: ver/recibir/preparar = tes_bancos; confirmar/revertir = tes_autorizar; liquidar/desconciliar = tes_conciliacion. ──
export async function transitosHttp(req: Request, slug: string, ruta: string[]) {
  const [a, b] = ruta, m = req.method, num = (v: string | undefined) => entero(v, "Tránsito");
  const fila: Fila = m === "GET" ? "tes_bancos" : a === "confirmar" || a === "revertir" ? "tes_autorizar" : a === "liquidar" || a === "desconciliar" ? "tes_conciliacion" : "tes_bancos";
  return proteger(req, slug, fila, m === "GET" ? "ver" : "editar", async c => {
    const cuenta = c.sp.get("cuenta"), filtros = { estado: c.sp.get("estado") ?? undefined, cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined };
    if (m === "GET" && !a) { const ts = await listarTransitos(amb(c), filtros); return c.sp.get("formato") === "csv" ? new NextResponse(csvTransitos(ts), { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="transitos.csv"' } }) : json({ transitos: ts, resumen: await resumenTransitos(amb(c), { cuentaBancariaId: filtros.cuentaBancariaId }) }); }
    if (m === "GET" && a === "historial") return json({ historial: await historialTransito(amb(c), num(b)) });
    if (m === "POST" && !a) return json(await registrarTransito(amb(c), c.actor, await cuerpo(req)), 201);
    if (m === "POST" && b) {
      const d = await cuerpo(req), id = num(b);
      if (a === "preparar") return json(await prepararTransito(amb(c), c.actor, id, d));
      if (a === "confirmar") return json(await confirmarTransito(amb(c), c.actor, id));
      if (a === "liquidar") return json(await liquidarTransito(amb(c), c.actor, id, d));
      if (a === "desconciliar") return json(await desconciliarTransito(amb(c), c.actor, id, d));
      if (a === "revertir") return json(await revertirTransito(amb(c), c.actor, id, d));
    }
    throw new ErrorTes("Ruta no encontrada.", 404, "NO_ENCONTRADO");
  });
}

/** H11: trazabilidad cheque ↔ obligación (solo lectura; permiso de ver cheques). */
export const chequesObligacionesHttp = (req: Request, slug: string) => proteger(req, slug, "tes_cheques", "ver", async c => {
  const cuenta = c.sp.get("cuenta"), r = await chequesConObligaciones(amb(c), { estado: c.sp.get("estado") ?? undefined, cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined });
  return c.sp.get("formato") === "csv" ? new NextResponse(csvChequesObligaciones(r), { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="cheques-obligaciones.csv"' } }) : json({ reporte: r });
});

/** G07: transferencias entre cuentas propias. Permisos: solicitar/ver = tes_bancos; autorizar/ejecutar/revertir = tes_autorizar; conciliar extremos = tes_conciliacion. */
export async function transferenciasHttp(req: Request, slug: string, ruta: string[]) {
  const [a, b] = ruta, m = req.method, num = (v: string | undefined) => entero(v, "Transferencia");
  const fila: Fila = m === "GET" ? "tes_bancos" : a === "autorizar" || a === "ejecutar" || a === "revertir" ? "tes_autorizar" : a === "conciliar" || a === "desconciliar" ? "tes_conciliacion" : "tes_bancos";
  return proteger(req, slug, fila, m === "GET" ? "ver" : "editar", async c => {
    if (m === "GET" && !a) {
      const cuenta = c.sp.get("cuenta"), ts = await listarTransferencias(amb(c), { estado: c.sp.get("estado") ?? undefined, cuentaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined });
      return c.sp.get("formato") === "csv" ? new NextResponse(csvTransferencias(ts), { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="transferencias.csv"' } }) : json({ transferencias: ts, saldos: await saldosCuentasPropias(amb(c)) });
    }
    if (m === "GET" && a === "historial") return json({ historial: await historialTransferencia(amb(c), num(b)) });
    if (m === "POST" && !a) return json(await solicitarTransferencia(amb(c), c.actor, await cuerpo(req)), 201);
    if (m === "POST" && b) {
      const d = await cuerpo(req), id = num(b);
      if (a === "autorizar") return json({ transferencia: await autorizarTransferencia(amb(c), c.actor, id) });
      if (a === "ejecutar") return json(await ejecutarTransferencia(amb(c), c.actor, id));
      if (a === "conciliar") return json({ transferencia: await conciliarExtremo(amb(c), c.actor, id, d) });
      if (a === "desconciliar") return json({ transferencia: await desconciliarExtremo(amb(c), c.actor, id, d) });
      if (a === "revertir") return json({ transferencia: await revertirTransferencia(amb(c), c.actor, id, d) });
    }
    throw new ErrorTes("Ruta no encontrada.", 404, "NO_ENCONTRADO");
  });
}

/** G13: disponibilidad bancaria (solo lectura; permiso de ver bancos). Filtros: banco, moneda, cuenta; formato=csv. */
export const disponibilidadHttp = (req: Request, slug: string) => proteger(req, slug, "tes_bancos", "ver", async c => {
  const cuenta = c.sp.get("cuenta"), r = await disponibilidadBancaria(amb(c), { banco: c.sp.get("banco") ?? undefined, moneda: c.sp.get("moneda") ?? undefined, cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined });
  return c.sp.get("formato") === "csv" ? new NextResponse(csvDisponibilidad(r), { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="disponibilidad-bancaria.csv"' } }) : json({ reporte: r });
});

/** G06/G08: movimientos bancarios configurables. Permisos: solicitar/ver = tes_bancos; regla = tes_politica; autorizar/rechazar/contabilizar/revertir = tes_autorizar; conciliar = tes_conciliacion. */
export async function movimientosHttp(req: Request, slug: string, ruta: string[]) {
  const [a, b] = ruta, m = req.method, num = (v: string | undefined) => entero(v, "Movimiento");
  const fila: Fila = m === "GET" ? "tes_bancos" : a === "regla" ? "tes_politica" : ["autorizar", "rechazar", "contabilizar", "revertir"].includes(a ?? "") ? "tes_autorizar" : a === "conciliar" || a === "desconciliar" ? "tes_conciliacion" : "tes_bancos";
  return proteger(req, slug, fila, m === "GET" ? "ver" : "editar", async c => {
    if (m === "GET" && !a) {
      const cuenta = c.sp.get("cuenta"), ms = await listarMovimientos(amb(c), { estado: c.sp.get("estado") ?? undefined, tipo: c.sp.get("tipo") ?? undefined, cuentaBancariaId: cuenta ? entero(cuenta, "Cuenta bancaria") : undefined });
      return c.sp.get("formato") === "csv" ? new NextResponse(csvMovimientos(ms), { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="movimientos-bancarios.csv"' } }) : json({ movimientos: ms });
    }
    if (m === "GET" && a === "historial") return json({ historial: await historialMovimiento(amb(c), num(b)) });
    if (m === "POST" && !a) return json(await solicitarMovimiento(amb(c), c.actor, await cuerpo(req)), 201);
    if (m === "POST" && a === "regla") return json(await configurarReglaMovimiento(amb(c), c.actor, await cuerpo(req)), 201);
    if (m === "POST" && b) {
      const d = await cuerpo(req), id = num(b);
      if (a === "autorizar") return json({ movimiento: await autorizarMovimiento(amb(c), c.actor, id) });
      if (a === "rechazar") return json({ movimiento: await rechazarMovimiento(amb(c), c.actor, id, d) });
      if (a === "contabilizar") return json(await contabilizarMovimiento(amb(c), c.actor, id));
      if (a === "conciliar") return json({ movimiento: await conciliarMovimiento(amb(c), c.actor, id, d) });
      if (a === "desconciliar") return json({ movimiento: await desconciliarMovimiento(amb(c), c.actor, id, d) });
      if (a === "revertir") return json({ movimiento: await revertirMovimiento(amb(c), c.actor, id, d) });
    }
    throw new ErrorTes("Ruta no encontrada.", 404, "NO_ENCONTRADO");
  });
}

/** H12 (laboratorio): formatos de cheque por banco y cuenta. Crear/cargar muestra = tes_politica; aprobar/retirar (otra persona) = tes_autorizar; ver/verificar/vista previa = tes_bancos. */
export async function formatosChequeHttp(req: Request, slug: string, ruta: string[]) {
  const [a, b] = ruta, m = req.method, num = (v: string | undefined) => entero(v, "Formato");
  const fila: Fila = m === "GET" ? "tes_bancos" : a === "aprobar" || a === "retirar" ? "tes_autorizar" : "tes_politica";
  return proteger(req, slug, fila, m === "GET" ? "ver" : "editar", async c => {
    if (m === "GET" && !a) return json({ formatos: await listarFormatosCheque(amb(c)) });
    if (m === "GET" && a === "historial") return json(await historialFormatoCheque(amb(c), entero(c.sp.get("cuenta") ?? undefined, "Cuenta bancaria"), String(c.sp.get("nombre") ?? "")));
    if (m === "GET" && a === "verificar") return json({ verificacion: await verificarFormatoCheque(amb(c), num(b)) });
    if (m === "GET" && a === "vista-previa") return new NextResponse(new Uint8Array(await vistaPreviaFormatoCheque(amb(c), num(b))), { status: 200, headers: { ...NO_STORE, "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="vista-previa-formato-cheque.pdf"' } });
    if (m === "POST" && !a) return json({ formato: await crearFormatoCheque(amb(c), c.actor, await cuerpo(req)) }, 201);
    if (m === "POST" && b) {
      if (a === "aprobar") return json({ formato: await aprobarFormatoCheque(amb(c), c.actor, num(b)) });
      if (a === "retirar") return json({ formato: await retirarFormatoCheque(amb(c), c.actor, num(b), (await cuerpo(req)).motivo) });
    }
    throw new ErrorTes("Ruta no encontrada.", 404, "NO_ENCONTRADO");
  });
}

/** E11/H13 (laboratorio): cheques RECIBIDOS y posfechados. Registrar/custodiar/consignar/cancelar = tes_cheques; confirmar/acreditar/rechazar = tes_autorizar; política de vigencia = tes_politica; ver = tes_bancos. */
export async function chequesRecibidosHttp(req: Request, slug: string, ruta: string[]) {
  const [a, b] = ruta, m = req.method, num = (v: string | undefined) => entero(v, "Cheque recibido");
  const fila: Fila = m === "GET" ? "tes_bancos" : a === "politica" ? "tes_politica" : ["confirmar", "acreditar", "rechazar"].includes(a ?? "") ? "tes_autorizar" : "tes_cheques";
  return proteger(req, slug, fila, m === "GET" ? "ver" : "editar", async c => {
    if (m === "GET" && !a) {
      const fs = await listarChequesRecibidos(amb(c), { estado: c.sp.get("estado") ?? undefined });
      return c.sp.get("formato") === "csv" ? new NextResponse(csvChequesRecibidos(fs), { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="cheques-recibidos.csv"' } }) : json({ cheques: fs });
    }
    if (m === "GET" && a === "historial") return json({ historial: await historialChequeRecibido(amb(c), num(b)) });
    if (m === "POST" && !a) { const r = await registrarChequeRecibido(amb(c), c.actor, await cuerpo(req)); return json(r, r.reutilizado ? 200 : 201); }
    if (m === "POST" && a === "politica") return json(await configurarVigenciaChequeRecibido(amb(c), c.actor, await cuerpo(req)));
    if (m === "POST" && b) {
      const d = await cuerpo(req), id = num(b);
      if (a === "custodiar") return json({ cheque: await custodiarChequeRecibido(amb(c), c.actor, id, d) });
      if (a === "consignar") return json({ cheque: await solicitarConsignacion(amb(c), c.actor, id, d) });
      if (a === "confirmar") return json({ cheque: await confirmarConsignacion(amb(c), c.actor, id, d) });
      if (a === "acreditar") return json({ cheque: await acreditarChequeRecibido(amb(c), c.actor, id, d) });
      if (a === "rechazar") return json({ cheque: await rechazarChequeRecibido(amb(c), c.actor, id, d) });
      if (a === "cancelar") return json({ cheque: await cancelarChequeRecibido(amb(c), c.actor, id, d) });
    }
    throw new ErrorTes("Ruta no encontrada.", 404, "NO_ENCONTRADO");
  });
}

/** MIL-CONSOL-07 C (I04): series y vouchers. Series: crear/desactivar con `tes_politica`, activar y autorizar con `tes_autorizar`; generar, anular y reimprimir con `tes_bancos`. */
export async function vouchersHttp(req: Request, slug: string, ruta: string[]) {
  const [a, b, c2] = ruta, m = req.method;
  const fila: Fila = m === "GET" ? "tes_bancos" : a === "series" ? (b === "activar" ? "tes_autorizar" : "tes_politica") : a === "autorizar" ? "tes_autorizar" : "tes_bancos";
  return proteger(req, slug, fila, m === "GET" ? "ver" : "editar", async c => {
    if (m === "GET" && !a) {
      const vs = await listarVouchers(amb(c), { estado: c.sp.get("estado") ?? undefined, serieId: c.sp.get("serie") ? Number(c.sp.get("serie")) : undefined });
      return c.sp.get("formato") === "csv" ? new NextResponse(csvVouchers(vs), { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="vouchers.csv"' } }) : json({ vouchers: vs });
    }
    if (m === "GET" && a === "series") return json({ series: await listarSeries(amb(c)) });
    if (m === "GET" && a === "historial") return json({ historial: await historialVoucher(amb(c), entero(b, "Voucher")) });
    if (m === "GET" && a === "numeracion") return json(await auditarNumeracion(amb(c), entero(b, "Serie")));
    if (m === "POST" && a === "series" && !b) return json({ serie: await crearSerie(amb(c), c.actor, await cuerpo(req)) }, 201);
    if (m === "POST" && a === "series" && b === "activar") return json({ serie: await activarSerie(amb(c), c.actor, entero(c2, "Serie")) });
    if (m === "POST" && a === "series" && b === "desactivar") return json({ serie: await desactivarSerie(amb(c), c.actor, entero(c2, "Serie"), (await cuerpo(req)).motivo) });
    if (m === "POST" && !a) { const r = await generarVoucher(amb(c), c.actor, await cuerpo(req)); return json(r, r.reutilizado ? 200 : 201); }
    if (m === "POST" && b) {
      const d = await cuerpo(req), id = entero(b, "Voucher");
      if (a === "autorizar") return json({ voucher: await autorizarVoucher(amb(c), c.actor, id, d.version) });
      if (a === "anular") return json({ voucher: await anularVoucher(amb(c), c.actor, id, d) });
      if (a === "reimprimir") return json(await reimprimirVoucher(amb(c), c.actor, id, d));
    }
    throw new ErrorTes("Ruta no encontrada.", 404, "NO_ENCONTRADO");
  });
}

/** MIL-CONSOL-07 D (H13): posfechados emitidos. Política y autorización con filas propias; el resto con `tes_cheques`. */
export async function posfechadosHttp(req: Request, slug: string, ruta: string[]) {
  const [a, b] = ruta, m = req.method;
  const fila: Fila = m === "GET" ? "tes_cheques" : a === "politica" ? "tes_politica" : a === "autorizar" ? "tes_autorizar" : "tes_cheques";
  return proteger(req, slug, fila, m === "GET" ? "ver" : "editar", async c => {
    if (m === "GET" && !a) return json({ posfechados: await listarPosfechados(amb(c), { estado: c.sp.get("estado") ?? undefined }) });
    if (m === "GET" && a === "politica") return json({ politica: await obtenerPoliticaPosfechados(amb(c)) });
    if (m === "GET" && a === "historial") return json({ historial: await historialPosfechado(amb(c), entero(b, "Posfechado")) });
    if (m === "PUT" && a === "politica") return json({ politica: await configurarPoliticaPosfechados(amb(c), c.actor, await cuerpo(req)) });
    if (m === "POST" && a === "declarar") return json({ posfechado: await declararPosfechado(amb(c), c.actor, entero((await cuerpo(req)).chequeId, "Cheque")) }, 201);
    if (m === "POST" && b) {
      const d = await cuerpo(req), id = entero(b, "Posfechado");
      if (a === "autorizar") return json({ posfechado: await autorizarPosfechado(amb(c), c.actor, id, d.version) });
      if (a === "rechazar") return json({ posfechado: await rechazarPosfechado(amb(c), c.actor, id, d) });
      if (a === "cancelar") return json({ posfechado: await cancelarPosfechado(amb(c), c.actor, id, d) });
      if (a === "reponer") return json(await reponerPosfechado(amb(c), c.actor, id, d));
    }
    throw new ErrorTes("Ruta no encontrada.", 404, "NO_ENCONTRADO");
  });
}

/** I03: documentos de respaldo (laboratorio). Consultar/descargar = tes_bancos ver; subir/retirar = tes_bancos editar. Subir o retirar no toca la operación financiera. */
export async function adjuntosHttp(req: Request, slug: string, ruta: string[]) {
  const [a, b] = ruta, m = req.method;
  return proteger(req, slug, "tes_bancos", m === "GET" ? "ver" : "editar", async c => {
    if (m === "GET" && !a) { const t = c.sp.get("tipo"), o = c.sp.get("objeto"); if (!t || !o) throw new ErrorTes("Indica tipo y objeto.", 400, "CAMPO_INVALIDO"); return json({ adjuntos: await listarAdjuntosLab(amb(c), t, entero(o, "Objeto"), c.sp.get("retirados") === "1") }); }
    if (m === "GET" && a === "historial") return json({ historial: await historialAdjuntoLab(amb(c), entero(b, "Adjunto")) });
    if (m === "GET" && a === "descargar") { const r = await descargarAdjuntoLab(amb(c), c.actor, entero(b, "Adjunto")); return new NextResponse(new Uint8Array(r.contenido), { headers: { ...NO_STORE, "Content-Type": r.adjunto.mime, "Content-Disposition": `attachment; filename="${r.adjunto.nombre.replace(/"/g, "")}"`, "X-Content-SHA256": r.adjunto.sha256 } }); }
    if (m === "POST" && !a) { const d = await cuerpo(req); const r = await subirAdjuntoLab(amb(c), c.actor, { objetoTipo: d.objetoTipo, objetoId: d.objetoId, nombre: d.nombre, mime: d.mime, contenido: Buffer.from(typeof d.contenidoBase64 === "string" ? d.contenidoBase64 : "", "base64") }); return json(r, r.repetido ? 200 : 201); }
    if (m === "POST" && a === "retirar") return json({ adjunto: await retirarAdjuntoLab(amb(c), c.actor, entero(b, "Adjunto"), { motivo: (await cuerpo(req)).motivo }) });
    return json({ error: "Ruta no encontrada." }, 404);
  });
}
