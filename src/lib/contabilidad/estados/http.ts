import { NextResponse } from "next/server";
import { requireTenantContReporte } from "@/lib/tenant";
import { ambitoDesdeRequest, errorAmbito } from "../ambito";
import { comparativoAcreditado } from "./comparativo";
import { auxiliarCuenta, compararEstado, consultarEstado, generarEstado, guardarClasificacion, leerClasificacion, leerEstado, listarEstados, verificarEstado, ErrorEstados } from "./estados";
import { reversarAsientoManual, trazarAsiento } from "../trazabilidad";
import { asignarJerarquia, csvCatalogoJerarquico, leerCatalogoJerarquico } from "./jerarquia";
import { EstadoInvalido } from "./calculo";
import { cerrarEjercicio, cerrarMes, conciliacionesDeRango, listarCierres, listarExpedientesAcreditables, requisitosCierre, precierre, registrarAjuste, revertirCierre, saldosApertura, verificarApertura } from "../cierre-contable";
import { conciliarLote, importarSaldos, leerLote, listarLotes, previsualizarSaldos, revertirLote } from "../saldos-iniciales";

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
    if (m === "GET" && a === "comparativo" && ruta.length === 1) {
      // periodos=AAAA-MM-DD:AAAA-MM-DD,AAAA-MM-DD:AAAA-MM-DD (2 a 12). Solo períodos con estado guardado y vigente muestran cifras.
      const periodos = (sp.get("periodos") ?? "").split(",").filter(Boolean).map(x => { const [desde, hasta] = x.split(":"); return { desde, hasta }; });
      const r = await comparativoAcreditado(empresaId, ambito.entidadId, { tipo: sp.get("tipo"), periodos });
      if (sp.get("formato") === "csv") {
        const cel = (v: string | null) => { const t = v ?? ""; const u = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; return /[",\n\r]/.test(u) ? `"${u.replaceAll('"', '""')}"` : u; };
        const cab = ["concepto", ...r.periodos.map(p => `${p.desde}..${p.hasta}${p.acreditado ? "" : " (sin cifras: " + p.motivo + ")"}`), ...r.periodos.slice(1).map((p, i) => `variacion_${i + 2}`)];
        const filas = r.lineas.map(l => [l.concepto, ...l.valores, ...l.variaciones.slice(1)].map(x => cel(x == null ? null : String(x))).join(","));
        return new NextResponse([`# ${r.etiqueta}`, cab.map(cel).join(","), ...filas].join("\n") + "\n", { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="comparativo-${r.tipo}.csv"`, ...NO_STORE } });
      }
      return json(r);
    }
    if (m === "GET" && a === "auxiliar" && ruta.length === 1) return json(await auxiliarCuenta(empresaId, ambito.entidadId, { cuentaId: sp.get("cuentaId"), desde: sp.get("desde"), hasta: sp.get("hasta") }));
    if (a === "clasificacion" && ruta.length === 1) {
      if (m === "GET") return json(await leerClasificacion(empresaId, ambito.entidadId));
      if (m === "PUT") { const body = await req.json().catch(() => null); return json(await guardarClasificacion(empresaId, usuario, ambito, body?.items)); }
    }
    if (a === "trazabilidad" && ruta.length === 1 && m === "GET") return json(await trazarAsiento(empresaId, ambito.entidadId, { asientoId: sp.get("asientoId"), numero: sp.get("numero") }));
    if (a === "reversion" && ruta.length === 1 && m === "POST") { const body = await req.json().catch(() => null); return json(await reversarAsientoManual(empresaId, usuario, ambito, { asientoId: body?.asientoId, fecha: body?.fecha, motivo: body?.motivo })); }
    if (a === "jerarquia" && ruta.length === 1) {
      if (m === "GET") { const r = await leerCatalogoJerarquico(empresaId, ambito.entidadId); return sp.get("formato") === "csv" ? new NextResponse(csvCatalogoJerarquico(r), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="catalogo-jerarquico.csv"', ...NO_STORE } }) : json(r); }
      if (m === "PUT") { const body = await req.json().catch(() => null); return json(await asignarJerarquia(empresaId, usuario, ambito, { cuentaId: body?.cuentaId, padreId: body?.padreId, imputable: body?.imputable })); }
    }
    if (a === "guardados") {
      if (m === "GET" && !b) return json({ estados: await listarEstados(empresaId, ambito.entidadId, { tipo: sp.get("tipo") ?? undefined }) });
      if (m === "GET" && b && ruta.length === 2) return json(sp.get("verificar") === "1" ? await verificarEstado(empresaId, ambito.entidadId, id(b)) : await leerEstado(empresaId, ambito.entidadId, id(b)));
      if (m === "POST" && !b) { const body = await req.json().catch(() => null); return json(await generarEstado(empresaId, usuario, ambito, { tipo: body?.tipo, desde: body?.desde, hasta: body?.hasta }), 201); }
    }
    const body = async () => (await req.json().catch(() => null)) ?? {};
    if (a === "cierre") {
      if (m === "GET" && b === "precierre") return json(await precierre(empresaId, ambito.entidadId, { tipo: sp.get("tipo"), desde: sp.get("desde"), hasta: sp.get("hasta") }));
      if (m === "GET" && b === "lista") return json({ cierres: await listarCierres(empresaId, ambito.entidadId) });
      if (m === "GET" && b === "expedientes") return json({ expedientes: await listarExpedientesAcreditables(empresaId, ambito) });
      if (m === "GET" && b === "conciliaciones") return json(await conciliacionesDeRango(empresaId, ambito, { desde: sp.get("desde"), hasta: sp.get("hasta") }));
      if (m === "GET" && b === "requisitos") return json(await requisitosCierre(empresaId, ambito));
      if (m === "GET" && b === "apertura") return json(await saldosApertura(empresaId, ambito.entidadId, sp.get("fecha")));
      if (m === "GET" && ruta[2] === "verificar") return json(await verificarApertura(empresaId, ambito.entidadId, id(b)));
      if (m === "POST" && b === "mensual") { const x = await body(); return json(await cerrarMes(empresaId, usuario, ambito, { desde: x.desde, hasta: x.hasta, cierreAcreditable: x.acreditable === true, aplicarPoliticaAut: true, autorizacionId: x.autorizacionId, autorizacionesAdicionales: x.autorizacionesAdicionales }), 201); }
      if (m === "POST" && b === "anual") { const x = await body(); return json(await cerrarEjercicio(empresaId, usuario, ambito, { desde: x.desde, hasta: x.hasta, cierreAcreditable: x.acreditable === true, aplicarPoliticaAut: true, autorizacionId: x.autorizacionId, autorizacionesAdicionales: x.autorizacionesAdicionales }), 201); }
      if (m === "POST" && b === "ajuste") { const x = await body(); return json(await registrarAjuste(empresaId, usuario, ambito, { fecha: x.fecha, motivo: x.motivo, lineas: x.lineas }), 201); }
      if (m === "POST" && ruta[2] === "revertir") { const x = await body(); return json(await revertirCierre(empresaId, usuario, ambito, id(b), x.motivo, { aplicarPoliticaAut: true, autorizacionId: x.autorizacionId, autorizacionesAdicionales: x.autorizacionesAdicionales })); }
    }
    if (a === "saldos") {
      if (m === "GET" && b === "lotes" && ruta.length === 2) return json({ lotes: await listarLotes(empresaId, ambito.entidadId) });
      if (m === "GET" && b === "lotes" && ruta.length === 3) return json(await leerLote(empresaId, ambito.entidadId, id(ruta[2])));
      if (m === "GET" && b === "lotes" && ruta[3] === "conciliar") return json(await conciliarLote(empresaId, ambito.entidadId, id(ruta[2])));
      if (m === "POST" && b === "previsualizar") return json(await previsualizarSaldos(empresaId, ambito.entidadId, (await body()).contenido));
      if (m === "POST" && b === "importar") { const x = await body(); return json(await importarSaldos(empresaId, usuario, ambito, x.contenido, { aceptarRechazadas: x.aceptarRechazadas === true }), 201); }
      if (m === "POST" && b === "lotes" && ruta[3] === "revertir") return json(await revertirLote(empresaId, usuario, ambito, id(ruta[2]), (await body()).motivo));
    }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (e) {
    if (e instanceof ErrorEstados) return NextResponse.json({ error: e.message, codigo: e.codigo, detalle: (e as { detalle?: unknown }).detalle }, { status: e.status, headers: NO_STORE });
    if (e instanceof EstadoInvalido) return json({ error: e.message, codigo: e.codigo }, 409);
    const acceso = errorAmbito(e);
    if (acceso) return acceso;
    console.error("[contabilidad-estados]", { code: (e as { code?: string })?.code ?? "desconocido" });
    return json({ error: "No se pudo completar la operación." }, 500);
  }
}
