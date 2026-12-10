import { NextResponse } from "next/server";
import { requireTenant } from "@/lib/tenant";
import { isSandbox } from "@/lib/runtime-environment";
import type { SessionPayload } from "@/lib/session";
import type { Empresa } from "@/lib/empresas";

/**
 * REP-SEM-04 (F2) — PUERTO de autorización de Reportes semanales.
 *
 * D-SEG-1: se exige permiso explícito Y autorización fiscal individual vigente, también para `Admin`:
 * este módulo NO consulta `session.rol === "Admin"` para conceder nada. La autorización definitiva depende de Milenium
 * (ANT-39/ANT-40), así que aquí solo existe el puerto:
 *   - Producción: `puertoBloqueado` — deniega SIEMPRE (NO_INTEGRADO) hasta que exista el adaptador real.
 *   - Laboratorio: `crearPuertoSintetico` — solo si REP_SEM_LABORATORIO=SI **y** (NOVALVION_ENV=sandbox o DB_NAME = base sintética del arnés); nunca en producción.
 * Falla cerrado: cualquier excepción del puerto equivale a denegar. La decisión se evalúa en CADA petición (la revocación
 * surte efecto en la siguiente) y no se cachea.
 */
export type AccionRepSem = "ver_viajes";

export type MotivoDenegacion =
  | "NO_INTEGRADO"
  | "SIN_PERMISO_EXPLICITO"
  | "SIN_AUTORIZACION_FISCAL"
  | "AUTORIZACION_REVOCADA";

export type DecisionAutorizacion = { permitido: true } | { permitido: false; motivo: MotivoDenegacion };

export type SolicitudAutorizacion = { usuarioId: number; rol: string; empresaId: number; accion: AccionRepSem };

export interface PuertoAutorizacionRepSem {
  autorizar(solicitud: SolicitudAutorizacion): Promise<DecisionAutorizacion>;
}

export const MENSAJES_DENEGACION: Record<MotivoDenegacion, string> = {
  NO_INTEGRADO: "Reportes semanales aún no tiene habilitada la autorización fiscal en este entorno.",
  SIN_PERMISO_EXPLICITO: "No tienes el permiso explícito para Reportes semanales en esta empresa.",
  SIN_AUTORIZACION_FISCAL: "No cuentas con autorización fiscal individual vigente para Reportes semanales.",
  AUTORIZACION_REVOCADA: "Tu autorización para Reportes semanales fue revocada.",
};

/** Producción: acceso real BLOQUEADO hasta disponer de la integración con Milenium. */
export const puertoBloqueado: PuertoAutorizacionRepSem = {
  async autorizar() { return { permitido: false, motivo: "NO_INTEGRADO" }; },
};

export type ConcesionSintetica = { usuarioId: number; empresaId: number; permisoExplicito: boolean; autorizacionFiscal: boolean; revocada?: boolean };

/**
 * Proveedor SINTÉTICO (solo laboratorio). Concesiones explícitas por usuario y empresa: un `Admin` sin concesión se rechaza igual.
 * `revocar` lo usa la prueba de revocación; en laboratorio manual la revocación equivale a quitar la concesión y reiniciar.
 */
export function crearPuertoSintetico(concesiones: ConcesionSintetica[]): PuertoAutorizacionRepSem & { revocar(usuarioId: number, empresaId: number): void } {
  const lista = concesiones.map((c) => ({ ...c }));
  return {
    async autorizar(s) {
      const c = lista.find((x) => x.usuarioId === s.usuarioId && x.empresaId === s.empresaId);
      if (!c) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
      if (c.revocada) return { permitido: false, motivo: "AUTORIZACION_REVOCADA" };
      if (!c.permisoExplicito) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
      if (!c.autorizacionFiscal) return { permitido: false, motivo: "SIN_AUTORIZACION_FISCAL" };
      return { permitido: true };
    },
    revocar(usuarioId, empresaId) {
      for (const c of lista) if (c.usuarioId === usuarioId && c.empresaId === empresaId) c.revocada = true;
    },
  };
}

/** `usuarioId:empresaId:permiso:fiscal` separados por coma; permiso/fiscal = 1|0. Entradas mal formadas se ignoran (= denegar). */
export function parsearConcesionesLab(texto: string | undefined): ConcesionSintetica[] {
  const out: ConcesionSintetica[] = [];
  for (const parte of String(texto ?? "").split(",")) {
    const m = parte.trim().match(/^(\d+):(\d+):([01]):([01])$/);
    if (m) out.push({ usuarioId: Number(m[1]), empresaId: Number(m[2]), permisoExplicito: m[3] === "1", autorizacionFiscal: m[4] === "1" });
  }
  return out;
}

/** Base SINTÉTICA creada por el arnés de REP-SEM (scripts/ci/rep-sem): nombre exacto, nunca el de una base real. */
export const RE_BASE_SINTETICA = /^rep_sem_arnes_[0-9a-f]{12}$/;

/**
 * Laboratorio = REP_SEM_LABORATORIO=SI **y** (modo sandbox del proyecto **o** conectado a una base sintética del arnés REP-SEM).
 * Una instalación productiva no cumple ninguna de las dos. Cualquier configuración contradictoria ⇒ false.
 */
export function laboratorioActivo(): boolean {
  if (process.env.REP_SEM_LABORATORIO !== "SI") return false;
  if (RE_BASE_SINTETICA.test(process.env.DB_NAME ?? "")) return true;
  try { return isSandbox(); } catch { return false; }
}

let puertoLab: PuertoAutorizacionRepSem | null = null;
let puertoPrueba: PuertoAutorizacionRepSem | null = null;

/** Solo para pruebas unitarias (NODE_ENV=test). */
export function fijarPuertoParaPruebas(p: PuertoAutorizacionRepSem | null): void {
  if (process.env.NODE_ENV !== "test") throw new Error("fijarPuertoParaPruebas solo existe en pruebas.");
  puertoPrueba = p;
}

export function puertoActivo(): PuertoAutorizacionRepSem {
  if (puertoPrueba) return puertoPrueba;
  if (laboratorioActivo()) {
    puertoLab ??= crearPuertoSintetico(parsearConcesionesLab(process.env.REP_SEM_LAB_AUTORIZADOS));
    return puertoLab;
  }
  return puertoBloqueado;
}

export async function autorizarRepSem(s: SolicitudAutorizacion, puerto: PuertoAutorizacionRepSem = puertoActivo()): Promise<DecisionAutorizacion> {
  if (!Number.isInteger(s.usuarioId) || s.usuarioId <= 0 || !Number.isInteger(s.empresaId) || s.empresaId <= 0) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
  try {
    const d = await puerto.autorizar(s);
    return d && d.permitido === true ? { permitido: true } : { permitido: false, motivo: (d as { motivo?: MotivoDenegacion } | undefined)?.motivo ?? "NO_INTEGRADO" };
  } catch {
    return { permitido: false, motivo: "NO_INTEGRADO" };
  }
}

type Ok = { session: SessionPayload; empresa: Empresa; error?: undefined };
type Fail = { session?: undefined; empresa?: undefined; error: NextResponse };

/**
 * Guard de rutas de Reportes semanales: sesión + acceso a la empresa (requireTenant en modo solo lectura: no reescribe la cookie)
 * y después el puerto. La empresa sale SIEMPRE del slug autenticado, nunca de un id del cliente.
 */
export async function requireRepSem(slug: string, accion: AccionRepSem = "ver_viajes"): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug, { soloLectura: true });
  if (tenant.error) return tenant;
  const d = await autorizarRepSem({ usuarioId: tenant.session.id, rol: tenant.session.rol, empresaId: tenant.empresa.id, accion });
  if (!d.permitido) {
    return { error: NextResponse.json({ error: MENSAJES_DENEGACION[d.motivo], codigo: d.motivo }, { status: 403, headers: { "Cache-Control": "private, no-store" } }) };
  }
  return { session: tenant.session, empresa: tenant.empresa };
}
