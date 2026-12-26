import { createHash } from "node:crypto";
import { produccionReal } from "@/lib/homologacion/estado";
import type { PuertoCertificadorNota, ResultadoAnularNota, ResultadoCertificarNota, ResultadoConsultaNota, SolicitudNota } from "./notas-fiscales-lab";

/**
 * Certificador SIMULADO para laboratorio (MIL-ACEL-19 P4). No hay adaptador real ni red: solo se activa con NOTAS_FISCALES_PUERTO=SIMULADO_LABORATORIO y NODE_ENV≠production.
 * Convención de escenarios (documentada, solo laboratorio), por los centavos del monto: «.13» → respuesta PERDIDA (el «certificador» procesó pero responde INCIERTO);
 * «.66» → RECHAZADO; cualquier otro → CERTIFICADO. Para anular, «.13» → anulación PERDIDA (procesada, respuesta INCIERTA). Estado remoto en memoria del proceso.
 */
type Remoto = { identidad: { autorizacion: string; serie: string; numero: string; fechaCertificacion: string }; anulada: boolean };
const remoto = new Map<string, Remoto>(), montos = new Map<string, string>();
const centavos = (m: string) => m.slice(-2);
function certificadoPara(ref: string, tipo: string): Remoto {
  const h = createHash("sha256").update(ref).digest("hex");
  return { identidad: { autorizacion: `SIM-${h.slice(0, 32).toUpperCase()}`, serie: tipo === "NOTA_CREDITO" ? "NC-SIM" : "ND-SIM", numero: String(parseInt(h.slice(0, 7), 16) % 100000000), fechaCertificacion: new Date().toISOString().slice(0, 19) }, anulada: false };
}
export const PUERTO_SIMULADO: PuertoCertificadorNota = {
  async certificar(s: SolicitudNota): Promise<ResultadoCertificarNota> {
    montos.set(s.referenciaEmisor, s.monto);
    if (centavos(s.monto) === "66") return { tipo: "RECHAZADO", mensaje: "Rechazo simulado de laboratorio." };
    const r = remoto.get(s.referenciaEmisor) ?? certificadoPara(s.referenciaEmisor, s.tipo); remoto.set(s.referenciaEmisor, r);
    if (centavos(s.monto) === "13") return { tipo: "INCIERTO", mensaje: "Respuesta perdida simulada: consulte antes de reenviar." };
    return { tipo: "CERTIFICADO", ...r.identidad, artefactos: { xml: `<DTE tipo="${s.tipo}" referencia="${s.referenciaEmisor}" monto="${s.monto}">sintetico</DTE>`, pdf: new TextEncoder().encode(`%PDF-1.4\n% documento sintetico ${s.referenciaEmisor}\n`) } };
  },
  async consultar(ref: string): Promise<ResultadoConsultaNota> {
    const r = remoto.get(ref);
    if (!r) return { tipo: "NO_ENCONTRADO" };
    if (r.anulada) return { tipo: "ANULADO" };
    return { tipo: "CERTIFICADO", ...r.identidad, artefactos: { xml: `<DTE referencia="${ref}" monto="${montos.get(ref) ?? "0.00"}">sintetico-recuperado</DTE>`, pdf: new TextEncoder().encode(`%PDF-1.4\n% recuperado ${ref}\n`) } };
  },
  async anular(s: { referenciaEmisor: string; autorizacion: string; motivo: string }): Promise<ResultadoAnularNota> {
    const r = remoto.get(s.referenciaEmisor);
    if (!r || r.identidad.autorizacion !== s.autorizacion) return { tipo: "RECHAZADO", mensaje: "Documento desconocido para el certificador simulado." };
    r.anulada = true;
    return centavos(montos.get(s.referenciaEmisor) ?? "0.00") === "13" ? { tipo: "INCIERTO", mensaje: "Anulación procesada con respuesta perdida (simulada)." } : { tipo: "ANULADO" };
  },
};
/** Resuelve el puerto del certificador: sin adaptador real, solo el simulado explícitamente habilitado fuera de producción; si no, null (la API responde 503). */
export function resolverPuertoNotas(): PuertoCertificadorNota | null {
  return process.env.NOTAS_FISCALES_PUERTO === "SIMULADO_LABORATORIO" && !produccionReal() ? PUERTO_SIMULADO : null;
}
