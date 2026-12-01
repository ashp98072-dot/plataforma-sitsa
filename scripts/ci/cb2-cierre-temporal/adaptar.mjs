import fs from 'node:fs';

const file = 'src/lib/flota/cb2/pilotos-reportados-importacion.db.test.ts';
let s = fs.readFileSync(file, 'utf8');
function replaceOnce(old, replacement) {
  const parts = s.split(old);
  if (parts.length !== 2) throw Error(`Adaptacion inesperada: ${old}`);
  s = parts.join(replacement);
}
replaceOnce('describe.skipIf(!pipe)(', 'describe(');
replaceOnce('    if (!/^cb2-587-[0-9a-f-]{36}$/.test(pipe)) throw Error("PIPE no autorizado");', '    if (process.env.CB2_TEMPORAL !== "1") throw Error("Solo CI aislado");');
const socket = 'socketPath: `${BARRA}${BARRA}.${BARRA}pipe${BARRA}${pipe}`, user: "root", password: ""';
const chunks = s.split(socket);
if (chunks.length !== 3) throw Error('Se esperaban exactamente dos conexiones de pipe');
s = chunks.join('host: "127.0.0.1", port: 3407, user: "root", password: "cb2-local-ci-only"');
if (process.env.CB2_TABLA_PREVIA === '1') {
  const marker = '    state.pool = mysql.createPool(';
  replaceOnce(marker, '    await admin.query(readFileSync("../sql/migrate-2026-11-cb2-equivalencias-placas.sql", "utf8"));\n' + marker);
}
fs.writeFileSync(file, s);
