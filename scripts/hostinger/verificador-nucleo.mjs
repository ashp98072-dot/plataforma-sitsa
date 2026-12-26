// MIL-ACEL-HOSTINGER-03B — NÚCLEO de la verificación de catálogo del perfil «homologacion-servidor» (SOLO LECTURA).
// Lo usa el SERVICIO VERIFICADOR independiente (`verificador-hom.mjs`), que es el único proceso con las credenciales de `hom_verif`. El proceso web NO las tiene:
// solo comprueba el latido firmado que este servicio emite (ver `src/lib/homologacion/verificar.ts`). Una prueba mantiene `HOM_NUCLEO` igual a `estado.ts`.
import { createHash, timingSafeEqual } from 'node:crypto';
import { inventarioEsquema, huellaDeInventario, compararInventario } from './huella-esquema.mjs';

export const HOM_NUCLEO = Object.freeze({ db: 'hom_sintetico', dbControl: 'hom_control', usuarioVerif: 'hom_verif' });
/** Cuenta verificadora: lectura de catálogos y cuerpos de triggers/rutinas/vistas. TRIGGER es imprescindible en MariaDB para LEER los triggers; por eso la cuenta vive solo en el servicio verificador. */
export const PRIVILEGIOS_VERIFICADOR = Object.freeze(['SELECT', 'TRIGGER', 'EXECUTE', 'SHOW VIEW']);
export const COLUMNAS_MARCA = Object.freeze(['id', 'perfil', 'token_sha256', 'artefacto_sha256', 'sintetico', 'version_servidor', 'puerto', 'datadir', 'hostname', 'huella_esquema', 'tablas', 'creado_en']);
export const COLUMNAS_MANIFIESTO = Object.freeze(['categoria', 'objeto', 'firma']);
export const TRIGGERS_MARCA = Object.freeze(['hom_esquema_sellado_nd', 'hom_esquema_sellado_ni', 'hom_esquema_sellado_nu', 'hom_perfil_origen_nd', 'hom_perfil_origen_ni', 'hom_perfil_origen_nu']);
export const sha256 = (t) => createHash('sha256').update(t).digest('hex');
export const iguales = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const patron = (db) => `\`${db.replace(/[\\_%]/g, (m) => '\\' + m)}\`.*`;

/** Pura: analiza líneas `GRANT … ON … TO …` contra los alcances admitidos (clave = patrón de base). Devuelve fallas. */
export function evaluarConcesiones(lineas, alcances, etiqueta) {
  const f = []; const vistos = new Set();
  for (const l of lineas) {
    const m = /^GRANT ([\s\S]+?) ON ([\s\S]+?) TO /.exec(l);
    if (!m) { f.push(`${etiqueta}: concesión no reconocida`); continue; }
    const privs = m[1].split(',').map((x) => x.trim().toUpperCase()), solo = privs.length === 1 && privs[0] === 'USAGE';
    if (/WITH GRANT OPTION/i.test(l)) f.push(`${etiqueta}: GRANT OPTION`);
    if (m[2] === '*.*') { if (!solo) f.push(`${etiqueta}: permisos globales (${m[1]})`); continue; }
    const a = alcances[m[2]];
    if (!a) { f.push(`${etiqueta}: permisos sobre ${m[2]}`); continue; }
    vistos.add(m[2]);
    const sobran = privs.filter((p) => !a.permitidos.includes(p));
    if (sobran.length) f.push(`${etiqueta}: privilegios no autorizados sobre ${m[2]} (${sobran.join(', ')})`);
    if (a.exactos) { const faltan = a.permitidos.filter((p) => !privs.includes(p)); if (faltan.length) f.push(`${etiqueta}: faltan privilegios sobre ${m[2]} (${faltan.join(', ')})`); }
  }
  for (const k of Object.keys(alcances)) if (!vistos.has(k)) f.push(`${etiqueta}: sin concesión sobre ${k}`);
  return f;
}
export const ALCANCE_VERIF = { [patron(HOM_NUCLEO.db)]: { permitidos: PRIVILEGIOS_VERIFICADOR, exactos: true }, [patron(HOM_NUCLEO.dbControl)]: { permitidos: ['SELECT', 'TRIGGER'], exactos: true } };

/** Comprobaciones PESADAS (cuenta verificadora): huella completa del esquema, estructura y triggers de la marca, permisos de la propia cuenta verificadora. `consulta(sql, params)` → filas. */
export async function evaluarCatalogo(consulta, huellaSellada) {
  const H = HOM_NUCLEO, f = [];
  const [u] = await consulta('SELECT CURRENT_USER() u'); if (String(u.u).split('@')[0] !== H.usuarioVerif) f.push(`cuenta verificadora inesperada ${String(u.u)}`);
  f.push(...evaluarConcesiones((await consulta('SHOW GRANTS FOR CURRENT_USER()')).map((r) => String(Object.values(r)[0])), ALCANCE_VERIF, 'hom_verif'));
  const tablasControl = (await consulta('SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME', [H.dbControl])).map((r) => String(r.t));
  if (tablasControl.join(',') !== 'hom_esquema_sellado,hom_perfil_origen') f.push(`la base de control contiene objetos no previstos (${tablasControl.join(', ') || 'ninguno'})`);
  for (const [tabla, esperadas] of [['hom_perfil_origen', COLUMNAS_MARCA], ['hom_esquema_sellado', COLUMNAS_MANIFIESTO]]) {
    const cols = (await consulta('SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY ORDINAL_POSITION', [H.dbControl, tabla])).map((r) => String(r.c));
    if (cols.join(',') !== esperadas.join(',')) f.push(`la estructura de ${tabla} fue alterada`);
  }
  const trg = await consulta('SELECT TRIGGER_NAME n, ACTION_TIMING ti, EVENT_MANIPULATION ev, ACTION_STATEMENT st FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=? ORDER BY TRIGGER_NAME', [H.dbControl]);
  if (trg.map((r) => String(r.n)).join(',') !== [...TRIGGERS_MARCA].sort().join(',')) f.push('los triggers de protección de la marca y del manifiesto no son los esperados');
  else for (const r of trg) if (String(r.ti) !== 'BEFORE' || !/SIGNAL SQLSTATE '45000'/i.test(String(r.st))) f.push(`el trigger ${String(r.n)} fue alterado`);
  // Manifiesto sellado: debe corresponder EXACTAMENTE a la huella de la marca (no se puede sustituir) y el esquema actual no puede haberlo contradicho.
  const sellado = (await consulta('SELECT categoria cat, objeto obj, firma FROM hom_control.hom_esquema_sellado ORDER BY categoria, objeto')).map((r) => ({ cat: String(r.cat), obj: String(r.obj), firma: String(r.firma) }));
  if (!iguales(huellaDeInventario(sellado), huellaSellada)) f.push('el manifiesto sellado no corresponde a la huella de la marca');
  else {
    const actual = await inventarioEsquema(async (s, p) => consulta(s, p ?? []), H.db);
    const dif = compararInventario(sellado, actual);
    if (dif.length) f.push(`el esquema difiere del sellado: ${dif.join('; ')}`);
  }
  return f;
}
