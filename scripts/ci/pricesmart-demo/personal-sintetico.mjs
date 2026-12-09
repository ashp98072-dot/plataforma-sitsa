// PRICESMART API-15 §4 — personal SINTÉTICO adicional para el laboratorio EXISTENTE (pilotos y auxiliares ficticios con acceso al portal del piloto).
// Solo AGREGA: nunca UPDATE, DELETE ni DDL; no toca órdenes, solicitudes, planes ni al personal existente; es IDEMPOTENTE (si el código o el usuario ya existen, se omite y se informa). Funciones puras de planificación + una
// aplicación transaccional sobre una conexión ya verificada por las guardas del laboratorio (demo.mjs). Las contraseñas se generan al azar por ejecución, se devuelven UNA vez y solo existen hasta apagar el laboratorio.
import crypto from 'node:crypto';

export const LIMITE_POR_ROL = 8;
const ORDINALES = ['Uno', 'Dos', 'Tres', 'Cuatro', 'Cinco', 'Seis', 'Siete', 'Ocho', 'Nueve', 'Diez'];

/** Plan determinista: `LAB-P01…` / `LAB-A01…` (código), `piloto.lab01…` / `auxiliar.lab01…` (usuario del portal) y nombres «Piloto Laboratorio 01». No colisiona con `E2E-P2/A2` de las pruebas ni con `piloto.e2e`. */
export function planificar({ pilotos = 3, auxiliares = 3 } = {}) {
  for (const [n, v] of [['pilotos', pilotos], ['auxiliares', auxiliares]]) if (!Number.isInteger(v) || v < 0 || v > LIMITE_POR_ROL) throw new Error(`${n}: debe ser un entero entre 0 y ${LIMITE_POR_ROL}.`);
  if (pilotos + auxiliares === 0) throw new Error('No se pidió ninguna persona.');
  const una = (rol, i) => { const n = String(i).padStart(2, '0'); const p = rol === 'Piloto' ? 'P' : 'A'; const u = rol === 'Piloto' ? 'piloto' : 'auxiliar';
    return { rol, codigo: `LAB-${p}${n}`, nombre: `${rol} Laboratorio ${n}`, username: `${u}.lab${n}`, ordinal: ORDINALES[i - 1] ?? String(i) }; };
  return [...Array.from({ length: pilotos }, (_, k) => una('Piloto', k + 1)), ...Array.from({ length: auxiliares }, (_, k) => una('Auxiliar', k + 1))];
}

/** Mismo esquema de contraseña que src/lib/password.ts (scrypt 64 bytes, sal de 32 bytes en hex). */
export const hashScrypt = (password) => { const salt = crypto.randomBytes(32).toString('hex'); return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') }; };
export const contrasenaAleatoria = () => `LAB-${crypto.randomBytes(9).toString('hex')}`;

/**
 * Aplica el plan en UNA transacción. `conn` ya está en la base del laboratorio (USE hecho por quien llama, que además verificó con assertAdminOptions que es la base efímera).
 * Devuelve { creados:[{rol,codigo,nombre,username,password}], omitidos:[{codigo,motivo}], geocercaCreada }. Si algo falla se revierte TODO (nada a medias).
 */
export const GEOCERCA_SINTETICA = Object.freeze({ nombre: 'Predio ficticio del laboratorio', lat: 14.6349, lng: -90.5069, radioM: 300 });

export async function aplicar(conn, { empresaId, plan, geocerca = null, hash = hashScrypt, generarContrasena = contrasenaAleatoria }) {
  if (!Number.isInteger(empresaId) || empresaId <= 0) throw new Error('empresaId inválido.');
  const [[ambiente]] = await conn.query("SELECT environment FROM novalvion_environment WHERE id = 1");
  if (!ambiente || ambiente.environment !== 'sandbox') throw new Error('La base no es el sandbox efímero del laboratorio; no se escribe nada.');
  const [[emp]] = await conn.query('SELECT id FROM empresas WHERE id = ?', [empresaId]);
  if (!emp) throw new Error('La empresa indicada no existe en este laboratorio.');
  if (geocerca) {
    const g = geocerca;
    if (typeof g.nombre !== 'string' || !g.nombre.trim() || g.nombre.length > 100 || !Number.isFinite(g.lat) || Math.abs(g.lat) > 90 || !Number.isFinite(g.lng) || Math.abs(g.lng) > 180 || !Number.isInteger(g.radioM) || g.radioM < 50 || g.radioM > 5000) throw new Error('Geocerca sintética inválida.');
  }
  const creados = []; const omitidos = []; let geocercaCreada = false;
  await conn.beginTransaction();
  try {
    if (geocerca) {
      // Geocerca SINTÉTICA para probar «llegada» desde el portal (el portal exige una ubicación activa de RRHH). Solo INSERT; si ya existe una con ese nombre en la empresa, se omite.
      const [ya] = await conn.query('SELECT id FROM ubicaciones_marcaje WHERE empresa_id = ? AND nombre = ?', [empresaId, geocerca.nombre]);
      if (ya.length) omitidos.push({ codigo: 'GEOCERCA', motivo: 'la geocerca sintética ya existe en esta empresa' });
      else { await conn.query('INSERT INTO ubicaciones_marcaje (empresa_id, nombre, lat, lng, radio_m, activa) VALUES (?, ?, ?, ?, ?, 1)', [empresaId, geocerca.nombre, geocerca.lat, geocerca.lng, geocerca.radioM]); geocercaCreada = true; }
    }
    for (const p of plan) {
      const [existentes] = await conn.query('SELECT id FROM empleados WHERE empresa_id = ? AND codigo = ?', [empresaId, p.codigo]);
      if (existentes.length) { omitidos.push({ codigo: p.codigo, motivo: 'el código ya existe en esta empresa' }); continue; }
      const [usuarios] = await conn.query('SELECT 1 FROM colaborador_credenciales WHERE username = ? LIMIT 1', [p.username]);
      if (usuarios.length) { omitidos.push({ codigo: p.codigo, motivo: 'el usuario del portal ya existe' }); continue; }
      const password = generarContrasena(); const h = hash(password);
      const [r] = await conn.query('INSERT INTO empleados (empresa_id, codigo, nombre, puesto, categoria_ops) VALUES (?, ?, ?, ?, ?)', [empresaId, p.codigo, p.nombre, p.rol, p.rol]);
      const empleadoId = Number(r.insertId);
      await conn.query('INSERT INTO tms_personal (empresa_id, id_empleado, codigo, nombre, tipo) VALUES (?, ?, ?, ?, ?)', [empresaId, empleadoId, p.codigo, p.nombre, p.rol]);
      await conn.query('INSERT INTO colaborador_credenciales (empleado_id, username, password_hash, salt, activo, debe_cambiar_password) VALUES (?, ?, ?, ?, 1, 0)', [empleadoId, p.username, h.hash, h.salt]);
      creados.push({ rol: p.rol, codigo: p.codigo, nombre: p.nombre, username: p.username, password });
    }
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; }
  return { creados, omitidos, geocercaCreada };
}
