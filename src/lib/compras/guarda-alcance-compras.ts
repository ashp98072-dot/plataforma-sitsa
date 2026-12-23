/**
 * MIL-CONSOL-20 P1-A — CANDIDATO de guarda de alcance de Compras (NO sustituye a `contratos.test.ts` ni `requerimiento-ui.test.ts`; esas dos guardas siguen vigentes y
 * fallando de forma conocida hasta que Walter ratifique la estrategia).
 *
 * Finalidad que conserva: que el trabajo de COMPRAS no toque RRHH, planillas, portales de proveedores, programación ni SQL no autorizado.
 * Por qué fallan hoy: comparan TODO el repositorio contra la base histórica `aebfdc1e`, así que también cuentan cambios de otros proyectos (898 commits, 508 archivos SQL).
 * Estrategia propuesta: evaluar, commit por commit, SOLO los commits posteriores a la base que tocan rutas de Compras, con las MISMAS reglas de prohibición.
 *  - la referencia es un SHA inmutable (la base histórica original); no se sustituye por HEAD;
 *  - no se excluyen carpetas: se evalúa el diff exacto de cada commit que toca Compras;
 *  - un cambio futuro de Compras que toque un área prohibida se detecta; los cambios de otros proyectos, que no tocan Compras, no se confunden con ellos;
 *  - lo ya ocurrido y pendiente de ratificar (CANDIDATOS_A_RATIFICAR) se enumera por commit y archivo EXACTOS: si aparece cualquier otro, falla.
 */
import { execFileSync } from "node:child_process";

export const BASE_COMPRAS = "aebfdc1ee46f6fe2bac4b80612db928e0a10c71b";
export const RUTAS_COMPRAS = ["src/lib/compras", "src/app/api/empresas/[slug]/compras", "src/app/e/[slug]/compras", "src/components/compras"] as const;
// Autorizados desde antes (COMPRAS-FASE-3-DOCUMENTOS-LINEA y COTIZACIONES-COSTEO): nombres exactos, sin comodines nuevos.
const SQL_AUTORIZADO_EXACTO = ["sql/migrate-2026-09-cotizaciones-costeo.sql", "sql/preflight-2026-09-cotizaciones-costeo.sql", "sql/schema.sql"];
const SQL_AUTORIZADO_SUBCADENA = "compras-documentos-linea-tipo";

/** Misma prohibición que las dos guardas heredadas (la más estricta de ambas). */
export function archivoProhibido(ruta: string): boolean {
  if (/rrhh|planillas|portales-proveedores|\/programacion\//i.test(ruta)) return true;
  return ruta.startsWith("sql/") && !ruta.includes(SQL_AUTORIZADO_SUBCADENA) && !SQL_AUTORIZADO_EXACTO.includes(ruta);
}
export type Violacion = { commit: string; archivo: string };
export function violaciones(porCommit: Record<string, string[]>): Violacion[] {
  const v: Violacion[] = [];
  for (const [commit, archivos] of Object.entries(porCommit)) for (const archivo of archivos) if (archivoProhibido(archivo)) v.push({ commit, archivo });
  return v.sort((a, b) => (a.commit + a.archivo).localeCompare(b.commit + b.archivo));
}
const git = (args: string[], cwd?: string) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...(cwd ? { cwd } : {}) }).trim();
/** Archivos que cambia CADA commit posterior a la base que toca rutas de Compras (diff exacto del commit, no del repositorio). */
export function cambiosPorCommitCompras(base = BASE_COMPRAS, rutas: readonly string[] = RUTAS_COMPRAS, cwd?: string): Record<string, string[]> {
  git(["cat-file", "-e", `${base}^{commit}`], cwd);   // falla con claridad si el historial no incluye la base inmutable
  const commits = git(["log", "--format=%H", `${base}..HEAD`, "--", ...rutas], cwd).split(/\r?\n/).filter(Boolean);
  const out: Record<string, string[]> = {};
  for (const c of commits) out[c] = git(["diff-tree", "--no-commit-id", "--name-only", "-r", "-m", "--first-parent", c], cwd).split(/\r?\n/).filter(Boolean);
  return out;
}

/**
 * Violaciones ya ocurridas, enumeradas por commit y archivo EXACTOS, PENDIENTES DE RATIFICACIÓN de Walter: dos archivos SQL de SOLO LECTURA (preflight/postcheck, sin DDL)
 * que el ticket MIL-CONT04 (recepción, Codex, 2026-12-03) versionó junto con código de Compras. Mientras no se ratifiquen, siguen contando como desviaciones conocidas.
 */
export const CANDIDATOS_A_RATIFICAR: Violacion[] = [
  { commit: "6253e186d5648dc49f73f1a62356c2b925ec5722", archivo: "sql/postcheck-mil-cont04-recepcion-candidato.sql" },
  { commit: "6253e186d5648dc49f73f1a62356c2b925ec5722", archivo: "sql/preflight-mil-cont04-recepcion-candidato.sql" },
  { commit: "dd042e6992f7f29a5a840e9553dee478e66bc233", archivo: "sql/postcheck-mil-cont04-recepcion-candidato.sql" },
  { commit: "dd042e6992f7f29a5a840e9553dee478e66bc233", archivo: "sql/preflight-mil-cont04-recepcion-candidato.sql" },
];

/** Violaciones que NO están ratificadas: un mismo archivo candidato en OTRO commit, o cualquier otro archivo prohibido, sigue siendo desviación (la ratificación es por par commit+archivo). */
export function violacionesNoRatificadas(porCommit: Record<string, string[]>, ratificadas: readonly Violacion[] = []): Violacion[] {
  const ok = new Set(ratificadas.map(r => `${r.commit}\u0000${r.archivo}`));
  return violaciones(porCommit).filter(v => !ok.has(`${v.commit}\u0000${v.archivo}`));
}
