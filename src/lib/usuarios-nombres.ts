import type { RowDataPacket } from "mysql2/promise";

/** Resuelve nombres visibles de usuarios para pantallas (el id técnico se conserva para auditoría). Solo lectura; ids desconocidos no aparecen en el mapa. */
export async function nombresUsuarios(q: { query: (sql: string, params?: unknown[]) => Promise<unknown> }, ids: Iterable<number>): Promise<Map<number, string>> {
  const unicos = [...new Set([...ids].filter(n => Number.isSafeInteger(n) && n > 0))];
  const mapa = new Map<number, string>();
  if (!unicos.length) return mapa;
  let r: RowDataPacket[];
  try { [r] = (await q.query(`SELECT id, COALESCE(NULLIF(nombre,''), username) nombre FROM usuarios WHERE id IN (${unicos.map(() => "?").join(",")})`, unicos)) as [RowDataPacket[], unknown]; } catch { return mapa; }   // esquemas parciales (p. ej. solo Tesorería) sin tabla de usuarios: se muestra el id técnico
  for (const x of r) mapa.set(Number(x.id), String(x.nombre));
  return mapa;
}
