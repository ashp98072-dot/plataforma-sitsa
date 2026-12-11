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
    if (!ddlRepTarifas || !/WITHOUT\s+OVERLAPS/i.test(ddlRepTarifas) || !/PERIOD\s+FOR/i.test(ddlRepTarifas)) faltantes.push("rep_tarifas: la vigencia debe ser PERIOD FOR … WITHOUT OVERLAPS");
  }
  return { completo: faltantes.length === 0, faltantes };
}

export async function sondearPerfil(conn: Pick<PoolConnection, "query">, perfil: PerfilModelo): Promise<ResultadoModelo> {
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
