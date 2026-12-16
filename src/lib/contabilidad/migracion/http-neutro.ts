import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "../ambito";
import { csv, cuerpo, idRuta, json, manejarError, NO_STORE } from "../http-comun";
import { csvRechazos, listarLotes, rechazosDelLote } from "./importador";
import { auditoriaLotes, csvAuditoriaLotes } from "./auditoria-lotes";
import { DEFINICIONES, FORMATOS_NEUTROS, type FormatoNeutro } from "./formatos-neutros";
import { esFormatoNeutro, conciliarNeutro, importarNeutro, manifiestoNeutro, plantillaNeutra, previsualizarNeutro, revertirNeutro } from "./motor-neutro";
import { tablaDesdeEntrada, ErrorAdaptador, type Tabla } from "./adaptadores";
import { conciliarAuxiliarApertura, listarPreparados, promover, revertirPromocionCxcAbiertos, NO_PROMOVIBLES, CLASES_PREPARADAS } from "./promocion";
import { ErrorMigracion } from "./importador";

/**
 * API de la migración NEUTRAL (MIL-ACEL-18 A). Reutiliza íntegramente el motor de MIL-ACEL-17; no hay lógica de negocio aquí. Empresa y usuario salen de la sesión; la entidad pedida se valida contra la empresa.
 * Preparar (inventario, vista previa) exige B1 «gestión»; importar, revertir y promover exigen «aprobación»; consultar exige «consulta». Formatos SINTÉTICOS y provisionales.
 */
const PARAMS = ["entidad", "tipo", "clase", "corte", "formato"];
const dic = (v: unknown, c: string): Record<string, string> => { if (v == null) return {}; if (typeof v !== "object" || Array.isArray(v)) throw new AccesoContable(`«${c}» debe ser un objeto.`, 400); return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, String(x)])); };
const MAX_XLSX = 4 * 1024 * 1024;
async function tablaDeCuerpo(x: Record<string, unknown>): Promise<Tabla> {
  try {
    if (x.tipo === "xlsx") {
      const b64 = String(x.base64 ?? ""); if (!b64 || b64.length > MAX_XLSX * 1.4) throw new AccesoContable("Archivo Excel ausente o demasiado grande (máx. 4 MB).", 400);
      return await tablaDesdeEntrada({ tipo: "xlsx", bytes: new Uint8Array(Buffer.from(b64, "base64")) });
    }
    return await tablaDesdeEntrada({ tipo: "csv", texto: String(x.texto ?? ""), delimitador: x.delimitador == null ? undefined : String(x.delimitador) });
  } catch (e) { if (e instanceof ErrorAdaptador) throw new AccesoContable(e.message, 400); throw e; }
}
const fmt = (v: unknown): FormatoNeutro => { if (typeof v !== "string" || !esFormatoNeutro(v)) throw new AccesoContable("Formato neutral no admitido.", 400); return v; };
export async function migracionNeutraHttp(req: Request, slug: string, ruta: string[]): Promise<NextResponse> {
  const m = req.method, g = await requireTenantModulo(slug, "contabilidad", m !== "GET");
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!PARAMS.includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const f = sp.get("formato"); if (f != null && f !== "csv") throw new AccesoContable("Formato de salida no admitido.", 400);
    const [a, b, c] = ruta;
    if (a === "formatos" && m === "GET" && !b) return json({ formatos: FORMATOS_NEUTROS.map(x => ({ ...DEFINICIONES[x] })), clasesPreparadas: CLASES_PREPARADAS, noPromovibles: NO_PROMOVIBLES, aviso: "Formatos NEUTRALES, sintéticos y provisionales: no son formatos reales de Milenium." });
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id, u = g.session.id;
    if (a === "plantillas" && m === "GET" && b) {
      const formato = fmt(decodeURIComponent(b)), tipo = sp.get("tipo") === "xlsx" ? "xlsx" : "csv", p = await plantillaNeutra(formato, tipo);
      if (tipo === "csv") return csv(p as string, `plantilla-${formato}.csv`);
      return new NextResponse(new Uint8Array(p as Uint8Array), { headers: { ...NO_STORE, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="plantilla-${formato}.xlsx"` } });
    }
    if (a === "auditoria" && m === "GET" && !b) { const fl = await auditoriaLotes(e, ambito); return f === "csv" ? csv(csvAuditoriaLotes(fl), "auditoria-lotes-migracion.csv") : json({ auditoria: fl }); }
    if (a === "inventario" && m === "POST" && !b) { const t = await tablaDeCuerpo(await cuerpo(req)); return json({ inventario: { columnas: t.columnas, filas: t.filas.length, huella: t.huella, muestra: t.filas.slice(0, 5), anchosIrregulares: t.anchosIrregulares } }); }
    if (a === "previsualizar" && m === "POST" && !b) {
      const x = await cuerpo(req), tabla = await tablaDeCuerpo(x);
      return json(await previsualizarNeutro(e, u, ambito, { formato: fmt(x.formato), tabla, mapeo: dic(x.mapeo, "mapeo"), mapaTipos: dic(x.mapaTipos, "mapaTipos"), nombreOrigen: x.nombreOrigen == null ? undefined : String(x.nombreOrigen) }), 201);
    }
    if (a === "lotes") {
      if (m === "GET" && !b) return json({ lotes: (await listarLotes(e, ambito)).filter(l => esFormatoNeutro(String((l as { formato: string }).formato))) });
      const id = idRuta(b);
      if (m === "GET" && !c) return json({ manifiesto: await manifiestoNeutro(e, ambito, id) });
      if (m === "GET" && c === "manifiesto") { const mf = await manifiestoNeutro(e, ambito, id); return new NextResponse(JSON.stringify(mf, null, 2), { headers: { ...NO_STORE, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="manifiesto-lote-${id}.json"` } }); }
      if (m === "GET" && c === "rechazos") { await manifiestoNeutro(e, ambito, id); const r = await rechazosDelLote(e, ambito, id); return f === "csv" ? csv(csvRechazos(id, r), `rechazos-lote-${id}.csv`) : json({ rechazos: r }); }
      if (m === "GET" && c === "conciliacion") return json({ conciliacion: await conciliarNeutro(e, ambito, id) });
      if (m === "POST" && c === "importar") return json(await importarNeutro(e, u, ambito, id));
      if (m === "POST" && c === "revertir") return json(await revertirNeutro(e, u, ambito, id));
    }
    if (a === "preparados" && !c) {
      if (m === "GET" && !b) return json({ preparados: await listarPreparados(e, ambito, sp.get("clase") ?? undefined) });
      if (m === "POST" && b === "revertir-promocion") {
        const x = await cuerpo(req);   // solo CXC_ABIERTO: reversa cada documento con el escritor propietario de CxC; la identidad y el ámbito salen de la sesión
        if (x.clase !== "CXC_ABIERTO") throw new ErrorMigracion("La reversión de promoción solo existe para CXC_ABIERTO.", "CLASE_INVALIDA", 400);
        return json(await revertirPromocionCxcAbiertos(e, g.session.username ?? String(u), ambito, { autorizo: x.autorizo, motivo: x.motivo }));
      }
      if (m === "POST" && b === "promover") {
        const x = await cuerpo(req);
        return json(await promover(e, g.session.username ?? String(u), ambito, String(x.clase ?? ""), { autorizo: x.autorizo, bancos: x.bancos as never, codigoEjercicio: x.codigoEjercicio }));
      }
    }
    if (a === "conciliacion-apertura" && m === "GET" && !b) return json({ conciliacion: await conciliarAuxiliarApertura(e, ambito, sp.get("corte") ?? "") });
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (err) { return manejarError(err, "migracion-neutra"); }
}
