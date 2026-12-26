import { NextResponse } from "next/server";
import { homologacionActiva } from "@/lib/homologacion/estado";
import { timingSafeEqual } from "node:crypto";
import { requireTenant } from "@/lib/tenant";
import type { SessionPayload } from "@/lib/session";
import type { Empresa } from "@/lib/empresas";

/**
 * REP-SEM-04/05 — PUERTO de autorización de Reportes semanales por USUARIO, EMPRESA y ENTIDAD FISCAL.
 *
 * D-SEG-1: se exige permiso explícito Y autorización fiscal individual vigente, también para `Admin`: este módulo NO consulta
 * `session.rol === "Admin"` para conceder nada. La autorización definitiva depende de Milenium (ANT-39/ANT-40; contrato futuro en
 * docs/reportes-semanales/REP-SEM-05-01-CONTRATO-AUTORIZACION-FISCAL.md), así que aquí solo existe el puerto:
 *   - Producción: `puertoBloqueado` — deniega SIEMPRE (NO_INTEGRADO) hasta que exista el adaptador real.
 *   - Laboratorio: `crearPuertoSintetico`, SOLO si se PRUEBA que la base conectada es la sintética del arnés: bandera REP_SEM_LABORATORIO=SI
 *     + nombre de base del arnés + token REP_SEM_LAB_TOKEN igual al de la tabla marcador `rep_arnes_identidad` de ESA base + NODE_ENV≠production.
 *     Ni una bandera de entorno ni un nombre de base bastan por separado (REP-F2-H02).
 * Falla cerrado: cualquier excepción del puerto equivale a denegar. La decisión se evalúa en CADA petición (la revocación surte efecto en la
 * siguiente) y no se cachea.
 *
 * Acciones: `ver_viajes` (empresa); `ver_reportes` (sin entidad: devuelve las entidades autorizadas; con entidad: debe estar entre ellas);
 * `gestionar_borradores` (entidad obligatoria y concesión que no sea de solo lectura).
 */
export type AccionRepSem = "ver_viajes" | "ver_reportes" | "gestionar_borradores" | "ver_tarifas" | "gestionar_tarifas" | "adoptar_tarifas" | "ajustar_montos" | "exportar_reportes" | "configurar_plantillas"
  | "enviar_revision" | "revisar_reportes" | "aprobar_reportes" | "anular_aprobados" | "autorizar_ajustes" | "configurar_politica"
  /** MIL-ACEL-07 (F7): generar el BORRADOR de factura de un reporte aprobado (nunca emite ni certifica). */
  | "facturar_reportes";

/**
 * REP-SEM-06 (F4b) — acciones de TARIFAS (los montos son información fiscal/comercial): `ver_tarifas` (consultar tarifas e historial), `gestionar_tarifas` (crear, reemplazar,
 * cerrar) y `adoptar_tarifas` (vista previa y adopción desde Programación). Cada una exige permiso explícito de ESE nivel (no se infiere de `gestionar_borradores`) y autorización
 * fiscal por entidad; las dos de escritura se deniegan a una concesión de solo lectura. Quien solo puede ver reportes NO ve montos de tarifas.
 */
export const ACCIONES_TARIFAS: readonly AccionRepSem[] = ["ver_tarifas", "gestionar_tarifas", "adoptar_tarifas", "ajustar_montos", "exportar_reportes", "configurar_plantillas", "enviar_revision", "revisar_reportes", "aprobar_reportes", "anular_aprobados", "autorizar_ajustes", "facturar_reportes"];
/** F6: acciones de revisión/aprobación que EXIGEN además ver importes (nivel de tarifas ≥ 1). `configurar_politica` es administrativa y no expone importes. */
export const ACCIONES_F6: readonly AccionRepSem[] = ["enviar_revision", "revisar_reportes", "aprobar_reportes", "anular_aprobados", "autorizar_ajustes", "configurar_politica", "facturar_reportes"];
const NIVEL_REQUERIDO: Partial<Record<AccionRepSem, 1 | 2 | 3>> = { ver_tarifas: 1, gestionar_tarifas: 2, adoptar_tarifas: 3 };

export type MotivoDenegacion =
  | "NO_INTEGRADO"
  | "SIN_PERMISO_EXPLICITO"
  | "SIN_AUTORIZACION_FISCAL"
  | "AUTORIZACION_REVOCADA"
  | "SIN_AUTORIZACION_ENTIDAD"
  | "SOLO_LECTURA";

/** `entidadIds`: entidades fiscales para las que el usuario está autorizado en esa empresa (vacío si la acción es solo de empresa). */
export type DecisionAutorizacion = { permitido: true; entidadIds: number[] } | { permitido: false; motivo: MotivoDenegacion };

export type SolicitudAutorizacion = { usuarioId: number; rol: string; empresaId: number; accion: AccionRepSem; entidadId?: number | null };

export interface PuertoAutorizacionRepSem {
  autorizar(solicitud: SolicitudAutorizacion): Promise<DecisionAutorizacion>;
}

export const MENSAJES_DENEGACION: Record<MotivoDenegacion, string> = {
  NO_INTEGRADO: "Reportes semanales aún no tiene habilitada la autorización fiscal en este entorno.",
  SIN_PERMISO_EXPLICITO: "No tienes el permiso explícito para Reportes semanales en esta empresa.",
  SIN_AUTORIZACION_FISCAL: "No cuentas con autorización fiscal individual vigente para Reportes semanales.",
  AUTORIZACION_REVOCADA: "Tu autorización para Reportes semanales fue revocada.",
  SIN_AUTORIZACION_ENTIDAD: "No estás autorizado para la entidad fiscal de este reporte.",
  SOLO_LECTURA: "Tu autorización es de solo lectura: no puedes crear ni modificar reportes.",
};

/** Producción: acceso real BLOQUEADO hasta disponer de la integración con Milenium. */
export const puertoBloqueado: PuertoAutorizacionRepSem = {
  async autorizar() { return { permitido: false, motivo: "NO_INTEGRADO" }; },
};

export type ConcesionSintetica = { /** F6: permisos EXPRESOS e independientes de revisión/aprobación. */ envioRevision?: boolean; revisor?: boolean; aprobador?: boolean; anulaAprobados?: boolean; autorizaAjustes?: boolean; configuraPolitica?: boolean; /** F7: permiso EXPRESO para generar el borrador de factura desde un reporte aprobado. */ facturaReportes?: boolean; /** F5: permiso EXPRESO para exportar reportes a Excel. */ exportaciones?: boolean; /** F5: permiso EXPRESO para configurar columnas/formato de exportación por cliente. */ configuraPlantillas?: boolean; usuarioId: number; empresaId: number; entidadIds: number[]; permisoExplicito: boolean; autorizacionFiscal: boolean; soloLectura?: boolean; revocada?: boolean; /** 0 = sin acceso a tarifas (por defecto), 1 = ver, 2 = gestionar, 3 = adoptar. */ nivelTarifas?: 0 | 1 | 2 | 3; /** Autorización EXPRESA para ajustes económicos manuales (montos, cortesías, correcciones de km/tamaño/moneda). Independiente del nivel; exige además ver tarifas (nivel ≥ 1). */ ajustesEconomicos?: boolean };

/**
 * Proveedor SINTÉTICO (solo laboratorio). Concesiones explícitas por usuario, empresa y entidad: un `Admin` sin concesión se rechaza igual.
 * `revocar(usuario, empresa)` revoca toda la concesión; `revocar(usuario, empresa, entidad)` solo retira esa entidad.
 */
export function crearPuertoSintetico(concesiones: ConcesionSintetica[]): PuertoAutorizacionRepSem & { revocar(usuarioId: number, empresaId: number, entidadId?: number): void } {
  const lista = concesiones.map((c) => ({ ...c, entidadIds: [...(c.entidadIds ?? [])] }));
  return {
    async autorizar(s) {
      const c = lista.find((x) => x.usuarioId === s.usuarioId && x.empresaId === s.empresaId);
      if (!c) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
      if (c.revocada) return { permitido: false, motivo: "AUTORIZACION_REVOCADA" };
      if (!c.permisoExplicito) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
      if (!c.autorizacionFiscal) return { permitido: false, motivo: "SIN_AUTORIZACION_FISCAL" };
      if (s.accion === "ver_viajes") return { permitido: true, entidadIds: [] };
      const entidades = [...c.entidadIds];
      if (s.entidadId !== undefined && s.entidadId !== null) {
        if (!entidades.includes(s.entidadId)) return { permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" };
      } else if (entidades.length === 0) return { permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" };
      // Sin entidad concreta se devuelven TODAS las que puede gestionar; el servicio de borradores vuelve a exigir la entidad exacta de cada reporte.
      if (s.accion === "gestionar_borradores" && c.soloLectura) return { permitido: false, motivo: "SOLO_LECTURA" };
      if (s.accion === "ajustar_montos") {
        if (c.soloLectura) return { permitido: false, motivo: "SOLO_LECTURA" };
        if (c.ajustesEconomicos !== true || (c.nivelTarifas ?? 0) < 1) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
      }
      if (s.accion === "exportar_reportes") {
        // Exportar expone importes: exige permiso expreso Y ver tarifas (nivel 1), nunca se infiere de ver_reportes.
        if (c.exportaciones !== true || (c.nivelTarifas ?? 0) < 1) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
      }
      if (s.accion === "configurar_plantillas") {
        if (c.soloLectura) return { permitido: false, motivo: "SOLO_LECTURA" };
        if (c.configuraPlantillas !== true || (c.nivelTarifas ?? 0) < 1) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
      }
      const f6: Partial<Record<AccionRepSem, boolean | undefined>> = { enviar_revision: c.envioRevision, revisar_reportes: c.revisor, aprobar_reportes: c.aprobador, anular_aprobados: c.anulaAprobados, autorizar_ajustes: c.autorizaAjustes, configurar_politica: c.configuraPolitica, facturar_reportes: c.facturaReportes };
      if (s.accion in f6) {
        // F6: cada permiso es expreso; escribir exige no ser de solo lectura y, salvo la política (administrativa), poder ver importes (nivel ≥ 1). Nunca se infiere de otro permiso.
        if (c.soloLectura) return { permitido: false, motivo: "SOLO_LECTURA" };
        if (f6[s.accion] !== true || (s.accion !== "configurar_politica" && (c.nivelTarifas ?? 0) < 1)) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
      }
      const nivel = NIVEL_REQUERIDO[s.accion];
      if (nivel !== undefined) {
        if ((c.nivelTarifas ?? 0) < nivel) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
        if (nivel >= 2 && c.soloLectura) return { permitido: false, motivo: "SOLO_LECTURA" };
      }
      return { permitido: true, entidadIds: s.entidadId ? [s.entidadId] : entidades };
    },
    revocar(usuarioId, empresaId, entidadId) {
      for (const c of lista) {
        if (c.usuarioId !== usuarioId || c.empresaId !== empresaId) continue;
        if (entidadId === undefined) c.revocada = true; else c.entidadIds = c.entidadIds.filter((e) => e !== entidadId);
      }
    },
  };
}

/**
 * `usuarioId:empresaId:entidades:permiso:fiscal[:L]` separados por coma; entidades = ids separados por «|» (puede ir vacío); permiso/fiscal = 1|0;
 * `L` = solo lectura; `T1|T2|T3` = nivel de tarifas (ver | gestionar | adoptar; sin él, ningún acceso a tarifas). Los sufijos opcionales van en el orden `:L:T2:A:E:P` (`A` = ajustes económicos autorizados; `E` = exportar reportes; `P` = configurar plantillas de exportación). La forma antigua de 4 campos (`usuario:empresa:permiso:fiscal`) se admite sin entidades. Entradas mal formadas se ignoran (= denegar).
 */
/** F6: sufijos `:W` enviar a revisión, `:R` devolver (revisor), `:V` aprobar, `:N` anular aprobados, `:J` autorizar ajustes, `:C` configurar política, `:G` generar borrador de factura (F7). */
function f6Sufijos(t: string | undefined): Partial<ConcesionSintetica> {
  const s = t ?? "";
  return { ...(s.includes(":W") ? { envioRevision: true } : {}), ...(s.includes(":R") ? { revisor: true } : {}), ...(s.includes(":V") ? { aprobador: true } : {}), ...(s.includes(":N") ? { anulaAprobados: true } : {}), ...(s.includes(":J") ? { autorizaAjustes: true } : {}), ...(s.includes(":C") ? { configuraPolitica: true } : {}), ...(s.includes(":G") ? { facturaReportes: true } : {}) };
}
export function parsearConcesionesLab(texto: string | undefined): ConcesionSintetica[] {
  const out: ConcesionSintetica[] = [];
  for (const parte of String(texto ?? "").split(",")) {
    const t = parte.trim();
    let m = t.match(/^(\d+):(\d+):((?:\d+(?:\|\d+)*)?):([01]):([01])(:L)?(?::T([123]))?(:A)?(:E)?(:P)?((?::[RVNJCWG])*)$/);
    if (m) { out.push({ usuarioId: Number(m[1]), empresaId: Number(m[2]), entidadIds: m[3] ? m[3].split("|").map(Number) : [], permisoExplicito: m[4] === "1", autorizacionFiscal: m[5] === "1", soloLectura: Boolean(m[6]), ...(m[7] ? { nivelTarifas: Number(m[7]) as 1 | 2 | 3 } : {}), ...(m[8] ? { ajustesEconomicos: true } : {}), ...(m[9] ? { exportaciones: true } : {}), ...(m[10] ? { configuraPlantillas: true } : {}), ...f6Sufijos(m[11]) }); continue; }
    m = t.match(/^(\d+):(\d+):([01]):([01])$/);
    if (m) out.push({ usuarioId: Number(m[1]), empresaId: Number(m[2]), entidadIds: [], permisoExplicito: m[3] === "1", autorizacionFiscal: m[4] === "1" });
  }
  return out;
}

/** Base SINTÉTICA creada por el arnés de REP-SEM (scripts/ci/rep-sem): nombre exacto, nunca el de una base real. */
export const RE_BASE_SINTETICA = /^rep_sem_arnes_[0-9a-f]{12}$/;
const RE_TOKEN = /^[0-9a-f]{32}$/;

export type LectorMarcador = () => Promise<string[]>;

/** Lee el token de la tabla marcador de la base conectada (`rep_arnes_identidad`). Cualquier error ⇒ lista vacía (no se prueba nada). */
async function leerMarcadorDeBd(): Promise<string[]> {
  try {
    const { getPool } = await import("@/lib/db");
    const [rows] = await getPool().query("SELECT token FROM rep_arnes_identidad LIMIT 2");
    return (rows as { token?: unknown }[]).map((r) => String(r.token ?? ""));
  } catch { return []; }
}

const igualesCte = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Laboratorio = TODAS estas condiciones a la vez: REP_SEM_LABORATORIO=SI, NODE_ENV≠production, nombre de base del arnés, y el token REP_SEM_LAB_TOKEN
 * coincide con la ÚNICA fila de `rep_arnes_identidad` de la base conectada (prueba de identidad que una base real no puede dar). Falla cerrado.
 */
export async function laboratorioVerificado(leer: LectorMarcador = leerMarcadorDeBd): Promise<boolean> {
  if (process.env.REP_SEM_LABORATORIO !== "SI") return false;
  // Perfil «homologacion-servidor» (MIL-ACEL-HOSTINGER-02): la identidad, la marca sintética y el esquema ya fueron verificados por `homologacion/verificar.ts`
  // (artefacto horneado + token + base hom_sintetico); solo con ese latch se omiten las condiciones del arnés REP-SEM. Sin él, la regla original queda intacta.
  if (homologacionActiva() && process.env.MIL_LAB_PERFIL === "homologacion-servidor") return true;
  if (process.env.NODE_ENV === "production") return false;
  if (!RE_BASE_SINTETICA.test(process.env.DB_NAME ?? "")) return false;
  const token = process.env.REP_SEM_LAB_TOKEN ?? "";
  if (!RE_TOKEN.test(token)) return false;
  try {
    const marcas = await leer();
    return marcas.length === 1 && RE_TOKEN.test(marcas[0]) && igualesCte(marcas[0], token);
  } catch { return false; }
}

let puertoLab: PuertoAutorizacionRepSem | null = null;
let puertoPrueba: PuertoAutorizacionRepSem | null = null;

/** Solo para pruebas unitarias (NODE_ENV=test). */
export function fijarPuertoParaPruebas(p: PuertoAutorizacionRepSem | null): void {
  if (process.env.NODE_ENV !== "test") throw new Error("fijarPuertoParaPruebas solo existe en pruebas.");
  puertoPrueba = p;
}

export async function resolverPuertoActivo(leer: LectorMarcador = leerMarcadorDeBd): Promise<PuertoAutorizacionRepSem> {
  if (puertoPrueba) return puertoPrueba;
  if (await laboratorioVerificado(leer)) {
    puertoLab ??= crearPuertoSintetico(parsearConcesionesLab(process.env.REP_SEM_LAB_AUTORIZADOS));
    return puertoLab;
  }
  return puertoBloqueado;
}

export async function autorizarRepSem(s: SolicitudAutorizacion, puerto?: PuertoAutorizacionRepSem): Promise<DecisionAutorizacion> {
  const entero = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n > 0;
  if (!entero(s.usuarioId) || !entero(s.empresaId)) return { permitido: false, motivo: "SIN_PERMISO_EXPLICITO" };
  if (s.entidadId !== undefined && s.entidadId !== null && !entero(s.entidadId)) return { permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" };
  try {
    const p = puerto ?? (await resolverPuertoActivo());
    const d = await p.autorizar(s);
    if (d && d.permitido === true) {
      const ids = Array.isArray((d as { entidadIds?: unknown }).entidadIds) ? ((d as { entidadIds: unknown[] }).entidadIds.filter(entero) as number[]) : [];
      // Con entidad solicitada, el puerto no puede ampliar el alcance: solo esa entidad. Y si responde «permitido» SIN incluirla (lista vacía, ausente o de otras
      // entidades) la respuesta no autoriza ESA entidad: se deniega (un puerto defectuoso o malicioso no puede conceder por omisión).
      if (s.entidadId) return ids.includes(s.entidadId) ? { permitido: true, entidadIds: [s.entidadId] } : { permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" };
      return { permitido: true, entidadIds: ids };
    }
    return { permitido: false, motivo: (d as { motivo?: MotivoDenegacion } | undefined)?.motivo ?? "NO_INTEGRADO" };
  } catch {
    return { permitido: false, motivo: "NO_INTEGRADO" };
  }
}

type Ok = { session: SessionPayload; empresa: Empresa; entidadIds: number[]; error?: undefined };
type Fail = { session?: undefined; empresa?: undefined; error: NextResponse };

/**
 * Guard de rutas de Reportes semanales: sesión + acceso a la empresa (requireTenant en modo solo lectura: no reescribe la cookie)
 * y después el puerto. La empresa sale SIEMPRE del slug autenticado, nunca de un id del cliente.
 */
export async function requireRepSem(slug: string, accion: AccionRepSem = "ver_viajes", entidadId?: number | null): Promise<Ok | Fail> {
  const tenant = await requireTenant(slug, { soloLectura: true });
  if (tenant.error) return tenant;
  const d = await autorizarRepSem({ usuarioId: tenant.session.id, rol: tenant.session.rol, empresaId: tenant.empresa.id, accion, entidadId });
  if (!d.permitido) {
    return { error: NextResponse.json({ error: MENSAJES_DENEGACION[d.motivo], codigo: d.motivo }, { status: 403, headers: { "Cache-Control": "private, no-store" } }) };
  }
  return { session: tenant.session, empresa: tenant.empresa, entidadIds: d.entidadIds };
}
