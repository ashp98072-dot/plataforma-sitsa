// MIL-ACEL-HOSTINGER-01 — Empaquetado SEGURO para Hostinger.
// Principio: LISTA PERMITIDA (solo entra lo necesario para compilar y ejecutar) + reglas de DENEGACIÓN en cualquier profundidad + escaneo de contenido.
// Si cualquier archivo seleccionado viola una regla, el empaquetado FALLA (fail-closed) y no se genera el ZIP.
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve, sep } from 'node:path';

/** Entradas de la raíz que sí viajan en el paquete. */
export const RAIZ_PERMITIDA = Object.freeze(['src', 'public', 'sql', 'package.json', 'package-lock.json', 'next.config.ts', 'tsconfig.json', 'postcss.config.mjs', 'next-env.d.ts', 'DEPLOY-HOSTINGER.md', 'env.hostinger.example']);
/** Scripts imprescindibles; además entra la CLAUSURA de los scripts que el código de `src` importa (se calcula, no se enumera a mano). */
export const SCRIPTS_BASE = Object.freeze(['scripts/start-hostinger.mjs', 'scripts/next-command.mjs', 'scripts/sandbox-config.mjs', 'scripts/init-db.mjs']);

const PRUEBA = /\.(test|spec)\.(ts|tsx|mts|mjs|js)$/;
/** Carpetas que no pueden aparecer en NINGUNA profundidad. */
const SEGMENTOS_PROHIBIDOS = new Set(['.lab-homologacion', 'artifacts', 'C:', '__pycache__', '.git', '.github', '.claude', 'node_modules', '.next', 'dist-hostinger', 'uploads', 'coverage', '.builds', '.vscode', '.idea', '.vercel']);
/** Carpetas de documentación/evidencias/infraestructura: prohibidas fuera del código fuente (src/ y scripts/ tienen carpetas legítimas con esos nombres, p. ej. rutas «evidencias»). */
const SEGMENTOS_FUERA_DE_CODIGO = new Set(['docs', 'infra', 'ci', 'lab', 'evidence', 'evidencias', 'logs']);
const NOMBRES_PROHIBIDOS = new Set(['usuarios.txt', 'auth.secret', 'base-sintetica.sql', 'base-temporal.txt', 'insumos.json', 'sembrado.log', 'next.log', 'next.pid', '.npmrc', '.netrc', '.htpasswd', 'id_rsa', 'id_ed25519', 'credentials.json', 'service-account.json']);
const EXTENSIONES_PROHIBIDAS = /\.(log|pid|pem|key|pfx|p12|jks|keystore|bak|dump|sqlite|sqlite3|db|zip|tar|gz|tgz|7z|rar|swp|orig|rej)$/i;
const TEXTO = /\.(ts|tsx|mts|js|mjs|cjs|json|txt|md|sql|yml|yaml|conf|sh|ps1|css|html|example|env|ini|cfg|toml)$|^[^.]+$/i;
const MAX_ESCANEO = 4 * 1024 * 1024;

/** Reglas de contenido: cada una devuelve true si el TEXTO contiene algo que no debe viajar. */
const REGLAS_CONTENIDO = [
  ['clave privada', t => /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/.test(t)],
  ['token de GitHub', t => /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/.test(t)],
  ['credencial de AWS', t => /\bAKIA[0-9A-Z]{16}\b/.test(t)],
  ['secreto asignado en formato de archivo de entorno', t => /^\s*(?:export\s+)?(?:DB_PASSWORD|AUTH_SECRET|PORTAL_CREDENTIALS_KEY|SMTP_PASSWORD|MAIL_PASSWORD|FEL_[A-Z0-9_]*(?:CLAVE|PASSWORD|LLAVE|TOKEN|SECRET)|LAB_DB_PASSWORD|LAB_DB_ROOT_PASSWORD)\s*=\s*(?!tu_|secreto|cambia|changeme|xxx|<|\.\.\.|\s*$|["']?\s*["']?\s*$)[^\s#]{8,}/im.test(t)],
];
/** Un archivo .sql solo viaja dentro de `sql/` y nunca si parece un volcado de datos. */
const MARCAS_VOLCADO = /^-- (?:MariaDB|MySQL) dump|^-- Dump completed|^\/\*M?!999999\\- enable the sandbox mode \*\//m;

const aPosix = r => r.split(sep).join('/');
const esTexto = ruta => TEXTO.test(posix.basename(ruta));

function recorrer(raiz, rel, salida) {
  const abs = join(raiz, rel);
  const st = lstatSync(abs);
  if (st.isSymbolicLink()) return;
  if (st.isDirectory()) { for (const n of readdirSync(abs).sort()) recorrer(raiz, rel ? `${rel}/${n}` : n, salida); }
  else if (st.isFile()) salida.push(rel);
}

/** Scripts (relativos a la raíz) que el código de producción de `src` importa, con su clausura transitiva. */
export function clausuraDeScripts(raiz, archivosSrc) {
  const hechos = new Set(), cola = [];
  const importa = (desde, texto) => {
    for (const m of texto.matchAll(/(?:from|import\s*\(|import)\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const objetivo = posix.normalize(posix.join(posix.dirname(desde), m[1]));
      if (/^scripts\/.+\.(?:mjs|js|cjs)$/.test(objetivo) && existsSync(join(raiz, objetivo)) && !hechos.has(objetivo)) { hechos.add(objetivo); cola.push(objetivo); }
    }
  };
  for (const f of archivosSrc) if (/\.(ts|tsx|mts|js|mjs)$/.test(f)) importa(f, readFileSync(join(raiz, f), 'utf8'));
  for (const f of SCRIPTS_BASE) { if (existsSync(join(raiz, f)) && !hechos.has(f)) { hechos.add(f); cola.push(f); } }
  while (cola.length) { const f = cola.shift(); importa(f, readFileSync(join(raiz, f), 'utf8')); }
  return [...hechos].sort();
}

/** Lista (rutas relativas, con «/») de lo que entraría en el paquete. NO aplica las reglas de denegación: eso lo hace `verificarArchivos`. */
export function planDelPaquete(raiz) {
  const candidatos = [];
  for (const e of RAIZ_PERMITIDA) if (existsSync(join(raiz, e))) recorrer(raiz, e, candidatos);
  const src = candidatos.filter(f => f.startsWith('src/') && !PRUEBA.test(f));
  const scripts = clausuraDeScripts(raiz, src);
  const resto = candidatos.filter(f => !f.startsWith('src/'));
  return [...new Set([...src, ...resto, ...scripts])].sort();
}

/** Aplica TODAS las reglas de denegación a una lista de rutas. `leer(ruta)` devuelve el Buffer del archivo (o null si no existe). */
export function verificarArchivos(rutas, leer) {
  const violaciones = [];
  const v = (ruta, regla) => violaciones.push({ ruta, regla });
  for (const ruta of rutas) {
    const partes = ruta.split('/'), nombre = partes[partes.length - 1];
    const seg = partes.slice(0, -1).find(p => SEGMENTOS_PROHIBIDOS.has(p)); if (seg) v(ruta, `carpeta prohibida «${seg}»`);
    if (!['src', 'scripts'].includes(partes[0])) { const s2 = partes.find(p => SEGMENTOS_FUERA_DE_CODIGO.has(p)); if (s2) v(ruta, `carpeta de documentación/infraestructura «${s2}»`); }
    if (partes.length === 1 && SEGMENTOS_PROHIBIDOS.has(nombre)) v(ruta, `carpeta prohibida «${nombre}»`);
    if (/^\.env/i.test(nombre)) v(ruta, 'archivo de entorno');
    if (NOMBRES_PROHIBIDOS.has(nombre)) v(ruta, `archivo privado «${nombre}»`);
    if (EXTENSIONES_PROHIBIDAS.test(nombre)) v(ruta, 'extensión prohibida (bitácora, clave, volcado, comprimido o base local)');
    if (/\.sql$/i.test(nombre) && partes[0] !== 'sql' && !(partes[0] === 'src' && partes.includes('sql'))) v(ruta, 'SQL fuera de sql/ o src/**/sql/ (posible volcado)');
    if (PRUEBA.test(nombre) && partes[0] === 'src') v(ruta, 'archivo de prueba');
    if (/(?:^|[-_.])(?:dump|volcado|backup|respaldo)(?:[-_.]|$)/i.test(nombre)) v(ruta, 'nombre de volcado o respaldo');
    const buf = leer(ruta); if (buf === null) { v(ruta, 'no se pudo leer'); continue; }
    if (buf.length <= MAX_ESCANEO && esTexto(ruta)) {
      const t = buf.toString('utf8');
      for (const [nombreRegla, f] of REGLAS_CONTENIDO) if (f(t)) v(ruta, `contenido: ${nombreRegla}`);
      if (/\.sql$/i.test(nombre) && MARCAS_VOLCADO.test(t)) v(ruta, 'contenido: volcado de base de datos');
    }
    if (/\.sql$/i.test(nombre) && buf.length > 20 * 1024 * 1024) v(ruta, 'SQL de más de 20 MB (posible volcado)');
  }
  return violaciones;
}

export const leerDe = raiz => ruta => { try { return readFileSync(join(raiz, ruta)); } catch { return null; } };

/** Copia el plan a `stage` verificando ANTES: si hay violaciones lanza y no copia nada. Devuelve la lista copiada. */
export function prepararStage(raiz, stage) {
  const plan = planDelPaquete(raiz);
  const viol = verificarArchivos(plan, leerDe(raiz));
  if (viol.length) { const e = new Error(`Paquete RECHAZADO: ${viol.length} violación(es)\n` + viol.map(x => `  - ${x.ruta}: ${x.regla}`).join('\n')); e.violaciones = viol; throw e; }
  for (const f of plan) { const d = join(stage, f); mkdirSync(dirname(d), { recursive: true }); cpSync(join(raiz, f), d); }
  return plan;
}
export const lista = raiz => { const o = []; recorrer(resolve(raiz), '', o); return o.map(aPosix); };

/** Verifica el contenido REAL de un ZIP: lo extrae en una carpeta temporal y aplica las mismas reglas al contenido extraído. */
export function verificarZip(zipPath) {
  const tmp = mkdtempSync(join(tmpdir(), 'sitsa-verif-'));
  try {
    if (process.platform === 'win32') execFileSync('tar', ['-xf', zipPath, '-C', tmp], { stdio: 'ignore' });
    else execFileSync('unzip', ['-q', '-o', zipPath, '-d', tmp], { stdio: 'ignore' });
    const rutas = lista(tmp);
    return { archivos: rutas.length, violaciones: verificarArchivos(rutas, leerDe(tmp)) };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
