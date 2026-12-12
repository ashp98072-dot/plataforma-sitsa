import { AsyncLocalStorage } from "node:async_hooks";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

/**
 * REP-SEM-05 — esquema INDISPENSABLE para guardar borradores (F3). Una instalación parcial (tabla o columna ausente, índice único faltante, columna generada
 * sustituida por una común) NO es un estado a medias que «casi sirve»: sin `UNIQUE(plan_vigente_id)` el mismo viaje podría quedar en dos reportes y sin
 * `UNIQUE(empresa_id, clave_envio)` la idempotencia no existiría. Por eso la comprobación cubre columnas Y garantías de unicidad, y cualquier faltante ⇒
 * BORRADORES_NO_DISPONIBLES (nunca un error 500, nunca «se asume que está bien»).
 *
 * Mantener sincronizado con `docs/reportes-semanales/borrador-sql/REP-SEM-03-001-modelo-reportes-semanales.sql` (la prueba de instalaciones parciales
 * quita CADA elemento de esta lista y exige la respuesta controlada).
 */
export const COLUMNAS_REQUERIDAS: Readonly<Record<string, readonly string[]>> = {
  rep_reportes: ["id", "empresa_id", "cliente_tms_id", "plantilla_id", "entidad_id", "periodo_desde", "periodo_hasta", "estado", "numero", "version_fila", "clave_envio", "huella_creacion", "creado_por", "creado_en", "actualizado_en"],
  rep_reporte_lineas: ["id", "empresa_id", "reporte_id", "cliente_tms_id", "plantilla_id", "plan_id", "orden", "vigente", "plan_vigente_id", "retirada_motivo", "retirada_por", "retirada_en",
    "plan_codigo", "fecha_servicio", "estado_viaje", "placa", "piloto_nombre", "auxiliar_nombre", "ruta_codigo", "origen", "destino", "puntos_origen", "km_origen", "sincronizada_en", "monto_final", "version_fila", "creado_por"],
  rep_secuencias: ["empresa_id", "clave", "ultimo"],
  rep_reporte_historial: ["id", "empresa_id", "reporte_id", "accion", "clave", "huella", "version_resultante", "motivo", "detalle_json", "usuario_id", "creado_en"],
  rep_plantillas: ["id", "empresa_id", "cliente_tms_id", "codigo", "version", "nombre", "estado"],
  rep_plantilla_entidades: ["empresa_id", "plantilla_id", "entidad_id"],
  cont_entidades: ["id", "empresa_id", "nombre"],
  tms_clientes: ["id", "empresa_id", "nombre"],
};

/** Índices ÚNICOS exigidos: columnas en orden. */
export const UNICOS_REQUERIDOS: readonly { tabla: string; columnas: string; para: string }[] = [
  { tabla: "rep_reporte_lineas", columnas: "plan_vigente_id", para: "un viaje vigente en un solo reporte" },
  { tabla: "rep_reportes", columnas: "empresa_id,clave_envio", para: "idempotencia de la creación" },
  { tabla: "rep_reportes", columnas: "empresa_id,numero", para: "numeración única por empresa" },
  { tabla: "rep_secuencias", columnas: "empresa_id,clave", para: "contador de numeración" },
  { tabla: "rep_reporte_historial", columnas: "empresa_id,reporte_id,clave", para: "idempotencia de las modificaciones" },
];

export type ResultadoModelo = { completo: boolean; faltantes: string[] };

/** Compara lo encontrado en information_schema con lo exigido. Pura: se prueba sin base. */
/**
 * Expresión EXACTA que sostiene la garantía «un viaje, un único reporte vigente»: `plan_id` solo mientras la línea está vigente y NULL si no
 * (los NULL no colisionan en el UNIQUE). Cualquier otra expresión (p. ej. `plan_id` siempre, o `vigente = 0`) rompe la garantía o impide retirar y reincorporar.
 * Se compara normalizada porque MariaDB reescribe la expresión (comillas invertidas, paréntesis, mayúsculas) según la versión.
 */
export const EXPRESION_PLAN_VIGENTE = "case when vigente = 1 then plan_id else null end";
export function normalizarExpresion(e: string): string {
  return e.toLowerCase().replace(/[`()\s]+/g, "");
}
export const EXPRESION_PLAN_VIGENTE_NORMALIZADA = normalizarExpresion(EXPRESION_PLAN_VIGENTE);

export function evaluarModelo(columnas: { tabla: string; columna: string; generada?: boolean; expresion?: string | null }[], unicos: { tabla: string; indice: string; columnas: string }[]): ResultadoModelo {
  const faltantes: string[] = [];
  const cols = new Set(columnas.map((c) => `${c.tabla.toLowerCase()}.${c.columna.toLowerCase()}`));
  for (const [tabla, lista] of Object.entries(COLUMNAS_REQUERIDAS)) for (const c of lista) if (!cols.has(`${tabla}.${c}`)) faltantes.push(`${tabla}.${c}`);
  const gen = columnas.find((c) => c.tabla.toLowerCase() === "rep_reporte_lineas" && c.columna.toLowerCase() === "plan_vigente_id");
  if (gen && !gen.generada) faltantes.push("rep_reporte_lineas.plan_vigente_id (debe ser columna generada)");
  else if (gen && normalizarExpresion(gen.expresion ?? "") !== EXPRESION_PLAN_VIGENTE_NORMALIZADA) faltantes.push(`rep_reporte_lineas.plan_vigente_id (expresión distinta de «${EXPRESION_PLAN_VIGENTE}»)`);
  for (const u of UNICOS_REQUERIDOS) if (!unicos.some((x) => x.tabla.toLowerCase() === u.tabla && x.columnas.toLowerCase() === u.columnas)) faltantes.push(`UNIQUE ${u.tabla}(${u.columnas})`);
  return { completo: faltantes.length === 0, faltantes };
}

/** Lee el esquema de la base ACTUAL (solo SELECT sobre information_schema). */
export async function sondearModelo(conn: Pick<PoolConnection, "query">): Promise<ResultadoModelo> {
  const tablas = Object.keys(COLUMNAS_REQUERIDAS);
  const marcas = tablas.map(() => "?").join(",");
  const [cols] = await conn.query<RowDataPacket[]>(
    `SELECT table_name AS t, column_name AS c, (generation_expression IS NOT NULL AND generation_expression <> '') AS g, generation_expression AS x FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name IN (${marcas})`, tablas);
  const [idx] = await conn.query<RowDataPacket[]>(
    `SELECT table_name AS t, index_name AS i, GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS cs FROM information_schema.statistics
      WHERE table_schema = DATABASE() AND non_unique = 0 AND table_name IN (${marcas}) GROUP BY table_name, index_name`, tablas);
  return evaluarModelo(
    cols.map((r) => ({ tabla: String(r.t), columna: String(r.c), generada: Number(r.g) === 1, expresion: r.x == null ? null : String(r.x) })),
    idx.map((r) => ({ tabla: String(r.t), indice: String(r.i), columnas: String(r.cs) })),
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// REP-SEM-06 (F4b) — esquema indispensable del CATÁLOGO DE TARIFAS y de la ADOPCIÓN desde Programación. Mismo criterio que F3: cualquier faltante ⇒ TARIFAS_NO_DISPONIBLES.
// ---------------------------------------------------------------------------------------------------------------------------------------------
type UnicoPorConjunto = { tabla: string; columnas: readonly string[]; para: string };
export type PerfilModelo = { columnas: Readonly<Record<string, readonly string[]>>; unicos: readonly UnicoPorConjunto[] };

const COLS_TARIFAS: Record<string, readonly string[]> = {
  rep_tarifas: ["id", "empresa_id", "cliente_tms_id", "ruta_id", "tamano_codigo", "modo", "monto", "moneda", "vigente_desde", "vigente_hasta_excl", "motivo", "creado_por", "creado_en"],
  rep_tarifa_operaciones: ["id", "empresa_id", "clave", "tipo", "huella", "resultado_json", "usuario_id", "creado_en"],
  rep_tarifa_historial: ["id", "empresa_id", "tarifa_id", "accion", "operacion_clave", "detalle_json", "motivo", "usuario_id", "autorizado_por", "creado_en"],
  rep_plantillas: ["id", "empresa_id", "cliente_tms_id", "estado"],
  rep_plantilla_entidades: ["empresa_id", "plantilla_id", "entidad_id"],
  rep_reporte_lineas: ["id", "empresa_id", "tarifa_id", "fecha_servicio"],
  tms_clientes: ["id", "empresa_id"],
  tms_cliente_rutas: ["id", "empresa_id", "cliente_id", "codigo"],
};
const UNICOS_TARIFAS: readonly UnicoPorConjunto[] = [
  // El índice de rep_tarifas incluye las columnas de la vigencia; que además sea «WITHOUT OVERLAPS» se comprueba con SHOW CREATE TABLE (information_schema no lo distingue).
  { tabla: "rep_tarifas", columnas: ["empresa_id", "cliente_tms_id", "ruta_id", "tamano_codigo", "modo", "moneda", "vigente_desde", "vigente_hasta_excl"], para: "sin traslape de vigencias del mismo alcance" },
  { tabla: "rep_tarifa_operaciones", columnas: ["empresa_id", "clave"], para: "idempotencia de las operaciones del catálogo" },
];
export const PERFIL_TARIFAS: PerfilModelo = { columnas: COLS_TARIFAS, unicos: UNICOS_TARIFAS };

export const PERFIL_ADOPCION: PerfilModelo = {
  columnas: {
    ...COLS_TARIFAS,
    rep_tarifa_adopciones: ["id", "empresa_id", "tarifa_id", "operacion_clave", "origen_tabla", "origen_id", "origen_ruta_id", "origen_monto", "origen_moneda", "origen_vigente_desde", "origen_vigente_hasta", "tamano_asignado", "motivo", "usuario_id", "autorizado_por", "creado_en"],
    tms_ruta_tarifas: ["id", "empresa_id", "ruta_id", "nombre", "monto", "moneda", "vigente_desde", "vigente_hasta", "activa", "actualizado_en"],
  },
  unicos: [
    ...UNICOS_TARIFAS,
    { tabla: "rep_tarifa_adopciones", columnas: ["empresa_id", "origen_tabla", "origen_id"], para: "una fila de Programación se adopta una sola vez" },
    { tabla: "rep_tarifa_adopciones", columnas: ["empresa_id", "tarifa_id"], para: "una tarifa nace de una sola adopción" },
  ],
};

const sinAdornos = (t: string) => t.toLowerCase().replace(/[`()\s]+/g, "");
const ID = "`?([A-Za-z0-9_]+)`?";
/**
 * Pura: el DDL de rep_tarifas debe declarar EXACTAMENTE (a) `PERIOD FOR vigencia (vigente_desde, vigente_hasta_excl)`, (b) un UNIQUE cuyo último componente sea `vigencia WITHOUT OVERLAPS` y
 * cuyas columnas previas sean empresa/cliente/ruta/tamaño/modo/moneda (como conjunto), y (c) los CHECK de monto > 0 y fin > inicio. Un PERIOD sobre otras columnas, otro nombre, un
 * WITHOUT OVERLAPS en un índice de otro alcance o un CHECK distinto (>=, invertido) NO cumplen.
 */
export function evaluarDdlTarifas(ddl: string | null): string[] {
  if (!ddl) return ["rep_tarifas: no se pudo leer su definición (SHOW CREATE TABLE)"];
  const f: string[] = [];
  const periodo = ddl.match(new RegExp(`PERIOD\\s+FOR\\s+${ID}\\s*\\(\\s*${ID}\\s*,\\s*${ID}\\s*\\)`, "i"));
  if (!periodo || periodo[1].toLowerCase() !== "vigencia" || periodo[2].toLowerCase() !== "vigente_desde" || periodo[3].toLowerCase() !== "vigente_hasta_excl") f.push("rep_tarifas: debe tener PERIOD FOR vigencia (vigente_desde, vigente_hasta_excl)");
  const esperadas = ["empresa_id", "cliente_tms_id", "ruta_id", "tamano_codigo", "modo", "moneda"].sort().join(",");
  const indices = [...ddl.matchAll(/UNIQUE\s+KEY\s+`?[A-Za-z0-9_]+`?\s*\(([^)]*)\)/gi)].map((m) => m[1].split(",").map((x) => x.trim().replace(/`/g, "")));
  const ok = indices.some((cols) => /^vigencia\s+WITHOUT\s+OVERLAPS$/i.test(cols[cols.length - 1] ?? "") && cols.slice(0, -1).map((c) => c.toLowerCase()).sort().join(",") === esperadas);
  if (!ok) f.push("rep_tarifas: falta un UNIQUE (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, moneda, vigencia WITHOUT OVERLAPS)");
  const plano = sinAdornos(ddl);
  if (!plano.includes("checkmonto>0")) f.push("rep_tarifas: falta el CHECK monto > 0");
  if (!plano.includes("checkvigente_hasta_excl>vigente_desde")) f.push("rep_tarifas: falta el CHECK vigente_hasta_excl > vigente_desde");
  return f;
}

/** Pura: compara columnas e índices únicos (como CONJUNTOS de columnas) y la marca «WITHOUT OVERLAPS» del DDL de rep_tarifas. */
export function evaluarPerfil(perfil: PerfilModelo, columnas: { tabla: string; columna: string }[], unicos: { tabla: string; columnas: string }[], ddlRepTarifas: string | null): ResultadoModelo {
  const faltantes: string[] = [];
  const cols = new Set(columnas.map((c) => `${c.tabla.toLowerCase()}.${c.columna.toLowerCase()}`));
  for (const [tabla, lista] of Object.entries(perfil.columnas)) for (const c of lista) if (!cols.has(`${tabla}.${c}`)) faltantes.push(`${tabla}.${c}`);
  const conjuntos = unicos.map((u) => ({ tabla: u.tabla.toLowerCase(), set: u.columnas.toLowerCase().split(",").sort().join(",") }));
  for (const u of perfil.unicos) {
    const buscado = [...u.columnas].sort().join(",");
    if (!conjuntos.some((x) => x.tabla === u.tabla && x.set === buscado)) faltantes.push(`UNIQUE ${u.tabla}(${u.columnas.join(",")})`);
  }
  if (perfil.columnas.rep_tarifas && cols.has("rep_tarifas.id")) {
    faltantes.push(...evaluarDdlTarifas(ddlRepTarifas));
  }
  return { completo: faltantes.length === 0, faltantes };
}

/** El sondeo del modelo YA se verificó (con una conexión propia) antes de abrir la transacción del helper fiscal compartido, cuya conexión restringida no admite `SHOW CREATE TABLE`. Solo lo activa `viaFiscal`. */
export const sondeoPrevio = new AsyncLocalStorage<true>();

export async function sondearPerfil(conn: Pick<PoolConnection, "query">, perfil: PerfilModelo): Promise<ResultadoModelo> {
  if (sondeoPrevio.getStore()) return { completo: true, faltantes: [] };
  const tablas = Object.keys(perfil.columnas);
  const marcas = tablas.map(() => "?").join(",");
  const [cols] = await conn.query<RowDataPacket[]>(`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name IN (${marcas})`, tablas);
  const [idx] = await conn.query<RowDataPacket[]>(
    `SELECT table_name AS t, GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS cs FROM information_schema.statistics
      WHERE table_schema = DATABASE() AND non_unique = 0 AND table_name IN (${marcas}) GROUP BY table_name, index_name`, tablas);
  let ddl: string | null = null;
  if (cols.some((r) => String(r.t).toLowerCase() === "rep_tarifas")) {
    const [d] = await conn.query<RowDataPacket[]>("SHOW CREATE TABLE rep_tarifas");
    ddl = d[0] ? String(Object.values(d[0])[1] ?? "") : null;
  }
  return evaluarPerfil(perfil, cols.map((r) => ({ tabla: String(r.t), columna: String(r.c) })), idx.map((r) => ({ tabla: String(r.t), columnas: String(r.cs) })), ddl);
}

/** F4c — persistencia económica de las líneas: columnas que lee/escribe `economia.ts`, las 4 tablas laterales y sus únicos. */
export const PERFIL_ECONOMIA: PerfilModelo = {
  columnas: {
    ...COLS_TARIFAS,
    rep_reporte_lineas: ["id", "empresa_id", "reporte_id", "cliente_tms_id", "plan_id", "orden", "vigente", "ruta_codigo", "fecha_servicio", "km_origen", "km_final", "tamano_sugerido", "tamano_codigo", "modo_calculo", "tarifa_origen", "tarifa_id",
      "tarifa_unitaria", "monto_calculado", "monto_final", "moneda", "precio_incluye_iva", "ajustada", "version_fila"],
    rep_reportes: ["id", "empresa_id", "cliente_tms_id", "entidad_id", "estado", "version_fila"],
    tms_planes_viaje: ["id", "empresa_id", "tarifa_moneda_historico"],
    rep_eco_operaciones: ["id", "empresa_id", "clave", "tipo", "reporte_id", "huella", "resultado_json", "usuario_id", "creado_en"],
    rep_linea_economia: ["id", "empresa_id", "linea_id", "estado_calculo", "detalle_json", "huella_entrada", "calculo_id", "calculada_en", "cortesia", "moneda_confirmada", "moneda_confirmada_motivo", "moneda_confirmada_por", "version_fila"],
    rep_linea_calculos: ["id", "empresa_id", "linea_id", "operacion_clave", "estado", "modo", "tarifa_id", "tarifa_unitaria", "km", "monto_calculado", "moneda", "huella_entrada", "entrada_json", "detalle_json", "usuario_id", "creado_en"],
    rep_linea_eco_historial: ["id", "empresa_id", "linea_id", "tipo", "monto_calculado_ref", "valor_anterior", "valor_nuevo", "motivo", "usuario_id", "autorizado_por", "operacion_clave", "creado_en"],
  },
  unicos: [
    ...UNICOS_TARIFAS,
    { tabla: "rep_eco_operaciones", columnas: ["empresa_id", "clave"], para: "idempotencia de las operaciones económicas" },
    { tabla: "rep_linea_economia", columnas: ["empresa_id", "linea_id"], para: "un único estado económico por línea" },
  ],
};

/** F5 — exportaciones: lo de economía (lectura de líneas) + trazabilidad append-only de exportaciones y del historial de configuración por plantilla. */
export const PERFIL_EXPORTACION: PerfilModelo = {
  columnas: {
    ...PERFIL_ECONOMIA.columnas,
    rep_plantillas: ["id", "empresa_id", "cliente_tms_id", "codigo", "version", "nombre", "estado", "iva_tratamiento", "columnas_json", "formato_exportacion"],
    rep_exportaciones: ["id", "empresa_id", "codigo", "reporte_id", "audiencia", "formato", "estado_reporte", "version_reporte", "preliminar", "lineas", "incluidas", "pendientes", "total", "huella_datos", "huella_archivo", "config_json", "nombre_archivo", "bytes", "usuario_id", "creado_en"],
    rep_plantilla_exportacion_historial: ["id", "empresa_id", "plantilla_id", "formato_anterior", "formato_nuevo", "config_anterior_json", "config_nueva_json", "motivo", "usuario_id", "creado_en"],
  },
  unicos: [
    ...PERFIL_ECONOMIA.unicos,
    { tabla: "rep_exportaciones", columnas: ["empresa_id", "codigo"], para: "código único de cada exportación" },
  ],
};

/** F6 — revisión y aprobación: lo de economía + diario append-only de operaciones, autorizaciones independientes de ajustes y política de segregación (con su historial). */
export const PERFIL_APROBACION: PerfilModelo = {
  columnas: {
    ...PERFIL_ECONOMIA.columnas,
    rep_reportes: ["id", "empresa_id", "cliente_tms_id", "plantilla_id", "entidad_id", "periodo_desde", "periodo_hasta", "estado", "version_fila", "numero", "creado_por", "reemplaza_reporte_id", "aprobado_total", "aprobado_huella", "aprobado_por", "aprobado_en", "anulado_por", "anulado_en", "anulado_motivo"],
    rep_reporte_lineas: [...(PERFIL_ECONOMIA.columnas.rep_reporte_lineas ?? []), "orden", "estado_viaje", "moneda", "precio_incluye_iva", "retirada_motivo", "retirada_por", "retirada_en"],
    rep_plantillas: ["id", "empresa_id", "cliente_tms_id", "codigo", "version", "nombre", "estado", "iva_tratamiento", "modo_calculo_defecto", "segregacion_funciones"],
    rep_aprobaciones: ["id", "empresa_id", "reporte_id", "accion", "clave", "huella_solicitud", "estado_antes", "estado_despues", "version_antes", "version_despues", "huella_contenido", "total", "lineas", "contenido_json", "politica_json", "motivo", "resultado_json", "usuario_id", "creado_en"],
    rep_ajuste_autorizaciones: ["id", "empresa_id", "reporte_id", "linea_id", "historial_id", "autor_id", "autorizado_por", "motivo", "creado_en"],
    rep_politica_aprobacion: ["id", "empresa_id", "segregar_preparador_aprobador", "ajustes_autorizacion_independiente", "ratificada", "ratificada_por", "ratificada_en", "version", "actualizado_por"],
    rep_politica_aprobacion_historial: ["id", "empresa_id", "version_resultante", "antes_json", "despues_json", "motivo", "usuario_id", "creado_en"],
  },
  unicos: [
    ...PERFIL_ECONOMIA.unicos,
    { tabla: "rep_aprobaciones", columnas: ["empresa_id", "clave"], para: "idempotencia de las operaciones de aprobación" },
    { tabla: "rep_ajuste_autorizaciones", columnas: ["empresa_id", "historial_id"], para: "un ajuste se autoriza una sola vez" },
    { tabla: "rep_politica_aprobacion", columnas: ["empresa_id"], para: "una política por empresa" },
  ],
};
