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
