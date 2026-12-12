import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { cargarParaModificar, claveValida, crearBorrador, inconsistenciasDeLinea, subeVersion, type Actor, type EntradaCrear } from "./borradores";
import { evaluarEconomia } from "./economia";
import { totalesReporte } from "./calculo";
import { esDuplicado, transaccion, type PoolInfra } from "./infra-servicio";
import { PERFIL_APROBACION, sondearModelo, sondearPerfil } from "./modelo-requerido";
import { clienteAutorizado } from "./tarifas";
import { candidatosDeReporte, viaFiscal, motivoEstadoModulo, bloquearViajes, planesVigentesDeReporte, ReintentoProtocolo } from "./protocolo-viajes";
import { viajesPorIds } from "./viajes-consulta";
import type { AccionPuerto, ProveedorFiscalTx } from "./fiscal-tx";
import {
  ajustesSinAutorizar, canonico, evaluarImpedimentos, evaluarSegregacion, huellaContenido, huellaSolicitud, POLITICA_PROPUESTA, VERSION_HUELLA,
  type ContenidoCongelado, type Impedimento, type LineaCongelada, type LineaEvaluable, type PoliticaAprobacion, type RolPreparacion,
} from "./aprobacion-huella";

/**
 * REP-SEM-08 (F6) — revisión, autorización y aprobación de reportes.
 *
 * Máquina de estados:  BORRADOR ─enviar→ EN_REVISION ─aprobar→ APROBADO ;  EN_REVISION ─devolver(motivo)→ BORRADOR ;  BORRADOR|EN_REVISION|APROBADO ─anular(motivo)→ ANULADO.
 * Un reporte EN_REVISION, APROBADO o ANULADO es INMUTABLE: ningún servicio de borradores/economía lo modifica (`ESTADO_NO_EDITABLE`) y, con REP-SEM-08-002, tampoco el SQL directo.
 * Una corrección de un APROBADO es ANULAR (libera los viajes, conserva la instantánea congelada) y crear un REEMPLAZO trazable (`reemplaza_reporte_id`).
 *
 * GARANTÍAS (cada una con prueba MariaDB y mutación):
 *  - Cada operación bloquea el reporte (FOR UPDATE), exige versión esperada, valida el estado de origen, el permiso expreso por acción y por ENTIDAD fiscal, y —dentro de la misma
 *    transacción— la autorización fiscal vigente del proveedor transaccional (deniega por defecto; una revocación concurrente se serializa con la operación).
 *  - Idempotencia por (empresa, clave) + huella de la solicitud: misma clave y solicitud ⇒ el resultado guardado; otra solicitud ⇒ 409.
 *  - Enviar y aprobar verifican en el servidor: viajes cerrados y sin impedimentos, importes y moneda determinados, sin diferencias sin resolver, sin información desfasada, entidad fiscal
 *    acreditada y viajes con atribución fiscal igual a la del reporte.
 *  - Aprobar recalcula la HUELLA canónica del contenido (importes, atribución fiscal, configuración económica) y exige que coincida con la del envío: nada cambió desde la revisión.
 *  - Segregación de funciones CONFIGURABLE (propuesta por defecto, pendiente de ratificación): quien preparó/modificó/envió no aprueba; ajustes y cortesías exigen autorización independiente.
 *  - Solo se escribe en rep_*. No factura, no recalcula, no toca Programación, Flota ni Facturación (viajes solo se LEEN con bloqueo compartido).
 */
export type ActorAprob = Actor & { /** Acciones que el actor tiene sobre la entidad del reporte (las calcula la capa HTTP con el puerto de autorización). */ permisos: ReadonlySet<string>; /** Entidades autorizadas del usuario en la empresa: el dato económico del CLIENTE se consulta solo con autorización sobre TODAS las entidades de su plantilla (regla de F4d). */ alcanceEntidadIds?: readonly number[] };
const alcance = (a: ActorAprob): ActorAprob => (a.alcanceEntidadIds ? { ...a, entidadIds: [...a.alcanceEntidadIds] } : a);
export type CodigoApr =
  | "VALIDACION" | "NO_ENCONTRADO" | "SIN_PERMISO_ACCION" | "NO_INTEGRADO" | "AUTORIZACION_FISCAL_DENEGADA" | "CLAVE_REUTILIZADA" | "CONFLICTO_VERSION" | "TRANSICION_INVALIDA"
  | "CONFLICTO_CONCURRENCIA" | "NO_APROBABLE" | "CONTENIDO_CAMBIADO" | "SEGREGACION_FUNCIONES" | "REPORTE_FACTURADO" | "APROBACION_NO_DISPONIBLE" | "SIN_CAMBIO";
export type FalloApr = { ok: false; codigo: CodigoApr; status: number; mensaje: string; versionActual?: number; impedimentos?: Impedimento[]; roles?: RolPreparacion[] };
export type ResultadoApr<T> = ({ ok: true } & T) | FalloApr;
const STATUS: Record<CodigoApr, number> = {
  VALIDACION: 400, NO_ENCONTRADO: 404, SIN_PERMISO_ACCION: 403, NO_INTEGRADO: 403, AUTORIZACION_FISCAL_DENEGADA: 403, CLAVE_REUTILIZADA: 409, CONFLICTO_VERSION: 409, TRANSICION_INVALIDA: 409,
  CONFLICTO_CONCURRENCIA: 409, NO_APROBABLE: 422, CONTENIDO_CAMBIADO: 409, SEGREGACION_FUNCIONES: 403, REPORTE_FACTURADO: 409, APROBACION_NO_DISPONIBLE: 503, SIN_CAMBIO: 422,
};
const fallo = (codigo: CodigoApr, mensaje: string, extra: Partial<FalloApr> = {}): FalloApr => ({ ok: false, codigo, status: STATUS[codigo], mensaje, ...extra });
const NO_DISP = (faltantes: string[] = []) => fallo("APROBACION_NO_DISPONIBLE", `La revisión y aprobación de reportes no está instalada o está incompleta en esta base: no se puede operar.${faltantes.length ? ` Falta: ${faltantes.slice(0, 6).join("; ")}.` : ""}`);

const entero = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const motivoOk = (s: unknown): s is string => typeof s === "string" && s.trim().length >= 5 && s.length <= 300;
const nul = (v: unknown) => (v === null || v === undefined ? null : String(v));
const parse = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;

export type Operacion = "ENVIAR" | "DEVOLVER" | "APROBAR" | "ANULAR";
export const OPERACIONES: readonly Operacion[] = ["ENVIAR", "DEVOLVER", "APROBAR", "ANULAR"];
const ORIGEN: Record<Operacion, readonly string[]> = { ENVIAR: ["BORRADOR"], DEVOLVER: ["EN_REVISION"], APROBAR: ["EN_REVISION"], ANULAR: ["BORRADOR", "EN_REVISION", "APROBADO"] };
const DESTINO: Record<Operacion, string> = { ENVIAR: "EN_REVISION", DEVOLVER: "BORRADOR", APROBAR: "APROBADO", ANULAR: "ANULADO" };
/** Permisos expresos por operación (y, para anular, por estado de origen). Todos los que tocan importes exigen además `ver_tarifas`. */
export function permisosRequeridos(op: Operacion, estado: string): string[] {
  if (op === "ENVIAR") return ["enviar_revision", "ver_tarifas"];
  if (op === "DEVOLVER") return ["revisar_reportes", "ver_tarifas"];
  if (op === "APROBAR") return ["aprobar_reportes", "ver_tarifas"];
  if (estado === "BORRADOR") return ["gestionar_borradores"];
  if (estado === "EN_REVISION") return ["revisar_reportes", "ver_tarifas"];
  return ["anular_aprobados", "ver_tarifas"];
}

async function sondear(c: PoolConnection): Promise<FalloApr | null> {
  const m = await sondearModelo(c); if (!m.completo) return NO_DISP(m.faltantes);
  const p = await sondearPerfil(c, PERFIL_APROBACION); return p.completo ? null : NO_DISP(p.faltantes);
}

// --- política -------------------------------------------------------------------------------------------------------------------------------

export async function leerPolitica(c: PoolConnection, empresaId: number, bloqueo: "ninguno" | "actualizar" = "ninguno"): Promise<PoliticaAprobacion> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT segregar_preparador_aprobador AS s, ajustes_autorizacion_independiente AS a, ratificada, version FROM rep_politica_aprobacion WHERE empresa_id = ?${bloqueo === "actualizar" ? " FOR UPDATE" : " LOCK IN SHARE MODE"}`, [empresaId]);
  if (r.length === 0) return POLITICA_PROPUESTA;
  return { segregarPreparadorAprobador: Number(r[0].s) === 1, ajustesAutorizacionIndependiente: Number(r[0].a) === 1, ratificada: Number(r[0].ratificada) === 1, version: Number(r[0].version), porDefecto: false };
}

// --- verificación (misma lógica para enviar, aprobar y la vista previa) -----------------------------------------------------------------------

type Verificacion = {
  impedimentos: Impedimento[]; contenido: ContenidoCongelado; huella: string; total: string; evaluables: LineaEvaluable[]; politica: PoliticaAprobacion;
  eventos: { id: number; lineaId: number; planCodigo: string; tipo: string; autorId: number; autorizadoPor: number | null }[];
};
type CabeceraConCreador = { id: number; clienteId: number; plantillaId: number; entidadId: number; desde: string; hasta: string };
const TIPOS_AJUSTE = ["AJUSTE_MONTO", "CORTESIA", "REVERTIR_AJUSTE", "CONFIRMAR_MONEDA", "CORREGIR_KM", "CORREGIR_TAMANO"];

async function verificar(c: PoolConnection, empresaId: number, fiscal: ProveedorFiscalTx, cab: CabeceraConCreador, politica: PoliticaAprobacion, exigirAutorizacionAjustes: boolean, bloquear: boolean): Promise<Verificacion> {
  const [pl] = await c.query<RowDataPacket[]>("SELECT version, iva_tratamiento, modo_calculo_defecto FROM rep_plantillas WHERE empresa_id = ? AND id = ?", [empresaId, cab.plantillaId]);
  const eco = await evaluarEconomia(c, empresaId, cab.id, cab.clienteId, bloquear);
  const [ls] = await c.query<RowDataPacket[]>(
    `SELECT id, estado_viaje, moneda, precio_incluye_iva, tarifa_origen, DATE_FORMAT(fecha_servicio,'%Y-%m-%d') AS fecha FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1 ORDER BY orden, id`, [empresaId, cab.id]);
  const fila = new Map(ls.map((l) => [Number(l.id), l]));
  const planIds = eco.lineas.map((l) => l.planId);
  const { viajes } = await viajesPorIds(c, empresaId, cab.clienteId, planIds, bloquear ? "compartido" : "ninguno");
  const porPlan = new Map(viajes.map((v) => [v.id, v]));
  const atrib = await fiscal.atribucionViajesTx(c, empresaId, planIds);
  const acreditada = await fiscal.entidadAcreditadaTx(c, empresaId, cab.entidadId);
  const [ev] = await c.query<RowDataPacket[]>(
    `SELECT h.id, h.linea_id, h.tipo, h.usuario_id, l.plan_codigo, a.autorizado_por FROM rep_linea_eco_historial h
       JOIN rep_reporte_lineas l ON l.empresa_id = h.empresa_id AND l.id = h.linea_id
       LEFT JOIN rep_ajuste_autorizaciones a ON a.empresa_id = h.empresa_id AND a.historial_id = h.id
      WHERE h.empresa_id = ? AND l.reporte_id = ? AND l.vigente = 1 AND h.tipo IN (${TIPOS_AJUSTE.map(() => "?").join(",")}) ORDER BY h.id`, [empresaId, cab.id, ...TIPOS_AJUSTE]);
  const eventos = ev.map((x) => ({ id: Number(x.id), lineaId: Number(x.linea_id), planCodigo: String(x.plan_codigo), tipo: String(x.tipo), autorId: Number(x.usuario_id), autorizadoPor: x.autorizado_por === null ? null : Number(x.autorizado_por) }));
  const autorizados = new Set(eventos.filter((x) => x.autorizadoPor !== null).map((x) => x.id));
  const pendientes = new Set(ajustesSinAutorizar(eventos, autorizados).map((x) => x.lineaId));

  const evaluables: LineaEvaluable[] = eco.lineas.map((l) => {
    const f = fila.get(l.lineaId)!;
    return {
      lineaId: l.lineaId, planCodigo: l.planCodigo, montoFinal: l.montoFinal, estadoCalculo: l.estadoCalculo, monedaConfirmada: l.monedaConfirmada, hayDiferencia: l.diferencia.hayDiferencia, ajustada: l.ajustada,
      desfasada: l.desfase.desfasada, motivosDesfase: l.desfase.motivos, inconsistencias: inconsistenciasDeLinea({ fecha: String(f.fecha), estado: String(f.estado_viaje) }, porPlan.get(l.planId), cab.id),
      entidadFiscalId: atrib.get(l.planId) ?? null, ajustesAutorizados: !pendientes.has(l.lineaId),
    };
  });
  const impedimentos = evaluarImpedimentos({ entidadId: cab.entidadId, entidadAcreditada: acreditada, lineas: evaluables, politica: { ...politica, ajustesAutorizacionIndependiente: politica.ajustesAutorizacionIndependiente && exigirAutorizacionAjustes } });
  const lineas: LineaCongelada[] = eco.lineas.map((l) => {
    const f = fila.get(l.lineaId)!;
    return { lineaId: l.lineaId, planId: l.planId, planCodigo: l.planCodigo, fecha: l.fecha, km: l.km, tamano: l.tamano, modo: l.modo, tarifaOrigen: nul(f.tarifa_origen), tarifaId: l.tarifaId, tarifaUnitaria: l.tarifaUnitaria,
      montoCalculado: l.montoCalculado, montoFinal: l.montoFinal, ajustada: l.ajustada, cortesia: l.cortesia, moneda: String(f.moneda), monedaConfirmada: l.monedaConfirmada, estadoCalculo: l.estadoCalculo,
      precioIncluyeIva: f.precio_incluye_iva === null ? null : Number(f.precio_incluye_iva) === 1, entidadFiscalId: atrib.get(l.planId) ?? null };
  });
  const total = totalesReporte(lineas.map((l) => ({ montoFinal: l.montoFinal }))).total;
  const contenido: ContenidoCongelado = { v: VERSION_HUELLA, reporte: { id: cab.id, empresaId, clienteId: cab.clienteId, plantillaId: cab.plantillaId, plantillaVersion: Number(pl[0]?.version ?? 0), ivaTratamiento: String(pl[0]?.iva_tratamiento ?? ""),
    modoCalculoDefecto: String(pl[0]?.modo_calculo_defecto ?? ""), entidadId: cab.entidadId, desde: cab.desde, hasta: cab.hasta }, lineas, total };
  return { impedimentos, contenido, huella: huellaContenido(contenido), total, evaluables, politica, eventos };
}

/** Quién preparó o modificó el reporte (creación, incorporación/retiro/período, cálculos, ajustes de importes y envíos a revisión), con su rol. */
async function cargarPreparadores(c: PoolConnection, empresaId: number, reporteId: number): Promise<Map<number, Set<RolPreparacion>>> {
  const m = new Map<number, Set<RolPreparacion>>();
  const add = (u: unknown, r: RolPreparacion) => { const id = Number(u); if (!Number.isFinite(id) || id <= 0) return; if (!m.has(id)) m.set(id, new Set()); m.get(id)!.add(r); };
  const [cr] = await c.query<RowDataPacket[]>("SELECT creado_por FROM rep_reportes WHERE empresa_id = ? AND id = ?", [empresaId, reporteId]); for (const x of cr) add(x.creado_por, "CREO_REPORTE");
  const [h] = await c.query<RowDataPacket[]>("SELECT DISTINCT usuario_id, accion FROM rep_reporte_historial WHERE empresa_id = ? AND reporte_id = ?", [empresaId, reporteId]); for (const x of h) add(x.usuario_id, String(x.accion) === "CREAR" ? "CREO_REPORTE" : "MODIFICO_VIAJES");
  const [cal] = await c.query<RowDataPacket[]>("SELECT DISTINCT k.usuario_id FROM rep_linea_calculos k JOIN rep_reporte_lineas l ON l.empresa_id = k.empresa_id AND l.id = k.linea_id WHERE k.empresa_id = ? AND l.reporte_id = ?", [empresaId, reporteId]); for (const x of cal) add(x.usuario_id, "CALCULO");
  const [aj] = await c.query<RowDataPacket[]>("SELECT DISTINCT h.usuario_id FROM rep_linea_eco_historial h JOIN rep_reporte_lineas l ON l.empresa_id = h.empresa_id AND l.id = h.linea_id WHERE h.empresa_id = ? AND l.reporte_id = ?", [empresaId, reporteId]); for (const x of aj) add(x.usuario_id, "AJUSTO_IMPORTES");
  const [en] = await c.query<RowDataPacket[]>("SELECT DISTINCT usuario_id FROM rep_aprobaciones WHERE empresa_id = ? AND reporte_id = ? AND accion = 'ENVIAR'", [empresaId, reporteId]); for (const x of en) add(x.usuario_id, "ENVIO_A_REVISION");
  return m;
}

// --- operaciones ----------------------------------------------------------------------------------------------------------------------------

export type EntradaOperacion = { clave: string; versionEsperada: number; motivo?: string };
export type ResumenOperacion = { reporteId: number; operacion: Operacion; estado: string; version: number; huella: string | null; total: string | null; repetido: boolean };

async function registrar(c: PoolConnection, a: ActorAprob, cab: { id: number; estado: string; version: number }, op: Operacion, versionDespues: number, d: { clave: string; hSol: string; huella?: string | null; total?: string | null; lineas?: number | null; contenido?: unknown; politica?: unknown; motivo?: string | null; resultado: unknown }) {
  await c.query(
    `INSERT INTO rep_aprobaciones (empresa_id, reporte_id, accion, clave, huella_solicitud, estado_antes, estado_despues, version_antes, version_despues, huella_contenido, total, lineas, contenido_json, politica_json, motivo, resultado_json, usuario_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [a.empresaId, cab.id, op, d.clave, d.hSol, cab.estado, DESTINO[op], cab.version, versionDespues, d.huella ?? null, d.total ?? null, d.lineas ?? null, d.contenido === undefined ? null : JSON.stringify(d.contenido),
      d.politica === undefined ? null : JSON.stringify(d.politica), d.motivo ?? null, JSON.stringify(d.resultado), a.usuarioId]);
}

// --- protocolo común de bloqueo (Milenium–Reportes, MIL-CONT-07A @71ade2ac) -----------------------------------------------------------------
/**
 * Orden común: (1) permiso y autorización fiscal VIVOS en la misma transacción, (2) TODOS los viajes del reporte `FOR UPDATE` en orden ascendente de id, (3) la cabecera del reporte, y solo
 * entonces líneas y vínculos; los candidatos (entidad, estado y conjunto de viajes) se leen sin bloqueo, se bloquean los viajes y la cabecera, y se REVALIDAN: si cambiaron ⇒ rollback y reintento.
 * Nunca se adquiere la cabecera antes que un viaje. Este paso es el punto de enchufe del helper transaccional definitivo de Codex (autorizarViajeFiscalTx); aquí solo se bloquea y se consulta
 * por el puerto `ProveedorFiscalTx`, sin duplicar su validación fiscal.
 */
async function adquirirEnOrdenComun(c: PoolConnection, a: ActorAprob, fiscal: ProveedorFiscalTx, reporteId: number, accionFiscal: AccionPuerto, permisosDe: (estado: string) => string[], mensajePermiso: string):
  Promise<{ fallo: FalloApr } | { cab: Awaited<ReturnType<typeof cargarParaModificar>> extends infer R ? R extends { cab: infer C } ? C : never : never; planIds: number[] }> {
  const NO_ENC = { fallo: fallo("NO_ENCONTRADO", "Reporte no encontrado.") };
  const [cand] = await c.query<RowDataPacket[]>("SELECT entidad_id, estado, cliente_tms_id FROM rep_reportes WHERE empresa_id = ? AND id = ?", [a.empresaId, reporteId]);
  if (cand.length === 0 || cand[0].entidad_id === null || !a.entidadIds.includes(Number(cand[0].entidad_id))) return NO_ENC;
  const entidadCand = Number(cand[0].entidad_id); const estadoCand = String(cand[0].estado);
  if (!(await clienteAutorizado(c, alcance(a), Number(cand[0].cliente_tms_id)))) return NO_ENC;
  if (permisosDe(estadoCand).some((p) => !a.permisos.has(p))) return { fallo: fallo("SIN_PERMISO_ACCION", mensajePermiso) };
  if (!fiscal.integrado) return { fallo: fallo("NO_INTEGRADO", "La autorización fiscal de Reportes semanales aún no está integrada en este entorno.") };
  if (!(await fiscal.autorizadoTx(c, a.empresaId, entidadCand, a.usuarioId, accionFiscal))) return { fallo: fallo("AUTORIZACION_FISCAL_DENEGADA", "No cuentas con autorización fiscal vigente para la entidad de este reporte.") };
  { const em = await motivoEstadoModulo(c, fiscal, a.empresaId); if (em) return { fallo: fallo("NO_INTEGRADO", em) }; }   // estado del módulo: tras la autorización viva, antes de los viajes
  const planes = () => planesVigentesDeReporte(c, a.empresaId, reporteId);
  const candidatos = await planes();
  await bloquearViajes(c, a.empresaId, candidatos);
  const cur = await cargarParaModificar(c, a, reporteId);
  if ("error" in cur) return NO_ENC;
  const reales = await planes();
  if (cur.cab.entidadId !== entidadCand || cur.cab.estado !== estadoCand || reales.length !== candidatos.length || reales.some((x, i) => x !== candidatos[i])) throw new ReintentoProtocolo();
  return { cab: cur.cab, planIds: reales };
}

export async function operarReporte(pool: PoolInfra, a: ActorAprob, fiscal: ProveedorFiscalTx, reporteId: number, op: Operacion, e: EntradaOperacion): Promise<ResultadoApr<{ resumen: ResumenOperacion }>> {
  if (!entero(reporteId)) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
  if (!OPERACIONES.includes(op)) return fallo("VALIDACION", "Operación no válida.");
  if (!claveValida(e.clave)) return fallo("VALIDACION", "La clave de operación no es válida (8–64 caracteres).");
  if (!entero(e.versionEsperada)) return fallo("VALIDACION", "Versión esperada no válida.");
  const requiereMotivo = op === "DEVOLVER" || op === "ANULAR";
  if (requiereMotivo ? !motivoOk(e.motivo) : e.motivo !== undefined && e.motivo !== null && (typeof e.motivo !== "string" || e.motivo.length > 300)) return fallo("VALIDACION", requiereMotivo ? "El motivo es obligatorio (mínimo 5 caracteres)." : "Motivo no válido.");
  const motivo = typeof e.motivo === "string" && e.motivo.trim() !== "" ? e.motivo.trim() : null;
  const hSol = huellaSolicitud({ op, r: reporteId, m: motivo });

  for (let intento = 0; ; intento++) {
    try {
      return await viaFiscal<ResultadoApr<{ resumen: ResumenOperacion }>>(pool, { ...a, fiscal }, { accion: op === "ENVIAR" ? "gestion" : "aprobacion", viajes: () => candidatosDeReporte(pool, a.empresaId, reporteId), reporteId },
        (cuerpo) => transaccion<ResultadoApr<{ resumen: ResumenOperacion }>>(pool, () => NO_DISP(), cuerpo), { noDisp: () => NO_DISP(), sondeo: (c0) => sondear(c0), denegado: () => fallo("AUTORIZACION_FISCAL_DENEGADA", "No cuentas con autorización fiscal vigente para la entidad de este reporte.") }, async (c) => {
        const nd = await sondear(c); if (nd) return nd;
        if (a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
        const ad = await adquirirEnOrdenComun(c, a, fiscal, reporteId, op === "ENVIAR" ? "gestion" : "aprobacion", (estado) => permisosRequeridos(op, estado), "No tienes el permiso expreso para esta operación sobre la entidad fiscal de este reporte.");
        if ("fallo" in ad) return ad.fallo;
        const cab = ad.cab;
        if (cab.entidadId === null) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
        const cc: CabeceraConCreador = { id: cab.id, clienteId: cab.clienteId, plantillaId: cab.plantillaId, entidadId: cab.entidadId, desde: cab.desde, hasta: cab.hasta };

        const [prev] = await c.query<RowDataPacket[]>("SELECT huella_solicitud, accion, reporte_id, resultado_json FROM rep_aprobaciones WHERE empresa_id = ? AND clave = ?", [a.empresaId, e.clave]);
        if (prev.length > 0) {
          if (String(prev[0].huella_solicitud) !== hSol || String(prev[0].accion) !== op || Number(prev[0].reporte_id) !== reporteId) return fallo("CLAVE_REUTILIZADA", "Esa clave ya se usó con un contenido distinto.");
          const r = parse<ResumenOperacion>(prev[0].resultado_json);
          return { ok: true as const, resumen: { ...r, repetido: true } };
        }
        if (cab.version !== e.versionEsperada) return fallo("CONFLICTO_VERSION", "El reporte cambió desde que lo abriste. Recarga para ver la versión actual.", { versionActual: cab.version });
        if (!ORIGEN[op].includes(cab.estado)) return fallo("TRANSICION_INVALIDA", `Un reporte en estado ${cab.estado} no admite la operación ${op}.`);

        const politica = await leerPolitica(c, a.empresaId);
        const cerrar = async (version: number, d: { huella?: string | null; total?: string | null; lineas?: number | null; contenido?: unknown; politica?: unknown }): Promise<ResultadoApr<{ resumen: ResumenOperacion }>> => {
          const resumen: ResumenOperacion = { reporteId, operacion: op, estado: DESTINO[op], version, huella: d.huella ?? null, total: d.total ?? null, repetido: false };
          await registrar(c, a, { id: cab.id, estado: cab.estado, version: cab.version }, op, version, { clave: e.clave, hSol, ...d, motivo, resultado: resumen });
          return { ok: true as const, resumen };
        };

        if (op === "ENVIAR") {
          // Al enviar aún no se exige la autorización independiente de ajustes (se otorga ya en revisión); sí todo lo demás.
          const v = await verificar(c, a.empresaId, fiscal, cc, politica, false, true);
          if (v.impedimentos.length > 0) return fallo("NO_APROBABLE", "No se puede enviar a revisión: hay impedimentos que resolver en el borrador.", { impedimentos: v.impedimentos });
          const version = await subeVersion(c, a, cab, ", estado = 'EN_REVISION'");
          return cerrar(version, { huella: v.huella, total: v.total, lineas: v.contenido.lineas.length, contenido: v.contenido, politica });
        }
        if (op === "DEVOLVER") {
          const version = await subeVersion(c, a, cab, ", estado = 'BORRADOR'");
          return cerrar(version, {});
        }
        if (op === "APROBAR") {
          const [ult] = await c.query<RowDataPacket[]>("SELECT accion, huella_contenido FROM rep_aprobaciones WHERE empresa_id = ? AND reporte_id = ? ORDER BY id DESC LIMIT 1", [a.empresaId, reporteId]);
          if (ult.length === 0 || String(ult[0].accion) !== "ENVIAR" || ult[0].huella_contenido === null) return fallo("TRANSICION_INVALIDA", "El reporte no tiene un envío a revisión vigente.");
          const seg = evaluarSegregacion({ politica, aprobadorId: a.usuarioId, preparadores: await cargarPreparadores(c, a.empresaId, reporteId) });
          if (!seg.permitido) return fallo("SEGREGACION_FUNCIONES", "La política de segregación de funciones impide que apruebes un reporte que preparaste o modificaste.", { roles: seg.roles });
          const v = await verificar(c, a.empresaId, fiscal, cc, politica, true, true);
          if (v.impedimentos.length > 0) return fallo("NO_APROBABLE", "No se puede aprobar: hay impedimentos pendientes.", { impedimentos: v.impedimentos });
          if (v.huella !== String(ult[0].huella_contenido)) return fallo("CONTENIDO_CAMBIADO", "El contenido económico cambió desde que se envió a revisión. Devuélvelo a borrador y vuelve a enviarlo.");
          const version = await subeVersion(c, a, cab, ", estado = 'APROBADO', aprobado_total = ?, aprobado_huella = ?, aprobado_por = ?, aprobado_en = NOW()", [v.total, v.huella, a.usuarioId]);
          return cerrar(version, { huella: v.huella, total: v.total, lineas: v.contenido.lineas.length, contenido: v.contenido, politica });
        }
        // ANULAR
        let huellaAprobada: string | null = null;
        if (cab.estado === "APROBADO") {
          const [ap] = await c.query<RowDataPacket[]>("SELECT aprobado_huella FROM rep_reportes WHERE empresa_id = ? AND id = ?", [a.empresaId, reporteId]);
          huellaAprobada = nul(ap[0]?.aprobado_huella);
          const [pl] = await c.query<RowDataPacket[]>("SELECT plan_id FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1", [a.empresaId, reporteId]);
          const { viajes } = await viajesPorIds(c, a.empresaId, cab.clienteId, pl.map((x) => Number(x.plan_id)), "compartido");
          if (viajes.some((v) => v.facturacion === "Facturado" || v.facturacion === "En borrador de factura")) return fallo("REPORTE_FACTURADO", "El reporte tiene viajes facturados o en un borrador de factura: anula o libera primero la factura.");
        }
        const version = await subeVersion(c, a, cab, ", estado = 'ANULADO', anulado_por = ?, anulado_en = NOW(), anulado_motivo = ?", [a.usuarioId, motivo!]);
        // Libera los viajes (UNIQUE de viaje vigente) sin tocar ningún dato económico: la instantánea congelada queda en rep_aprobaciones.
        const [lib] = await c.query<ResultSetHeader>("UPDATE rep_reporte_lineas SET vigente = 0, retirada_motivo = ?, retirada_por = ?, retirada_en = NOW(), version_fila = version_fila + 1 WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1",
          [`Reporte anulado: ${motivo}`.slice(0, 300), a.usuarioId, a.empresaId, reporteId]);
        return cerrar(version, { huella: huellaAprobada, lineas: lib.affectedRows });
      });
    } catch (err) {
      if (err instanceof ReintentoProtocolo) { if (intento < 2) continue; return fallo("CONFLICTO_CONCURRENCIA", "El reporte o sus viajes cambiaron mientras se bloqueaban; recarga e inténtalo de nuevo."); }
      if (esDuplicado(err)) { if (intento === 0) continue; return fallo("CONFLICTO_CONCURRENCIA", "Otra operación modificó el reporte al mismo tiempo; recarga e inténtalo de nuevo."); }
      throw err;
    }
  }
}

// --- autorización independiente de ajustes --------------------------------------------------------------------------------------------------

export type EntradaAutorizarAjustes = { historialIds: number[]; motivo: string };
export async function autorizarAjustes(pool: PoolInfra, a: ActorAprob, fiscal: ProveedorFiscalTx, reporteId: number, e: EntradaAutorizarAjustes): Promise<ResultadoApr<{ autorizados: number; repetidos: number }>> {
  if (!entero(reporteId)) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
  if (!Array.isArray(e.historialIds) || e.historialIds.length === 0 || e.historialIds.length > 200 || !e.historialIds.every(entero)) return fallo("VALIDACION", "Selecciona entre 1 y 200 ajustes.");
  if (!motivoOk(e.motivo)) return fallo("VALIDACION", "El motivo es obligatorio (mínimo 5 caracteres).");
  const ids = [...new Set(e.historialIds)].sort((x, y) => x - y);
  for (let intento = 0; ; intento++) try {
    return await viaFiscal<ResultadoApr<{ autorizados: number; repetidos: number }>>(pool, { ...a, fiscal }, { accion: "aprobacion", viajes: () => candidatosDeReporte(pool, a.empresaId, reporteId), reporteId },
      (cuerpo) => transaccion<ResultadoApr<{ autorizados: number; repetidos: number }>>(pool, () => NO_DISP(), cuerpo), { noDisp: () => NO_DISP(), sondeo: (c0) => sondear(c0), denegado: () => fallo("AUTORIZACION_FISCAL_DENEGADA", "No cuentas con autorización fiscal vigente para la entidad de este reporte.") }, async (c) => {
      const nd = await sondear(c); if (nd) return nd;
      if (a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
      const ad = await adquirirEnOrdenComun(c, a, fiscal, reporteId, "aprobacion", () => ["autorizar_ajustes", "ver_tarifas"], "No tienes el permiso expreso para autorizar ajustes sobre la entidad fiscal de este reporte.");
      if ("fallo" in ad) return ad.fallo;
      const cab = ad.cab;
      if (cab.estado !== "EN_REVISION") return fallo("TRANSICION_INVALIDA", "Los ajustes se autorizan mientras el reporte está en revisión.");
      const [ev] = await c.query<RowDataPacket[]>(
        `SELECT h.id, h.linea_id, h.usuario_id, a.autorizado_por FROM rep_linea_eco_historial h JOIN rep_reporte_lineas l ON l.empresa_id = h.empresa_id AND l.id = h.linea_id
           LEFT JOIN rep_ajuste_autorizaciones a ON a.empresa_id = h.empresa_id AND a.historial_id = h.id
          WHERE h.empresa_id = ? AND l.reporte_id = ? AND l.vigente = 1 AND h.id IN (${ids.map(() => "?").join(",")}) FOR UPDATE`, [a.empresaId, reporteId, ...ids]);
      if (ev.length !== ids.length) return fallo("NO_ENCONTRADO", "Algún ajuste no pertenece a este reporte.");
      if (ev.some((x) => Number(x.usuario_id) === a.usuarioId)) return fallo("SEGREGACION_FUNCIONES", "No puedes autorizar un ajuste que registraste tú: la autorización debe ser independiente.");
      let repetidos = 0;
      for (const x of ev) {
        if (x.autorizado_por !== null) { repetidos++; continue; }
        await c.query("INSERT INTO rep_ajuste_autorizaciones (empresa_id, reporte_id, linea_id, historial_id, autor_id, autorizado_por, motivo) VALUES (?,?,?,?,?,?,?)", [a.empresaId, reporteId, Number(x.linea_id), Number(x.id), Number(x.usuario_id), a.usuarioId, e.motivo.trim()]);
      }
      return { ok: true as const, autorizados: ids.length - repetidos, repetidos };
    });
  } catch (err) {
    if (err instanceof ReintentoProtocolo) { if (intento < 2) continue; return fallo("CONFLICTO_CONCURRENCIA", "El reporte o sus viajes cambiaron mientras se bloqueaban; recarga e inténtalo de nuevo."); }
    if (esDuplicado(err)) return fallo("CONFLICTO_CONCURRENCIA", "Otra operación autorizó los mismos ajustes al mismo tiempo; recarga e inténtalo de nuevo.");
    throw err;
  }
}

// --- lectura: estado de la revisión ---------------------------------------------------------------------------------------------------------

export type OperacionRegistrada = { id: number; accion: string; estadoAntes: string; estadoDespues: string; versionAntes: number; versionDespues: number; huella: string | null; total: string | null; motivo: string | null; usuarioId: number; creadoEn: string };
export type EstadoRevision = {
  reporteId: number; estado: string; version: number; politica: PoliticaAprobacion; impedimentos: Impedimento[]; huellaActual: string | null; totalActual: string | null;
  ultimoEnvio: { huella: string; total: string | null; usuarioId: number; creadoEn: string } | null;
  aprobacion: { huella: string; total: string | null; aprobadoPor: number; aprobadoEn: string; integridad: "COINCIDE" | "DIFIERE" } | null;
  segregacion: { aplica: boolean; bloqueado: boolean; roles: RolPreparacion[] };
  ajustes: { id: number; lineaId: number; planCodigo: string; tipo: string; autorId: number; autorizadoPor: number | null }[];
  reemplazaA: number | null; reemplazadoPor: number | null; operaciones: OperacionRegistrada[];
};
const fmt = "'%Y-%m-%d %H:%i:%s'";

/** REP-SEM-09: ¿el reporte está APROBADO y el contenido, la atribución fiscal y la configuración actuales COINCIDEN con la huella aprobada? Cualquier duda ⇒ false (nunca se quita el aviso PRELIMINAR por defecto). */
export async function aprobacionVerificada(pool: PoolInfra, a: Actor, fiscal: ProveedorFiscalTx | undefined, reporteId: number): Promise<boolean> {
  if (!fiscal) return false;
  try {
    const r = await estadoRevision(pool, { ...a, permisos: new Set<string>() }, fiscal, reporteId);
    return r.ok && r.revision.estado === "APROBADO" && r.revision.aprobacion?.integridad === "COINCIDE";
  } catch { return false; }
}

/** Vista previa y trazabilidad de la revisión. Verifica con la MISMA lógica que enviar/aprobar (sin escribir). Los importes (total) solo se devuelven si el actor tiene `ver_tarifas`. */
export async function estadoRevision(pool: PoolInfra, a: ActorAprob, fiscal: ProveedorFiscalTx, reporteId: number): Promise<ResultadoApr<{ revision: EstadoRevision }>> {
  if (!entero(reporteId) || a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
  const verImportes = a.permisos.has("ver_tarifas");
  return transaccion<ResultadoApr<{ revision: EstadoRevision }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c); if (nd) return nd;
    const [r] = await c.query<RowDataPacket[]>(
      `SELECT cliente_tms_id, plantilla_id, entidad_id, estado, version_fila, DATE_FORMAT(periodo_desde,'%Y-%m-%d') AS d, DATE_FORMAT(periodo_hasta,'%Y-%m-%d') AS h, CAST(aprobado_total AS CHAR) AS at, aprobado_huella, aprobado_por,
              DATE_FORMAT(aprobado_en, ${fmt}) AS aen, reemplaza_reporte_id FROM rep_reportes WHERE empresa_id = ? AND id = ?`, [a.empresaId, reporteId]);
    if (r.length === 0 || r[0].entidad_id === null || !a.entidadIds.includes(Number(r[0].entidad_id))) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
    const x = r[0];
    const cab: CabeceraConCreador = { id: reporteId, clienteId: Number(x.cliente_tms_id), plantillaId: Number(x.plantilla_id), entidadId: Number(x.entidad_id), desde: String(x.d), hasta: String(x.h) };
    if (!(await clienteAutorizado(c, alcance(a), cab.clienteId))) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
    const estado = String(x.estado);
    const politica = await leerPolitica(c, a.empresaId);
    let impedimentos: Impedimento[] = []; let huellaActual: string | null = null; let totalActual: string | null = null; let eventos: Verificacion["eventos"] = [];
    if (estado !== "ANULADO") {
      const v = await verificar(c, a.empresaId, fiscal, cab, politica, estado === "EN_REVISION" || estado === "APROBADO", false);
      impedimentos = estado === "APROBADO" ? [] : v.impedimentos; huellaActual = v.huella; totalActual = verImportes ? v.total : null; eventos = v.eventos;
    }
    const [ops] = await c.query<RowDataPacket[]>(
      `SELECT id, accion, estado_antes, estado_despues, version_antes, version_despues, huella_contenido, CAST(total AS CHAR) AS total, motivo, usuario_id, DATE_FORMAT(creado_en, ${fmt}) AS creado FROM rep_aprobaciones WHERE empresa_id = ? AND reporte_id = ? ORDER BY id`, [a.empresaId, reporteId]);
    const operaciones: OperacionRegistrada[] = ops.map((o) => ({ id: Number(o.id), accion: String(o.accion), estadoAntes: String(o.estado_antes), estadoDespues: String(o.estado_despues), versionAntes: Number(o.version_antes), versionDespues: Number(o.version_despues),
      huella: nul(o.huella_contenido), total: verImportes ? nul(o.total) : null, motivo: nul(o.motivo), usuarioId: Number(o.usuario_id), creadoEn: String(o.creado) }));
    const envios = operaciones.filter((o) => o.accion === "ENVIAR" || o.accion === "DEVOLVER");
    const ult = envios[envios.length - 1];
    const prep = estado === "EN_REVISION" ? await cargarPreparadores(c, a.empresaId, reporteId) : new Map<number, Set<RolPreparacion>>();
    const seg = evaluarSegregacion({ politica, aprobadorId: a.usuarioId, preparadores: prep });
    const [rem] = await c.query<RowDataPacket[]>("SELECT id FROM rep_reportes WHERE empresa_id = ? AND reemplaza_reporte_id = ? AND estado <> 'ANULADO' ORDER BY id DESC LIMIT 1", [a.empresaId, reporteId]);
    return { ok: true as const, revision: {
      reporteId, estado, version: Number(x.version_fila), politica, impedimentos, huellaActual, totalActual,
      ultimoEnvio: ult && ult.accion === "ENVIAR" && ult.huella ? { huella: ult.huella, total: ult.total, usuarioId: ult.usuarioId, creadoEn: ult.creadoEn } : null,
      aprobacion: estado === "APROBADO" && x.aprobado_huella ? { huella: String(x.aprobado_huella), total: verImportes ? nul(x.at) : null, aprobadoPor: Number(x.aprobado_por), aprobadoEn: String(x.aen), integridad: huellaActual === String(x.aprobado_huella) ? "COINCIDE" : "DIFIERE" } : null,
      segregacion: { aplica: politica.segregarPreparadorAprobador, bloqueado: !seg.permitido, roles: seg.permitido ? [] : seg.roles },
      ajustes: eventos, reemplazaA: x.reemplaza_reporte_id === null ? null : Number(x.reemplaza_reporte_id), reemplazadoPor: rem.length ? Number(rem[0].id) : null, operaciones,
    } };
  });
}

/** Entidad fiscal de un reporte, SOLO si está entre las del actor (para que la capa HTTP calcule los permisos por esa entidad). */
export async function entidadDelReporte(pool: PoolInfra, empresaId: number, entidadIds: readonly number[], reporteId: number): Promise<number | null> {
  if (!entero(reporteId) || entidadIds.length === 0) return null;
  return (await transaccion<number | null>(pool, () => null, async (c) => {
    const [r] = await c.query<RowDataPacket[]>("SELECT entidad_id FROM rep_reportes WHERE empresa_id = ? AND id = ?", [empresaId, reporteId]);
    return r.length === 1 && r[0].entidad_id !== null && entidadIds.includes(Number(r[0].entidad_id)) ? Number(r[0].entidad_id) : null;
  }));
}

// --- reemplazo trazable ---------------------------------------------------------------------------------------------------------------------

/** Crea un NUEVO borrador que reemplaza a un reporte ANULADO, con los mismos viajes que este liberó al anularse (no los que se retiraron antes). */
export async function crearReemplazo(pool: PoolInfra, a: ActorAprob, reporteId: number, e: { clave: string; motivo?: string }) {
  if (!entero(reporteId)) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
  if (!a.permisos.has("gestionar_borradores")) return fallo("SIN_PERMISO_ACCION", "No tienes el permiso para crear reportes en la entidad fiscal de este reporte.");
  const orig = await transaccion<{ cab: EntradaCrear } | FalloApr>(pool, () => NO_DISP(), async (c) => {
    const [r] = await c.query<RowDataPacket[]>("SELECT cliente_tms_id, entidad_id, estado, DATE_FORMAT(periodo_desde,'%Y-%m-%d') AS d, DATE_FORMAT(periodo_hasta,'%Y-%m-%d') AS h FROM rep_reportes WHERE empresa_id = ? AND id = ?", [a.empresaId, reporteId]);
    if (r.length === 0 || r[0].entidad_id === null || !a.entidadIds.includes(Number(r[0].entidad_id))) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
    if (String(r[0].estado) !== "ANULADO") return fallo("TRANSICION_INVALIDA", "Solo se reemplaza un reporte ANULADO.");
    const [ls] = await c.query<RowDataPacket[]>("SELECT plan_id FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 0 AND retirada_motivo LIKE 'Reporte anulado:%' ORDER BY orden, id", [a.empresaId, reporteId]);
    if (ls.length === 0) return fallo("VALIDACION", "El reporte anulado no tiene viajes que reemplazar.");
    return { cab: { clienteId: Number(r[0].cliente_tms_id), entidadId: Number(r[0].entidad_id), periodoDesde: String(r[0].d), periodoHasta: String(r[0].h), planIds: ls.map((x) => Number(x.plan_id)), clave: e.clave, ...(e.motivo ? { motivo: e.motivo } : {}), reemplazaReporteId: reporteId } };
  });
  if ("ok" in orig) return orig;
  return crearBorrador(pool, a, orig.cab);
}

// --- política: lectura y configuración ------------------------------------------------------------------------------------------------------

export async function obtenerPolitica(pool: PoolInfra, a: Pick<ActorAprob, "empresaId" | "entidadIds">): Promise<ResultadoApr<{ politica: PoliticaAprobacion; historial: { version: number; antes: unknown; despues: unknown; motivo: string; usuarioId: number; creadoEn: string }[] }>> {
  if (a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Política no encontrada.");
  return transaccion(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c); if (nd) return nd;
    const politica = await leerPolitica(c, a.empresaId);
    const [h] = await c.query<RowDataPacket[]>(`SELECT version_resultante, antes_json, despues_json, motivo, usuario_id, DATE_FORMAT(creado_en, ${fmt}) AS creado FROM rep_politica_aprobacion_historial WHERE empresa_id = ? ORDER BY id DESC LIMIT 50`, [a.empresaId]);
    return { ok: true as const, politica, historial: h.map((x) => ({ version: Number(x.version_resultante), antes: x.antes_json === null ? null : parse(x.antes_json), despues: parse(x.despues_json), motivo: String(x.motivo), usuarioId: Number(x.usuario_id), creadoEn: String(x.creado) })) };
  });
}

export type EntradaPolitica = { segregarPreparadorAprobador: boolean; ajustesAutorizacionIndependiente: boolean; ratificar: boolean; motivo: string; versionEsperada: number };
/** Configura la política (permiso expreso `configurar_politica`). Cambiar una regla anula la ratificación; `ratificar` la confirma (Administración). Versión optimista y historial append-only. */
export async function configurarPolitica(pool: PoolInfra, a: ActorAprob, e: EntradaPolitica): Promise<ResultadoApr<{ politica: PoliticaAprobacion }>> {
  if (typeof e.segregarPreparadorAprobador !== "boolean" || typeof e.ajustesAutorizacionIndependiente !== "boolean" || typeof e.ratificar !== "boolean") return fallo("VALIDACION", "La política debe indicar cada regla como verdadero o falso.");
  if (!Number.isInteger(e.versionEsperada) || e.versionEsperada < 0) return fallo("VALIDACION", "Versión esperada no válida.");
  if (!motivoOk(e.motivo)) return fallo("VALIDACION", "El motivo es obligatorio (mínimo 5 caracteres).");
  if (a.entidadIds.length === 0 || !a.permisos.has("configurar_politica")) return fallo("SIN_PERMISO_ACCION", "No tienes el permiso expreso para configurar la política de aprobación.");
  try {
    return await transaccion<ResultadoApr<{ politica: PoliticaAprobacion }>>(pool, () => NO_DISP(), async (c) => {
      const nd = await sondear(c); if (nd) return nd;
      const [r] = await c.query<RowDataPacket[]>("SELECT segregar_preparador_aprobador AS s, ajustes_autorizacion_independiente AS a, ratificada, version FROM rep_politica_aprobacion WHERE empresa_id = ? FOR UPDATE", [a.empresaId]);
      const actual = r.length === 0 ? null : { s: Number(r[0].s) === 1, a: Number(r[0].a) === 1, ratificada: Number(r[0].ratificada) === 1, version: Number(r[0].version) };
      if ((actual?.version ?? 0) !== e.versionEsperada) return fallo("CONFLICTO_VERSION", "La política cambió desde que la abriste. Recarga.", { versionActual: actual?.version ?? 0 });
      const reglasIguales = actual !== null && actual.s === e.segregarPreparadorAprobador && actual.a === e.ajustesAutorizacionIndependiente;
      const ratificada = e.ratificar ? true : reglasIguales ? actual!.ratificada : false;
      if (actual !== null && reglasIguales && ratificada === actual.ratificada) return fallo("SIN_CAMBIO", "La política ya tiene esos valores.");
      const version = (actual?.version ?? 0) + 1;
      const antes = actual === null ? null : { segregarPreparadorAprobador: actual.s, ajustesAutorizacionIndependiente: actual.a, ratificada: actual.ratificada, version: actual.version };
      const despues = { segregarPreparadorAprobador: e.segregarPreparadorAprobador, ajustesAutorizacionIndependiente: e.ajustesAutorizacionIndependiente, ratificada, version };
      if (actual === null) {
        await c.query("INSERT INTO rep_politica_aprobacion (empresa_id, segregar_preparador_aprobador, ajustes_autorizacion_independiente, ratificada, ratificada_por, ratificada_en, version, actualizado_por) VALUES (?,?,?,?,?,?,?,?)",
          [a.empresaId, e.segregarPreparadorAprobador ? 1 : 0, e.ajustesAutorizacionIndependiente ? 1 : 0, ratificada ? 1 : 0, ratificada ? a.usuarioId : null, ratificada ? new Date() : null, version, a.usuarioId]);
      } else {
        await c.query("UPDATE rep_politica_aprobacion SET segregar_preparador_aprobador = ?, ajustes_autorizacion_independiente = ?, ratificada = ?, ratificada_por = ?, ratificada_en = ?, version = ?, actualizado_por = ? WHERE empresa_id = ?",
          [e.segregarPreparadorAprobador ? 1 : 0, e.ajustesAutorizacionIndependiente ? 1 : 0, ratificada ? 1 : 0, ratificada ? (e.ratificar ? a.usuarioId : null) : null, ratificada ? (e.ratificar ? new Date() : null) : null, version, a.usuarioId, a.empresaId]);
      }
      await c.query("INSERT INTO rep_politica_aprobacion_historial (empresa_id, version_resultante, antes_json, despues_json, motivo, usuario_id) VALUES (?,?,?,?,?,?)", [a.empresaId, version, antes === null ? null : canonico(antes), canonico(despues), e.motivo.trim(), a.usuarioId]);
      return { ok: true as const, politica: { segregarPreparadorAprobador: e.segregarPreparadorAprobador, ajustesAutorizacionIndependiente: e.ajustesAutorizacionIndependiente, ratificada, version, porDefecto: false } };
    });
  } catch (err) {
    if (esDuplicado(err)) return fallo("CONFLICTO_CONCURRENCIA", "Otra persona configuró la política al mismo tiempo; recarga.");
    throw err;
  }
}
