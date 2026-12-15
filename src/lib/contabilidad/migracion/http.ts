import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "../ambito";
import { csv, cuerpo, idRuta, json, manejarError, NO_STORE } from "../http-comun";
import { camposDeFormato, conciliarLote, consultarLote, csvRechazos, FORMATOS, importarLote, inventarioFuente, listarLotes, previsualizar, rechazosDelLote, revertirLote, TIPOS_CUENTA, type Formato } from "./importador";

/**
 * Herramientas de migración (MIL-ACEL-09 §4, laboratorio). Formatos SINTÉTICOS: no se conocen ni se inventan formatos reales de Milenium y no se importan datos productivos.
 * Preparar (inventario, previsualizar) exige B1 «gestión»; importar y revertir exigen B1 «aprobación» (autorización explícita y separada); consultar exige B1 «consulta».
 */
const PARAMS = ["entidad", "formato"];
const dic = (v: unknown, c: string): Record<string, string> => { if (v == null) return {}; if (typeof v !== "object" || Array.isArray(v)) throw new AccesoContable(`«${c}» debe ser un objeto.`, 400); return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, String(x)])); };
export async function migracionHttp(req: Request, slug: string, ruta: string[]): Promise<NextResponse> {
  const m = req.method, g = await requireTenantModulo(slug, "contabilidad", m !== "GET");
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!PARAMS.includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const f = sp.get("formato"); if (f != null && f !== "csv") throw new AccesoContable("Formato no admitido.", 400);
    const [a, b, c] = ruta;
    if (a === "formatos" && m === "GET" && !b) return json({ formatos: FORMATOS.map(x => ({ formato: x, ...camposDeFormato(x) })), tiposCuenta: TIPOS_CUENTA, aviso: "Formatos sintéticos de laboratorio: no son formatos reales de Milenium." });
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id, u = g.session.id;
    if (a === "inventario" && m === "POST" && !b) { const x = await cuerpo(req); return json({ inventario: inventarioFuente(String(x.texto ?? ""), x.delimitador == null ? "," : String(x.delimitador)) }); }
    if (a === "previsualizar" && m === "POST" && !b) {
      const x = await cuerpo(req);
      return json(await previsualizar(e, u, ambito, { formato: x.formato as Formato, texto: String(x.texto ?? ""), delimitador: x.delimitador == null ? undefined : String(x.delimitador), mapeo: dic(x.mapeo, "mapeo"), mapaTipos: dic(x.mapaTipos, "mapaTipos"), nombreOrigen: x.nombreOrigen == null ? undefined : String(x.nombreOrigen) }), 201);
    }
    if (a === "lotes") {
      if (m === "GET" && !b) return json({ lotes: await listarLotes(e, ambito) });
      const id = idRuta(b);
      if (m === "GET" && !c) return json({ lote: await consultarLote(e, ambito, id) });
      if (m === "GET" && c === "rechazos") { const r = await rechazosDelLote(e, ambito, id); return f === "csv" ? csv(csvRechazos(id, r), `rechazos-lote-${id}.csv`) : json({ rechazos: r }); }
      if (m === "GET" && c === "conciliacion") return json({ conciliacion: await conciliarLote(e, ambito, id) });
      if (m === "POST" && c === "importar") return json(await importarLote(e, u, ambito, id));
      if (m === "POST" && c === "revertir") return json(await revertirLote(e, u, ambito, id));
    }
    return json({ error: "Ruta no encontrada." }, 404);
  } catch (err) { return manejarError(err, "migracion"); }
}
