// Uso: node scripts/hostinger/verificar-paquete.mjs <archivo.zip> [--homologacion]   → código 0 solo si el ZIP no contiene nada privado.
import { existsSync } from 'node:fs';
import { verificarZip } from './paquete.mjs';
const zip = process.argv[2];
if (!zip || !existsSync(zip)) { console.error('Uso: node scripts/hostinger/verificar-paquete.mjs <archivo.zip>'); process.exit(2); }
const perfil = process.argv.includes('--homologacion') ? 'homologacion' : 'productivo';
const r = verificarZip(zip, { perfil });
if (r.violaciones.length) { console.error(`PAQUETE RECHAZADO (${r.violaciones.length} violaciones):`); for (const v of r.violaciones) console.error(`  - ${v.ruta}: ${v.regla}`); process.exit(1); }
console.log(`PAQUETE LIMPIO: ${r.archivos} archivos, 0 violaciones.`);
