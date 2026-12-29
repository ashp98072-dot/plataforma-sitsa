// UAT-04 · Carga COMPLEMENTARIA de configuración contable/tesorería SINTÉTICA para una base de homologación YA poblada (y posiblemente sellada).
// Solo DML (INSERT), una transacción, NUNCA sobrescribe: cada elemento se clasifica NUEVO / IGUAL / CONFLICTO; ante cualquier CONFLICTO no se escribe nada.
// No toca: usuarios, credenciales, sello, manifiesto, privilegios, triggers, claves foráneas, asientos, eventos ni transacciones de Tesorería existentes.
// Configura (reutilizando los escenarios de pruebas ya verificadas en CI: cierre-operaciones-reales.db.test.ts / motor-endurecimiento.db.test.ts):
//   · moneda GTQ y configuración GTQ/GTQ por entidad;
//   · roles contables PROVEEDORES, BANCOS y TRANSITO_BANCARIO → cuentas sintéticas ya existentes de la semilla (2101, 1101, 1105);
//   · reglas SINTETICAS TES_DESEMBOLSO_EMITIDO (Dr PROVEEDORES / Cr TRANSITO_BANCARIO) y TES_DESEMBOLSO_LIQUIDADO (Dr TRANSITO_BANCARIO / Cr BANCOS).
// NO aprueba reglas ni políticas contables o fiscales reales: son SINTÉTICAS y solo valen en una base marcada como laboratorio (cont_motor_laboratorio).
// La política de Tesorería (segregación, voucher, contabilización) NO se crea ni cambia aquí: la define quien prueba desde la pantalla.
// Uso:  node scripts/hostinger/sembrar-complemento-financiero.mjs [--ensayo] [--entidades=10,11,20] [--sin-latido]
// Variables: las mismas que sembrar-homologacion.mjs (HOM_DB_PORT, HOM_SECRETOS, HOM_DATADIR, HOM_LATIDO_RUTA).
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { Bloqueo, PERFIL, cfgDeEntorno, leerSecretos, validarIdentidadYMarca, leerLatido, esperarLatido, clasificarLatido, codigoSalida } from './sembrar-homologacion.mjs';

/** Semilla verificada en CI (REGLAS_TES_SINTETICAS de src/lib/tesoreria/contabilizacion.ts). */
export const MONEDA = 'GTQ';
export const ROLES_PLAN = [['PROVEEDORES', '2101', 'Pasivo'], ['BANCOS', '1101', 'Activo'], ['TRANSITO_BANCARIO', '1105', 'Activo']];
export const REGLAS_PLAN = [
  ['TES_DESEMBOLSO_EMITIDO', [['PROVEEDORES', 'DEBE', 'MONTO'], ['TRANSITO_BANCARIO', 'HABER', 'MONTO']]],
  ['TES_DESEMBOLSO_LIQUIDADO', [['TRANSITO_BANCARIO', 'DEBE', 'MONTO'], ['BANCOS', 'HABER', 'MONTO']]],
];
export const ENTIDADES_DEFECTO = [[1, 10], [1, 11], [2, 20]];
const TABLAS_VIGILADAS = ['cont_asientos', 'cont_asiento_detalle', 'cont_eventos', 'tes_desembolsos', 'tes_eventos', 'usuarios', 'cont_cuentas', 'cont_cuentas_bancarias', 'cont_periodos'];
const TABLAS_PREEXISTENTES_INTACTAS = { cont_cuentas_rol: 'empresa_id,entidad_id,rol,cuenta_id,activa', cont_reglas: 'id,empresa_id,entidad_id,tipo_evento,version,estado,moneda', cont_regla_lineas: 'id,regla_id,orden,rol,lado,concepto', cont_moneda_config: 'empresa_id,entidad_id,moneda_funcional,moneda_operativa', cont_monedas: '', cont_moneda_historial: '', tes_politica_entidad: '' };

const n = async (c, sql, p = []) => Number((await c.query(sql, p))[0][0].n);
/** Huella REAL por fila (SHA-256 del contenido completo de cada fila): permite comprobar que cada fila preexistente sigue IDÉNTICA, no solo que el conteo coincide. null = la tabla no existe en este esquema. */
const huellaFilas = async (c, t) => {
  try { const [rows] = await c.query(`SELECT * FROM ${t}`); return new Set(rows.map((r) => crypto.createHash('sha256').update(JSON.stringify(r)).digest('hex'))); }
  catch (e) { if (e && e.code === 'ER_NO_SUCH_TABLE') return null; throw e; }
};
/** Fase de LECTURA: clasifica cada elemento. No escribe. */
export async function planificar(c, entidades) {
  const acciones = [], conflictos = [], omitidos = [];
  for (const t of ['cont_monedas', 'cont_moneda_config', 'cont_cuentas_rol', 'cont_reglas', 'cont_regla_lineas', 'cont_moneda_historial', 'cont_motor_laboratorio']) {
    try { await c.query(`SELECT 1 FROM ${t} LIMIT 1`); } catch (e) { throw new Bloqueo(`falta la tabla ${t} (${e.code ?? e.message}): el esquema no es el consolidado esperado.`); }
  }
  if ((await n(c, 'SELECT COUNT(*) n FROM cont_motor_laboratorio')) < 1) throw new Bloqueo('la base NO está marcada como laboratorio (cont_motor_laboratorio vacío): las reglas SINTETICAS no serían utilizables y esta carga no crea esa marca.');
  for (const [emp, ent] of entidades) {
    const [e] = await c.query('SELECT activa FROM cont_entidades WHERE empresa_id=? AND id=?', [emp, ent]);
    if (!e.length) { omitidos.push(`entidad ${ent} (empresa ${emp}) no existe: se omite`); continue; }
    const etq = `E${ent}`;
    // moneda
    const [m] = await c.query('SELECT activa FROM cont_monedas WHERE empresa_id=? AND entidad_id=? AND codigo=?', [emp, ent, MONEDA]);
    if (!m.length) acciones.push({ tipo: 'moneda', emp, ent, estado: 'NUEVO', detalle: `${etq}: moneda ${MONEDA}` });
    else if (Number(m[0].activa) !== 1) conflictos.push(`${etq}: la moneda ${MONEDA} existe inactiva; no se reactiva automáticamente`);
    else acciones.push({ tipo: 'moneda', emp, ent, estado: 'IGUAL', detalle: `${etq}: moneda ${MONEDA}` });
    // configuración monetaria
    const [cf] = await c.query('SELECT moneda_funcional f, moneda_operativa o FROM cont_moneda_config WHERE empresa_id=? AND entidad_id=?', [emp, ent]);
    if (!cf.length) acciones.push({ tipo: 'config', emp, ent, estado: 'NUEVO', detalle: `${etq}: configuración ${MONEDA}/${MONEDA}` });
    else if (cf[0].f === MONEDA && cf[0].o === MONEDA) acciones.push({ tipo: 'config', emp, ent, estado: 'IGUAL', detalle: `${etq}: configuración ${MONEDA}/${MONEDA}` });
    else conflictos.push(`${etq}: ya tiene configuración monetaria ${cf[0].f}/${cf[0].o} distinta de ${MONEDA}/${MONEDA}; no se sobrescribe`);
    // roles
    const cuentas = {};
    for (const [rol, codigo, tipoCta] of ROLES_PLAN) {
      const [cu] = await c.query('SELECT id, tipo, activa FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?', [emp, ent, codigo]);
      if (!cu.length || cu[0].tipo !== tipoCta || Number(cu[0].activa) !== 1) { conflictos.push(`${etq}: falta la cuenta sintética ${codigo} (${tipoCta}, activa) para el rol ${rol}; no se crean cuentas contables aquí`); continue; }
      cuentas[rol] = Number(cu[0].id);
      const [ro] = await c.query('SELECT cuenta_id, activa FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol=?', [emp, ent, rol]);
      if (!ro.length) acciones.push({ tipo: 'rol', emp, ent, rol, cuentaId: cuentas[rol], estado: 'NUEVO', detalle: `${etq}: rol ${rol} → ${codigo}` });
      else if (Number(ro[0].cuenta_id) === cuentas[rol] && Number(ro[0].activa) === 1) acciones.push({ tipo: 'rol', emp, ent, rol, estado: 'IGUAL', detalle: `${etq}: rol ${rol} → ${codigo}` });
      else conflictos.push(`${etq}: el rol ${rol} ya apunta a otra cuenta (o está inactivo); no se sobrescribe`);
    }
    // reglas
    for (const [tipoEv, lineas] of REGLAS_PLAN) {
      const [rs] = await c.query("SELECT id, version, estado, moneda FROM cont_reglas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? ORDER BY version DESC", [emp, ent, tipoEv]);
      const vigente = rs.find((r) => ['APROBADA', 'SINTETICA'].includes(r.estado));
      if (!vigente) acciones.push({ tipo: 'regla', emp, ent, tipoEv, lineas, version: (rs[0]?.version ?? 0) + 1, estado: 'NUEVO', detalle: `${etq}: regla SINTETICA ${tipoEv}` });
      else {
        const [ls] = await c.query('SELECT rol, lado, concepto FROM cont_regla_lineas WHERE empresa_id=? AND entidad_id=? AND regla_id=? ORDER BY orden', [emp, ent, vigente.id]);
        const igual = vigente.moneda === MONEDA && ls.length === lineas.length && ls.every((l, i) => l.rol === lineas[i][0] && l.lado === lineas[i][1] && l.concepto === lineas[i][2]);
        if (igual) acciones.push({ tipo: 'regla', emp, ent, tipoEv, estado: 'IGUAL', detalle: `${etq}: regla ${vigente.estado} ${tipoEv} v${vigente.version}` });
        else conflictos.push(`${etq}: ya existe una regla ${vigente.estado} v${vigente.version} para ${tipoEv} con otra definición; no se sobrescribe ni se versiona sobre ella`);
      }
    }
  }
  return { acciones, conflictos, omitidos };
}

async function aplicar(c, plan, actor) {
  for (const a of plan.acciones.filter((x) => x.estado === 'NUEVO')) {
    if (a.tipo === 'moneda') { await c.query("INSERT INTO cont_monedas (empresa_id, entidad_id, codigo, nombre, decimales, activa, creado_por) VALUES (?,?,?,?,2,1,?)", [a.emp, a.ent, MONEDA, 'Quetzal (sintética)', actor]); }
    else if (a.tipo === 'config') {
      await c.query('INSERT INTO cont_moneda_config (empresa_id, entidad_id, moneda_funcional, moneda_operativa, actualizado_por) VALUES (?,?,?,?,?)', [a.emp, a.ent, MONEDA, MONEDA, actor]);
      await c.query("INSERT INTO cont_moneda_historial (empresa_id, entidad_id, objeto, referencia, accion, detalle, usuario_id) VALUES (?,?,'CONFIG',?,'SEMILLA',?,?)", [a.emp, a.ent, MONEDA, JSON.stringify({ origen: 'complemento-financiero-sintetico', funcional: MONEDA, operativa: MONEDA }), actor]);
    } else if (a.tipo === 'rol') { await c.query('INSERT INTO cont_cuentas_rol (empresa_id, entidad_id, rol, cuenta_id) VALUES (?,?,?,?)', [a.emp, a.ent, a.rol, a.cuentaId]); }
    else if (a.tipo === 'regla') {
      const [r] = await c.query("INSERT INTO cont_reglas (empresa_id, entidad_id, tipo_evento, version, estado, moneda, creado_por) VALUES (?,?,?,?,'SINTETICA',?,?)", [a.emp, a.ent, a.tipoEv, a.version, MONEDA, actor]);
      let orden = 0; for (const [rol, lado, concepto] of a.lineas) await c.query('INSERT INTO cont_regla_lineas (empresa_id, entidad_id, regla_id, orden, rol, lado, concepto) VALUES (?,?,?,?,?,?,?)', [a.emp, a.ent, r.insertId, ++orden, rol, lado, concepto]);
    }
  }
}

export async function complementar(cfg, { ensayo = false, entidades = ENTIDADES_DEFECTO, esperarLatidoNuevo = true, log = console.log, conectar = (o) => mysql.createConnection(o) } = {}) {
  const s = leerSecretos(cfg.secretos);
  if (s.DB_USER !== PERFIL.usuario || s.DB_NAME !== PERFIL.db) throw new Bloqueo('hom-secretos.env no corresponde al perfil (hom_app / hom_sintetico).');
  const c = await conectar({ host: cfg.host, port: cfg.puerto, user: s.DB_USER, password: s.DB_PASSWORD, database: PERFIL.db, multipleStatements: false, connectTimeout: 15000 });
  try {
    const { modo } = await validarIdentidadYMarca(c, cfg, s);
    log(`  [OK]    identidad, marca sintética (${modo}) y claves foráneas activas verificadas`);
    if ((await n(c, 'SELECT COUNT(*) n FROM empresas')) < 1) throw new Bloqueo('la base no tiene empresas: ejecute primero la carga inicial (sembrar-homologacion.mjs).');
    const [[ad]] = await c.query("SELECT id FROM usuarios WHERE id=7090 AND username='admin_hom'").then((r) => [[r[0][0] ?? null]]);
    const actor = ad?.id ? 7090 : Number((await c.query('SELECT MIN(id) id FROM usuarios'))[0][0].id);
    const latidoAntes = cfg.latido ? leerLatido(cfg.latido, s.HOM_VERIF_CLAVE_PUBLICA ?? '') : null;
    await c.query('START TRANSACTION');
    let plan, huellas0;
    try {
      huellas0 = { vig: {}, intactas: {} };
      for (const t of TABLAS_VIGILADAS) huellas0.vig[t] = await huellaFilas(c, t);
      for (const t of Object.keys(TABLAS_PREEXISTENTES_INTACTAS)) huellas0.intactas[t] = await huellaFilas(c, t);
      plan = await planificar(c, entidades);
      if (plan.conflictos.length) throw new Bloqueo(`CONFLICTO con configuración existente (no se sobrescribe; no se escribió nada):\n   - ${plan.conflictos.join('\n   - ')}`);
      const nuevos = plan.acciones.filter((x) => x.estado === 'NUEVO');
      await aplicar(c, plan, actor);
      // Postcondiciones: lo planificado como NUEVO ya es IGUAL; nada preexistente cambió; Tesorería y contabilidad no se movieron; FK activas
      const post = await planificar(c, entidades);
      if (post.conflictos.length || post.acciones.some((x) => x.estado !== 'IGUAL')) throw new Bloqueo('la configuración resultante no es la esperada; se deshace todo.');
      // Comprobación EFECTIVA por fila: las tablas de negocio quedan idénticas; en las tablas de configuración toda fila preexistente sigue idéntica (solo pueden AÑADIRSE filas).
      for (const t of TABLAS_VIGILADAS) { const d = await huellaFilas(c, t), a0 = huellas0.vig[t]; if ((a0 === null) !== (d === null) || (a0 && (a0.size !== d.size || [...a0].some((h) => !d.has(h))))) throw new Bloqueo(`la carga modificó ${t}; se deshace todo.`); }
      for (const t of Object.keys(TABLAS_PREEXISTENTES_INTACTAS)) { const d = await huellaFilas(c, t), a0 = huellas0.intactas[t]; if (a0 && (!d || [...a0].some((h) => !d.has(h)))) throw new Bloqueo(`la carga alteró una fila preexistente de ${t}; se deshace todo.`); }
      const [[fk]] = await c.query('SELECT @@foreign_key_checks fk'); if (Number(fk.fk) !== 1) throw new Bloqueo('foreign_key_checks cambió durante la carga; se deshace todo.');
      const resumen = { nuevos: nuevos.length, iguales: plan.acciones.length - nuevos.length, detalle: plan.acciones.map((x) => `${x.estado} ${x.detalle}`), omitidos: plan.omitidos };
      if (ensayo) { await c.query('ROLLBACK'); log(`  [OK]    ENSAYO: ${nuevos.length} elemento(s) nuevo(s) se cargarían; todo deshecho (ROLLBACK)`); return { ensayo: true, cargaConfirmada: false, ...resumen, verificacion: { estado: 'ENSAYO', detalle: 'ensayo: nada que verificar.' } }; }
      await c.query('COMMIT');
      log(`  [OK]    carga confirmada: ${nuevos.length} elemento(s) nuevo(s), ${resumen.iguales} ya existían idénticos`);
      for (const o of plan.omitidos) log(`  [AVISO] ${o}`);
      let verificacion;
      if (!nuevos.length) verificacion = { estado: 'NO_APLICA', detalle: 'no hubo cambios: nada que verificar.' };
      else if (!cfg.latido) verificacion = { estado: 'NO_CONFIGURADA', detalle: 'HOM_LATIDO_RUTA no definida: compruebe el latido con «node scripts/hostinger/verificador-hom.mjs --una-vez …».' };
      else if (!esperarLatidoNuevo) verificacion = { estado: 'OMITIDA', detalle: 'se pidió no esperar el latido.' };
      else { log('  ...    esperando el siguiente latido firmado del verificador'); verificacion = clasificarLatido(await esperarLatido(cfg, s, Math.max(Math.floor(Date.now() / 1000) - 1, latidoAntes?.ts ?? 0), { log, limiteMs: cfg.limiteLatidoMs ?? 240000, paso: cfg.pasoLatidoMs ?? 5000 })); }
      log(`  [${verificacion.estado === 'CONFIRMADA' || verificacion.estado === 'NO_APLICA' ? 'OK' : verificacion.estado === 'FALLIDA' ? 'FALLA' : 'AVISO'}]  CARGA CONFIRMADA; verificación posterior: ${verificacion.estado} — ${verificacion.detalle}`);
      return { ensayo: false, cargaConfirmada: true, ...resumen, verificacion };
    } catch (e) { await c.query('ROLLBACK').catch(() => null); throw e; }
  } finally { await c.end().catch(() => null); }
}

async function main() {
  const args = process.argv.slice(2), cfg = cfgDeEntorno();
  const ent = args.find((a) => a.startsWith('--entidades='));
  const entidades = ent ? ENTIDADES_DEFECTO.filter(([, e]) => ent.slice(11).split(',').map(Number).includes(e)) : ENTIDADES_DEFECTO;
  if (!entidades.length) throw new Bloqueo('--entidades no coincide con ninguna entidad sintética (10, 11, 20).');
  const r = await complementar(cfg, { ensayo: args.includes('--ensayo'), entidades, esperarLatidoNuevo: !args.includes('--sin-latido') });
  for (const d of r.detalle) console.log(`    ${d}`);
  if (!r.ensayo) { process.exitCode = codigoSalida(r.verificacion.estado); if (process.exitCode) console.error(`ATENCION: la carga está confirmada pero la verificación posterior es ${r.verificacion.estado}. No siga hasta comprobar el latido.`); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main().catch((e) => { console.error(e.bloqueo ? `BLOQUEADO: ${e.message}` : e.stack); process.exitCode = e.bloqueo ? 2 : 1; });
