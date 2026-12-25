// MIL-ACEL-HOMOLOGACION-02 — CLI del laboratorio de demostración. La identidad exigida es FIJA (ver nucleo.mjs); no admite opciones ni variables que la cambien.
// Uso:  node scripts/lab/homologacion/lab.mjs <preflight|sembrar|usuarios|iniciar|detener|estado>
import fs from 'node:fs';
import path from 'node:path';
import { ESPERADO, Bloqueo, preflight, preparar, sembrar, usuarios, iniciar, detener, ejecutarArnesVitest, variablesNoSoportadasPresentes } from './nucleo.mjs';

const raiz = process.cwd(), carpeta = path.join(raiz, '.lab-homologacion'), cmd = process.argv[2] ?? '';
const permitidos = ['preflight', 'preparar', 'sembrar', 'usuarios', 'iniciar', 'detener', 'estado'];
if (!permitidos.includes(cmd) || process.argv.length > 3) { console.log(`Uso: node scripts/lab/homologacion/lab.mjs <${permitidos.join('|')}>   (sin opciones: no se admite recrear ni borrar bases)`); process.exit(2); }
if (process.env.NODE_OPTIONS) { console.log('NODE_OPTIONS está definido; elimínelo antes de ejecutar el laboratorio.'); process.exit(2); }
if (!fs.existsSync(path.join(raiz, 'scripts/lab/homologacion/nucleo.mjs'))) { console.log('Ejecute desde la raíz de la copia del candidato.'); process.exit(2); }
fs.mkdirSync(carpeta, { recursive: true });
const bin = n => { const d = process.env.LAB_MARIADB_BIN; if (!d) return n; const f = path.join(d, process.platform === 'win32' ? `${n}.exe` : n); if (!fs.existsSync(f)) throw new Bloqueo(`No existe ${f}`); return f; };
try {
  if (cmd === 'preflight') { const r = await preflight(ESPERADO, raiz); console.log(r.fallas.length ? `\nPREFLIGHT CON ${r.fallas.length} FALLA(S): no continúe.` : '\nPREFLIGHT CORRECTO.'); process.exitCode = r.fallas.length ? 1 : 0; }
  else if (cmd === 'preparar') { await preparar(ESPERADO, raiz); console.log('PREPARACIÓN CORRECTA. Siguiente paso: preflight y sembrar.'); }
  else if (cmd === 'sembrar') { await sembrar(ESPERADO, raiz, carpeta, { ejecutarArnes: ejecutarArnesVitest(raiz), bin }); console.log('SIEMBRA CORRECTA. Siguiente paso: usuarios.'); }
  else if (cmd === 'usuarios') { const r = await usuarios(ESPERADO, carpeta); console.log(r.listado); console.log(`La contraseña sintética de los usuarios está SOLO en ${path.join(carpeta, 'usuarios.txt')} (no se muestra aquí ni se versiona).`); }
  else if (cmd === 'iniciar') await iniciar(ESPERADO, raiz, carpeta);
  else if (cmd === 'detener') detener(carpeta);
  else { const n = variablesNoSoportadasPresentes(); console.log(n.length ? `Variables no soportadas: ${n.join(', ')}` : 'Sin variables no soportadas'); console.log(fs.existsSync(path.join(carpeta, 'next.pid')) ? 'Hay un registro de servidor web (use detener para verificarlo y cerrarlo).' : 'Servidor web: sin registro.'); }
} catch (e) { console.log(e.bloqueo ? `BLOQUEADO: ${e.message}` : `ERROR: ${e.message}`); process.exitCode = 1; }
