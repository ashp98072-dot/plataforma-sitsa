import { NextResponse } from "next/server";
import { requireTenantModulo } from "@/lib/tenant";
import { AccesoContable, ambitoDesdeRequest } from "@/lib/contabilidad/ambito";
import { cuerpo, idRuta, json, manejarError, NO_STORE } from "@/lib/contabilidad/http-comun";
import { anularNota, crearNota, efectosPendientes, historialNota, listarNotas, obtenerArtefactoNota, obtenerNota, reconciliarNota, saldoAcreditable, solicitarCertificacion, ESTADOS_NOTA, TIPOS_NOTA, type PuertoCertificadorNota } from "./notas-fiscales-lab";
import { resolverPuertoNotas } from "./notas-fiscales-simulado";

/**
 * API de notas de crédito/débito NEUTRALES (MIL-ACEL-19 P4; laboratorio; no certifica nada real). Empresa y usuario salen de la sesión; la entidad pedida se valida contra la empresa y B1.
 * Crear = B1 «gestión»; certificar/reconciliar/anular = «aprobación»; consultar = «consulta». El efecto en cartera NO se escribe aquí: lo consume el escritor de CxC (contrato MIL-ACEL-18-01).
 */
const PARAMS = ["entidad", "facturaId", "estado", "tipo", "desde", "hasta"];
export async function notasFiscalesHttp(req: Request, slug: string, ruta: string[], puerto: PuertoCertificadorNota | null = resolverPuertoNotas()): Promise<NextResponse> {
  const m = req.method, g = await requireTenantModulo(slug, "contabilidad", m !== "GET");
  if (g.error) { g.error.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return g.error as NextResponse; }
  try {
    const sp = new URL(req.url).searchParams;
    for (const k of sp.keys()) if (!PARAMS.includes(k)) throw new AccesoContable("Parámetro no admitido.", 400);
    const ambito = ambitoDesdeRequest(req, g.session), e = g.empresa.id;
    const [a, b, c] = ruta;
    const exigirPuerto = () => { if (!puerto) throw new AccesoContable("No hay certificador configurado: la certificación real no está disponible (solo laboratorio con puerto simulado).", 503); return puerto; };
    if (a === "catalogo" && m === "GET" && !b) return json({ tipos: TIPOS_NOTA, estados: ESTADOS_NOTA, puertoSimulado: puerto != null, aviso: "Notas NEUTRALES de laboratorio: sin certificación real ni política fiscal definitiva (IVA, tope de notas de débito, notas sobre facturas anuladas, multimoneda: pendientes de Contabilidad)." });
    if (a === "efectos" && m === "GET" && !b) { const est = sp.get("estado") ?? "PENDIENTE"; if (!["PENDIENTE", "APLICADO", "CANCELADO"].includes(est)) throw new AccesoContable("Estado inválido.", 400); return json({ efectos: await efectosPendientes(e, ambito, est as "PENDIENTE") }); }
    if (a === "saldo" && m === "GET" && b && !c) return json({ saldo: await saldoAcreditable(e, ambito, idRuta(b)) });
    if (a === "notas") {
      if (m === "GET" && !b) {
        const fid = sp.get("facturaId");
        return json({ notas: await listarNotas(e, ambito, { facturaId: fid ? idRuta(fid) : undefined, estado: sp.get("estado") ?? undefined, tipo: sp.get("tipo") ?? undefined, desde: sp.get("desde") ?? undefined, hasta: sp.get("hasta") ?? undefined }) });
      }
      if (m === "POST" && !b) { const x = await cuerpo(req); return json(await crearNota(e, ambito, { facturaId: x.facturaId, tipo: x.tipo, monto: x.monto, motivo: x.motivo, claveIdempotencia: x.claveIdempotencia }), 201); }
      const id = idRuta(b);
      if (m === "GET" && !c) {
        return json({ nota: await obtenerNota(e, ambito, id), historial: await historialNota(e, ambito, id) });
      }
      if (m === "GET" && (c === "xml" || c === "pdf")) {
        const art = await obtenerArtefactoNota(e, ambito, id, c === "xml" ? "XML" : "PDF");
        return new NextResponse(new Uint8Array(art.contenido), { headers: { ...NO_STORE, "Content-Type": c === "xml" ? "application/xml; charset=utf-8" : "application/pdf", "Content-Disposition": `attachment; filename="nota-${id}.${c}"`, "X-Content-SHA256": art.sha256 } });
      }
      if (m === "POST" && c === "certificar") return json({ nota: await solicitarCertificacion(e, ambito, id, exigirPuerto()) });
      if (m === "POST" && c === "reconciliar") return json({ nota: await reconciliarNota(e, ambito, id, exigirPuerto()) });
      if (m === "POST" && c === "anular") { const x = await cuerpo(req); return json({ nota: await anularNota(e, ambito, id, x.motivo, exigirPuerto()) }); }
    }
    throw new AccesoContable("Ruta no encontrada.", 404);
  } catch (err) { return manejarError(err, "notas-fiscales"); }
}
