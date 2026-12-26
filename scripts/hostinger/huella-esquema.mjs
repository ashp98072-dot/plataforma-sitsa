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

export async function huellaEsquema(consulta, db) {
  const h = createHash('sha256'), conteos = {};
  for (const [nombre, sql, params] of CONSULTAS(db)) {
    const filas = await consulta(sql, params);
    conteos[nombre] = filas.length;
    h.update(`#${nombre}:${filas.length}\n`);
    for (const r of filas) h.update(Object.values(r).map(v => (v === null || v === undefined ? '∅' : String(v))).join('\u001f') + '\n');
  }
  return { huella: h.digest('hex'), tablas: conteos.tablas - 0, columnas: conteos.columnas, triggers: conteos.triggers, fk: conteos.fk, rutinas: conteos.rutinas, checks: conteos.checks, indices: conteos.indices, detalle: conteos };
}
