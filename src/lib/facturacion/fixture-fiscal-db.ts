/** Instalación compartida de DDL fiscal para bases sintéticas creadas por cada suite. */
import { readFileSync } from "node:fs";

/** Instala las tablas CxC reales necesarias para leer saldos en una base sintética. */
export async function instalarTablasCxcParaLectura(ejecutar: (sql: string) => Promise<void>): Promise<void> {
  const migracion = readFileSync("sql/migrate-2026-10-cxc-cobros-multifactura.sql", "utf8");
  for (const tabla of ["fact_cobros", "fact_cobro_aplicaciones"]) {
    const ddl = new RegExp(`CREATE TABLE IF NOT EXISTS ${tabla} \\([\\s\\S]*?\\) ENGINE=InnoDB[^;]*;`).exec(migracion)?.[0];
    if (!ddl) throw new Error(`DDL CxC ausente: ${tabla}`);
    await ejecutar(ddl);
  }
}

export async function instalarDependenciasFiscales(
  ejecutar: (archivo: string) => Promise<void>,
  opciones: { reportes?: boolean; atribucionViaje?: boolean } = {},
): Promise<void> {
  for (const nombre of ["fiscal-fuente-preparada", "fiscal-version-asignacion", "fiscal-permisos-b1"]) {
    await ejecutar(`sql/migrate-2026-12-${nombre}.sql`);
  }
  if (opciones.reportes) await ejecutar("sql/migrate-2026-12-fiscal-estado-reportes.sql");
  if (opciones.atribucionViaje) await ejecutar("sql/migrate-2026-12-tms-atribucion-fiscal.sql");
}

/**
 * MIL-CONSOL-20 P1-B: los escritores de facturas consultan hoy `rep_reportes`/`rep_reporte_lineas` (reportes fiscales semanales) para vincular viajes. Las suites heredadas
 * de Facturación/CxC no ejercen reportes: instalan estas dos tablas VACÍAS con SOLO las columnas que lee el escritor ("ningún viaje pertenece a un reporte"), nunca datos.
 * Los reportes reales se prueban en las suites del arnés REP-SEM y en el recorrido consolidado.
 */
export async function instalarStubReportesVacio(ejecutar: (sql: string) => Promise<void>): Promise<void> {
  await ejecutar("CREATE TABLE IF NOT EXISTS rep_reportes (id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL, cliente_tms_id INT NULL, version_fila INT NOT NULL DEFAULT 1, estado VARCHAR(20) NOT NULL DEFAULT 'BORRADOR', KEY (empresa_id, id)) ENGINE=InnoDB");
  await ejecutar("CREATE TABLE IF NOT EXISTS rep_reporte_lineas (id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, reporte_id BIGINT NOT NULL, plan_id INT NULL, vigente TINYINT(1) NOT NULL DEFAULT 1, monto_final DECIMAL(14,2) NULL, KEY (empresa_id, plan_id), KEY (empresa_id, reporte_id)) ENGINE=InnoDB");
}
