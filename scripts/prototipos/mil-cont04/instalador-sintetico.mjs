// Exclusivamente laboratorio. La referencia debe generarse en el mismo servidor desde DDL revisado.
const objetos = [
  ['TABLE', 'mil04_eventos_lab'], ['TABLE', 'mil04_idempotencia_lab'],
  ['TRIGGER', 'mil04_eventos_no_update'], ['TRIGGER', 'mil04_eventos_no_delete'],
  ['TRIGGER', 'mil04_idem_no_update'], ['TRIGGER', 'mil04_idem_no_delete'],
];
function normalizar(sql) { return sql.replace(/ AUTO_INCREMENT=\d+/g, '').replace(/\r\n/g, '\n'); }
async function definicion(c, tipo, nombre) {
  const [[db]] = await c.query('SELECT DATABASE() AS esquema');
  if (!/^mil04_lab_[a-f0-9]{32}$/.test(db.esquema ?? '')) throw Error('SOLO_ESQUEMA_SINTETICO');
  const [rows] = tipo === 'TABLE'
    ? await c.execute('SELECT TABLE_NAME AS nombre FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME=?', [db.esquema, nombre])
    : await c.execute('SELECT TRIGGER_NAME AS nombre FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=? AND TRIGGER_NAME=?', [db.esquema, nombre]);
  if (!rows.length) return null;
  const [[r]] = await c.query(`SHOW CREATE ${tipo} \`${nombre}\``);
  const sql = tipo === 'TABLE' ? r['Create Table'] : r['SQL Original Statement'];
  if (typeof sql !== 'string') throw Error('OBJETO_INCOMPATIBLE');
  return normalizar(sql);
}
export async function referenciaSintetica(c) {
  const out = {};
  for (const [tipo, nombre] of objetos) {
    const sql = await definicion(c, tipo, nombre);
    if (!sql) throw Error(`REFERENCIA_INCOMPLETA:${nombre}`);
    out[nombre] = sql;
  }
  return out;
}
export async function instalarSintetico(c, ddl, referencia) {
  if (process.env.MIL04_LAB !== 'aislado-3407') throw Error('SOLO_LABORATORIO');
  const sentencias = ddl.split(';').map(s => s.trim()).filter(Boolean);
  if (sentencias.length !== objetos.length) throw Error('DDL_INESPERADO');
  // Examinar todos los objetos antes de cualquier DDL: fallar cerrado ante incompatibilidad.
  for (const [tipo, nombre] of objetos) {
    const actual = await definicion(c, tipo, nombre);
    if (typeof referencia[nombre] !== 'string' || (actual !== null && actual !== referencia[nombre])) throw Error(`ESTRUCTURA_INCOMPATIBLE:${nombre}`);
  }
  for (let i = 0; i < objetos.length; i++) {
    const [tipo, nombre] = objetos[i];
    if (!new RegExp(`CREATE\\s+${tipo}\\s+${nombre}\\b`, 'i').test(sentencias[i])) throw Error('DDL_INESPERADO');
    if ((await definicion(c, tipo, nombre)) === null) {
      await c.query(sentencias[i]);
      if (await definicion(c, tipo, nombre) !== referencia[nombre]) throw Error(`ESTRUCTURA_INCOMPATIBLE:${nombre}`);
    }
  }
  return 'COMPLETO';
}
