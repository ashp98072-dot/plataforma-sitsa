#!/usr/bin/env node
// MIL-ACEL-HOSTINGER-02 — Empaquetador del ARTEFACTO DE HOMOLOGACIÓN. Parte del mismo plan y reglas que el paquete productivo y solo difiere en
// `src/lib/homologacion/artefacto.ts` (identificador hom-<sha256 del contenido>) y en HOMOLOGACION-ENV.txt (sin secretos). Verifica el ZIP con el perfil «homologacion».
// Uso: node scripts/hostinger/pack-homologacion.mjs [salida.zip]   → imprime `ARTEFACTO=hom-…` y escribe <salida>.id (fuera del ZIP).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepararStage, verificarZip } from './paquete.mjs';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const salida = resolve(process.argv[2] ?? join(raiz, 'dist-hostinger', 'homologacion-servidor.zip'));
const NOTA = ['ARTEFACTO DE HOMOLOGACIÓN — no es producción.', 'Variables (en un archivo FUERA de este paquete, generado por «homologacion-servidor.mjs preparar»):', '  DB_HOST DB_PORT DB_USER=hom_app DB_PASSWORD DB_NAME=hom_sintetico AUTH_SECRET HOM_VERIF_CLAVE_PUBLICA HOM_LATIDO_RUTA (el servicio verificador independiente conserva sus credenciales aparte: hom-verificador.env; el web NO las recibe)', '  HOM_ARTEFACTO_ID (el de este paquete) HOM_TOKEN MIL_LAB_PERFIL=homologacion-servidor MIL06_ESTADOS_LAB=si FEL_ANULACION_SIMULADA=LABORATORIO NODE_ENV=production', 'No definir variables de correo, certificadores ni servicios externos: el perfil se niega a arrancar.', ''].join('\n');

mkdirSync(dirname(salida), { recursive: true }); if (existsSync(salida)) rmSync(salida, { force: true });
const stage = mkdtempSync(join(tmpdir(), 'hom-pack-'));
try {
  const plan = prepararStage(raiz, stage);
  const h = createHash('sha256'); for (const f of plan) { if (f === 'src/lib/homologacion/artefacto.ts') continue; h.update(f + '\0'); h.update(readFileSync(join(stage, f))); }
  const id = `hom-${h.digest('hex')}`;
  const ruta = join(stage, 'src/lib/homologacion/artefacto.ts'), orig = readFileSync(ruta, 'utf8');
  const nuevo = orig.replace(/export const ARTEFACTO_HOMOLOGACION: string \| null = null;/, `export const ARTEFACTO_HOMOLOGACION: string | null = "${id}";`);
  if (nuevo === orig) throw new Error('artefacto.ts no tiene la forma esperada (null): no se genera el paquete de homologación');
  writeFileSync(ruta, nuevo); writeFileSync(join(stage, 'HOMOLOGACION-ENV.txt'), NOTA); writeFileSync(join(stage, 'HOSTINGER-ENV.txt'), NOTA);
  execFileSync('zip', ['-q', '-r', salida, '.'], { cwd: stage, stdio: 'inherit' });
  const inf = verificarZip(salida, { perfil: 'homologacion' });
  if (inf.violaciones.length) { rmSync(salida, { force: true }); throw new Error('ZIP de homologación rechazado:\n' + inf.violaciones.map(v => `  - ${v.ruta}: ${v.regla}`).join('\n')); }
  writeFileSync(`${salida}.id`, id + '\n');
  console.log(`ARTEFACTO=${id}\nVerificado: ${inf.archivos} archivos, 0 violaciones.\nListo: ${salida}`);
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { rmSync(stage, { recursive: true, force: true }); }
