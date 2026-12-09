// PRICESMART API-14 (PS-H09/H10/H11) — completa el ESQUEMA SINTÉTICO del laboratorio con las MISMAS definiciones SQL del repositorio. No inventa SQL, no desactiva guardas ni validaciones.
//
// Causas raíz que corrige (verificadas contra el repositorio):
//  1. El laboratorio solo aplica `sql/migrate-2026-*.sql`. Las columnas/tablas de Viáticos que producción ya tiene (liquidación estructurada, rechazo, snapshot bancario, firmas) viven en
//     `sql/propuesta-2026-08-*.sql` — archivos marcados «APLICADA MANUALMENTE» — y nunca llegaban al laboratorio → `Unknown column 'v.motivo_rechazo'/'v.gastos_comprobados'` (HTTP 500).
//  2. Los triggers de identidad física leen columnas de propiedad de `flota_vehiculos` (`scripts/flota-propiedad-02-expand.sql`, prerrequisito documentado) que el laboratorio tampoco tenía.
//  3. El divisor de sentencias del laboratorio no entiende `DELIMITER`: de `migrate-2026-11-flota-identidad-fisica.sql` se creaban las 4 tablas pero NINGUNO de los 15 triggers (guardas) → el estado de la
//     identidad física quedaba «PARCIAL» y Flota respondía 503 («Identidad física parcialmente instalada») → catálogo de unidades vacío.
// Solo DDL aditivo e idempotente, sobre la base DESECHABLE del laboratorio. Nada de esto se ejecuta contra una base real.
import fs from 'node:fs';
import path from 'node:path';

/** Archivos de producción ya APLICADOS a mano (encabezado «APLICADA MANUALMENTE» / registro histórico), en orden: las cláusulas AFTER de unos dependen de las columnas de los anteriores. */
export const PROPUESTAS_APLICADAS = [
  'sql/propuesta-2026-08-firma-electronica-viaticos.sql',
  'sql/propuesta-2026-08-firma-electronica-viaticos-imagen.sql',
  'sql/propuesta-2026-08-viaticos-liquidacion-estructurada.sql',
  'sql/propuesta-2026-08-viaticos-rechazado.sql',
  'sql/propuesta-2026-08-viaticos-pago-snapshot.sql',
];
export const MIGRACION_IDENTIDAD_FISICA = 'sql/migrate-2026-11-flota-identidad-fisica.sql';
/** Prerrequisito DOCUMENTADO de la identidad física (su propio preflight exige estas columnas de `flota_vehiculos`; los triggers `fifv_identidad`/`fifm_*` leen NEW.tipo_propiedad / empresa_propietaria_id / propietario_externo).
 *  Es UNA sola sentencia ALTER, sin IF NOT EXISTS (según su encabezado): por eso solo se ejecuta si las columnas faltan, y se verifica después. La bandera FLOTA_PROPIEDAD_EXTERNA no se toca. */
export const EXPANSION_PROPIEDAD_FLOTA = 'scripts/flota-propiedad-02-expand.sql';
export const COLUMNAS_PROPIEDAD = ['tipo_propiedad', 'empresa_propietaria_id', 'propietario_externo', 'tipo_vehiculo', 'revision_propiedad'];

/** Divide un .sql en sentencias RESPETANDO `DELIMITER` (triggers). Quita las líneas de comentario completas. */
export function sentencias(texto) {
  const out = []; let delim = ';'; let buf = [];
  for (const raw of texto.split(/\r?\n/)) {
    const linea = raw.replace(/\s+$/, ''); const t = linea.trim();
    const d = t.match(/^DELIMITER\s+(\S+)\s*$/i);
    if (d) { delim = d[1]; continue; }
    if (t.startsWith('--') || (!buf.length && !t)) continue;
    buf.push(linea);
    if (t.endsWith(delim)) { const s = buf.join('\n').trim(); buf = []; const sin = s.slice(0, s.length - delim.length).trim(); if (sin) out.push(sin); }
  }
  const resto = buf.join('\n').trim(); if (resto) out.push(resto);
  return out;
}

const leer = (repoRoot, rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

/** Lista de guardas EXACTA que usa el código real (`guardasFisicas`), leída del fuente para que el laboratorio nunca compruebe otra cosa. */
export function guardasDelCodigo(repoRoot) {
  const fuente = leer(repoRoot, 'src/lib/flota/identidad-fisica-schema.ts');
  const m = fuente.match(/guardasFisicas\s*=\s*\[([^\]]+)\]/); if (!m) throw new Error('No se pudo leer guardasFisicas del código.');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

/** @param {(sql: string, params?: unknown[]) => Promise<any[]>} q  devuelve SIEMPRE las filas */
export async function completarEsquemaOperativo(q, repoRoot, { log = () => {} } = {}) {
  const informe = { propuestas: [], identidad: {} };
  // 1) Viáticos / firmas: solo archivos marcados como YA aplicados en producción; DDL aditivo e idempotente (ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS).
  for (const rel of PROPUESTAS_APLICADAS) {
    const texto = leer(repoRoot, rel);
    if (!/APLICADA MANUALMENTE|REGISTRO HIST[ÓO]RICO/i.test(texto.slice(0, 1500))) throw new Error(`${rel} no está marcado como aplicado en producción: no se usa en el laboratorio.`);
    const ss = sentencias(texto); if (!ss.length) throw new Error(`${rel}: sin sentencias.`);
    for (const s of ss) {
      if (!/^(ALTER TABLE|CREATE TABLE IF NOT EXISTS)\b/i.test(s)) throw new Error(`${rel}: sentencia no aditiva (${s.slice(0, 40)}).`);
      await q(s);
    }
    informe.propuestas.push({ archivo: rel, sentencias: ss.length });
  }
  // 2a) Prerrequisito de la identidad física: columnas de propiedad de `flota_vehiculos` (el contrato existente del repositorio; ver arriba).
  const colsFlota = new Set((await q("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='flota_vehiculos'")).map((r) => r.c));
  const presentes = COLUMNAS_PROPIEDAD.filter((c) => colsFlota.has(c));
  if (presentes.length && presentes.length !== COLUMNAS_PROPIEDAD.length) throw new Error(`flota_vehiculos tiene la expansión de propiedad INCOMPLETA (${presentes.join(', ')}): se detiene, no se reaplica a ciegas.`);
  if (!presentes.length) {
    const ss = sentencias(leer(repoRoot, EXPANSION_PROPIEDAD_FLOTA));
    if (ss.length !== 1 || !/^ALTER TABLE flota_vehiculos\b/i.test(ss[0]) || /\b(DROP|TRUNCATE|RENAME)\b/i.test(ss[0])) throw new Error(`${EXPANSION_PROPIEDAD_FLOTA}: se esperaba UN ALTER aditivo de flota_vehiculos.`);
    await q(ss[0]);
  }
  informe.propiedadFlota = { aplicada: !presentes.length };
  // 2b) Identidad física de Flota: la migración REAL, con un divisor que entiende DELIMITER. Se omite lo que ya existe (tablas/triggers); no se altera ni se elimina nada.
  const tablas = new Set((await q("SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()")).map((r) => r.t));
  const triggers = new Set((await q("SELECT TRIGGER_NAME t FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()")).map((r) => r.t));
  let creadas = 0; let omitidas = 0;
  for (const s of sentencias(leer(repoRoot, MIGRACION_IDENTIDAD_FISICA))) {
    const t = s.match(/^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?`?(\w+)`?/i); const g = s.match(/^CREATE TRIGGER\s+`?(\w+)`?/i);
    if (t) { if (tablas.has(t[1])) { omitidas++; continue; } await q(s); tablas.add(t[1]); creadas++; continue; }
    if (g) { if (triggers.has(g[1])) { omitidas++; continue; } await q(s); triggers.add(g[1]); creadas++; continue; }
    throw new Error(`${MIGRACION_IDENTIDAD_FISICA}: sentencia inesperada (${s.slice(0, 50)}).`);
  }
  informe.identidad = { creadas, omitidas };
  const colsDespues = new Set((await q("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='flota_vehiculos'")).map((r) => r.c));
  const sinCol = COLUMNAS_PROPIEDAD.filter((c) => !colsDespues.has(c)); if (sinCol.length) throw new Error(`flota_vehiculos sigue sin: ${sinCol.join(', ')}.`);
  // 3) Verificación con el MISMO criterio del código (`estadoEsquemaFisico`): 4 tablas InnoDB y las 15 guardas. Si no, se detiene: nunca se declara «completo» sin comprobarlo.
  const guardas = guardasDelCodigo(repoRoot);
  const t4 = await q("SELECT TABLE_NAME,ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('flota_identidades_fisicas','flota_identidad_miembros','flota_identidad_empresas','flota_identidad_aprobaciones')");
  const g = await q(`SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND TRIGGER_NAME IN (${guardas.map(() => '?').join(',')})`, guardas);
  const completo = t4.length === 4 && t4.every((r) => r.ENGINE === 'InnoDB') && g.length === guardas.length;
  informe.identidad.estado = completo ? 'COMPLETO' : 'PARCIAL'; informe.identidad.guardas = g.length; informe.identidad.guardasEsperadas = guardas.length;
  if (!completo) throw new Error(`La identidad física del laboratorio quedó PARCIAL (${t4.length}/4 tablas, ${g.length}/${guardas.length} guardas).`);
  // 4) Auditoría de columnas de tms_viaticos: toda columna que el código de Viáticos lee (`v.<col>`) debe existir. Detecta cualquier otra columna faltante, no solo las conocidas.
  const usadas = new Set([...leer(repoRoot, 'src/lib/tms/viaticos.ts').matchAll(/\bv\.([a-z_]+)\b/g)].map((m) => m[1]));
  const cols = new Set((await q("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='tms_viaticos'")).map((r) => r.c));
  const faltan = [...usadas].filter((c) => !cols.has(c) && c !== 'cuenta_bancaria');   // `v.cuenta_bancaria` no se lee de tms_viaticos (viene del empleado; ver viaticos.ts)
  informe.viaticos = { columnasUsadasPorElCodigo: usadas.size, columnasEnLaTabla: cols.size, faltantes: faltan };
  if (faltan.length) throw new Error(`tms_viaticos sigue sin columnas que el código usa: ${faltan.join(', ')}.`);
  log('esquema operativo', JSON.stringify(informe));
  return informe;
}
