import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import type { AmbitoContable } from "./ambito";
import { registrarAsientoTx } from "./asientos";
import { esLaboratorioTx } from "./motor";
import { huellaContenido } from "./autorizaciones-contenido-lab";
import { exigirPoliticaOperacionContenidoTx } from "./politicas-autorizacion-lab";
import { aCentavos, deCentavos } from "./reportes/calculo";
import { calcularEstadoTx, cargarFilas, conTx, ErrorEstados, exigirEntidadYOrigen, exigirGestionTx, generarEstadoTx, lectura } from "./estados/estados";
import { perfilRestringidoSinPoliticas } from "./politicas-autorizacion-lab";

/**
 * Cierre contable (MIL-ACEL-05 §3). SOLO LABORATORIO: las reglas definitivas de cierre las aprueba Contabilidad (no se asumen). Módulo propio: usa `registrarAsientoTx` y lee las tablas
 * de períodos SIN modificar archivos de Codex. Decisiones técnicas (pendientes de aprobación de negocio):
 *  - El libro es ACUMULATIVO (el saldo inicial del Mayor suma todos los asientos anteriores). Por eso el cierre ANUAL registra un asiento de CIERRE (ingresos/gastos → cuenta RESULTADO_EJERCICIO)
 *    y la APERTURA del ejercicio siguiente es un conjunto de saldos DERIVADO, persistido y verificable (`cont_cierre_saldos`), NO un asiento: un asiento de apertura duplicaría los saldos.
 *  - Bloqueo global: empresa → entidad → autorización fiscal (`exigirGestionTx`, acción «aprobacion» para cerrar/reabrir) → (asientos: control de período → cuentas). Igual que el motor.
 *  - El cierre del PERÍODO (estado de `cont_periodos`) lo opera Codex con `operarPeriodo`: primero se ejecuta el cierre contable (asiento con el período abierto) y luego se cierra el período.
 *    Para reabrir: reabrir el período (Codex, autorizado), revertir el cierre aquí (contra-asiento) y volver a cerrar.
 */
export class ErrorCierre extends ErrorEstados { constructor(message: string, codigo: string, status = 409, readonly detalle?: unknown) { super(message, codigo, status); } }
export type Hallazgo = { codigo: string; mensaje: string };
const sha = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
/**
 * CIERRE-10 P0-C: una tabla/columna obligatoria ausente BLOQUEA la acreditación; solo un perfil de pruebas explícitamente restringido (MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS=SI) devuelve `vacio`.
 * La ausencia nunca se interpreta como «sin movimientos».
 */
export async function esquemaObligatorio<T>(fn: () => Promise<T>, vacio: T, objeto: string): Promise<T> {
  try { return await fn(); } catch (x) {
    const k = (x as { code?: string }).code;
    if (k === "ER_NO_SUCH_TABLE" || k === "ER_BAD_FIELD_ERROR") {
      if (perfilRestringidoSinPoliticas()) return vacio;
      throw new ErrorCierre(`La instalación no tiene el esquema obligatorio para acreditar el cierre (${objeto}): la ausencia NO se interpreta como falta de movimientos.`, "ESQUEMA_ACREDITACION_INCOMPLETO", 409, { objeto, errno: k });
    }
    throw x;
  }
}

/** CIERRE-10 P0-A: evidencia INTEGRAL del expediente. Cada componente tiene su huella; `huellaExpediente` las encadena. Se calcula con los lectores canónicos y la conexión del cierre (mismo candado). */
export type EvidenciaIntegral = {
  version: 1;
  movimientos: { cantidad: number; debe: string; haber: string; huella: string };
  balanza: { cuentas: number; huella: string };
  estados: { configHuella: string; huella: string };
  configuracion: { huella: string };
  conciliaciones: { huella: string };
  huellaExpediente: string;
};
export async function evidenciaIntegralTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, rg: { desde: string; hasta: string }, conciliaciones: unknown): Promise<EvidenciaIntegral> {
  // 1. Movimientos contables registrados comprendidos en el alcance (cualquier estado: una anulación posterior también cambia la evidencia)
  const [mv] = await c.query<RowDataPacket[]>(`SELECT a.id, DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha, a.estado, CAST(COALESCE(SUM(d.debe),0) AS CHAR) debe, CAST(COALESCE(SUM(d.haber),0) AS CHAR) haber, COUNT(d.id) n
      FROM cont_asientos a LEFT JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
     WHERE a.empresa_id=? AND a.entidad_id=? AND a.fecha>=? AND a.fecha<=? GROUP BY a.id, a.fecha, a.estado ORDER BY a.id`, [empresaId, ambito.entidadId, rg.desde, rg.hasta]);
  let debe = BigInt(0), haber = BigInt(0); for (const x of mv) { debe += aCentavos(String(x.debe)); haber += aCentavos(String(x.haber)); }
  const movimientos = { cantidad: mv.length, debe: deCentavos(debe), haber: deCentavos(haber), huella: sha(mv.map(x => [Number(x.id), String(x.fecha), String(x.estado), String(x.debe), String(x.haber), Number(x.n)])) };
  // 2. Balance de comprobación (balanza por cuenta, acumulado anterior + período) y 3. estados financieros derivados de la misma clasificación configurada
  const filas = await cargarFilas(c, empresaId, ambito.entidadId, rg.desde, rg.hasta);
  const balanza = { cuentas: filas.length, huella: sha(filas) };
  const er = await calcularEstadoTx(c, empresaId, ambito.entidadId, "ESTADO_RESULTADOS", rg), bg = await calcularEstadoTx(c, empresaId, ambito.entidadId, "BALANCE_GENERAL", rg);
  const estados = { configHuella: er.configHuella, huella: sha({ er: er.resultado, bg: bg.resultado, configHuella: er.configHuella }) };
  // 4. Configuración contable aplicable: roles de cuenta activos y reglas de eventos (versión/estado)
  const [roles] = await c.query<RowDataPacket[]>("SELECT rol, cuenta_id, activa FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? ORDER BY rol, cuenta_id, activa", [empresaId, ambito.entidadId]);
  const reglas = await esquemaObligatorio(async () => (await c.query<RowDataPacket[]>("SELECT tipo_evento, version, estado, moneda FROM cont_reglas WHERE empresa_id=? AND entidad_id=? ORDER BY tipo_evento, version", [empresaId, ambito.entidadId]))[0], [] as RowDataPacket[], "cont_reglas");
  const configuracion = { huella: sha({ roles: roles.map(x => [String(x.rol), Number(x.cuenta_id), Number(x.activa)]), reglas: reglas.map(x => [String(x.tipo_evento), Number(x.version), String(x.estado), String(x.moneda)]), clasificacion: er.configHuella }) };
  const cc = { huella: sha(conciliaciones) };
  return { version: 1, movimientos, balanza, estados, configuracion, conciliaciones: cc, huellaExpediente: sha({ empresaId, entidadId: ambito.entidadId, ...rg, m: movimientos.huella, b: balanza.huella, e: estados.huella, k: configuracion.huella, c: cc.huella }) };
}
const COMPONENTES = ["movimientos", "balanza", "estados", "configuracion", "conciliaciones"] as const;
const causasDe = (a: EvidenciaIntegral, b: EvidenciaIntegral) => COMPONENTES.filter(k => a[k].huella !== b[k].huella).map(k => k.toUpperCase());
const f = (v: unknown, campo: string) => { if (typeof v !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(new Date(`${v}T00:00:00Z`).getTime()) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new ErrorCierre(`${campo} inválida (AAAA-MM-DD).`, "FECHA_INVALIDA", 400); return v; };
const rangoDe = (d: { desde: unknown; hasta: unknown }) => { const desde = f(d.desde, "Fecha «desde»"), hasta = f(d.hasta, "Fecha «hasta»"); if (desde > hasta) throw new ErrorCierre("«desde» no puede ser posterior a «hasta».", "FECHA_INVALIDA", 400); return { desde, hasta }; };
const siguiente = (hasta: string) => new Date(Date.parse(`${hasta}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

async function cuentaPorRol(c: PoolConnection, empresaId: number, entidadId: number, rol: string): Promise<number | null> {
  const [r] = await c.query<RowDataPacket[]>("SELECT r.cuenta_id FROM cont_cuentas_rol r JOIN cont_cuentas cu ON cu.empresa_id=r.empresa_id AND cu.entidad_id=r.entidad_id AND cu.id=r.cuenta_id WHERE r.empresa_id=? AND r.entidad_id=? AND r.rol=? AND r.activa=1 AND cu.activa=1", [empresaId, entidadId, rol]);
  return r.length === 1 ? Number(r[0].cuenta_id) : null;
}
type LineaCierre = { cuentaId: number; debe: bigint; haber: bigint };
/** Núcleo de validación y cálculo: no escribe. `tipo` ANUAL exige además cuenta de resultado, ejercicios previos cerrados y calcula las líneas del asiento de cierre. */
async function precierreTx(c: PoolConnection, empresaId: number, entidadId: number, tipo: "MENSUAL" | "ANUAL", rg: { desde: string; hasta: string }) {
  const bloqueantes: Hallazgo[] = [], advertencias: Hallazgo[] = [];
  let filas: Awaited<ReturnType<typeof cargarFilas>> = [];
  try { await exigirEntidadYOrigen(c, empresaId, entidadId, rg.hasta); filas = await cargarFilas(c, empresaId, entidadId, rg.desde, rg.hasta); }
  catch (e) { if (e instanceof ErrorEstados && ["ORIGEN_DESCUADRADO", "CUENTAS_SIN_CLASIFICAR"].includes(e.codigo)) bloqueantes.push({ codigo: e.codigo, mensaje: e.message }); else throw e; }
  const [pend] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND estado<>'Registrado' AND estado<>'Anulado' AND fecha>=? AND fecha<=?", [empresaId, entidadId, rg.desde, rg.hasta]);
  if (Number(pend[0].n) > 0) bloqueantes.push({ codigo: "PARTIDAS_PENDIENTES", mensaje: `Hay ${pend[0].n} asiento(s) sin registrar dentro del rango (borradores): regístralos o anúlalos antes de cerrar.` });
  const transito = await cuentaPorRol(c, empresaId, entidadId, "TRANSITO_BANCARIO");
  if (transito) {
    const [s] = await c.query<RowDataPacket[]>("SELECT CAST(COALESCE(SUM(d.debe-d.haber),0) AS CHAR) s FROM cont_asiento_detalle d JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=? AND a.estado='Registrado' AND a.fecha<=?", [empresaId, entidadId, transito, rg.hasta]);
    if (aCentavos(String(s[0].s)) !== BigInt(0)) advertencias.push({ codigo: "OPERACIONES_EN_TRANSITO", mensaje: `La cuenta de tránsito bancario tiene saldo ${deCentavos(aCentavos(String(s[0].s)))} al corte: hay desembolsos emitidos sin liquidar (informativo, no bloquea).` });
  }
  let resultado = BigInt(0); const lineas: LineaCierre[] = []; let cuentaResultado: number | null = null;
  if (tipo === "ANUAL") {
    cuentaResultado = await cuentaPorRol(c, empresaId, entidadId, "RESULTADO_EJERCICIO");
    if (!cuentaResultado) bloqueantes.push({ codigo: "RESULTADO_NO_CONFIGURADO", mensaje: "Falta configurar (activa) la cuenta del rol RESULTADO_EJERCICIO." });
    for (const x of filas.filter(x => x.grupo === "INGRESO" || x.grupo === "GASTO")) {
      const ant = aCentavos(x.debeAnt) - aCentavos(x.haberAnt);
      if (ant !== BigInt(0)) bloqueantes.push({ codigo: "EJERCICIO_ANTERIOR_SIN_CERRAR", mensaje: `La cuenta ${x.codigo} (${x.grupo.toLowerCase()}) arrastra saldo ${deCentavos(ant < BigInt(0) ? -ant : ant)} de antes de ${rg.desde}: cierra primero el ejercicio anterior.` });
      const neto = aCentavos(x.debePer) - aCentavos(x.haberPer);          // saldo del ejercicio (debe − haber)
      if (neto === BigInt(0)) continue;
      resultado -= neto;                                                    // ingresos (haber) suman; gastos (debe) restan
      lineas.push(neto > BigInt(0) ? { cuentaId: x.cuentaId, debe: BigInt(0), haber: neto } : { cuentaId: x.cuentaId, debe: -neto, haber: BigInt(0) });
    }
    if (lineas.length && cuentaResultado) lineas.push(resultado >= BigInt(0) ? { cuentaId: cuentaResultado, debe: BigInt(0), haber: resultado } : { cuentaId: cuentaResultado, debe: -resultado, haber: BigInt(0) });
    const rc = filas.find(x => x.cuentaId === cuentaResultado);
    if (rc && rc.grupo !== "PATRIMONIO") bloqueantes.push({ codigo: "RESULTADO_MAL_CLASIFICADO", mensaje: "La cuenta de resultado del ejercicio debe estar clasificada como PATRIMONIO." });
    if (cuentaResultado && !rc) bloqueantes.push({ codigo: "RESULTADO_MAL_CLASIFICADO", mensaje: "Clasifica la cuenta de resultado del ejercicio (PATRIMONIO) antes de cerrar." });
  } else {
    resultado = filas.filter(x => x.grupo === "INGRESO" || x.grupo === "GASTO").reduce((s, x) => s + aCentavos(x.haberPerSinCierre) - aCentavos(x.debePerSinCierre), BigInt(0));
  }
  return { bloqueantes, advertencias, resultado, lineas, cuentaResultado };
}
const dec = (v: bigint) => Number(deCentavos(v));

/** Precierre (solo lectura): qué impediría cerrar y qué hay que revisar. */
export async function precierre(empresaId: number, entidadId: number, d: { tipo: unknown; desde: unknown; hasta: unknown }) {
  const tipo = d.tipo === "ANUAL" ? "ANUAL" : d.tipo === "MENSUAL" ? "MENSUAL" : null; if (!tipo) throw new ErrorCierre("Tipo de cierre inválido.", "TIPO_INVALIDO", 400);
  const rg = rangoDe(d);
  return lectura(async c => { const p = await precierreTx(c, empresaId, entidadId, tipo, rg); const [act] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cierres WHERE empresa_id=? AND entidad_id=? AND tipo=? AND activo=1 AND desde<=? AND hasta>=?", [empresaId, entidadId, tipo, rg.hasta, rg.desde]);
    return { tipo, ...rg, puedeCerrar: p.bloqueantes.length === 0 && act.length === 0, yaCerrado: act.length > 0, bloqueantes: p.bloqueantes, advertencias: p.advertencias, resultado: deCentavos(p.resultado), lineasCierre: p.lineas.length }; });
}
async function exigirLaboratorio(c: PoolConnection) { if (!await esLaboratorioTx(c)) throw new ErrorCierre("El cierre contable está habilitado solo en laboratorio: las reglas definitivas deben ser aprobadas por Contabilidad.", "CIERRE_NO_APROBADO_PARA_PRODUCCION", 403); }

/** Asiento de ajuste con motivo obligatorio. No se permite en un ejercicio con cierre ANUAL vigente (hay que revertir el cierre primero). */
export async function registrarAjuste(empresaId: number, usuario: string, ambito: AmbitoContable, d: { fecha: unknown; motivo: unknown; lineas: unknown }) {
  const fecha = f(d.fecha, "Fecha"), motivo = typeof d.motivo === "string" ? d.motivo.trim() : "";
  if (motivo.length < 5 || motivo.length > 300) throw new ErrorCierre("El motivo del ajuste es obligatorio (5 a 300 caracteres).", "MOTIVO_REQUERIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await exigirLaboratorio(c);
    const [cerr] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cierres WHERE empresa_id=? AND entidad_id=? AND tipo='ANUAL' AND activo=1 AND desde<=? AND hasta>=? FOR UPDATE", [empresaId, ambito.entidadId, fecha, fecha]);
    if (cerr.length) throw new ErrorCierre("El ejercicio de esa fecha tiene un cierre anual vigente: revierte el cierre antes de ajustar.", "EJERCICIO_CERRADO");
    const [n] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND numero LIKE 'AJ-%'", [empresaId, ambito.entidadId]);
    const numero = `AJ-${fecha.replaceAll("-", "")}-${Number(n[0].n) + 1}`;
    const id = await registrarAsientoTx(c, empresaId, usuario, { numero, fecha, glosa: `AJUSTE: ${motivo}`, lineas: d.lineas }, ambito);
    return { asientoId: id, numero };
  });
}

/** CIERRE-07 P1-A: huellas de contenido completo del cierre (tipo y rango) y de la reapertura (cierre y motivo) para la autorización ligada al contenido. */
export const huellaCierreContable = (empresaId: number, entidadId: number, tipo: "MENSUAL" | "ANUAL", desde: string, hasta: string) => huellaContenido("CIERRE_CONTABLE", [empresaId, entidadId, tipo, desde, hasta]);
export const huellaReaperturaContable = (empresaId: number, entidadId: number, cierreId: number, motivo: string) => huellaContenido("REAPERTURA_CONTABLE", [empresaId, entidadId, cierreId, motivo.trim()]);
/** Política por TIPO de operación (sin importe). CIERRE-08: se aplica SIEMPRE en laboratorio (llamada directa o HTTP); `aplicarPoliticaAut` quedó obsoleto e IGNORADO (ya no omite nada). Sin política vigente no añade requisitos. */
export type PoliticaCierre = { cierreAcreditable?: boolean; aplicarPoliticaAut?: boolean; autorizacionId?: unknown; autorizacionesAdicionales?: unknown };
/**
 * CIERRE-07 P0-D / CIERRE-08 P0-A: con `cierreAcreditable` el cierre se rechaza ante cualquier incidente financiero real. La comprobación corre DENTRO de la transacción del cierre, después de `exigirGestionTx`
 * (que conserva empresa y entidad FOR UPDATE: el mismo mutex que toman los escritores de asientos, pagos, Tesorería y períodos), por lo que ninguna operación concurrente puede invalidarla antes del commit.
 * Devuelve la EVIDENCIA persistida (`acreditable: "SI"`, huella de lo comprobado); null si el cierre es ordinario. Los lectores no bloquean ni escriben.
 */
async function incidentesAcreditableTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, rg: { desde: string; hasta: string }, d: PoliticaCierre | undefined, anual = false) {
  if (!d || d.cierreAcreditable !== true) return null;
  const { incidentesCierreAcreditable, estadoConciliaciones } = await import("./cierre-acreditable-lab");
  const { conexionDeCierre } = await import("@/lib/contabilidad/migracion/importador");
  // Período correcto: el rango debe coincidir exactamente con períodos CONTIGUOS de ESTA entidad (cerrar un rango ajeno o inexistente no es un cierre acreditable). Se registra su estado: generar estados y cerrar el período efectivamente son pasos distintos.
  const [ps] = await c.query<RowDataPacket[]>("SELECT id, estado, DATE_FORMAT(fecha_inicio,'%Y-%m-%d') ini, DATE_FORMAT(fecha_fin,'%Y-%m-%d') fin FROM cont_periodos WHERE empresa_id=? AND entidad_id=? AND fecha_inicio>=? AND fecha_fin<=? ORDER BY fecha_inicio", [empresaId, ambito.entidadId, rg.desde, rg.hasta]);
  const dia = (f: string, n: number) => new Date(new Date(`${f}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
  const contiguos = ps.length > 0 && String(ps[0].ini) === rg.desde && String(ps[ps.length - 1].fin) === rg.hasta && ps.every((x, i) => i === 0 || String(x.ini) === dia(String(ps[i - 1].fin), 1));
  if (!contiguos) throw new ErrorCierre("El rango no coincide con períodos contiguos de esta entidad: no se puede acreditar el cierre.", "PERIODO_INCORRECTO", 409, { desde: rg.desde, hasta: rg.hasta, periodos: ps.length });
  return conexionDeCierre.run(c, async () => {
  const inc = await incidentesCierreAcreditable(empresaId, ambito, rg, c);
  if (inc.length) throw new ErrorCierre("El cierre acreditable se rechaza: existen incidentes financieros sin resolver.", "CIERRE_ACREDITABLE_RECHAZADO", 409, inc);
  const conc = await estadoConciliaciones(empresaId, ambito, rg, c);
  const autorizaciones = { actorId: ambito.usuarioId, autorizacionId: d.autorizacionId ?? null, autorizacionesAdicionales: d.autorizacionesAdicionales ?? null };
  const integral = anual ? null : await evidenciaIntegralTx(c, empresaId, ambito, rg, conc);   // anual: se calcula DESPUÉS del asiento de cierre (cerrarEjercicio)
  return { acreditable: "SI", acreditableVersion: 2, incidentesVerificados: 0, conciliaciones: conc, huellaConciliaciones: sha(conc), ...(integral ? { integral, huellaExpediente: integral.huellaExpediente } : {}), autorizaciones, huellaAutorizaciones: sha(autorizaciones), periodo: rg, periodos: ps.map(x => ({ id: Number(x.id), estado: String(x.estado) })), cierreEfectivoDelPeriodo: ps.every(x => String(x.estado) === "CERRADO") ? "PERIODOS_CERRADOS" : "PENDIENTE_OPERAR_PERIODO" };
  });
}
async function politicaCierreTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, operacion: "CIERRE_CONTABLE" | "REAPERTURA_CONTABLE", huella: string, d: PoliticaCierre | undefined) {
  if (!(await esLaboratorioTx(c))) return;   // CIERRE-08 P0-C: con una política vigente NO existe parámetro que la omita; solo se omite fuera del laboratorio o con el perfil restringido explícito (tabla ausente)
  await exigirPoliticaOperacionContenidoTx(c, empresaId, ambito.entidadId, ambito.usuarioId, operacion, huella, { autorizacionId: d?.autorizacionId, autorizacionesAdicionales: d?.autorizacionesAdicionales });
}

type Fila = { id: number; tipo: string; desde: string; hasta: string; estado: string; asientoCierreId: number | null; resultado: string | null; huella: string; acreditable?: number };
const FILA_SQL = "SELECT id, tipo, DATE_FORMAT(desde,'%Y-%m-%d') desde, DATE_FORMAT(hasta,'%Y-%m-%d') hasta, estado, asiento_cierre_id asientoCierreId, CAST(resultado AS CHAR) resultado, huella, (COALESCE(JSON_VALUE(evidencia,'$.acreditable'),'NO')='SI') acreditable FROM cont_cierres";

/** Cierre mensual: valida, deja constancia (estado de resultados y balance de comprobación guardados) y registra el cierre. NO cambia el estado del período (Codex: `operarPeriodo`). Idempotente. */
export async function cerrarMes(empresaId: number, usuario: string, ambito: AmbitoContable, d: { desde: unknown; hasta: unknown } & PoliticaCierre) {
  const rg = rangoDe(d);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await exigirLaboratorio(c);
    const [ya] = await c.query<RowDataPacket[]>(`${FILA_SQL} WHERE empresa_id=? AND entidad_id=? AND tipo='MENSUAL' AND desde=? AND hasta=? AND activo=1`, [empresaId, ambito.entidadId, rg.desde, rg.hasta]);
    if (ya.length) { if (d.cierreAcreditable === true && !Number((ya[0] as unknown as Fila).acreditable)) throw new ErrorCierre(`Ya existe el cierre ORDINARIO #${ya[0].id} de este período: no es acreditable. Reviértelo con autorización y vuelve a cerrar como acreditable.`, "CIERRE_ORDINARIO_EXISTENTE", 409); return { ...(ya[0] as unknown as Fila), reutilizado: true }; }
    const acr = await incidentesAcreditableTx(c, empresaId, ambito, rg, d);
    await politicaCierreTx(c, empresaId, ambito, "CIERRE_CONTABLE", huellaCierreContable(empresaId, ambito.entidadId, "MENSUAL", rg.desde, rg.hasta), d);
    const p = await precierreTx(c, empresaId, ambito.entidadId, "MENSUAL", rg);
    if (p.bloqueantes.length) throw new ErrorCierre("El precierre tiene hallazgos que impiden cerrar.", "CIERRE_BLOQUEADO", 409, p.bloqueantes);
    const er = await generarEstadoTx(c, empresaId, usuario, ambito, "ESTADO_RESULTADOS", rg);
    const bc = await generarEstadoTx(c, empresaId, usuario, ambito, "BALANCE_COMPROBACION", rg);
    const huella = sha({ empresaId, entidadId: ambito.entidadId, tipo: "MENSUAL", ...rg, er: er.huella, bc: bc.huella, ...(acr ? { acreditable: acr.huellaConciliaciones, expediente: (acr as { huellaExpediente?: string }).huellaExpediente ?? null } : {}) });
    const evidencia = { estadoResultadosId: er.id, balanceComprobacionId: bc.id, advertencias: p.advertencias, ...(acr ?? {}) };
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_cierres (empresa_id, entidad_id, tipo, desde, hasta, siguiente_desde, resultado, huella, evidencia, creado_por) VALUES (?,?,'MENSUAL',?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, rg.desde, rg.hasta, siguiente(rg.hasta), deCentavos(p.resultado), huella, JSON.stringify(evidencia), ambito.usuarioId]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "cierre_mensual", detalle: `Entidad #${ambito.entidadId}; ${rg.desde}..${rg.hasta}; cierre #${r.insertId}.` });
    return { id: Number(r.insertId), tipo: "MENSUAL", ...rg, estado: "EJECUTADO", asientoCierreId: null, resultado: deCentavos(p.resultado), huella, acreditable: acr ? 1 : 0, reutilizado: false, advertencias: p.advertencias };
  });
}

/** Cierre anual: asiento de cierre (ingresos/gastos → cuenta de resultado del ejercicio) + saldos de apertura derivados + estados de constancia, TODO en una transacción. Idempotente y a prueba de duplicados. */
export async function cerrarEjercicio(empresaId: number, usuario: string, ambito: AmbitoContable, d: { desde: unknown; hasta: unknown } & PoliticaCierre) {
  const rg = rangoDe(d);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await exigirLaboratorio(c);
    const [solap] = await c.query<RowDataPacket[]>(`${FILA_SQL} WHERE empresa_id=? AND entidad_id=? AND tipo='ANUAL' AND activo=1 AND desde<=? AND hasta>=? FOR UPDATE`, [empresaId, ambito.entidadId, rg.hasta, rg.desde]);
    if (solap.length) { const x = solap[0] as unknown as Fila; if (x.desde === rg.desde && x.hasta === rg.hasta) { if (d.cierreAcreditable === true && !Number(x.acreditable)) throw new ErrorCierre(`Ya existe el cierre ORDINARIO #${x.id} de este ejercicio: no es acreditable. Reviértelo con autorización y vuelve a cerrar como acreditable.`, "CIERRE_ORDINARIO_EXISTENTE", 409); return { ...x, reutilizado: true }; } throw new ErrorCierre(`El rango se solapa con el cierre anual #${x.id} (${x.desde} a ${x.hasta}).`, "CIERRE_SOLAPADO"); }
    const acr = await incidentesAcreditableTx(c, empresaId, ambito, rg, d, true);
    await politicaCierreTx(c, empresaId, ambito, "CIERRE_CONTABLE", huellaCierreContable(empresaId, ambito.entidadId, "ANUAL", rg.desde, rg.hasta), d);
    const p = await precierreTx(c, empresaId, ambito.entidadId, "ANUAL", rg);
    if (p.bloqueantes.length) throw new ErrorCierre("El precierre tiene hallazgos que impiden cerrar.", "CIERRE_BLOQUEADO", 409, p.bloqueantes);
    const [n] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_cierres WHERE empresa_id=? AND entidad_id=? AND tipo='ANUAL' AND desde=? AND hasta=?", [empresaId, ambito.entidadId, rg.desde, rg.hasta]);
    const veces = Number(n[0].n) + 1;
    let asientoId: number | null = null;
    if (p.lineas.length) asientoId = await registrarAsientoTx(c, empresaId, usuario, { numero: `CI-${rg.desde.replaceAll("-", "")}-${rg.hasta.replaceAll("-", "")}-${veces}`, fecha: rg.hasta, glosa: `CIERRE DEL EJERCICIO ${rg.desde} a ${rg.hasta}`, lineas: p.lineas.map(l => ({ cuentaId: l.cuentaId, debe: dec(l.debe), haber: dec(l.haber) })) }, ambito);
    const integralAnual = acr ? await evidenciaIntegralTx(c, empresaId, ambito, rg, (acr as { conciliaciones: unknown }).conciliaciones) : null;   // CIERRE-10: tras el asiento de cierre, que forma parte del expediente
    const huella = sha({ empresaId, entidadId: ambito.entidadId, tipo: "ANUAL", ...rg, veces, lineas: p.lineas.map(l => [l.cuentaId, String(l.debe), String(l.haber)]), ...(acr ? { acreditable: acr.huellaConciliaciones } : {}) });
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_cierres (empresa_id, entidad_id, tipo, desde, hasta, siguiente_desde, asiento_cierre_id, resultado, huella, evidencia, creado_por) VALUES (?,?,'ANUAL',?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, rg.desde, rg.hasta, siguiente(rg.hasta), asientoId, deCentavos(p.resultado), huella, JSON.stringify({ lineasCierre: p.lineas.length, advertencias: p.advertencias, version: veces, ...(acr ?? {}), ...(integralAnual ? { integral: integralAnual, huellaExpediente: integralAnual.huellaExpediente } : {}) }), ambito.usuarioId]);
    const cierreId = Number(r.insertId);
    // Saldos de apertura DERIVADOS (después del asiento de cierre, que esta transacción ya ve): solo cuentas de balance.
    const filas = await cargarFilas(c, empresaId, ambito.entidadId, rg.desde, rg.hasta);
    let td = BigInt(0), th = BigInt(0), cuentas = 0;
    for (const x of filas.filter(x => x.grupo === "ACTIVO" || x.grupo === "PASIVO" || x.grupo === "PATRIMONIO")) {
      const neto = aCentavos(x.debeAnt) + aCentavos(x.debePer) - aCentavos(x.haberAnt) - aCentavos(x.haberPer); if (neto === BigInt(0)) continue;
      const debe = neto > BigInt(0) ? neto : BigInt(0), haber = neto < BigInt(0) ? -neto : BigInt(0); td += debe; th += haber; cuentas++;
      await c.execute("INSERT INTO cont_cierre_saldos (cierre_id, empresa_id, entidad_id, cuenta_id, debe, haber) VALUES (?,?,?,?,?,?)", [cierreId, empresaId, ambito.entidadId, x.cuentaId, deCentavos(debe), deCentavos(haber)]);
    }
    if (td !== th) throw new ErrorCierre("Los saldos de apertura no cuadran; el cierre se revierte.", "SALDOS_DESCUADRADOS");
    const bg = await generarEstadoTx(c, empresaId, usuario, ambito, "BALANCE_GENERAL", { desde: rg.desde, hasta: rg.hasta });
    const er = await generarEstadoTx(c, empresaId, usuario, ambito, "ESTADO_RESULTADOS", { desde: rg.desde, hasta: rg.hasta });
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "cierre_anual", detalle: `Entidad #${ambito.entidadId}; ${rg.desde}..${rg.hasta}; cierre #${cierreId}; asiento ${asientoId ?? "—"}; ${cuentas} saldos de apertura.` });
    return { id: cierreId, tipo: "ANUAL", ...rg, estado: "EJECUTADO", asientoCierreId: asientoId, resultado: deCentavos(p.resultado), huella, acreditable: acr ? 1 : 0, reutilizado: false, saldosApertura: cuentas, balanceGeneralId: bg.id, estadoResultadosId: er.id, advertencias: p.advertencias };
  });
}

/** Reapertura autorizada: contra-asiento del cierre (el período debe estar abierto: lo reabre Codex) y marca el cierre REVERTIDO. No se revierte si hay un cierre posterior vigente. */
export async function revertirCierre(empresaId: number, usuario: string, ambito: AmbitoContable, cierreId: number, motivo: unknown, politica?: PoliticaCierre) {
  const m = typeof motivo === "string" ? motivo.trim() : ""; if (m.length < 5 || m.length > 300) throw new ErrorCierre("El motivo de la reapertura es obligatorio (5 a 300 caracteres).", "MOTIVO_REQUERIDO", 400);
  if (!Number.isSafeInteger(cierreId) || cierreId < 1) throw new ErrorCierre("Cierre inválido.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await exigirLaboratorio(c);
    const [r] = await c.query<RowDataPacket[]>(`${FILA_SQL} WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, cierreId]);
    if (!r.length) throw new ErrorCierre("Cierre no encontrado.", "NO_ENCONTRADO", 404);
    const x = r[0] as unknown as Fila; if (x.estado !== "EJECUTADO") throw new ErrorCierre("El cierre ya fue revertido.", "CIERRE_YA_REVERTIDO");
    await politicaCierreTx(c, empresaId, ambito, "REAPERTURA_CONTABLE", huellaReaperturaContable(empresaId, ambito.entidadId, cierreId, m), politica);
    const [post] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cierres WHERE empresa_id=? AND entidad_id=? AND tipo=? AND activo=1 AND desde>? LIMIT 1", [empresaId, ambito.entidadId, x.tipo, x.hasta]);
    if (post.length) throw new ErrorCierre(`Hay un cierre posterior vigente (#${post[0].id}): revierte primero el más reciente.`, "CIERRE_POSTERIOR_VIGENTE");
    let reversoId: number | null = null;
    if (x.asientoCierreId) {
      const [det] = await c.query<RowDataPacket[]>("SELECT cuenta_id, CAST(debe AS CHAR) debe, CAST(haber AS CHAR) haber FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id", [empresaId, ambito.entidadId, x.asientoCierreId]);
      reversoId = await registrarAsientoTx(c, empresaId, usuario, { numero: `RV-CI-${cierreId}`, fecha: x.hasta, glosa: `REVERSO DEL CIERRE #${cierreId}: ${m}`, lineas: det.map(l => ({ cuentaId: Number(l.cuenta_id), debe: Number(l.haber), haber: Number(l.debe) })) }, ambito);
    }
    await c.execute("UPDATE cont_cierres SET estado='REVERTIDO', activo=NULL, asiento_reverso_id=?, revertido_por=?, revertido_en=NOW(), motivo_reverso=? WHERE empresa_id=? AND entidad_id=? AND id=? AND estado='EJECUTADO'", [reversoId, ambito.usuarioId, m, empresaId, ambito.entidadId, cierreId]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "cierre_revertido", detalle: `Entidad #${ambito.entidadId}; cierre #${cierreId}; reverso ${reversoId ?? "—"}; motivo: ${m}` });
    return { id: cierreId, estado: "REVERTIDO", asientoReversoId: reversoId };
  });
}
export type EstadoExpediente = "EXPEDIENTE_VALIDADO" | "PERIODO_PENDIENTE_DE_CIERRE" | "PERIODO_CERRADO" | "EXPEDIENTE_INVALIDADO" | "REAPERTURA_AUTORIZADA";
export type ResultadoExpediente = { estado: EstadoExpediente; huellaPersistida: string | null; huellaActual: string | null; alcance: "INTEGRAL" | "SOLO_CONCILIACIONES"; causas: string[] };
/**
 * CIERRE-10 P0-A/P0-B: estado del expediente acreditable de un cierre.
 *  - REVERTIDO → REAPERTURA_AUTORIZADA (la evidencia anterior queda como historial; un nuevo cierre acreditable la sustituye).
 *  - Períodos ya CERRADOS → PERIODO_CERRADO: la evidencia persistida al corte queda CONGELADA. Los movimientos legítimos posteriores (otros períodos, configuración, auxiliares actuales) no la invalidan;
 *    se informan en `causas` como cambios posteriores (el período cerrado es inmutable: el bloqueo del libro impide alterar su contenido).
 *  - Períodos abiertos: se RECALCULA la evidencia integral (movimientos, balanza, estados, configuración, conciliaciones) y se compara componente a componente:
 *    cualquier diferencia → EXPEDIENTE_INVALIDADO (con la lista de causas); igual → EXPEDIENTE_VALIDADO (el período efectivo sigue PENDIENTE de cierre).
 * Evidencia anterior a CIERRE-10 (sin `integral`) se compara solo por conciliaciones y se rotula `SOLO_CONCILIACIONES`. Solo lectura.
 */
export async function estadoExpedienteTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, cierre: { estado: string; desde: string; hasta: string; evidencia: unknown }): Promise<ResultadoExpediente> {
  const ev = (typeof cierre.evidencia === "string" ? JSON.parse(cierre.evidencia) : cierre.evidencia ?? {}) as { huellaConciliaciones?: string; huellaExpediente?: string; integral?: EvidenciaIntegral };
  const integral = ev.integral ?? null, alcance = integral ? "INTEGRAL" as const : "SOLO_CONCILIACIONES" as const;
  const persistida = ev.huellaExpediente ?? ev.huellaConciliaciones ?? null;
  if (cierre.estado === "REVERTIDO") return { estado: "REAPERTURA_AUTORIZADA", huellaPersistida: persistida, huellaActual: null, alcance, causas: [] };
  const [ps] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_periodos WHERE empresa_id=? AND entidad_id=? AND fecha_inicio>=? AND fecha_fin<=?", [empresaId, ambito.entidadId, cierre.desde, cierre.hasta]);
  const cerrado = ps.length > 0 && ps.every(x => String(x.estado) === "CERRADO");
  const { estadoConciliaciones } = await import("./cierre-acreditable-lab");
  const { conexionDeCierre } = await import("@/lib/contabilidad/migracion/importador");
  let causas: string[] = [], huellaActual: string | null = null;
  try {
    const rg = { desde: cierre.desde, hasta: cierre.hasta };
    const conc = await conexionDeCierre.run(c, () => estadoConciliaciones(empresaId, ambito, rg, c));
    if (integral) { const act = await evidenciaIntegralTx(c, empresaId, ambito, rg, conc); huellaActual = act.huellaExpediente; causas = causasDe(integral, act); }
    else { huellaActual = sha(conc); if (huellaActual !== persistida) causas = ["CONCILIACIONES"]; }
  } catch (x) { causas = [`RECALCULO_NO_POSIBLE:${(x as { codigo?: string; code?: string }).codigo ?? (x as { code?: string }).code ?? "ERROR"}`]; }
  if (!persistida) return { estado: cerrado ? "PERIODO_CERRADO" : "EXPEDIENTE_INVALIDADO", huellaPersistida: persistida, huellaActual, alcance, causas: ["SIN_HUELLA_PERSISTIDA", ...causas] };
  if (cerrado) return { estado: "PERIODO_CERRADO", huellaPersistida: persistida, huellaActual, alcance, causas };   // evidencia al corte congelada; `causas` = cambios posteriores informativos
  return { estado: causas.length ? "EXPEDIENTE_INVALIDADO" : "EXPEDIENTE_VALIDADO", huellaPersistida: persistida, huellaActual, alcance, causas };
}
/**
 * Llamado por el escritor de períodos (`operarPeriodo`, acción cerrar) BAJO sus locks: si un expediente acreditable vigente cubre el período, debe seguir válido; una evidencia anterior no cierra un período cuyos saldos cambiaron.
 * Fallo cerrado: en una instalación de laboratorio una tabla/columna obligatoria ausente BLOQUEA (no equivale a «sin expedientes»); solo el perfil restringido explícito o una instalación sin laboratorio la toleran.
 * Si el expediente es válido, deja constancia INMUTABLE (auditoría) de la huella con la que se cerró el período y DEVUELVE los expedientes vinculados: el escritor de períodos los persiste en la evidencia de la revisión efectiva del cierre (CIERRE-11).
 */
export async function exigirExpedienteVigenteTx(c: PoolConnection, empresaId: number, entidadId: number, usuarioId: number, fechaInicio: string, fechaFin: string): Promise<{ cierreId: number; huellaExpediente: string | null; alcance: string }[]> {
  let cs: RowDataPacket[] = [];
  const vinculados: { cierreId: number; huellaExpediente: string | null; alcance: string }[] = [];
  try { [cs] = await c.query<RowDataPacket[]>("SELECT id, estado, DATE_FORMAT(desde,'%Y-%m-%d') desde, DATE_FORMAT(hasta,'%Y-%m-%d') hasta, evidencia FROM cont_cierres WHERE empresa_id=? AND entidad_id=? AND activo=1 AND estado='EJECUTADO' AND desde<=? AND hasta>=? AND COALESCE(JSON_VALUE(evidencia,'$.acreditable'),'NO')='SI' ORDER BY id", [empresaId, entidadId, fechaInicio, fechaFin]); }
  catch (x) {
    const k = (x as { code?: string }).code;
    if (k !== "ER_NO_SUCH_TABLE" && k !== "ER_BAD_FIELD_ERROR") throw x;
    if (!perfilRestringidoSinPoliticas() && (k === "ER_BAD_FIELD_ERROR" || await esLaboratorioTx(c))) throw new ErrorCierre("La instalación no tiene el esquema obligatorio de cierres acreditables (cont_cierres): el período no se cierra sin poder verificar su expediente.", "ESQUEMA_ACREDITACION_INCOMPLETO", 409, { objeto: "cont_cierres", errno: k });
  }
  for (const x of cs) {
    const r = await estadoExpedienteTx(c, empresaId, { entidadId, usuarioId, admin: false }, { estado: String(x.estado), desde: String(x.desde), hasta: String(x.hasta), evidencia: x.evidencia });
    if (r.estado === "EXPEDIENTE_INVALIDADO") throw new ErrorCierre("El expediente acreditable del cierre quedó invalidado por operaciones posteriores a su generación: genera un nuevo cierre acreditable antes de cerrar el período.", "EXPEDIENTE_INVALIDADO", 409, { cierreId: Number(x.id), huellaPersistida: r.huellaPersistida, huellaActual: r.huellaActual, causas: r.causas, alcance: r.alcance });
    await registrarAuditoriaTx(c, { empresaId, usuario: `u${usuarioId}`, modulo: "contabilidad", accion: "periodo_cierre_con_expediente", detalle: `Entidad #${entidadId}; período ${fechaInicio}..${fechaFin}; expediente del cierre #${x.id} (${x.desde}..${x.hasta}); huella ${r.huellaPersistida}; alcance ${r.alcance}.` });
    vinculados.push({ cierreId: Number(x.id), huellaExpediente: r.huellaPersistida, alcance: r.alcance });
  }
  return vinculados;
}

export async function listarCierres(empresaId: number, entidadId: number) {
  return lectura(async c => { const [r] = await c.query<RowDataPacket[]>(`${FILA_SQL} WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200`, [empresaId, entidadId]); return r; });
}
/**
 * CIERRE-09 P0-B / CIERRE-11 A: expedientes acreditables con su estado recalculado y su ACREDITACIÓN verificada. Lectura con B1 de consulta, sin escribir.
 * `acreditacion`:
 *  - ACREDITADO: expediente íntegro (huellas persistidas coherentes) + TODOS los períodos del rango CERRADOS + cada período cerrado con una revisión efectiva (`cont_periodos_cierres`) cuya evidencia vincula este expediente y esta huella.
 *    Un período CERRADO por sí solo NO acredita: sin vínculo queda CERRADO_SIN_VINCULO (cierre ordinario del período).
 *  - PENDIENTE_CIERRE_EFECTIVO: expediente válido; los períodos siguen abiertos. INVALIDADO: cambió algo respecto de la evidencia. REAPERTURA_AUTORIZADA: cierre contable revertido (la evidencia queda como historial).
 *  - EVIDENCIA_INCONSISTENTE: las huellas persistidas no se corresponden entre sí.
 */
export type ExpedienteAcreditable = { cierreId: number; tipo: string; desde: string; hasta: string; estadoCierre: string; estadoExpediente: EstadoExpediente; acreditacion: string; huellaPersistida: string | null; huellaActual: string | null; alcance: string; causas: string[];
  evidenciaIntegra: boolean; huellas: { expediente: string | null; conciliaciones: string | null; autorizaciones: string | null; componentes: Record<string, string> };
  conciliaciones: { area: string; estado: string; detalle: string }[]; autorizaciones: { actorId: number | null; autorizacionId: unknown; autorizacionesAdicionales: unknown } | null;
  periodos: { id: number; codigo: string; estado: string; revisionCierre: number; vinculado: boolean }[];
  reapertura: { revertidoPor: number | null; revertidoEn: string | null; motivo: string | null; asientoReversoId: number | null } | null };
function evidenciaIntegraDe(ev: { huellaConciliaciones?: string; huellaExpediente?: string; conciliaciones?: unknown; integral?: EvidenciaIntegral }, empresaId: number, entidadId: number, rg: { desde: string; hasta: string }): boolean {
  if (ev.conciliaciones !== undefined && ev.huellaConciliaciones && sha(ev.conciliaciones) !== ev.huellaConciliaciones) return false;
  const i = ev.integral; if (!i) return true;
  if (i.conciliaciones.huella !== ev.huellaConciliaciones) return false;
  return sha({ empresaId, entidadId, ...rg, m: i.movimientos.huella, b: i.balanza.huella, e: i.estados.huella, k: i.configuracion.huella, c: i.conciliaciones.huella }) === i.huellaExpediente && i.huellaExpediente === ev.huellaExpediente;
}
export async function listarExpedientesAcreditables(empresaId: number, ambito: AmbitoContable): Promise<ExpedienteAcreditable[]> {
  const { lector } = await import("@/lib/contabilidad/migracion/importador");
  return lector(empresaId, ambito, async c => {
    const [cs] = await c.query<RowDataPacket[]>("SELECT id, tipo, estado, DATE_FORMAT(desde,'%Y-%m-%d') desde, DATE_FORMAT(hasta,'%Y-%m-%d') hasta, evidencia, revertido_por, DATE_FORMAT(revertido_en,'%Y-%m-%d %H:%i:%s') revertido_en, motivo_reverso, asiento_reverso_id FROM cont_cierres WHERE empresa_id=? AND entidad_id=? AND COALESCE(JSON_VALUE(evidencia,'$.acreditable'),'NO')='SI' ORDER BY id DESC LIMIT 50", [empresaId, ambito.entidadId]);
    const out: ExpedienteAcreditable[] = [];
    for (const x of cs) {
      const ev = (typeof x.evidencia === "string" ? JSON.parse(x.evidencia) : x.evidencia ?? {}) as { huellaConciliaciones?: string; huellaExpediente?: string; huellaAutorizaciones?: string; conciliaciones?: { area: string; estado: string; detalle: string }[]; autorizaciones?: ExpedienteAcreditable["autorizaciones"]; integral?: EvidenciaIntegral };
      const rg = { desde: String(x.desde), hasta: String(x.hasta) };
      const r = await estadoExpedienteTx(c, empresaId, ambito, { estado: String(x.estado), desde: rg.desde, hasta: rg.hasta, evidencia: x.evidencia });
      const [ps] = await c.query<RowDataPacket[]>("SELECT id, codigo, estado, revision_cierre FROM cont_periodos WHERE empresa_id=? AND entidad_id=? AND fecha_inicio>=? AND fecha_fin<=? ORDER BY fecha_inicio", [empresaId, ambito.entidadId, rg.desde, rg.hasta]);
      const periodos: ExpedienteAcreditable["periodos"] = [];
      for (const p of ps) {
        let vinculado = false;
        if (String(p.estado) === "CERRADO") {
          try {
            const [pc] = await c.query<RowDataPacket[]>("SELECT evidencia FROM cont_periodos_cierres WHERE empresa_id=? AND entidad_id=? AND periodo_id=? AND revision=?", [empresaId, ambito.entidadId, Number(p.id), Number(p.revision_cierre)]);
            const pe = pc[0] ? (typeof pc[0].evidencia === "string" ? JSON.parse(pc[0].evidencia) : pc[0].evidencia) as { expedientesAcreditables?: { cierreId: number; huellaExpediente: string | null }[] } : null;
            vinculado = !!pe?.expedientesAcreditables?.some(e => e.cierreId === Number(x.id) && e.huellaExpediente === r.huellaPersistida);
          } catch (e) { const k = (e as { code?: string }).code; if (k !== "ER_NO_SUCH_TABLE" && k !== "ER_BAD_FIELD_ERROR") throw e; }
        }
        periodos.push({ id: Number(p.id), codigo: String(p.codigo), estado: String(p.estado), revisionCierre: Number(p.revision_cierre), vinculado });
      }
      const integra = evidenciaIntegraDe(ev, empresaId, ambito.entidadId, rg);
      const todosCerrados = periodos.length > 0 && periodos.every(p => p.estado === "CERRADO");
      const acreditacion = r.estado === "REAPERTURA_AUTORIZADA" ? "REAPERTURA_AUTORIZADA" : !integra ? "EVIDENCIA_INCONSISTENTE" : r.estado === "EXPEDIENTE_INVALIDADO" ? "INVALIDADO"
        : todosCerrados ? (periodos.every(p => p.vinculado) ? "ACREDITADO" : "CERRADO_SIN_VINCULO") : "PENDIENTE_CIERRE_EFECTIVO";
      const comp = (ev.integral ? { movimientos: ev.integral.movimientos.huella, balanza: ev.integral.balanza.huella, estados: ev.integral.estados.huella, configuracion: ev.integral.configuracion.huella, conciliaciones: ev.integral.conciliaciones.huella } : {}) as Record<string, string>;
      out.push({ cierreId: Number(x.id), tipo: String(x.tipo), desde: rg.desde, hasta: rg.hasta, estadoCierre: String(x.estado), estadoExpediente: r.estado, acreditacion, huellaPersistida: r.huellaPersistida, huellaActual: r.huellaActual, alcance: r.alcance, causas: r.causas, evidenciaIntegra: integra,
        huellas: { expediente: ev.huellaExpediente ?? null, conciliaciones: ev.huellaConciliaciones ?? null, autorizaciones: ev.huellaAutorizaciones ?? null, componentes: comp },
        conciliaciones: (ev.conciliaciones ?? []).map(k => ({ area: String(k.area), estado: String(k.estado), detalle: String(k.detalle) })), autorizaciones: ev.autorizaciones ?? null, periodos,
        reapertura: String(x.estado) === "REVERTIDO" ? { revertidoPor: x.revertido_por == null ? null : Number(x.revertido_por), revertidoEn: x.revertido_en == null ? null : String(x.revertido_en), motivo: x.motivo_reverso == null ? null : String(x.motivo_reverso), asientoReversoId: x.asiento_reverso_id == null ? null : Number(x.asiento_reverso_id) } : null });
    }
    return out;
  });
}
/** CIERRE-11 A: consulta de las seis conciliaciones del rango (lectura, misma lógica que usa el cierre acreditable; no escribe). */
export async function conciliacionesDeRango(empresaId: number, ambito: AmbitoContable, d: { desde: unknown; hasta: unknown }) {
  const rg = rangoDe(d);
  const { lector, conexionDeCierre } = await import("@/lib/contabilidad/migracion/importador");
  const { estadoConciliaciones, BLOQUEAN } = await import("./cierre-acreditable-lab");
  const conc = await lector(empresaId, ambito, c => conexionDeCierre.run(c, () => estadoConciliaciones(empresaId, ambito, rg, c)));
  return { ...rg, conciliaciones: conc.map(k => ({ area: k.area, estado: k.estado, detalle: k.detalle, bloquea: (BLOQUEAN as readonly string[]).includes(k.estado) })), huella: sha(conc), bloqueantes: conc.filter(k => (BLOQUEAN as readonly string[]).includes(k.estado)).length };
}
/**
 * CIERRE-11 A: autorizaciones requeridas para cerrar / reabrir (solo lectura): políticas VIGENTES por tipo de operación (CIERRE_CONTABLE / REAPERTURA_CONTABLE).
 * Una política solo AÑADE autorizaciones sobre la regla base (segunda persona independiente con B1 de aprobación, ligada al contenido); sin política vigente no añade requisitos.
 */
export async function requisitosCierre(empresaId: number, ambito: AmbitoContable) {
  const { listarPoliticasLab } = await import("./politicas-autorizacion-lab");
  const r = await listarPoliticasLab(empresaId, ambito) as { politicas: { id: number; operacion: string; estado: string; requeridas: number; autorizadoresDisponibles: number; diagnostico: string }[]; aprobadoresB1: number };
  const de = (op: string) => r.politicas.filter(p => p.operacion === op && p.estado === "VIGENTE").map(p => ({ politicaId: p.id, requeridas: p.requeridas, autorizadoresDisponibles: p.autorizadoresDisponibles, diagnostico: p.diagnostico }));
  return { cierre: { operacion: "CIERRE_CONTABLE", politicas: de("CIERRE_CONTABLE") }, reapertura: { operacion: "REAPERTURA_CONTABLE", politicas: de("REAPERTURA_CONTABLE") }, aprobadoresB1: r.aprobadoresB1,
    reglaBase: "La autorización la emite otra persona distinta de quien prepara, con autorización fiscal B1 de aprobación vigente, ligada al contenido exacto y de un solo uso." };
}
/** Saldos de apertura (derivados) de un ejercicio: los del cierre anual VIGENTE cuyo «siguiente_desde» es la fecha pedida. */
export async function saldosApertura(empresaId: number, entidadId: number, fecha: unknown) {
  const fd = f(fecha, "Fecha");
  return lectura(async c => {
    const [ci] = await c.query<RowDataPacket[]>(`${FILA_SQL} WHERE empresa_id=? AND entidad_id=? AND tipo='ANUAL' AND activo=1 AND siguiente_desde=?`, [empresaId, entidadId, fd]);
    if (!ci.length) return { fecha: fd, cierreId: null, saldos: [], totalDebe: "0.00", totalHaber: "0.00" };
    const [s] = await c.query<RowDataPacket[]>("SELECT s.cuenta_id cuentaId, cu.codigo, cu.nombre, CAST(s.debe AS CHAR) debe, CAST(s.haber AS CHAR) haber FROM cont_cierre_saldos s JOIN cont_cuentas cu ON cu.empresa_id=s.empresa_id AND cu.entidad_id=s.entidad_id AND cu.id=s.cuenta_id WHERE s.empresa_id=? AND s.entidad_id=? AND s.cierre_id=? ORDER BY cu.codigo", [empresaId, entidadId, ci[0].id]);
    const td = s.reduce((a, l) => a + aCentavos(String(l.debe)), BigInt(0)), th = s.reduce((a, l) => a + aCentavos(String(l.haber)), BigInt(0));
    return { fecha: fd, cierreId: Number(ci[0].id), saldos: s, totalDebe: deCentavos(td), totalHaber: deCentavos(th) };
  });
}
/** Verifica que los saldos de apertura persistidos coinciden con el libro acumulado a la fecha de cierre (detecta alteraciones o asientos fuera de orden). */
export async function verificarApertura(empresaId: number, entidadId: number, cierreId: number) {
  return lectura(async c => {
    const [ci] = await c.query<RowDataPacket[]>(`${FILA_SQL} WHERE empresa_id=? AND entidad_id=? AND id=? AND tipo='ANUAL'`, [empresaId, entidadId, cierreId]);
    if (!ci.length) throw new ErrorCierre("Cierre anual no encontrado.", "NO_ENCONTRADO", 404);
    const x = ci[0] as unknown as Fila;
    const [lib] = await c.query<RowDataPacket[]>(`SELECT d.cuenta_id, CAST(SUM(d.debe-d.haber) AS CHAR) neto FROM cont_asiento_detalle d JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id
      JOIN cont_estado_clasificacion k ON k.empresa_id=d.empresa_id AND k.entidad_id=d.entidad_id AND k.cuenta_id=d.cuenta_id AND k.grupo IN ('ACTIVO','PASIVO','PATRIMONIO')
      WHERE d.empresa_id=? AND d.entidad_id=? AND a.estado='Registrado' AND a.fecha<=? GROUP BY d.cuenta_id HAVING SUM(d.debe-d.haber)<>0`, [empresaId, entidadId, x.hasta]);
    const [sal] = await c.query<RowDataPacket[]>("SELECT cuenta_id, CAST(debe-haber AS CHAR) neto FROM cont_cierre_saldos WHERE empresa_id=? AND entidad_id=? AND cierre_id=?", [empresaId, entidadId, cierreId]);
    const a = new Map(lib.map(l => [Number(l.cuenta_id), aCentavos(String(l.neto))])), b = new Map(sal.map(l => [Number(l.cuenta_id), aCentavos(String(l.neto))]));
    const diferencias = [...new Set([...a.keys(), ...b.keys()])].filter(k => (a.get(k) ?? BigInt(0)) !== (b.get(k) ?? BigInt(0))).map(k => ({ cuentaId: k, libro: deCentavos(a.get(k) ?? BigInt(0)), apertura: deCentavos(b.get(k) ?? BigInt(0)) }));
    return { cierreId, estado: x.estado, coincide: diferencias.length === 0, cuentas: b.size, diferencias };
  });
}
