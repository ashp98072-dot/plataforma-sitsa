import { createHash, randomUUID } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type { Actor } from "./borradores";
import { obtenerEconomia } from "./economia";
import { aprobacionVerificada } from "./aprobacion";
import { resolverProveedorFiscal } from "./fiscal-tx";
import { FORMATOS, PRESETS, configEfectiva, validarConfig, type ConfigExportacion, type FormatoExportacion } from "./exportacion-config";
import { construirLibro, type DatosExport, type LineaExport, type ResumenExport } from "./exportacion-excel";
import { esDuplicado, lectura, transaccion, type PoolInfra } from "./infra-servicio";
import { PERFIL_EXPORTACION, sondearModelo, sondearPerfil } from "./modelo-requerido";
import { clienteAutorizado } from "./tarifas";

/**
 * REP-SEM-06 (F5) — exportación a Excel de un reporte semanal y configuración de columnas/formato por cliente.
 *
 * GARANTÍAS (cada una con prueba MariaDB y mutación):
 *  - Los importes exportados son los REGISTRADOS en las líneas (`monto_final`, `tarifa_unitaria`, `monto_calculado`): jamás se lee `rep_tarifas` para exportar ni se recalcula. Cambiar el catálogo
 *    después no altera el archivo; si la información quedó desfasada, el reporte sale marcado como PRELIMINAR.
 *  - Una línea suma al total solo si tiene importe y moneda determinada. Los pendientes y los de moneda no determinada salen como texto y se informan aparte.
 *  - El actor debe estar autorizado para la ENTIDAD del reporte y para TODAS las entidades del catálogo del cliente (`clienteAutorizado`), igual que la economía.
 *  - Cada exportación queda registrada (quién, audiencia, versión, totales, huellas) EN LA MISMA TRANSACCIÓN que comprueba que el reporte no cambió; si no se puede registrar, no se entrega el archivo.
 *  - Un reporte ANULADO no se exporta. Exportar no modifica datos de negocio.
 */
export type CodigoExp = "VALIDACION" | "NO_ENCONTRADO" | "CONFLICTO_VERSION" | "ESTADO_NO_EXPORTABLE" | "EXPORTACION_NO_DISPONIBLE" | "CONFLICTO_CONFIG";
export type FalloExp = { ok: false; codigo: CodigoExp; status: number; mensaje: string; versionActual?: number };
export type ResultadoExp<T> = ({ ok: true } & T) | FalloExp;
const STATUS: Record<CodigoExp, number> = { VALIDACION: 400, NO_ENCONTRADO: 404, CONFLICTO_VERSION: 409, ESTADO_NO_EXPORTABLE: 409, EXPORTACION_NO_DISPONIBLE: 503, CONFLICTO_CONFIG: 409 };
const fallo = (codigo: CodigoExp, mensaje: string, extra: Partial<FalloExp> = {}): FalloExp => ({ ok: false, codigo, status: STATUS[codigo], mensaje, ...extra });
const NO_DISP = (faltantes: string[] = []) => fallo("EXPORTACION_NO_DISPONIBLE", `La exportación de reportes no está instalada o está incompleta en esta base: no se puede operar.${faltantes.length ? ` Falta: ${faltantes.slice(0, 6).join("; ")}.` : ""}`);
const entero = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const sha = (o: unknown) => createHash("sha256").update(JSON.stringify(o)).digest("hex");
const motivoOk = (s: unknown): s is string => typeof s === "string" && s.trim().length >= 5 && s.length <= 300;
const NO_ENC_REP = () => fallo("NO_ENCONTRADO", "Reporte no encontrado.");
const NO_ENC_PLT = () => fallo("NO_ENCONTRADO", "Plantilla no encontrada.");

async function sondear(c: PoolConnection): Promise<FalloExp | null> {
  const m = await sondearModelo(c); if (!m.completo) return NO_DISP(m.faltantes);
  const e = await sondearPerfil(c, PERFIL_EXPORTACION); return e.completo ? null : NO_DISP(e.faltantes);
}
const nul = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

// --- exportación -------------------------------------------------------------------------------------------------------------------------

/** `alRegistrar`: gancho SOLO para pruebas (la capa HTTP nunca lo pasa): corre justo antes de reconfirmar la versión y registrar la traza, para simular un cambio concurrente. */
export type EntradaExportar = { audiencia: "CLIENTE" | "INTERNO"; alRegistrar?: () => Promise<void> };
export type ResultadoExportacion = { buffer: Buffer; nombreArchivo: string; resumen: ResumenExport; exportacion: { codigo: string; huellaArchivo: string; huellaDatos: string; bytes: number; versionReporte: number; audiencia: "CLIENTE" | "INTERNO"; formato: FormatoExportacion } };

const SQL_LINEAS = `SELECT l.id, l.orden, l.plan_codigo, DATE_FORMAT(l.fecha_servicio,'%Y-%m-%d') AS fecha, l.placa, l.piloto_nombre, l.auxiliar_nombre, l.ruta_codigo, l.origen, l.destino, l.puntos_origen, l.puntos_final,
    l.tamano_sugerido, l.tamano_codigo, l.km_origen, l.km_final, l.modo_calculo, l.tarifa_id, CAST(l.tarifa_unitaria AS CHAR) AS tarifa_unitaria, CAST(l.monto_calculado AS CHAR) AS monto_calculado,
    CAST(l.monto_final AS CHAR) AS monto_final, l.moneda, l.ajustada, e.estado_calculo, e.cortesia, e.moneda_confirmada
  FROM rep_reporte_lineas l LEFT JOIN rep_linea_economia e ON e.empresa_id = l.empresa_id AND e.linea_id = l.id
  WHERE l.empresa_id = ? AND l.reporte_id = ? AND l.vigente = 1 ORDER BY l.orden, l.id`;

/** Línea almacenada → línea de exportación. Pura sobre lo registrado: nada de catálogo, nada de recálculo. */
export function aLineaExport(x: RowDataPacket, desfase: string[]): LineaExport {
  const estado = x.estado_calculo === null || x.estado_calculo === undefined ? "SIN_CALCULAR" : String(x.estado_calculo);
  const monedaConfirmada = nul(x.moneda_confirmada);
  const monto = nul(x.monto_final);
  const sinMoneda = estado === "MONEDA_NO_DETERMINADA" && monedaConfirmada === null;
  const incluida = monto !== null && !sinMoneda && String(x.moneda) === "GTQ";
  return {
    orden: Number(x.orden), fecha: String(x.fecha), viaje: String(x.plan_codigo), placa: nul(x.placa), piloto: nul(x.piloto_nombre), auxiliar: nul(x.auxiliar_nombre),
    puntos: nul(x.puntos_final) ?? nul(x.puntos_origen) ?? nul(x.destino), ruta: nul(x.ruta_codigo), tamanoSugerido: nul(x.tamano_sugerido), tamanoUsado: nul(x.tamano_codigo),
    kmOrigen: x.km_origen === null ? null : Number(x.km_origen), kmFinal: x.km_final === null ? null : Number(x.km_final), precioUnitario: nul(x.tarifa_unitaria),
    montoCalculado: nul(x.monto_calculado), montoFinal: monto, modo: nul(x.modo_calculo), tarifaId: x.tarifa_id === null ? null : Number(x.tarifa_id), ajustada: Number(x.ajustada) === 1,
    cortesia: Number(x.cortesia) === 1, estadoCalculo: estado, monedaConfirmada, moneda: nul(x.moneda), desfase, incluida,
    motivoExclusion: incluida ? null : sinMoneda ? "MONEDA_NO_DETERMINADA" : monto === null ? "SIN_IMPORTE" : "MONEDA_NO_SOPORTADA",
  };
}

export async function exportarReporte(pool: PoolInfra, a: Actor, reporteId: number, e: EntradaExportar): Promise<ResultadoExp<{ resultado: ResultadoExportacion }>> {
  if (!entero(reporteId)) return NO_ENC_REP();
  if (e?.audiencia !== "CLIENTE" && e?.audiencia !== "INTERNO") return fallo("VALIDACION", "La audiencia debe ser CLIENTE o INTERNO.");
  if (a.entidadIds.length === 0) return NO_ENC_REP();
  // 1) Autorización de entidad/cliente y mapa de información desfasada (solo para marcar PRELIMINAR; sus importes NO se usan).
  const eco = await obtenerEconomia(pool, a, reporteId);
  if (!eco.ok) return eco.codigo === "NO_ENCONTRADO" ? NO_ENC_REP() : fallo("EXPORTACION_NO_DISPONIBLE", eco.mensaje);
  const verificada = await aprobacionVerificada(pool, a, a.fiscal ?? await resolverProveedorFiscal(), reporteId);   // REP-SEM-09: solo un APROBADO verificado deja de ser PRELIMINAR
  const desfases = new Map(eco.economia.lineas.map((l) => [l.lineaId, l.desfase.motivos as string[]]));
  // 2) Lectura de lo REGISTRADO (instantánea consistente).
  const lect = await lectura<ResultadoExp<{ datos: Omit<DatosExport, "codigo" | "generadoEn" | "huellaDatos">; config: ConfigExportacion; formato: FormatoExportacion }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c); if (nd) return nd;
    const [rep] = await c.query<RowDataPacket[]>(
      `SELECT r.cliente_tms_id, r.plantilla_id, r.entidad_id, r.estado, r.version_fila, r.numero, DATE_FORMAT(r.periodo_desde,'%Y-%m-%d') AS desde, DATE_FORMAT(r.periodo_hasta,'%Y-%m-%d') AS hasta,
              p.iva_tratamiento, p.columnas_json, p.formato_exportacion, cl.nombre AS cliente_nombre, cl.nit AS cliente_nit, cl.direccion AS cliente_dir, en.nombre AS entidad_nombre, em.nombre AS empresa_nombre
         FROM rep_reportes r JOIN rep_plantillas p ON p.empresa_id = r.empresa_id AND p.id = r.plantilla_id JOIN tms_clientes cl ON cl.empresa_id = r.empresa_id AND cl.id = r.cliente_tms_id
         LEFT JOIN cont_entidades en ON en.empresa_id = r.empresa_id AND en.id = r.entidad_id JOIN empresas em ON em.id = r.empresa_id WHERE r.empresa_id = ? AND r.id = ?`, [a.empresaId, reporteId]);
    if (rep.length === 0 || rep[0].entidad_id === null || !a.entidadIds.includes(Number(rep[0].entidad_id))) return NO_ENC_REP();
    if (String(rep[0].estado) === "ANULADO") return fallo("ESTADO_NO_EXPORTABLE", "Un reporte anulado no se exporta.");
    if (Number(rep[0].version_fila) !== eco.economia.version) return fallo("CONFLICTO_VERSION", "El reporte cambió mientras se preparaba la exportación; vuelve a intentarlo.", { versionActual: Number(rep[0].version_fila) });
    const [ln] = await c.query<RowDataPacket[]>(SQL_LINEAS, [a.empresaId, reporteId]);
    const cfg = configEfectiva(rep[0].columnas_json, nul(rep[0].formato_exportacion));
    const r = rep[0];
    return { ok: true as const, config: cfg.config, formato: cfg.formato, datos: {
      numero: nul(r.numero), estado: String(r.estado), periodoDesde: String(r.desde), periodoHasta: String(r.hasta), empresa: String(r.empresa_nombre), entidad: nul(r.entidad_nombre),
      cliente: { nombre: String(r.cliente_nombre), nit: nul(r.cliente_nit), direccion: nul(r.cliente_dir) }, ivaTratamiento: String(r.iva_tratamiento) as DatosExport["ivaTratamiento"],
      lineas: ln.map((x) => aLineaExport(x, desfases.get(Number(x.id)) ?? [])), audiencia: e.audiencia, formato: cfg.formato, versionReporte: Number(r.version_fila), aprobacionVerificada: verificada,
    } };
  });
  if (!lect.ok) return lect;
  // 3) Construcción (sin base de datos) y huellas.
  const codigo = randomUUID();
  const huellaDatos = sha({ ...lect.datos, config: lect.config });
  const datos: DatosExport = { ...lect.datos, codigo, generadoEn: new Date().toISOString(), huellaDatos };
  const libro = await construirLibro(datos, lect.config);
  const huellaArchivo = createHash("sha256").update(libro.buffer).digest("hex");
  // 4) Traza en la misma transacción que reconfirma la versión del reporte; sin traza no hay archivo (fail-closed).
  if (e.alRegistrar) await e.alRegistrar();
  const traza = await transaccion<FalloExp | { ok: true }>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c); if (nd) return nd;
    const [v] = await c.query<RowDataPacket[]>("SELECT version_fila, estado FROM rep_reportes WHERE empresa_id = ? AND id = ? LOCK IN SHARE MODE", [a.empresaId, reporteId]);
    if (v.length === 0) return NO_ENC_REP();
    if (String(v[0].estado) === "ANULADO") return fallo("ESTADO_NO_EXPORTABLE", "Un reporte anulado no se exporta.");
    if (Number(v[0].version_fila) !== lect.datos.versionReporte) return fallo("CONFLICTO_VERSION", "El reporte cambió mientras se preparaba la exportación; vuelve a intentarlo.", { versionActual: Number(v[0].version_fila) });
    try {
      await c.query<ResultSetHeader>(
        `INSERT INTO rep_exportaciones(empresa_id, codigo, reporte_id, audiencia, formato, estado_reporte, version_reporte, preliminar, lineas, incluidas, pendientes, total, huella_datos, huella_archivo, config_json, nombre_archivo, bytes, usuario_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [a.empresaId, codigo, reporteId, e.audiencia, lect.formato, lect.datos.estado, lect.datos.versionReporte, libro.resumen.preliminar ? 1 : 0, lect.datos.lineas.length, libro.resumen.incluidas, libro.resumen.pendientes + libro.resumen.sinMoneda,
          libro.resumen.total, huellaDatos, huellaArchivo, JSON.stringify(lect.config), libro.nombreArchivo, libro.buffer.length, a.usuarioId]);
    } catch (err) { if (esDuplicado(err)) return fallo("CONFLICTO_VERSION", "No se pudo registrar la exportación; vuelve a intentarlo."); throw err; }
    return { ok: true as const };
  });
  if (!traza.ok) return traza;
  return { ok: true, resultado: { buffer: libro.buffer, nombreArchivo: libro.nombreArchivo, resumen: libro.resumen, exportacion: { codigo, huellaArchivo, huellaDatos, bytes: libro.buffer.length, versionReporte: lect.datos.versionReporte, audiencia: e.audiencia, formato: lect.formato } } };
}

export type RegistroExportacion = { codigo: string; audiencia: string; formato: string; estadoReporte: string; versionReporte: number; preliminar: boolean; incluidas: number; pendientes: number; total: string; huellaArchivo: string; nombreArchivo: string; usuarioId: number; creadoEn: string };
export async function historialExportaciones(pool: PoolInfra, a: Actor, reporteId: number): Promise<ResultadoExp<{ entidadId: number; exportaciones: RegistroExportacion[] }>> {
  if (!entero(reporteId) || a.entidadIds.length === 0) return NO_ENC_REP();
  return lectura<ResultadoExp<{ entidadId: number; exportaciones: RegistroExportacion[] }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c); if (nd) return nd;
    const [rep] = await c.query<RowDataPacket[]>("SELECT cliente_tms_id, entidad_id FROM rep_reportes WHERE empresa_id = ? AND id = ?", [a.empresaId, reporteId]);
    if (rep.length === 0 || rep[0].entidad_id === null || !a.entidadIds.includes(Number(rep[0].entidad_id)) || !(await clienteAutorizado(c, a, Number(rep[0].cliente_tms_id)))) return NO_ENC_REP();
    const [r] = await c.query<RowDataPacket[]>(`SELECT codigo, audiencia, formato, estado_reporte, version_reporte, preliminar, incluidas, pendientes, CAST(total AS CHAR) AS total, huella_archivo, nombre_archivo, usuario_id,
        DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') AS creado FROM rep_exportaciones WHERE empresa_id = ? AND reporte_id = ? ORDER BY id DESC LIMIT 100`, [a.empresaId, reporteId]);
    return { ok: true as const, entidadId: Number(rep[0].entidad_id), exportaciones: r.map((x) => ({ codigo: String(x.codigo), audiencia: String(x.audiencia), formato: String(x.formato), estadoReporte: String(x.estado_reporte), versionReporte: Number(x.version_reporte), preliminar: Number(x.preliminar) === 1,
      incluidas: Number(x.incluidas), pendientes: Number(x.pendientes), total: String(x.total), huellaArchivo: String(x.huella_archivo), nombreArchivo: String(x.nombre_archivo), usuarioId: Number(x.usuario_id), creadoEn: String(x.creado) })) };
  });
}

// --- configuración por plantilla ---------------------------------------------------------------------------------------------------------

export type PlantillaExportacion = { id: number; codigo: string; version: number; nombre: string; estado: string; ivaTratamiento: string; formato: FormatoExportacion; origen: "GUARDADA" | "PRESET"; config: ConfigExportacion; huella: string };
const huellaConfig = (columnasJson: unknown, formato: string | null) => sha({ c: typeof columnasJson === "string" ? columnasJson : columnasJson ?? null, f: formato });
const dePlantilla = (x: RowDataPacket): PlantillaExportacion => {
  const cfg = configEfectiva(x.columnas_json, nul(x.formato_exportacion));
  return { id: Number(x.id), codigo: String(x.codigo), version: Number(x.version), nombre: String(x.nombre), estado: String(x.estado), ivaTratamiento: String(x.iva_tratamiento), formato: cfg.formato, origen: cfg.origen, config: cfg.config, huella: huellaConfig(x.columnas_json, nul(x.formato_exportacion)) };
};

export async function listarPlantillasCliente(pool: PoolInfra, a: Actor, clienteId: number): Promise<ResultadoExp<{ plantillas: PlantillaExportacion[] }>> {
  if (!entero(clienteId) || a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Cliente no encontrado.");
  return lectura<ResultadoExp<{ plantillas: PlantillaExportacion[] }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c); if (nd) return nd;
    if (!(await clienteAutorizado(c, a, clienteId))) return fallo("NO_ENCONTRADO", "Cliente no encontrado.");
    const [r] = await c.query<RowDataPacket[]>("SELECT id, codigo, version, nombre, estado, iva_tratamiento, columnas_json, formato_exportacion FROM rep_plantillas WHERE empresa_id = ? AND cliente_tms_id = ? AND estado IN ('BORRADOR','VIGENTE') ORDER BY codigo, version DESC", [a.empresaId, clienteId]);
    return { ok: true as const, plantillas: r.map(dePlantilla) };
  });
}

export type EntradaConfigurar = { formato: string; config?: unknown; motivo: string; huellaEsperada: string };
export async function configurarPlantilla(pool: PoolInfra, a: Actor, plantillaId: number, e: EntradaConfigurar): Promise<ResultadoExp<{ plantilla: PlantillaExportacion }>> {
  if (!entero(plantillaId) || a.entidadIds.length === 0) return NO_ENC_PLT();
  if (!(FORMATOS as readonly string[]).includes(e?.formato)) return fallo("VALIDACION", `Formato inválido (${FORMATOS.join(", ")}).`);
  if (!motivoOk(e.motivo)) return fallo("VALIDACION", "El motivo es obligatorio (5 a 300 caracteres).");
  if (typeof e.huellaEsperada !== "string" || !/^[0-9a-f]{64}$/.test(e.huellaEsperada)) return fallo("VALIDACION", "Falta la huella de la configuración que se está modificando.");
  // Sin config explícita se adopta el preset del formato elegido (nunca se guarda nada sin validar).
  const v = validarConfig(e.config === undefined ? PRESETS[e.formato as FormatoExportacion] : e.config);
  if (!v.ok) return fallo("VALIDACION", `Configuración inválida: ${v.errores.slice(0, 5).join("; ")}.`);
  return transaccion<ResultadoExp<{ plantilla: PlantillaExportacion }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c); if (nd) return nd;
    const [p] = await c.query<RowDataPacket[]>("SELECT id, cliente_tms_id, codigo, version, nombre, estado, iva_tratamiento, columnas_json, formato_exportacion FROM rep_plantillas WHERE empresa_id = ? AND id = ? FOR UPDATE", [a.empresaId, plantillaId]);
    if (p.length === 0 || !["BORRADOR", "VIGENTE"].includes(String(p[0].estado)) || !(await clienteAutorizado(c, a, Number(p[0].cliente_tms_id)))) return NO_ENC_PLT();
    const actual = dePlantilla(p[0]);
    if (actual.huella !== e.huellaEsperada) return fallo("CONFLICTO_CONFIG", "La configuración cambió desde que la abriste; recarga e inténtalo de nuevo.");
    const nuevoJson = JSON.stringify(v.config);
    await c.query(`INSERT INTO rep_plantilla_exportacion_historial(empresa_id, plantilla_id, formato_anterior, formato_nuevo, config_anterior_json, config_nueva_json, motivo, usuario_id) VALUES (?,?,?,?,?,?,?,?)`,
      [a.empresaId, plantillaId, nul(p[0].formato_exportacion), e.formato, p[0].columnas_json === null ? null : typeof p[0].columnas_json === "string" ? p[0].columnas_json : JSON.stringify(p[0].columnas_json), nuevoJson, e.motivo.trim(), a.usuarioId]);
    await c.query("UPDATE rep_plantillas SET columnas_json = ?, formato_exportacion = ? WHERE empresa_id = ? AND id = ?", [nuevoJson, e.formato, a.empresaId, plantillaId]);
    const [n] = await c.query<RowDataPacket[]>("SELECT id, codigo, version, nombre, estado, iva_tratamiento, columnas_json, formato_exportacion FROM rep_plantillas WHERE empresa_id = ? AND id = ?", [a.empresaId, plantillaId]);
    return { ok: true as const, plantilla: dePlantilla(n[0]) };
  });
}
