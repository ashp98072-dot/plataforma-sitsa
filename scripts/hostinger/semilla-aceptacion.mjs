// NOVALVION — Semilla SINTÉTICA de aceptación (homologación humana). SOLO DML: no crea, altera ni elimina objetos; no desactiva claves foráneas ni triggers.
//
// Fuente ÚNICA de los fixtures de la base consolidada (empresas QA/QB, usuarios u91…u98, entidades, cuentas, ejercicios, períodos, libro activo, asignaciones fiscales,
// proveedores y permisos por módulo): `base-consolidada.ts` (las pruebas de MariaDB real) importa SQL_BASE_ACEPTACION y FILAS_PERMISOS de este archivo, de modo que lo que
// se prueba en CI es exactamente lo que se carga en el servidor de homologación. Sobre esa base se añade el complemento OPERATIVO sintético (clientes, bancos, unidades,
// pilotos, rutas y una semana de viajes). Todo dato lleva la marca «(sintético)» o un NIT de prueba (nunca un dato real).
//
// Contraseñas: la semilla crea los usuarios con la contraseña inutilizable «x»; `cargarSemilla` las sustituye por contraseñas ALEATORIAS (scrypt, mismo algoritmo que
// src/lib/password.ts) y las devuelve a quien llama: JAMÁS se imprimen aquí (el cargador las escribe en un archivo 0600 fuera del repositorio).
import crypto from 'node:crypto';

export const SQL_BASE_ACEPTACION = [
  `INSERT INTO empresas (id, codigo, nombre, slug, activa, modulos_json) VALUES (1,'QA','Empresa sintética A','qa',1,'["contabilidad","facturacion","compras"]'),(2,'QB','Empresa sintética B','qb',1,'["contabilidad","facturacion","compras"]')`,
  `INSERT INTO usuarios (id, username, nombre, password_hash, salt, rol_global) VALUES (91,'u91','Contador A','x','x','Contabilidad'),(92,'u92','Autorizador A','x','x','Contabilidad'),(93,'u93','Sin B1','x','x','Contabilidad'),(94,'u94','Aprobador','x','x','Contabilidad'),(98,'u98','Contador B','x','x','Contabilidad')`,
  `INSERT INTO usuario_empresa (empresa_id, usuario_id) VALUES (1,91),(1,92),(1,93),(1,94),(2,98)`,
  `INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (10,1,'A','Entidad A',1),(11,1,'B','Entidad B',1),(20,2,'X','Otra empresa',1)`,
  `INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES
      (1,10,'1101','Banco A (sintética)','Activo'),(1,10,'1105','Banco en tránsito A (sintética)','Activo'),(1,10,'2101','Proveedores A (sintética)','Pasivo'),(1,10,'5101','Gastos (sintética)','Gasto'),(1,10,'2301','Recepciones por facturar (sintética)','Pasivo'),
      (1,11,'1101','Banco B','Activo'),(1,11,'1105','Tránsito B','Activo'),(1,11,'2101','Proveedores B','Pasivo'),
      (2,20,'1101','Banco X','Activo'),(2,20,'1105','Tránsito X','Activo'),(2,20,'2101','Proveedores X','Pasivo'),(2,20,'5101','Gastos X','Gasto'),(2,20,'2301','Recepciones por facturar X','Pasivo')`,
  `INSERT INTO cont_ejercicios (id, empresa_id, entidad_id, codigo, fecha_inicio, fecha_fin, estado, creado_por) VALUES (1,1,10,'EJ2026','2026-01-01','2026-12-31','CONFIGURADO',91),(2,1,11,'EJ2026','2026-01-01','2026-12-31','CONFIGURADO',91),(3,2,20,'EJ2026','2026-01-01','2026-12-31','CONFIGURADO',98)`,
  `INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,10,1,'2026-11',11,'2026-11-01','2026-11-30','CERRADO',91),(1,10,1,'2026-12',12,'2026-12-01','2026-12-31','ABIERTO',91),(1,11,2,'2026-12',12,'2026-12-01','2026-12-31','ABIERTO',91),(2,20,3,'2026-12',12,'2026-12-01','2026-12-31','ABIERTO',98)`,
  `INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,10,'ACTIVO',NOW()),(1,11,'ACTIVO',NOW()),(2,20,'ACTIVO',NOW())`,
  `INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,98,1,92,1,1,1),(1,10,92,1,92,1,0,1),(1,10,94,1,92,1,1,1)`,
  `INSERT INTO compras_proveedores (id, empresa_id, nombre_comercial, activo) VALUES (5,1,'Proveedor 5',1),(6,2,'Proveedor B',1)`,
  `INSERT INTO cxp_proveedor_fiscal (empresa_id, entidad_id, proveedor_id, regimen_fiscal, sujeto_isr, activo, creado_por, actualizado_por) VALUES (1,10,5,'GENERAL',0,1,91,91),(2,20,6,'GENERAL',0,1,98,98)`,
];

const MODULOS_USUARIO = ['contabilidad', 'contabilidad_diario', 'contabilidad_mayor', 'contabilidad_balance', 'tes_bancos', 'tes_chequeras', 'tes_numeros', 'tes_politica', 'tes_bitacora', 'tes_cheques', 'tes_conciliacion', 'tes_desembolsos', 'cxp_facturas', 'cxp_pagos', 'cxp_reversar_pago'];
/** Filas (usuario, empresa NULL, módulo, ver, crear, editar, eliminar) de `usuario_modulo`: igual que las pruebas consolidadas. */
export function filasPermisos() {
  const f = [];
  for (const u of [91, 92, 94, 98]) for (const m of MODULOS_USUARIO) f.push([u, null, m, 1, 0, u === 92 && !['tes_desembolsos', 'cxp_pagos'].includes(m) ? 0 : 1, 0]);
  f.push([92, null, 'tes_autorizar', 1, 0, 1, 0], [91, null, 'tes_autorizar', 1, 0, 1, 0]);
  return f;
}
export const SQL_PERMISOS = 'INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) VALUES ?';
/** Mismo contenido que `SQL_PERMISOS` + `filasPermisos()` ya expandido, para quien ejecuta texto SQL plano (pruebas consolidadas). */
export const sqlPermisosPlano = () => `INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) VALUES ${filasPermisos().map((r) => `(${r[0]},NULL,'${r[2]}',${r[3]},${r[4]},${r[5]},${r[6]})`).join(',')}`;

/** Usuarios sintéticos ADICIONALES para recorrer cada rol operativo (no existen en la base consolidada de CI). */
export const USUARIOS_ADICIONALES = Object.freeze([
  { id: 7101, username: 'admin_qa', nombre: 'Administrador QA (sintético)', rol: 'Admin', todas: 1, empresas: [1, 2] },
  { id: 7102, username: 'operaciones_qa', nombre: 'Operaciones QA (sintético)', rol: 'Operaciones', todas: 0, empresas: [1] },
  { id: 7103, username: 'facturacion_qa', nombre: 'Facturación QA (sintético)', rol: 'Contabilidad', todas: 0, empresas: [1] },
]);

export const CONTRASENA_INUTILIZABLE = 'x';
/** Contraseña aleatoria legible (≥ 16 caracteres) y su hash scrypt (mismo algoritmo que `src/lib/password.ts`: sal hex de 32 bytes, 64 bytes de salida). */
export function nuevaCredencial(aleatorio = (n) => crypto.randomBytes(n)) {
  const clave = aleatorio(12).toString('base64url') + '9!', salt = aleatorio(32).toString('hex');
  return { clave, salt, hash: crypto.scryptSync(clave, salt, 64).toString('hex') };
}

/** Conteos esperados tras la carga (se verifican antes de confirmar la transacción). */
export const ESPERADO = Object.freeze({ empresas: 2, usuariosSinteticos: 5 + USUARIOS_ADICIONALES.length, entidades: 3, ejercicios: 3, periodos: 4 });

/**
 * Carga la semilla DENTRO de la transacción abierta por quien llama. `c` es una conexión mysql2/promise (o compatible) ya validada. Devuelve { credenciales, resumen, omitidos }.
 * `omitidos` lista los bloques que no se cargaron porque el esquema sellado no trae la tabla/columna que exigen (nunca se crea nada para suplirlo).
 */
export async function cargarSemilla(c, { credencial = nuevaCredencial, hoy = new Date() } = {}) {
  const ins = async (sql, p) => Number((await c.query(sql, p ?? []))[0].insertId);
  const existe = async (tabla, columna) => Number((await c.query('SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', [tabla, columna]))[0][0].n) > 0;
  const omitidos = [];

  for (const sql of SQL_BASE_ACEPTACION) await c.query(sql);
  await c.query(SQL_PERMISOS, [filasPermisos()]);
  await c.query("UPDATE empresas SET modulos_json='[\"contabilidad\",\"facturacion\",\"compras\",\"tms\",\"flota\",\"clientes\",\"gerencia\"]' WHERE id IN (1,2)");

  // Usuarios por rol adicionales
  for (const u of USUARIOS_ADICIONALES) {
    await c.query("INSERT INTO usuarios (id, username, nombre, password_hash, salt, rol_global, activo, acceso_todas_empresas) VALUES (?,?,?,?,?,?,1,?)", [u.id, u.username, u.nombre, CONTRASENA_INUTILIZABLE, CONTRASENA_INUTILIZABLE, u.rol, u.todas]);
    for (const e of u.empresas) await c.query('INSERT INTO usuario_empresa (empresa_id, usuario_id) VALUES (?,?)', [e, u.id]);
  }
  await c.query('INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,7103,1,92,1,1,0)');
  await c.query('INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) VALUES ?', [[...['contabilidad', 'cxp_facturas', 'tes_bancos'].map((m) => [7103, null, m, 1, 1, 1, 0])]]);

  // Cuentas bancarias de Tesorería (ligadas a las cuentas contables «Banco» de cada entidad)
  const cuenta = async (emp, ent, cod) => Number((await c.query('SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?', [emp, ent, cod]))[0][0].id);
  await c.query("INSERT INTO cont_cuentas_bancarias (empresa_id, entidad_id, cuenta_id, banco, alias, moneda) VALUES (1,10,?,'Banco Sintético A','Operativa A (sintética)','GTQ'),(1,11,?,'Banco Sintético B','Operativa B (sintética)','GTQ'),(2,20,?,'Banco Sintético X','Operativa X (sintética)','GTQ')", [await cuenta(1, 10, '1101'), await cuenta(1, 11, '1101'), await cuenta(2, 20, '1101')]);

  // Clientes (comercial + TMS enlazados) con NIT de prueba
  const clientes = [];
  for (const [emp, nombre, nit, ent] of [[1, 'Alfa Distribuidora (sintético)', '1234567-8', 10], [1, 'Beta Logística (sintético)', '7654321-0', 10], [1, 'Gamma Retail (sintético)', '1122334-4', 11], [2, 'Cliente de la otra empresa (sintético)', '9988776-6', 20]]) {
    const tms = await ins('INSERT INTO tms_clientes (empresa_id, nombre, nit, direccion) VALUES (?,?,?,?)', [emp, nombre, nit, 'Dirección sintética, Zona 1']);
    const com = await ins('INSERT INTO clientes (empresa_id, nombre, razon_social, nit, direccion, tms_cliente_id, codigo) VALUES (?,?,?,?,?,?,?)', [emp, nombre, nombre, nit, 'Dirección sintética, Zona 1', tms, `CLI-${emp}-${clientes.length + 1}`]);
    await c.query('INSERT INTO tms_cliente_entidad_fiscal (empresa_id, cliente_id, entidad_id, vigente) VALUES (?,?,?,1)', [emp, tms, ent]);
    clientes.push({ emp, tms, com, nombre });
  }

  // Unidades y personal (QA)
  const unidades = [];
  for (const placa of ['C-101ABC', 'C-202DEF', 'C-303GHI', 'C-404JKL']) unidades.push(await ins("INSERT INTO tms_unidades (empresa_id, placa, tipo) VALUES (1,?,'Camión')", [placa]));
  await c.query("INSERT INTO tms_unidades (empresa_id, placa, tipo) VALUES (2,'X-900ZZZ','Camión')");
  const pilotos = [];
  for (const n of ['Pedro Ramírez (sintético)', 'Luis Morales (sintético)', 'Carlos Gómez (sintético)', 'Jorge López (sintético)']) pilotos.push(await ins("INSERT INTO tms_personal (empresa_id, nombre, tipo) VALUES (1,?,'Piloto')", [n]));
  for (const n of ['Ana Castillo (sintético)', 'Beto Herrera (sintético)']) await c.query("INSERT INTO tms_personal (empresa_id, nombre, tipo) VALUES (1,?,'Auxiliar')", [n]);

  // Rutas y tarifas de Programación
  const rutas = [];
  for (const [i, [cod, nombre, monto]] of [['R-GUA-XEL', 'Guatemala – Quetzaltenango', '1425.00'], ['R-GUA-ESC', 'Guatemala – Escuintla', '980.00'], ['R-GUA-COB', 'Guatemala – Cobán', '1650.00']].entries()) {
    const cl = clientes[i % 2];
    const r = await ins('INSERT INTO tms_cliente_rutas (empresa_id, cliente_id, codigo, nombre) VALUES (1,?,?,?)', [cl.tms, cod, nombre]);
    await c.query("INSERT INTO tms_ruta_tarifas (empresa_id, ruta_id, nombre, monto, moneda, vigente_desde, activa) VALUES (1,?,?,?,'GTQ','2026-01-01',1)", [r, `Tarifa ${cod} (sintética)`, monto]);
    rutas.push({ id: r, cod, nombre, monto, cliente: cl });
  }

  // Una semana laboral SINTÉTICA de viajes de QA (semana del 21 al 26 de diciembre de 2026 cerrada; la siguiente programada). Sin entidad fiscal asignada: se clasifica desde la pantalla.
  const planes = [];
  const caso = [['Cerrado', 21], ['Cerrado', 21], ['Cerrado', 22], ['Cerrado', 22], ['Cerrado', 23], ['Cerrado', 24], ['Cancelado', 23], ['Descargado', 26], ['Programado', 29], ['Programado', 30], ['Programado', 31], ['Programado', 31]];
  for (const [i, [estado, dia]] of caso.entries()) {
    const ruta = rutas[i % rutas.length], cl = ruta.cliente, externo = i % 5 === 4;   // el cliente del viaje ES el dueno de la ruta (nunca se cruzan por indices distintos)
    const cols = {
      empresa_id: 1, codigo: `SEM-${String(i + 1).padStart(3, '0')}`, cliente_id: cl.tms, estado, fecha_plan: `2026-12-${dia}`, tarifa_comercial: ruta.monto,
      ruta_id: ruta.id, ruta_codigo_historico: ruta.cod, lugar_descarga_historico: ruta.nombre.split('– ')[1], tipo_viaje: externo ? 'Tercerizado' : 'Propio',
      unidad_id: externo ? null : unidades[i % unidades.length], piloto_id: externo ? null : pilotos[i % pilotos.length],
      unidad_externa_placa: externo ? `EXT-${100 + i}` : null, piloto_externo_nombre: externo ? 'Transportista Externo (sintético)' : null,
    };
    const llaves = Object.keys(cols).filter((k) => cols[k] !== null);
    const sinColumna = [];
    for (const k of llaves) if (!(await existe('tms_planes_viaje', k))) sinColumna.push(k);
    if (sinColumna.length) { omitidos.push(`tms_planes_viaje: columnas ausentes (${sinColumna.join(', ')}); no se cargan viajes`); break; }
    planes.push(await ins(`INSERT INTO tms_planes_viaje (${llaves.join(',')}) VALUES (${llaves.map(() => '?').join(',')})`, llaves.map((k) => cols[k])));
  }

  // Contraseñas aleatorias propias para TODOS los usuarios sintéticos de aceptación
  const credenciales = [];
  for (const [id, username] of [[91, 'u91'], [92, 'u92'], [93, 'u93'], [94, 'u94'], [98, 'u98'], ...USUARIOS_ADICIONALES.map((u) => [u.id, u.username])]) {
    const k = credencial();
    const [r] = await c.query("UPDATE usuarios SET password_hash=?, salt=? WHERE id=? AND password_hash='x' AND salt='x'", [k.hash, k.salt, id]);
    if (r.affectedRows !== 1) throw new Error(`no se pudo asignar contraseña al usuario sintético ${username}`);
    credenciales.push({ username, clave: k.clave });
  }
  const n = async (t, w = '1=1') => Number((await c.query(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0][0].n);
  const resumen = { empresas: await n('empresas'), usuarios: await n('usuarios'), usuariosSinteticos: await n('usuarios', `id IN (${[91, 92, 93, 94, 98, ...USUARIOS_ADICIONALES.map((u) => u.id)].join(',')})`), entidades: await n('cont_entidades'), ejercicios: await n('cont_ejercicios'), periodos: await n('cont_periodos'), cuentas: await n('cont_cuentas'), cuentasBancarias: await n('cont_cuentas_bancarias'), proveedores: await n('compras_proveedores'), clientes: await n('clientes'), unidades: await n('tms_unidades'), personal: await n('tms_personal'), rutas: await n('tms_cliente_rutas'), viajes: await n('tms_planes_viaje') };
  return { credenciales, resumen, omitidos, planes };
}
