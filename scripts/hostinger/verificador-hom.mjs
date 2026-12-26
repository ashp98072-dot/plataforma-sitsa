// MIL-ACEL-HOSTINGER-03B — SERVICIO VERIFICADOR independiente del perfil «homologacion-servidor».
//
// Es el ÚNICO proceso que conoce las credenciales de `hom_verif` (lectura de catálogos y cuerpos de triggers). El proceso web NO las recibe ni las puede leer:
// solo comprueba el LATIDO que este servicio publica, firmado con Ed25519 (la clave privada vive solo aquí; el web tiene la pública). Si el servicio se detiene, el
// latido envejece y el web termina (código 78); si encuentra una alteración, firma un latido «ok:false» y el web termina. El servicio es SOLO LECTURA: toda consulta pasa
// por `soloLectura` (únicamente SELECT/SHOW, una sentencia) y su única escritura es el archivo de latido (atómico), en un directorio que el web solo puede leer.
//
//   node verificador-hom.mjs --env=<hom-verificador.env> --latido=<directorio> --artefacto=<hom-…> [--intervalo=120] [--una-vez]
//   node verificador-hom.mjs --generar-claves            (imprime CLAVE_PUBLICA y CLAVE_PRIVADA en base64; las usa «preparar»)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { evaluarCatalogo, sha256, HOM_NUCLEO } from './verificador-nucleo.mjs';

export const VERSION_LATIDO = 1;
const cadena = ({ artefacto_sha256, huella, ts, ok }) => `v${VERSION_LATIDO}|${artefacto_sha256}|${huella}|${ts}|${ok ? 1 : 0}`;
export function generarClaves() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publica: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), privada: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') };
}
export function firmarLatido(datos, privadaB64) {
  const clave = crypto.createPrivateKey({ key: Buffer.from(privadaB64, 'base64'), format: 'der', type: 'pkcs8' });
  return { v: VERSION_LATIDO, ...datos, firma: crypto.sign(null, Buffer.from(cadena(datos)), clave).toString('base64') };
}
/** Consulta restringida: SOLO una sentencia SELECT o SHOW. Cualquier otra cosa se rechaza ANTES de llegar a la base. */
export function soloLectura(consulta) {
  return async (sql, params) => {
    if (!/^\s*(SELECT|SHOW)\b/i.test(sql) || /;\s*\S/.test(sql) || /\bINTO\s+(OUTFILE|DUMPFILE)\b/i.test(sql) || /\bFOR\s+UPDATE\b|\bLOCK\s+IN\s+SHARE\b/i.test(sql)) throw new Error('consulta no permitida: la cuenta verificadora es de solo lectura');
    return consulta(sql, params);
  };
}
/** Una verificación completa. Devuelve el latido SIN firmar: { artefacto_sha256, huella, ts, ok, fallas }. */
export async function verificarUnaVez(consulta, artefacto, ahora = () => Math.floor(Date.now() / 1000)) {
  const q = soloLectura(consulta), fallas = [];
  let huella = '';
  try {
    const [marca] = await q(`SELECT perfil, artefacto_sha256, sintetico, huella_esquema FROM ${HOM_NUCLEO.dbControl}.hom_perfil_origen WHERE id=1`);
    if (!marca) fallas.push('marca persistida ausente');
    else {
      huella = String(marca.huella_esquema);
      if (marca.perfil !== 'homologacion-servidor' || Number(marca.sintetico) !== 1) fallas.push('la marca no declara procedencia sintética del perfil');
      if (String(marca.artefacto_sha256) !== sha256(artefacto)) fallas.push('el artefacto no corresponde a la marca de la base');
      fallas.push(...await evaluarCatalogo(q, huella));
    }
  } catch (e) { fallas.push(`error de verificación: ${e.message}`); }
  return { artefacto_sha256: sha256(artefacto), huella, ts: ahora(), ok: fallas.length === 0, fallas };
}
/** Publicación atómica del latido (escribir y renombrar): el web nunca lee un archivo a medias. */
export function publicarLatido(dir, latido) {
  const destino = path.join(dir, 'latido.json'), tmp = `${destino}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(latido), { mode: 0o644 }); fs.renameSync(tmp, destino);
}
export function leerEnv(archivo) {
  return Object.fromEntries(fs.readFileSync(archivo, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

async function principal() {
  const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || 'si']; }));
  if (arg['generar-claves']) { const k = generarClaves(); console.log(`CLAVE_PUBLICA=${k.publica}\nCLAVE_PRIVADA=${k.privada}`); return; }
  const cfg = leerEnv(arg.env), artefacto = arg.artefacto || process.env.HOM_ARTEFACTO_ID;
  if (!arg.latido || !/^hom-[a-f0-9]{64}$/.test(artefacto ?? '') || !cfg.HOM_VERIF_PASSWORD || !cfg.HOM_VERIF_CLAVE_PRIVADA) throw new Error('uso: --env=<archivo> --latido=<dir> --artefacto=hom-… (el archivo debe traer HOM_VERIF_PASSWORD y HOM_VERIF_CLAVE_PRIVADA)');
  if (cfg.HOM_VERIF_USER !== HOM_NUCLEO.usuarioVerif) throw new Error('HOM_VERIF_USER debe ser hom_verif');
  const mysql = (await import('mysql2/promise')).default, intervalo = Number(arg.intervalo || 120) * 1000;
  fs.mkdirSync(arg.latido, { recursive: true });
  const ciclo = async () => {
    let c;
    try {
      c = await mysql.createConnection({ host: cfg.DB_HOST || '127.0.0.1', port: Number(cfg.DB_PORT || 3306), user: cfg.HOM_VERIF_USER, password: cfg.HOM_VERIF_PASSWORD, connectTimeout: 10000 });
      const datos = await verificarUnaVez(async (sql, params) => (await c.query(sql, params ?? []))[0], artefacto);
      publicarLatido(arg.latido, firmarLatido(datos, cfg.HOM_VERIF_CLAVE_PRIVADA));
      console.log(`[verificador] ${new Date().toISOString()} ${datos.ok ? 'OK' : 'FALLA: ' + datos.fallas.join(' | ')}`);
      return datos.ok;
    } catch (e) {
      // Sin base no hay latido nuevo: el anterior envejece y el web termina. No se firma nada que no se haya comprobado.
      console.error(`[verificador] error: ${e.message}`); return false;
    } finally { await c?.end().catch(() => null); }
  };
  const ok = await ciclo();
  if (arg['una-vez']) process.exit(ok ? 0 : 1);
  setInterval(ciclo, intervalo);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) principal().catch((e) => { console.error(e.message); process.exit(1); });
