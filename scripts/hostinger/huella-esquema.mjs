// MIL-ACEL-HOSTINGER-02/03 — Huella COMPLETA del esquema de una base: tablas (motor, colación), columnas (tipo, nulabilidad, defecto, extra, colación), índices (columnas, orden,
// unicidad, tipo), restricciones (únicas, claves foráneas con reglas, CHECK con su cláusula), triggers (evento, momento, orientación y CUERPO), vistas y rutinas (con definición).
// UNA sola implementación: la usan el instalador (al sellar, con la cuenta administrativa) y el perfil en ejecución (con la cuenta verificadora, que ve los mismos catálogos).
// `consulta(sql, params)` devuelve las filas.
import { createHash } from 'node:crypto';

const CONSULTAS = (db) => ([
  ['tablas', "SELECT TABLE_NAME t, TABLE_TYPE ty, COALESCE(ENGINE,'') e, COALESCE(TABLE_COLLATION,'') c FROM information_schema.TABLES WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME"],
  ['columnas', "SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COALESCE(COLUMN_DEFAULT,'∅') d, COALESCE(EXTRA,'') e, COALESCE(COLLATION_NAME,'') co, COALESCE(GENERATION_EXPRESSION,'') g FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME, ORDINAL_POSITION"],
  ['indices', "SELECT TABLE_NAME t, INDEX_NAME i, SEQ_IN_INDEX s, COLUMN_NAME c, NON_UNIQUE u, INDEX_TYPE ty, COALESCE(SUB_PART,'') p FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX"],
  ['restricciones', "SELECT TABLE_NAME t, CONSTRAINT_NAME n, CONSTRAINT_TYPE ty FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=? ORDER BY TABLE_NAME, CONSTRAINT_NAME"],
  ['claves', "SELECT TABLE_NAME t, CONSTRAINT_NAME n, ORDINAL_POSITION o, COLUMN_NAME c, COALESCE(REFERENCED_TABLE_NAME,'') rt, COALESCE(REFERENCED_COLUMN_NAME,'') rc FROM information_schema.KEY_COLUMN_USAGE WHERE CONSTRAINT_SCHEMA=? AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION"],
  ['fk', "SELECT TABLE_NAME t, CONSTRAINT_NAME n, REFERENCED_TABLE_NAME r, UPDATE_RULE u, DELETE_RULE d FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=? ORDER BY TABLE_NAME, CONSTRAINT_NAME"],
  ['checks', "SELECT TABLE_NAME t, CONSTRAINT_NAME n, CHECK_CLAUSE c FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=? ORDER BY TABLE_NAME, CONSTRAINT_NAME"],
  ['triggers', "SELECT TRIGGER_NAME t, EVENT_OBJECT_TABLE o, EVENT_MANIPULATION ev, ACTION_TIMING ti, ACTION_ORIENTATION ori, ACTION_STATEMENT st FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=? ORDER BY TRIGGER_NAME"],
  ['vistas', "SELECT TABLE_NAME t, VIEW_DEFINITION d, CHECK_OPTION c, IS_UPDATABLE u FROM information_schema.VIEWS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME"],
  ['rutinas', "SELECT ROUTINE_NAME n, ROUTINE_TYPE ty, COALESCE(ROUTINE_DEFINITION,'') d, SECURITY_TYPE s, COALESCE(DTD_IDENTIFIER,'') r FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=? ORDER BY ROUTINE_TYPE, ROUTINE_NAME"],
  ['parametros', "SELECT SPECIFIC_NAME n, ORDINAL_POSITION o, COALESCE(PARAMETER_MODE,'') m, COALESCE(PARAMETER_NAME,'') p, COALESCE(DTD_IDENTIFIER,'') ty FROM information_schema.PARAMETERS WHERE SPECIFIC_SCHEMA=? ORDER BY SPECIFIC_NAME, ORDINAL_POSITION"],
].map(([nombre, sql]) => [nombre, sql, [db]]));

/** Número de campos iniciales que identifican al objeto (el resto forma su firma). */
const CLAVE = { tablas: 1, columnas: 2, indices: 3, restricciones: 2, claves: 3, fk: 2, checks: 2, triggers: 1, vistas: 1, rutinas: 2, parametros: 2 };
/** Categorías en las que NO se tolera ningún cambio (ni siquiera objetos nuevos): la cuenta de ejecución no puede crear triggers, rutinas ni vistas. */
export const CATEGORIAS_ESTRICTAS = Object.freeze(['triggers', 'vistas', 'rutinas', 'parametros']);
const sha = (t) => createHash('sha256').update(t).digest('hex');
// Los finales de linea no son semanticos: un checkout con CRLF (Windows) y un respaldo restaurado con LF deben dar la misma firma. En Linux (sin \r) no cambia nada.
const texto = (v) => (v === null || v === undefined ? '∅' : String(v).replace(/\r\n?/g, '\n'));

/** Inventario ordenado: [{cat, obj, firma}]. `obj` identifica el objeto; `firma` resume su definición completa (tipo, nulabilidad, defecto, cuerpo del trigger…). */
export async function inventarioEsquema(consulta, db) {
  const inv = [];
  for (const [nombre, sql, params] of CONSULTAS(db)) {
    for (const r of await consulta(sql, params)) {
      const v = Object.values(r).map(texto), k = CLAVE[nombre];
      inv.push({ cat: nombre, obj: v.slice(0, k).join('.'), firma: sha(v.slice(k).join('\u001f')).slice(0, 24) });
    }
  }
  return inv.sort((a, b) => (a.cat + '\u0000' + a.obj < b.cat + '\u0000' + b.obj ? -1 : 1));
}
/** Huella global del inventario (se guarda en la marca y se recalcula a partir del manifiesto sellado). */
export function huellaDeInventario(inv) {
  const h = createHash('sha256');
  for (const x of [...inv].sort((a, b) => (a.cat + '\u0000' + a.obj < b.cat + '\u0000' + b.obj ? -1 : 1))) h.update(`${x.cat}\u001f${x.obj}\u001f${x.firma}\n`);
  return h.digest('hex');
}
/**
 * Compara el manifiesto SELLADO con el inventario ACTUAL. Cualquier objeto sellado que falte o cambie es una falla; en las categorías estrictas también lo es cualquier objeto nuevo.
 * Se toleran objetos NUEVOS de tablas/columnas/índices/restricciones: la propia aplicación crea tablas y columnas de forma perezosa (CREATE TABLE IF NOT EXISTS / ensureColumn),
 * lo que exige CREATE/ALTER a la cuenta de ejecución; lo que NO puede hacer (DROP, TRIGGER, rutinas) queda cubierto por los privilegios y por esta comparación.
 */
export function compararInventario(sellado, actual) {
  const fallas = [], act = new Map(actual.map((x) => [`${x.cat}\u0000${x.obj}`, x.firma])), sel = new Map(sellado.map((x) => [`${x.cat}\u0000${x.obj}`, x.firma]));
  const por = {};
  const nota = (cat, tipo, obj) => { (por[`${cat}:${tipo}`] ??= []).push(obj); };
  for (const [k, f] of sel) { const [cat, obj] = k.split('\u0000'); if (!act.has(k)) nota(cat, 'falta', obj); else if (act.get(k) !== f) nota(cat, 'alterado', obj); }
  for (const [k] of act) { const [cat, obj] = k.split('\u0000'); if (!sel.has(k) && CATEGORIAS_ESTRICTAS.includes(cat)) nota(cat, 'nuevo', obj); }
  for (const [k, v] of Object.entries(por)) fallas.push(`${k} ×${v.length} (${v.slice(0, 3).join(', ')}${v.length > 3 ? ', …' : ''})`);
  return fallas;
}

export async function huellaEsquema(consulta, db) {
  const inv = await inventarioEsquema(consulta, db), conteos = {};
  for (const x of inv) conteos[x.cat] = (conteos[x.cat] ?? 0) + 1;
  const n = (c) => conteos[c] ?? 0;
  return { huella: huellaDeInventario(inv), inventario: inv, tablas: n('tablas'), columnas: n('columnas'), triggers: n('triggers'), fk: n('fk'), rutinas: n('rutinas'), checks: n('checks'), indices: n('indices'), detalle: conteos };
}
