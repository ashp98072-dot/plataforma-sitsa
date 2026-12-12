import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { calcularLineaAuto, clasificarDiferencia, totalesReporte, type ResultadoCalculo, type TarifaCandidata } from "./calculo";
import { candidatosDeReporte, viaFiscal, motivoEstadoModulo, bloquearViajes, planesVigentesDeReporte, ReintentoProtocolo, revalidarConjunto } from "./protocolo-viajes";
import { cargarParaModificar, subeVersion, verificaEditable, type Actor, type Cabecera } from "./borradores";
import { esDuplicado, lectura, transaccion, type PoolInfra } from "./infra-servicio";
import { clasificarMoneda } from "./moneda";
import { PERFIL_ECONOMIA, sondearModelo, sondearPerfil } from "./modelo-requerido";
import { clienteAutorizado } from "./tarifas";

/**
 * REP-SEM-06 (F4c) — persistencia del cálculo económico de las líneas de un borrador, ajustes manuales autorizados, historial de valores originales y ajustados, recálculo SIN pisar ajustes y
 * detección de información desfasada.
 *
 * GARANTÍAS (cada una con prueba MariaDB y mutación):
 *  - Solo se escribe en rep_* (líneas del borrador, tablas laterales de F4c). Programación/Flota/Facturación solo se LEEN (sin bloqueos sobre ellas).
 *  - El cálculo usa el catálogo `rep_tarifas` (D1) por fecha de servicio (D2); nunca inventa tarifas ni montos: sin tarifa ⇒ la línea queda sin monto con su motivo.
 *  - Un RECÁLCULO nunca sobrescribe `monto_final` de una línea ajustada ni una cortesía: actualiza solo la referencia calculada y deja visible la diferencia (D5).
 *  - Un ajuste manual exige permiso expreso (`ajustar_montos`), motivo, y deja el valor anterior y el nuevo en `rep_linea_eco_historial`; un monto en cero solo existe como CORTESÍA (D6).
 *  - Cada cálculo queda en `rep_linea_calculos` con la tarifa (inmutable) usada y las entradas: un reporte conserva sus tarifas históricas aunque el catálogo cambie.
 *  - Información desfasada: se compara la huella de las entradas y el resultado actual del catálogo con lo persistido; nada se recalcula solo.
 *  - IVA: no se asume ni se calcula; `precio_incluye_iva` no se toca (D3). Cargos adicionales: fuera (D4).
 *  - Idempotencia por (empresa, clave); versión optimista del reporte; solo un BORRADOR es editable; aislamiento por empresa, cliente y entidades (ver tarifas.ts).
 */

export type ActorEco = Actor;
export type CodigoEco = "VALIDACION" | "NO_ENCONTRADO" | "CLAVE_REUTILIZADA" | "CONFLICTO_VERSION" | "ESTADO_NO_EDITABLE" | "ECONOMIA_NO_DISPONIBLE" | "CONFLICTO_CONCURRENCIA" | "SIN_LINEAS" | "SIN_CAMBIO";
export type FalloEco = { ok: false; codigo: CodigoEco; status: number; mensaje: string; versionActual?: number };
export type ResultadoEco<T> = ({ ok: true } & T) | FalloEco;
const STATUS: Record<CodigoEco, number> = { VALIDACION: 400, NO_ENCONTRADO: 404, CLAVE_REUTILIZADA: 409, CONFLICTO_VERSION: 409, ESTADO_NO_EDITABLE: 409, ECONOMIA_NO_DISPONIBLE: 503, CONFLICTO_CONCURRENCIA: 409, SIN_LINEAS: 422, SIN_CAMBIO: 422 };
const fallo = (codigo: CodigoEco, mensaje: string, extra: Partial<FalloEco> = {}): FalloEco => ({ ok: false, codigo, status: STATUS[codigo], mensaje, ...extra });
const NO_DISP = (faltantes: string[] = []) => fallo("ECONOMIA_NO_DISPONIBLE", `La persistencia económica de reportes no está instalada o está incompleta en esta base: no se puede operar.${faltantes.length ? ` Falta: ${faltantes.slice(0, 6).join("; ")}.` : ""}`);
const deBorradores = (f: { codigo: string; status: number; mensaje: string; versionActual?: number }): FalloEco => ({ ok: false, codigo: f.codigo as CodigoEco, status: f.status, mensaje: f.mensaje, ...(f.versionActual !== undefined ? { versionActual: f.versionActual } : {}) });

const CLAVE = /^[A-Za-z0-9._:-]{8,64}$/;
const TAMANO = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
const MONTO2 = /^\d{1,12}(\.\d{1,2})?$/;
const entero = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const sha = (o: unknown) => createHash("sha256").update(JSON.stringify(o)).digest("hex");
const motivoOk = (s: unknown): s is string => typeof s === "string" && s.trim().length >= 5 && s.length <= 300;
const canon2 = (m: string) => { const [e, f = ""] = m.split("."); return `${e.replace(/^0+(?=\d)/, "")}.${f.padEnd(2, "0")}`; };
export const MAX_LINEAS_CALCULO = 500;

async function sondear(c: PoolConnection): Promise<FalloEco | null> {
  const m = await sondearModelo(c); if (!m.completo) return NO_DISP(m.faltantes);
  const e = await sondearPerfil(c, PERFIL_ECONOMIA); return e.completo ? null : NO_DISP(e.faltantes);
}

// --- lectura de líneas y entradas ---------------------------------------------------------------------------------------------------------

type LineaDb = {
  id: number; planId: number; planCodigo: string; fecha: string; rutaCodigo: string | null; kmOrigen: number | null; kmFinal: number | null; tamanoSugerido: string | null; tamanoCodigo: string | null;
  modo: string | null; tarifaId: number | null; tarifaUnitaria: string | null; montoCalculado: string | null; montoFinal: string | null; ajustada: boolean; version: number;
  eco: { estado: string; huella: string | null; cortesia: boolean; monedaConfirmada: string | null; version: number } | null;
};
const SQL_LINEAS = `SELECT l.id, l.plan_id, l.plan_codigo, DATE_FORMAT(l.fecha_servicio,'%Y-%m-%d') AS fecha, l.ruta_codigo, l.km_origen, l.km_final, l.tamano_sugerido, l.tamano_codigo, l.modo_calculo,
    l.tarifa_id, CAST(l.tarifa_unitaria AS CHAR) AS tarifa_unitaria, CAST(l.monto_calculado AS CHAR) AS monto_calculado, CAST(l.monto_final AS CHAR) AS monto_final, l.ajustada, l.version_fila,
    e.estado_calculo, e.huella_entrada, e.cortesia, e.moneda_confirmada, e.version_fila AS eco_version
  FROM rep_reporte_lineas l LEFT JOIN rep_linea_economia e ON e.empresa_id = l.empresa_id AND e.linea_id = l.id`;
async function cargarLineas(c: PoolConnection, empresaId: number, reporteId: number, ids: number[] | null, bloquear: boolean): Promise<LineaDb[]> {
  const [r] = await c.query<RowDataPacket[]>(`${SQL_LINEAS} WHERE l.empresa_id = ? AND l.reporte_id = ? AND l.vigente = 1${ids ? ` AND l.id IN (${ids.map(() => "?").join(",")})` : ""} ORDER BY l.orden, l.id${bloquear ? " FOR UPDATE" : ""}`,
    [empresaId, reporteId, ...(ids ?? [])]);
  return r.map((x) => ({
    id: Number(x.id), planId: Number(x.plan_id), planCodigo: String(x.plan_codigo), fecha: String(x.fecha), rutaCodigo: x.ruta_codigo === null ? null : String(x.ruta_codigo), kmOrigen: x.km_origen === null ? null : Number(x.km_origen),
    kmFinal: x.km_final === null ? null : Number(x.km_final), tamanoSugerido: x.tamano_sugerido === null ? null : String(x.tamano_sugerido), tamanoCodigo: x.tamano_codigo === null ? null : String(x.tamano_codigo),
    modo: x.modo_calculo === null ? null : String(x.modo_calculo), tarifaId: x.tarifa_id === null ? null : Number(x.tarifa_id), tarifaUnitaria: x.tarifa_unitaria === null ? null : String(x.tarifa_unitaria),
    montoCalculado: x.monto_calculado === null ? null : String(x.monto_calculado), montoFinal: x.monto_final === null ? null : String(x.monto_final), ajustada: Number(x.ajustada) === 1, version: Number(x.version_fila),
    eco: x.estado_calculo === null ? null : { estado: String(x.estado_calculo), huella: x.huella_entrada === null ? null : String(x.huella_entrada), cortesia: Number(x.cortesia) === 1, monedaConfirmada: x.moneda_confirmada === null ? null : String(x.moneda_confirmada), version: Number(x.eco_version) },
  }));
}

/** Entradas externas de las líneas: moneda registrada en el viaje (lectura simple, SIN bloqueo) y id de la ruta por su código. */
async function entradasExternas(c: PoolConnection, empresaId: number, clienteId: number, lineas: LineaDb[]) {
  const planIds = [...new Set(lineas.map((l) => l.planId))];
  const monedas = new Map<number, string | null>();
  if (planIds.length) {
    const [r] = await c.query<RowDataPacket[]>(`SELECT id, tarifa_moneda_historico AS m FROM tms_planes_viaje WHERE empresa_id = ? AND id IN (${planIds.map(() => "?").join(",")})`, [empresaId, ...planIds]);
    for (const x of r) monedas.set(Number(x.id), x.m === null ? null : String(x.m));
  }
  const codigos = [...new Set(lineas.map((l) => l.rutaCodigo).filter((x): x is string => x !== null))];
  const rutas = new Map<string, number>();
  if (codigos.length) {
    const [r] = await c.query<RowDataPacket[]>(`SELECT id, codigo FROM tms_cliente_rutas WHERE empresa_id = ? AND cliente_id = ? AND codigo IN (${codigos.map(() => "?").join(",")})`, [empresaId, clienteId, ...codigos]);
    for (const x of r) rutas.set(String(x.codigo), Number(x.id));
  }
  return { monedas, rutas };
}

async function cargarTarifas(c: PoolConnection, empresaId: number, clienteId: number): Promise<TarifaCandidata[]> {
  const [r] = await c.query<RowDataPacket[]>(
    `SELECT id, ruta_id, tamano_codigo, modo, CAST(monto AS CHAR) AS monto, moneda, DATE_FORMAT(vigente_desde,'%Y-%m-%d') AS desde, DATE_FORMAT(vigente_hasta_excl,'%Y-%m-%d') AS hasta
       FROM rep_tarifas WHERE empresa_id = ? AND cliente_tms_id = ? LIMIT 5000`, [empresaId, clienteId]);
  return r.map((x) => ({ id: Number(x.id), empresaId, clienteId, rutaId: Number(x.ruta_id), tamano: String(x.tamano_codigo), modo: x.modo as "FIJA" | "POR_KM", monto: String(x.monto), moneda: String(x.moneda), vigenteDesde: String(x.desde), vigenteHastaExcl: String(x.hasta) }));
}

type Entrada = { rutaId: number | null; tamano: string | null; fechaServicio: string; monedaViaje: string | null; km: string | null };
function entradaDe(l: LineaDb, ext: Awaited<ReturnType<typeof entradasExternas>>): Entrada {
  const km = l.kmFinal ?? l.kmOrigen;
  const confirmada = l.eco?.monedaConfirmada ?? null;
  return { rutaId: l.rutaCodigo === null ? null : (ext.rutas.get(l.rutaCodigo) ?? null), tamano: l.tamanoCodigo ?? l.tamanoSugerido, fechaServicio: l.fecha, monedaViaje: confirmada ?? (ext.monedas.get(l.planId) ?? null), km: km === null ? null : String(km) };
}
const huellaEntrada = (e: Entrada) => { const m = clasificarMoneda(e.monedaViaje); return sha({ r: e.rutaId, z: e.tamano, f: e.fechaServicio, k: e.km, m: m.tipo === "OTRA" ? m.codigo : m.tipo }); };
const claveResultado = (r: ResultadoCalculo) => (r.estado === "TARIFADA" ? `TARIFADA|${r.tarifaId}|${r.montoCalculado}|${r.modo}` : `${r.estado}|${"tarifaIds" in r ? (r.tarifaIds ?? []).join(",") : ""}`);
const claveGuardada = (l: LineaDb) => (l.eco === null ? null : l.eco.estado === "TARIFADA" ? `TARIFADA|${l.tarifaId}|${l.montoCalculado}|${l.modo === "POR_KM" ? "POR_KM" : "FIJA"}` : null);

function evaluar(l: LineaDb, ctx: { empresaId: number; clienteId: number; tarifas: TarifaCandidata[]; ext: Awaited<ReturnType<typeof entradasExternas>> }) {
  const ent = entradaDe(l, ctx.ext);
  const res = calcularLineaAuto({ empresaId: ctx.empresaId, clienteId: ctx.clienteId, ...ent }, ctx.tarifas);
  return { ent, res, huella: huellaEntrada(ent) };
}

// --- idempotencia --------------------------------------------------------------------------------------------------------------------------

type Tipo = "CALCULAR" | "CORREGIR";
type Cuerpo = { ok: true; reporteId: number; version: number } & Record<string, unknown>;
async function operar<T extends Cuerpo>(pool: PoolInfra, a: ActorEco, reporteId: number, tipo: Tipo, clave: string, h: string, versionEsperada: number,
  fn: (c: PoolConnection, cab: Cabecera) => Promise<ResultadoEco<Omit<T, "reporteId" | "version">>>): Promise<ResultadoEco<T & { repetido: boolean }>> {
  for (let intento = 0; ; intento++) {
    try {
      return await viaFiscal<ResultadoEco<T & { repetido: boolean }>>(pool, a, { accion: "gestion", viajes: () => candidatosDeReporte(pool, a.empresaId, reporteId), reporteId }, (cuerpo) => transaccion<ResultadoEco<T & { repetido: boolean }>>(pool, () => NO_DISP(), cuerpo), { noDisp: () => NO_DISP(), sondeo: (c0) => sondear(c0) }, async (c) => {
        const nd = await sondear(c); if (nd) return nd;
        if (a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
        { const em = await motivoEstadoModulo(c, a.fiscal, a.empresaId); if (em) return NO_DISP([em]); }
        const candidatos = await planesVigentesDeReporte(c, a.empresaId, reporteId);   // protocolo común: viajes antes que la cabecera
        await bloquearViajes(c, a.empresaId, candidatos);
        const cur = await cargarParaModificar(c, a, reporteId); if ("error" in cur) return deBorradores(cur.error);
        const cab = cur.cab;
        await revalidarConjunto(c, a.empresaId, reporteId, candidatos);
        if (!(await clienteAutorizado(c, a, cab.clienteId))) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
        const [prev] = await c.query<RowDataPacket[]>("SELECT tipo, reporte_id, huella, resultado_json FROM rep_eco_operaciones WHERE empresa_id = ? AND clave = ?", [a.empresaId, clave]);
        if (prev.length > 0) {
          if (String(prev[0].huella) !== h || String(prev[0].tipo) !== tipo || Number(prev[0].reporte_id) !== reporteId) return fallo("CLAVE_REUTILIZADA", "Esa clave ya se usó con un contenido distinto.");
          const r = (typeof prev[0].resultado_json === "string" ? JSON.parse(prev[0].resultado_json) : prev[0].resultado_json) as T;
          return { ...r, ok: true as const, repetido: true };
        }
        const bloq = verificaEditable(cab, versionEsperada); if (bloq) return deBorradores(bloq);
        const r = await fn(c, cab);
        if (!r.ok) return r;
        const version = await subeVersion(c, a, cab);
        const cuerpo = { ...r, reporteId, version } as unknown as T;
        await c.query("INSERT INTO rep_eco_operaciones (empresa_id, clave, tipo, reporte_id, huella, resultado_json, usuario_id) VALUES (?,?,?,?,?,?,?)", [a.empresaId, clave, tipo, reporteId, h, JSON.stringify(cuerpo), a.usuarioId]);
        return { ...cuerpo, repetido: false };
      });
    } catch (e) {
      if (e instanceof ReintentoProtocolo) { if (intento < 2) continue; return fallo("CONFLICTO_CONCURRENCIA", "Los viajes del reporte cambiaron mientras se bloqueaban; recarga e inténtalo de nuevo."); }
      if (esDuplicado(e)) { if (intento === 0) continue; return fallo("CONFLICTO_CONCURRENCIA", "Otra operación modificó el reporte al mismo tiempo; recarga e inténtalo de nuevo."); }
      throw e;
    }
  }
}

async function upsertEconomia(c: PoolConnection, empresaId: number, lineaId: number, d: { estado: string; detalle: unknown; huella: string | null; calculoId: number | null }) {
  await c.query(
    `INSERT INTO rep_linea_economia (empresa_id, linea_id, estado_calculo, detalle_json, huella_entrada, calculo_id, calculada_en) VALUES (?,?,?,?,?,?,NOW())
     ON DUPLICATE KEY UPDATE estado_calculo = VALUES(estado_calculo), detalle_json = VALUES(detalle_json), huella_entrada = VALUES(huella_entrada), calculo_id = VALUES(calculo_id), calculada_en = NOW(), version_fila = version_fila + 1`,
    [empresaId, lineaId, d.estado, JSON.stringify(d.detalle), d.huella, d.calculoId]);
}
const detalleDe = (r: ResultadoCalculo) => (r.estado === "TARIFADA" ? { advertencias: r.advertencias, nivel: r.nivel } : { mensaje: r.mensaje, ...(r.tarifaIds ? { tarifaIds: r.tarifaIds } : {}), ...(r.pista ? { pista: r.pista } : {}) });

// --- calcular (o recalcular) --------------------------------------------------------------------------------------------------------------

export type EntradaCalcular = { clave: string; versionEsperada: number; lineaIds?: number[] };
export type ResumenCalculo = { reporteId: number; version: number; evaluadas: number; calculadas: number; sinCambios: number; tarifadas: number; sinMonto: number; conAjuste: number; repetido: boolean };
/** Calcula/recalcula las líneas vigentes (o un subconjunto). NUNCA pisa `monto_final` de una línea ajustada ni una cortesía. No devuelve montos. */
export async function calcularReporte(pool: PoolInfra, a: ActorEco, reporteId: number, e: EntradaCalcular): Promise<ResultadoEco<{ resumen: ResumenCalculo }>> {
  if (!entero(reporteId)) return fallo("VALIDACION", "Reporte no válido.");
  if (typeof e.clave !== "string" || !CLAVE.test(e.clave)) return fallo("VALIDACION", "La clave de operación no es válida (8–64 caracteres).");
  if (!entero(e.versionEsperada)) return fallo("VALIDACION", "Versión esperada no válida.");
  let ids: number[] | null = null;
  if (e.lineaIds !== undefined) {
    if (!Array.isArray(e.lineaIds) || e.lineaIds.length === 0 || e.lineaIds.length > MAX_LINEAS_CALCULO || !e.lineaIds.every(entero) || new Set(e.lineaIds).size !== e.lineaIds.length) return fallo("VALIDACION", `Indica entre 1 y ${MAX_LINEAS_CALCULO} líneas distintas.`);
    ids = [...e.lineaIds].sort((x, y) => x - y);
  }
  const h = sha({ t: "CALCULAR", r: reporteId, i: ids });
  const r = await operar<{ ok: true; reporteId: number; version: number; resumen: ResumenCalculo }>(pool, a, reporteId, "CALCULAR", e.clave, h, e.versionEsperada, async (c, cab) => {
    const lineas = await cargarLineas(c, a.empresaId, reporteId, ids, true);
    if (lineas.length === 0 || (ids && lineas.length !== ids.length)) return fallo("NO_ENCONTRADO", "Alguna línea no existe, no está vigente o no es de este reporte.");
    if (lineas.length > MAX_LINEAS_CALCULO) return fallo("VALIDACION", `Máximo ${MAX_LINEAS_CALCULO} líneas por operación; indica un subconjunto.`);
    const tarifas = await cargarTarifas(c, a.empresaId, cab.clienteId);
    const ext = await entradasExternas(c, a.empresaId, cab.clienteId, lineas);
    let calculadas = 0, sinCambios = 0, tarifadas = 0, sinMonto = 0, conAjuste = 0;
    for (const l of lineas) {
      const { ent, res, huella } = evaluar(l, { empresaId: a.empresaId, clienteId: cab.clienteId, tarifas, ext });
      if (l.ajustada) conAjuste++;
      if (res.estado === "TARIFADA") tarifadas++; else sinMonto++;
      const igual = l.eco !== null && l.eco.huella === huella && l.eco.estado === res.estado && (res.estado !== "TARIFADA" || claveGuardada(l) === claveResultado(res));
      if (igual) { sinCambios++; continue; }
      calculadas++;
      const tar = res.estado === "TARIFADA" ? res : null;
      const [ins] = await c.query<ResultSetHeader>(
        `INSERT INTO rep_linea_calculos (empresa_id, linea_id, operacion_clave, estado, modo, tarifa_id, tarifa_unitaria, km, monto_calculado, moneda, huella_entrada, entrada_json, detalle_json, usuario_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [a.empresaId, l.id, e.clave, res.estado, tar?.modo ?? null, tar?.tarifaId ?? null, tar?.tarifaUnitaria ?? null, ent.km, tar?.montoCalculado ?? null, tar ? "GTQ" : null, huella, JSON.stringify(ent), JSON.stringify(detalleDe(res)), a.usuarioId]);
      const calculoId = Number(ins.insertId);
      if (tar) {
        await c.query(
          `UPDATE rep_reporte_lineas SET modo_calculo = ?, tarifa_origen = 'REP_TARIFA', tarifa_id = ?, tarifa_unitaria = ?, monto_calculado = ?, moneda = 'GTQ',
                  monto_final = IF(ajustada = 1, monto_final, ?), version_fila = version_fila + 1 WHERE empresa_id = ? AND id = ?`,
          [tar.modo === "POR_KM" ? "POR_KM" : "TARIFA_FIJA", tar.tarifaId, tar.tarifaUnitaria, tar.montoCalculado, tar.montoCalculado, a.empresaId, l.id]);
      } else {
        // Sin monto calculable: se limpia lo calculado; un ajuste manual (monto_final) se conserva y la línea pasa a «manual» solo si no tenía cálculo.
        await c.query(
          `UPDATE rep_reporte_lineas SET modo_calculo = IF(ajustada = 1, 'MANUAL_AUTORIZADO', NULL), tarifa_origen = IF(ajustada = 1, 'MANUAL', NULL), tarifa_id = NULL, tarifa_unitaria = NULL, monto_calculado = NULL,
                  monto_final = IF(ajustada = 1, monto_final, NULL), version_fila = version_fila + 1 WHERE empresa_id = ? AND id = ?`, [a.empresaId, l.id]);
      }
      await upsertEconomia(c, a.empresaId, l.id, { estado: res.estado, detalle: detalleDe(res), huella, calculoId });
    }
    return { ok: true as const, resumen: { reporteId, version: 0, evaluadas: lineas.length, calculadas, sinCambios, tarifadas, sinMonto, conAjuste, repetido: false } };
  });
  if (!r.ok) return r;
  return { ok: true as const, resumen: { ...(r.resumen as ResumenCalculo), version: r.version, repetido: r.repetido } };
}

// --- ajustes y correcciones autorizados ----------------------------------------------------------------------------------------------------

export type TipoCorreccion = "AJUSTE_MONTO" | "CORTESIA" | "REVERTIR_AJUSTE" | "CONFIRMAR_MONEDA" | "CORREGIR_KM" | "CORREGIR_TAMANO";
export const TIPOS_CORRECCION: readonly TipoCorreccion[] = ["AJUSTE_MONTO", "CORTESIA", "REVERTIR_AJUSTE", "CONFIRMAR_MONEDA", "CORREGIR_KM", "CORREGIR_TAMANO"];
export type EntradaCorreccion = { tipo: TipoCorreccion; valor?: string | null; motivo: string; clave: string; versionEsperada: number };
export type ResumenCorreccion = { reporteId: number; version: number; lineaId: number; tipo: TipoCorreccion; repetido: boolean };

/** Ajuste/corrección de UNA línea. El actor debe tener `ajustar_montos` (lo exige la capa HTTP por acción); aquí se valida el contenido y se deja el historial. */
export async function corregirLinea(pool: PoolInfra, a: ActorEco, reporteId: number, lineaId: number, e: EntradaCorreccion): Promise<ResultadoEco<{ resumen: ResumenCorreccion }>> {
  if (!entero(reporteId) || !entero(lineaId)) return fallo("NO_ENCONTRADO", "Línea no encontrada.");
  if (typeof e.clave !== "string" || !CLAVE.test(e.clave)) return fallo("VALIDACION", "La clave de operación no es válida (8–64 caracteres).");
  if (!entero(e.versionEsperada)) return fallo("VALIDACION", "Versión esperada no válida.");
  if (!motivoOk(e.motivo)) return fallo("VALIDACION", "El motivo es obligatorio (mínimo 5 caracteres).");
  if (!TIPOS_CORRECCION.includes(e.tipo)) return fallo("VALIDACION", "Tipo de corrección no válido.");
  const v = e.valor === undefined || e.valor === null ? null : e.valor;
  if (e.tipo === "AJUSTE_MONTO") { if (typeof v !== "string" || !MONTO2.test(v) || !/[1-9]/.test(v)) return fallo("VALIDACION", "El monto ajustado debe ser una cadena decimal positiva (hasta 2 decimales). Un monto en cero solo se registra como cortesía."); }
  else if (e.tipo === "CONFIRMAR_MONEDA") { if (v !== "GTQ") return fallo("VALIDACION", "Solo se puede confirmar GTQ."); }
  else if (e.tipo === "CORREGIR_KM") { if (typeof v !== "string" || !/^\d{1,9}$/.test(v)) return fallo("VALIDACION", "Los km deben ser un entero no negativo."); }
  else if (e.tipo === "CORREGIR_TAMANO") { if (typeof v !== "string" || (v !== "" && !TAMANO.test(v))) return fallo("VALIDACION", "El tamaño debe ser un código en mayúsculas (o vacío para quitar la corrección)."); }
  else if (v !== null) return fallo("VALIDACION", "Este tipo de corrección no lleva valor.");
  const h = sha({ t: "CORREGIR", r: reporteId, l: lineaId, k: e.tipo, v: e.tipo === "AJUSTE_MONTO" ? canon2(v as string) : v });
  const r = await operar<{ ok: true; reporteId: number; version: number; lineaId: number; tipo: TipoCorreccion }>(pool, a, reporteId, "CORREGIR", e.clave, h, e.versionEsperada, async (c, cab) => {
    const [l] = await cargarLineas(c, a.empresaId, reporteId, [lineaId], true);
    if (!l) return fallo("NO_ENCONTRADO", "Línea no encontrada.");
    const hist = async (d: { ref: string | null; antes: string | null; nuevo: string | null }) => {
      await c.query("INSERT INTO rep_linea_eco_historial (empresa_id, linea_id, tipo, monto_calculado_ref, valor_anterior, valor_nuevo, motivo, usuario_id, autorizado_por, operacion_clave) VALUES (?,?,?,?,?,?,?,?,?,?)",
        [a.empresaId, l.id, e.tipo, d.ref, d.antes, d.nuevo, e.motivo.trim(), a.usuarioId, a.usuarioId, e.clave]);
    };
    const asegurarFila = async () => { await c.query("INSERT IGNORE INTO rep_linea_economia (empresa_id, linea_id) VALUES (?,?)", [a.empresaId, l.id]); };
    const toca = async (set: string, p: (string | number | null)[]) => { await c.query(`UPDATE rep_reporte_lineas SET ${set}, version_fila = version_fila + 1 WHERE empresa_id = ? AND id = ?`, [...p, a.empresaId, l.id]); };
    switch (e.tipo) {
      case "AJUSTE_MONTO": {
        if (l.montoCalculado !== null && canon2(l.montoCalculado) === canon2(v as string) && l.eco?.cortesia !== true) return fallo("SIN_CAMBIO", "El monto es igual al calculado: no es un ajuste.");
        if (l.montoFinal !== null && l.ajustada && canon2(l.montoFinal) === canon2(v as string) && l.eco?.cortesia !== true) return fallo("SIN_CAMBIO", "El monto ya es el ajustado vigente.");
        await asegurarFila();
        await toca(l.montoCalculado === null ? "monto_final = ?, ajustada = 1, modo_calculo = 'MANUAL_AUTORIZADO', tarifa_origen = 'MANUAL'" : "monto_final = ?, ajustada = 1", [canon2(v as string)]);
        await c.query("UPDATE rep_linea_economia SET cortesia = 0, version_fila = version_fila + 1 WHERE empresa_id = ? AND linea_id = ?", [a.empresaId, l.id]);
        await hist({ ref: l.montoCalculado, antes: l.montoFinal, nuevo: canon2(v as string) });
        break;
      }
      case "CORTESIA": {
        if (l.eco?.cortesia === true && l.ajustada) return fallo("SIN_CAMBIO", "La línea ya está marcada como cortesía.");
        await asegurarFila();
        await toca(l.montoCalculado === null ? "monto_final = 0, ajustada = 1, modo_calculo = 'MANUAL_AUTORIZADO', tarifa_origen = 'MANUAL'" : "monto_final = 0, ajustada = 1", []);
        await c.query("UPDATE rep_linea_economia SET cortesia = 1, version_fila = version_fila + 1 WHERE empresa_id = ? AND linea_id = ?", [a.empresaId, l.id]);
        await hist({ ref: l.montoCalculado, antes: l.montoFinal, nuevo: "0.00" });
        break;
      }
      case "REVERTIR_AJUSTE": {
        if (!l.ajustada) return fallo("SIN_CAMBIO", "La línea no tiene un ajuste que revertir.");
        await toca(l.montoCalculado === null ? "monto_final = NULL, ajustada = 0, modo_calculo = NULL, tarifa_origen = NULL" : "monto_final = monto_calculado, ajustada = 0", []);
        await c.query("UPDATE rep_linea_economia SET cortesia = 0, version_fila = version_fila + 1 WHERE empresa_id = ? AND linea_id = ?", [a.empresaId, l.id]);
        await hist({ ref: l.montoCalculado, antes: l.montoFinal, nuevo: l.montoCalculado });
        break;
      }
      case "CONFIRMAR_MONEDA": {
        const ext = await entradasExternas(c, a.empresaId, cab.clienteId, [l]);
        if (clasificarMoneda(ext.monedas.get(l.planId) ?? null).tipo !== "NO_DETERMINADA") return fallo("VALIDACION", "El viaje ya tiene una moneda registrada: solo se confirma cuando no está determinada.");
        if (l.eco?.monedaConfirmada) return fallo("SIN_CAMBIO", "La moneda ya fue confirmada.");
        await asegurarFila();
        await c.query("UPDATE rep_linea_economia SET moneda_confirmada = 'GTQ', moneda_confirmada_motivo = ?, moneda_confirmada_por = ?, version_fila = version_fila + 1 WHERE empresa_id = ? AND linea_id = ?", [e.motivo.trim(), a.usuarioId, a.empresaId, l.id]);
        await hist({ ref: null, antes: null, nuevo: "GTQ" });
        break;
      }
      case "CORREGIR_KM": {
        const antes = l.kmFinal ?? l.kmOrigen;
        if (antes !== null && String(antes) === String(Number(v))) return fallo("SIN_CAMBIO", "Los km ya tienen ese valor.");
        await toca("km_final = ?", [Number(v)]);
        await hist({ ref: null, antes: antes === null ? null : String(antes), nuevo: String(Number(v)) });
        break;
      }
      case "CORREGIR_TAMANO": {
        const antes = l.tamanoCodigo ?? l.tamanoSugerido;
        const nuevo = v === "" ? null : (v as string);
        if ((nuevo ?? l.tamanoSugerido) === antes) return fallo("SIN_CAMBIO", "El tamaño ya tiene ese valor.");
        await toca("tamano_codigo = ?", [nuevo]);
        await hist({ ref: null, antes, nuevo: nuevo ?? l.tamanoSugerido });
        break;
      }
    }
    return { ok: true as const, lineaId: l.id, tipo: e.tipo };
  });
  if (!r.ok) return r;
  return { ok: true as const, resumen: { reporteId, version: r.version, lineaId: Number(r.lineaId), tipo: r.tipo, repetido: r.repetido } };
}

// --- lectura: economía del reporte, desfase, historial --------------------------------------------------------------------------------------

export type MotivoDesfase = "SIN_CALCULAR" | "ENTRADA_CAMBIO" | "CATALOGO_CAMBIO";
export type LineaEconomia = {
  lineaId: number; planCodigo: string; fecha: string; km: number | null; tamano: string | null; estadoCalculo: string; modo: string | null; tarifaId: number | null; tarifaUnitaria: string | null;
  montoCalculado: string | null; montoFinal: string | null; ajustada: boolean; cortesia: boolean; monedaConfirmada: string | null; diferencia: { hayDiferencia: boolean; delta: string | null };
  desfase: { desfasada: boolean; motivos: MotivoDesfase[] }; resultadoActual: { estado: string; mensaje?: string; montoCalculado?: string };
};
export type EconomiaReporte = { reporteId: number; entidadId: number; version: number; editable: boolean; lineas: LineaEconomia[]; totales: { final: string; calculado: string; conMonto: number; sinMonto: number; ajustadas: number; cortesias: number; desfasadas: number } };

/** Economía del reporte con detección de desfase (compara entradas y catálogo actuales con lo persistido). Contiene MONTOS: la capa HTTP exige `ver_tarifas`. */
export async function obtenerEconomia(pool: PoolInfra, a: ActorEco, reporteId: number): Promise<ResultadoEco<{ economia: EconomiaReporte }>> {
  if (!entero(reporteId)) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
  if (a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
  return lectura<ResultadoEco<{ economia: EconomiaReporte }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c); if (nd) return nd;
    const [rep] = await c.query<RowDataPacket[]>("SELECT cliente_tms_id, entidad_id, estado, version_fila FROM rep_reportes WHERE empresa_id = ? AND id = ?", [a.empresaId, reporteId]);
    if (rep.length === 0 || rep[0].entidad_id === null || !a.entidadIds.includes(Number(rep[0].entidad_id))) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
    const clienteId = Number(rep[0].cliente_tms_id);
    if (!(await clienteAutorizado(c, a, clienteId))) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
    const ev = await evaluarEconomia(c, a.empresaId, reporteId, clienteId, false);
    return { ok: true as const, economia: { reporteId, entidadId: Number(rep[0].entidad_id), version: Number(rep[0].version_fila), editable: String(rep[0].estado) === "BORRADOR", lineas: ev.lineas.map((x) => { const { planId, ...resto } = x; void planId; return resto; }), totales: ev.totales } };
  });
}

export type LineaEconomiaInterna = LineaEconomia & { planId: number };
/**
 * Evaluación económica de las líneas vigentes de un reporte en una conexión YA abierta (misma lógica que `obtenerEconomia`, sin duplicarla). La usa F6 dentro de su transacción
 * (`bloquear` = FOR UPDATE sobre las líneas) para verificar desfase, diferencias y totales exactamente como los ve la pantalla.
 */
export async function evaluarEconomia(c: PoolConnection, empresaId: number, reporteId: number, clienteId: number, bloquear: boolean): Promise<{ lineas: LineaEconomiaInterna[]; totales: EconomiaReporte["totales"] }> {
  const lineas = await cargarLineas(c, empresaId, reporteId, null, bloquear);
  const tarifas = await cargarTarifas(c, empresaId, clienteId);
  const ext = await entradasExternas(c, empresaId, clienteId, lineas);
  const out: LineaEconomiaInterna[] = lineas.map((l) => {
    const { res, huella } = evaluar(l, { empresaId, clienteId, tarifas, ext });
    const motivos: MotivoDesfase[] = [];
    if (l.eco === null || l.eco.huella === null) motivos.push("SIN_CALCULAR");
    else if (l.eco.huella !== huella) motivos.push("ENTRADA_CAMBIO");
    else if (l.eco.estado !== res.estado || (res.estado === "TARIFADA" && claveGuardada(l) !== claveResultado(res))) motivos.push("CATALOGO_CAMBIO");
    return {
      planId: l.planId, lineaId: l.id, planCodigo: l.planCodigo, fecha: l.fecha, km: l.kmFinal ?? l.kmOrigen, tamano: l.tamanoCodigo ?? l.tamanoSugerido, estadoCalculo: l.eco?.estado ?? "SIN_CALCULAR", modo: l.modo, tarifaId: l.tarifaId,
      tarifaUnitaria: l.tarifaUnitaria, montoCalculado: l.montoCalculado, montoFinal: l.montoFinal, ajustada: l.ajustada, cortesia: l.eco?.cortesia === true, monedaConfirmada: l.eco?.monedaConfirmada ?? null,
      diferencia: clasificarDiferencia(l.montoCalculado, l.montoFinal), desfase: { desfasada: motivos.length > 0, motivos },
      resultadoActual: res.estado === "TARIFADA" ? { estado: res.estado, montoCalculado: res.montoCalculado } : { estado: res.estado, mensaje: res.mensaje },
    };
  });
  const t = totalesReporte(out.map((x) => ({ montoFinal: x.montoFinal })));
  const calc = totalesReporte(out.map((x) => ({ montoFinal: x.montoCalculado })));
  return { lineas: out, totales: { final: t.total, calculado: calc.total, conMonto: t.conMonto, sinMonto: t.sinMonto, ajustadas: out.filter((x) => x.ajustada).length, cortesias: out.filter((x) => x.cortesia).length, desfasadas: out.filter((x) => x.desfase.desfasada).length } };
}

export type EventoEconomico = { origen: "CALCULO" | "AJUSTE"; id: number; tipo: string; creadoEn: string; usuarioId: number; autorizadoPor: number | null; motivo: string | null; detalle: Record<string, unknown> };
export async function historialEconomico(pool: PoolInfra, a: ActorEco, reporteId: number, lineaId: number): Promise<ResultadoEco<{ eventos: EventoEconomico[] }>> {
  if (!entero(reporteId) || !entero(lineaId) || a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Línea no encontrada.");
  return lectura<ResultadoEco<{ eventos: EventoEconomico[] }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c); if (nd) return nd;
    const [rep] = await c.query<RowDataPacket[]>("SELECT cliente_tms_id, entidad_id FROM rep_reportes WHERE empresa_id = ? AND id = ?", [a.empresaId, reporteId]);
    if (rep.length === 0 || rep[0].entidad_id === null || !a.entidadIds.includes(Number(rep[0].entidad_id)) || !(await clienteAutorizado(c, a, Number(rep[0].cliente_tms_id)))) return fallo("NO_ENCONTRADO", "Línea no encontrada.");
    const [ln] = await c.query<RowDataPacket[]>("SELECT id FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND id = ?", [a.empresaId, reporteId, lineaId]);
    if (ln.length === 0) return fallo("NO_ENCONTRADO", "Línea no encontrada.");
    const [cal] = await c.query<RowDataPacket[]>(`SELECT id, estado, modo, tarifa_id, CAST(tarifa_unitaria AS CHAR) AS tu, km, CAST(monto_calculado AS CHAR) AS mc, usuario_id, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s.%f') AS creado FROM rep_linea_calculos WHERE empresa_id = ? AND linea_id = ? ORDER BY id LIMIT 200`, [a.empresaId, lineaId]);
    const [aju] = await c.query<RowDataPacket[]>(`SELECT id, tipo, CAST(monto_calculado_ref AS CHAR) AS ref, valor_anterior, valor_nuevo, motivo, usuario_id, autorizado_por, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s.%f') AS creado FROM rep_linea_eco_historial WHERE empresa_id = ? AND linea_id = ? ORDER BY id LIMIT 200`, [a.empresaId, lineaId]);
    const eventos: EventoEconomico[] = [
      ...cal.map((x): EventoEconomico => ({ origen: "CALCULO", id: Number(x.id), tipo: String(x.estado), creadoEn: String(x.creado), usuarioId: Number(x.usuario_id), autorizadoPor: null, motivo: null, detalle: { modo: x.modo, tarifaId: x.tarifa_id === null ? null : Number(x.tarifa_id), tarifaUnitaria: x.tu, km: x.km, montoCalculado: x.mc } })),
      ...aju.map((x): EventoEconomico => ({ origen: "AJUSTE", id: Number(x.id), tipo: String(x.tipo), creadoEn: String(x.creado), usuarioId: Number(x.usuario_id), autorizadoPor: Number(x.autorizado_por), motivo: String(x.motivo), detalle: { montoCalculadoRef: x.ref, valorAnterior: x.valor_anterior, valorNuevo: x.valor_nuevo } })),
    ].sort((p, q) => (p.creadoEn === q.creadoEn ? (p.origen === q.origen ? p.id - q.id : p.origen === "CALCULO" ? -1 : 1) : p.creadoEn < q.creadoEn ? -1 : 1));
    return { ok: true as const, eventos };
  });
}

