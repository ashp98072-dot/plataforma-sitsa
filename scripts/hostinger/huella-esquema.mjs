// MIL-ACEL-HOSTINGER-02 — Huella del esquema (tablas, columnas, claves, triggers, rutinas) de una base. UNA sola implementación: la usan el instalador
// (al sellar; la propia tabla de marca `hom_perfil_origen` queda fuera de la huella) y el perfil en ejecución (al verificar). `consulta(sql, params)` devuelve las filas.
import { createHash } from 'node:crypto';

export async function huellaEsquema(consulta, db) {
  const col = await consulta("SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COALESCE(COLUMN_DEFAULT,'∅') d, COALESCE(EXTRA,'') e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME<>'hom_perfil_origen' ORDER BY TABLE_NAME, ORDINAL_POSITION", [db]);
  const tab = await consulta("SELECT TABLE_NAME t, TABLE_TYPE ty, COALESCE(ENGINE,'') e FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME<>'hom_perfil_origen' ORDER BY TABLE_NAME", [db]);
  const tri = await consulta("SELECT TRIGGER_NAME t, EVENT_OBJECT_TABLE o, EVENT_MANIPULATION ev, ACTION_TIMING ti FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=? AND EVENT_OBJECT_TABLE<>'hom_perfil_origen' ORDER BY TRIGGER_NAME", [db]);
  const fk = await consulta("SELECT CONSTRAINT_NAME n, TABLE_NAME t, REFERENCED_TABLE_NAME r FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=? AND TABLE_NAME<>'hom_perfil_origen' ORDER BY CONSTRAINT_NAME, TABLE_NAME", [db]);
  const rut = await consulta("SELECT ROUTINE_NAME n, ROUTINE_TYPE ty FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=? ORDER BY ROUTINE_NAME", [db]);
  const f = r => Object.values(r).join('\u001f');
  const h = createHash('sha256');
  for (const [nombre, filas] of [['columnas', col], ['tablas', tab], ['triggers', tri], ['fk', fk], ['rutinas', rut]]) { h.update(`#${nombre}:${filas.length}\n`); for (const r of filas) h.update(f(r) + '\n'); }
  return { huella: h.digest('hex'), tablas: tab.filter(x => x.ty === 'BASE TABLE').length, columnas: col.length, triggers: tri.length, fk: fk.length, rutinas: rut.length };
}
