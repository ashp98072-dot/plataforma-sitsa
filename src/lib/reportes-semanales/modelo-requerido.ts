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
export function evaluarModelo(columnas: { tabla: string; columna: string; generada?: boolean }[], unicos: { tabla: string; indice: string; columnas: string }[]): ResultadoModelo {
  const faltantes: string[] = [];
  const cols = new Set(columnas.map((c) => `${c.tabla.toLowerCase()}.${c.columna.toLowerCase()}`));
  for (const [tabla, lista] of Object.entries(COLUMNAS_REQUERIDAS)) for (const c of lista) if (!cols.has(`${tabla}.${c}`)) faltantes.push(`${tabla}.${c}`);
  const gen = columnas.find((c) => c.tabla.toLowerCase() === "rep_reporte_lineas" && c.columna.toLowerCase() === "plan_vigente_id");
  if (gen && !gen.generada) faltantes.push("rep_reporte_lineas.plan_vigente_id (debe ser columna generada)");
  for (const u of UNICOS_REQUERIDOS) if (!unicos.some((x) => x.tabla.toLowerCase() === u.tabla && x.columnas.toLowerCase() === u.columnas)) faltantes.push(`UNIQUE ${u.tabla}(${u.columnas})`);
  return { completo: faltantes.length === 0, faltantes };
}

/** Lee el esquema de la base ACTUAL (solo SELECT sobre information_schema). */
export async function sondearModelo(conn: Pick<PoolConnection, "query">): Promise<ResultadoModelo> {
  const tablas = Object.keys(COLUMNAS_REQUERIDAS);
  const marcas = tablas.map(() => "?").join(",");
  const [cols] = await conn.query<RowDataPacket[]>(
    `SELECT table_name AS t, column_name AS c, (generation_expression IS NOT NULL AND generation_expression <> '') AS g FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name IN (${marcas})`, tablas);
  const [idx] = await conn.query<RowDataPacket[]>(
    `SELECT table_name AS t, index_name AS i, GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS cs FROM information_schema.statistics
      WHERE table_schema = DATABASE() AND non_unique = 0 AND table_name IN (${marcas}) GROUP BY table_name, index_name`, tablas);
  return evaluarModelo(
    cols.map((r) => ({ tabla: String(r.t), columna: String(r.c), generada: Number(r.g) === 1 })),
    idx.map((r) => ({ tabla: String(r.t), indice: String(r.i), columnas: String(r.cs) })),
  );
}
