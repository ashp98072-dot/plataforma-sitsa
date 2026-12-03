// PRICESMART API-26 — PAQUETE DE APROVISIONAMIENTO del sandbox de homologación. Funciones PURAS (texto) más un ejecutor con barreras. NO se ejecuta nada al importar este archivo.
//
// Modelo («sandbox appliance»): UN host dedicado con MariaDB escuchando SOLO en 127.0.0.1, la aplicación en 127.0.0.1 y un proxy inverso HTTPS delante. Es el único modelo compatible con las
// guardas vigentes del repositorio (`validateSandboxConfig`: DB_HOST=127.0.0.1; puertos: cuentas `@127.0.0.1`, esquema/cuenta `sandbox_api02_*`; secretos `sandbox:<id>:<hex>`), que NO se relajan.
// Por construcción el ejecutor solo se conecta a loopback: no puede apuntar a un servidor remoto (p. ej. Hostinger). Nada aquí crea ni imprime credenciales de PriceSmart; el verificador HMAC
// de laboratorio no se menciona ni se usa. Los diseños SQL (`*.sql.in`) siguen «no ratificados»: aplicarlos exige confirmación explícita de una persona (HOMOLOG_ACK).
import { createHash, randomBytes } from 'node:crypto';
import cp from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { labDdlStatements } from '../pricesmart-api06a/ddl.mjs';
import { securityDdlStatements, attestationDdlStatements } from '../pricesmart-api11/ddl.mjs';
import { api12DdlStatements, api13DdlStatements } from '../pricesmart-demo/demo.mjs';

export const HOMOLOG_ACK = 'CONFIRMO-APROVISIONAR-SANDBOX-HOMOLOGACION-AISLADO';
export const HOMOLOG_DESTROY_ACK = 'CONFIRMO-DESTRUIR-SANDBOX-HOMOLOGACION-AISLADO';
export const ACCOUNT_HOST = '127.0.0.1';
const N_RE = /^[a-z0-9]{1,16}$/;
const q = (id) => `\`${id}\``;
const fail = (m) => { throw new Error(m); };

/** Nombres derivados de `n` (1–16 caracteres [a-z0-9]). El prefijo `homolog` contiene letras NO hexadecimales: un nombre de laboratorio (`sandbox_api02_<hex>`) jamás coincide. */
export function homologNames(n) {
  if (typeof n !== 'string' || !N_RE.test(n)) fail('INVALID_SANDBOX_NAME');
  const schema = `sandbox_api02_homolog_${n}`;
  return Object.freeze({ n, sandboxId: `homolog-${n}`, schema, appUser: schema, workerUser: `sandbox_api02_homolog_w${n}`, monitorUser: `sandbox_api02_homolog_m${n}`, opsUser: `sandbox_api02_homolog_o${n}` });
}

// ---- Privilegios por rol (mínimos, tabla/columna). `app` = cuenta de la aplicación (puertos PriceSmart + vinculación al TMS); `worker` = consumidor de la outbox; `monitor` = solo lectura de contadores.
// Ni DELETE, ni DDL, ni GRANT OPTION, ni privilegios globales. La política PriceSmart se compara contra `RUNTIME_PRIVILEGE_POLICY` por una prueba de deriva (src/.../homologation-provisioning.test.ts).
export const ROLE_POLICY = Object.freeze({
  app: Object.freeze({
    novalvion_environment: ['SELECT'],
    ps_api01_orders: ['SELECT', 'INSERT', 'UPDATE(state,version,cancellation_hash,cancellation_reason,cancellation_receipt_json)'],
    ps_api01_events: ['SELECT', 'INSERT'], ps_api01_outbox: ['INSERT'], ps_api01_audit: ['INSERT'],
    ps_api11_integrations: ['SELECT'], ps_api11_revocations: ['SELECT'], ps_api11_rate_counters: ['SELECT', 'INSERT', 'UPDATE(used)'], ps_api11_proof_claims: ['SELECT', 'INSERT'],
    ps_api18_attestation_nonces: ['SELECT', 'INSERT'], ps_api18_resource_registry: ['SELECT'],
    // Vinculación al TMS (API-12/13): mapeo de solo lectura; vínculo y cola con columnas mutables acotadas; bitácora solo INSERT.
    ps_api12_tms_mapping: ['SELECT'],
    ps_api12_tms_links: ['SELECT', 'INSERT', 'UPDATE(solicitud_id,linked_at,cancellation_requested_at,cancellation_resolution,cancellation_resolved_by,cancellation_resolved_at,cancellation_resolution_note)'],
    ps_api13_link_jobs: ['SELECT', 'INSERT', 'UPDATE(empresa_id,status,attempts,next_attempt_at,lease_owner,lease_until,last_outcome,last_detail,ack_by,ack_at,updated_at)'],
    ps_api13_link_attempts: ['SELECT', 'INSERT'],
    ps_homolog_provisioning: ['SELECT'],   // estado del aprovisionamiento: el runtime NO se activa si no está COMPLETO (sonda `provisioning`)
    // TMS: alta de la solicitud (crearSolicitudCliente) y lectura del estado (GET); la auditoría es solo INSERT.
    tms_solicitudes_cliente: ['SELECT', 'INSERT'], tms_solicitud_paradas: ['SELECT', 'INSERT'], tms_cliente_ubicaciones: ['SELECT'],
    tms_planes_viaje: ['SELECT'], tms_plan_paradas: ['SELECT'], tms_parada_confirmaciones: ['SELECT'], auditoria: ['INSERT'],
  }),
  worker: Object.freeze({
    novalvion_environment: ['SELECT'],
    ps_api01_outbox: ['SELECT', 'UPDATE(status,attempts,next_attempt_at,lease_until)'],
    ps_api01_events: ['SELECT(environment,tenant_id,client_id,integration_id,order_id,order_version,event_type,reason,correlation_id)'],
    ps_api01_orders: ['SELECT(environment,tenant_id,client_id,integration_id,id,origin_club_reference)'],
  }),
  monitor: Object.freeze({
    novalvion_environment: ['SELECT'],
    ps_api01_outbox: ['SELECT(status,attempts,next_attempt_at,lease_until)'],
    ps_api13_link_jobs: ['SELECT(status,attempts,next_attempt_at,lease_until,updated_at)'],
    ps_api11_rate_counters: ['SELECT(window_start_ms,used)'], ps_api11_revocations: ['SELECT(revoked_at_ms)'],
  }),
  // CIERRE-02B — proceso de OPERACIONES (personal del sandbox, solo loopback). Por COLUMNA y lo estrictamente necesario para: login, revalidación de la sesión, empresa y
  // permisos (session.ts, auth.ts, empresas.ts, permisos.ts), el listado de la bandeja (solicitudes-cliente-operaciones.ts) y las tres rutas de PriceSmart
  // (ops-view.ts, operacion/reconocimiento.ts, cancellation-resolution.ts). SIN acceso a órdenes, cargas, credenciales M2M, outbox ni eventos; sin UPDATE en identidades.
  ops: Object.freeze({
    novalvion_environment: ['SELECT'],
    usuarios: ['SELECT(id,username,password_hash,salt,nombre,email,rol_global,activo,acceso_todas_empresas)'],
    empresas: ['SELECT(id,codigo,nombre,slug,logo_url,activa,modulos_json)'],
    usuario_empresa: ['SELECT(usuario_id,empresa_id)'],
    usuario_modulo: ['SELECT(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar)'],
    tms_solicitudes_cliente: ['SELECT(id,empresa_id,cliente_id,estado,fecha_solicitada,hora_solicitada,referencia_cliente,plan_id,creado_en)'],
    tms_clientes: ['SELECT(id,empresa_id,nombre)'], tms_solicitud_paradas: ['SELECT(solicitud_id,tipo)'], tms_planes_viaje: ['SELECT(id,empresa_id,estado)'],
    ps_api12_tms_links: ['SELECT(empresa_id,solicitud_id,cancellation_requested_at,cancellation_resolution,cancellation_resolved_by,cancellation_resolved_at)',
      'UPDATE(cancellation_resolution,cancellation_resolved_by,cancellation_resolved_at,cancellation_resolution_note)'],
    ps_api13_link_jobs: ['SELECT(order_id,external_order_id,empresa_id,status,attempts,last_outcome,last_detail,next_attempt_at,ack_by,ack_at,updated_at)', 'UPDATE(ack_by,ack_at)'],
    auditoria: ['INSERT'],
  }),
});
/** Roles del sandbox, en el orden en que se crean. Toda iteración sobre cuentas usa esta lista (nada de listas fijas repetidas). */
export const ROLES = Object.freeze(['app', 'worker', 'monitor', 'ops']);
const ROLE_USER = { app: 'appUser', worker: 'workerUser', monitor: 'monitorUser', ops: 'opsUser' };
const PASSWORD_VARIABLE = { app: '@ps_app_pw', worker: '@ps_worker_pw', monitor: '@ps_monitor_pw', ops: '@ps_ops_pw' };
/** Tablas del TMS que el proyecto crea EN TIEMPO DE EJECUCIÓN (`asegurarSchemaFlota`/`asegurarSchemaEmpleados`), no con archivos SQL: sus privilegios se conceden DESPUÉS del paso de esquema de ejecución. */
export const ENSURED_TABLES = Object.freeze(['tms_plan_paradas', 'tms_parada_confirmaciones']);

/** GRANT por rol. Las columnas van en una sentencia por tabla y privilegio; los privilegios de tabla completa se agrupan. */
export function grantStatements(names, role, phase = 'all') {
  if (!['all', 'core', 'ensured'].includes(phase)) fail('INVALID_PHASE');
  const policy = Object.fromEntries(Object.entries(ROLE_POLICY[role] ?? fail('INVALID_ROLE')).filter(([table]) => phase === 'all' || (phase === 'ensured') === ENSURED_TABLES.includes(table)));
  const account = `${q(names[ROLE_USER[role]])}@${q(ACCOUNT_HOST)}`; const out = [];
  for (const [table, specs] of Object.entries(policy)) {
    const plain = [];
    for (const spec of specs) {
      const m = /^([A-Z]+)(?:\(([a-z0-9_,]+)\))?$/.exec(spec) ?? fail('INVALID_POLICY');
      if (m[2] === undefined) plain.push(m[1]); else out.push(`GRANT ${m[1]} (${m[2].split(',').map(q).join(', ')}) ON ${q(names.schema)}.${q(table)} TO ${account}`);
    }
    if (plain.length) out.unshift(`GRANT ${plain.join(', ')} ON ${q(names.schema)}.${q(table)} TO ${account}`);
  }
  return out;
}

/** CREATE USER con la contraseña tomada de una VARIABLE DE SESIÓN (nunca en el texto del paquete). */
const createUser = (names, role, variable) => [
  `SET @ps_sql = CONCAT('CREATE USER ${q(names[ROLE_USER[role]])}@${q(ACCOUNT_HOST)} IDENTIFIED BY ', QUOTE(${variable}))`, 'PREPARE ps_stmt FROM @ps_sql', 'EXECUTE ps_stmt', 'DEALLOCATE PREPARE ps_stmt', 'SET @ps_sql = NULL',
];

const read = (repo, rel) => fs.readFileSync(path.join(repo, rel), 'utf8');
/** Marcador de ESTADO del aprovisionamiento (en la propia base del sandbox). Distingue «iniciado/fallido» de «completo»: nada se da por instalado sin la fila COMPLETE de cada paso. */
export const PROVISION_TABLE = 'ps_homolog_provisioning';
/** Propiedad de la base: se escribe en el COMENTARIO de la base en la MISMA sentencia que la crea (no hay ventana entre crear y marcar). `destroy` solo actúa sobre una base que lo lleve. */
export const ownerComment = (names) => `novalvion-sandbox-owner:${names.sandboxId}`;
export const PROVISION_STEPS = Object.freeze(['bootstrap', 'finalize']);
export const PROVISION_DDL = `CREATE TABLE ${PROVISION_TABLE} (step VARCHAR(16) NOT NULL PRIMARY KEY, state VARCHAR(12) NOT NULL, detail VARCHAR(300) NULL, updated_at DATETIME(6) NOT NULL, CHECK (step IN ('bootstrap','finalize','account:app','account:worker','account:monitor','account:ops')), CHECK (state IN ('STARTED','COMPLETE','FAILED'))) ENGINE=InnoDB`;

/** Error de aprovisionamiento con diagnóstico SEGURO: códigos y el comienzo de la sentencia del DISEÑO (sin contraseñas, sin mensajes del servidor, sin datos). */
export class ProvisioningError extends Error {
  constructor(code, diagnostic = null) { super(code); this.name = 'ProvisioningError'; this.code = code; this.diagnostic = diagnostic; }
}

/**
 * ALCANCE de la homologación (revisado): el sandbox instala el esquema del TMS y de PriceSmart. Estos módulos del proyecto NO forman parte de él y NO se aplican (están FUERA DE ALCANCE, no «fallidos»):
 * sus migraciones exigen precondiciones manuales con SIGNAL, marcadores `{{...}}` de esquema, nombres calificados con la base de PRODUCCIÓN o tablas de módulos que tampoco se instalan (contabilidad, combustibles CB2, compras).
 * Ninguna de ellas crea objetos que usen PriceSmart ni el flujo de planes/paradas/confirmaciones. Ampliar o reducir la lista exige revisión; el informe de `finalize` la reproduce (`scope.excludedFiles`).
 */
export const OUT_OF_SCOPE_FILES = Object.freeze({
  // La equivalencia de placas pertenece a CB2 y requiere sus tablas y proveedores; el sandbox de PriceSmart no instala CB2.
  'cb2-equivalencias-placas': 'combustibles-cb2',
  'cb2-documentos-fase2-paso1-revision': 'combustibles-cb2', 'cb2-documentos-fase2-paso2-operaciones': 'combustibles-cb2', 'combustibles-pr2-consumos-facturas': 'combustibles-cb2', 'combustibles-pr514-asignaciones': 'combustibles-cb2',
  'cb2-fondos-vinculos': 'combustibles-cb2', 'cb2-identidades-independientes': 'combustibles-cb2', 'cb2-piloto-reportado': 'combustibles-cb2', 'cb2-pilotos-reportados': 'combustibles-cb2', 'cb2-terceros-directos': 'combustibles-cb2', 'cb2-terceros': 'combustibles-cb2', 'cb2-vinculo-unidad': 'combustibles-cb2',
  'compras-idempotencia-requerimientos': 'compras (nombres calificados con la base de producción)', 'documento-entregas': 'documentos (nombres calificados con la base de producción)', 'operaciones-idempotencia-fondos-gastos': 'fondos (nombres calificados con la base de producción)',
  'contabilidad-calendario-c3c1': 'contabilidad', 'contabilidad-infraestructura-a': 'contabilidad', 'contabilidad-periodos-c3c2': 'contabilidad', 'expediente-evidencia-c3c12': 'contabilidad', 'origen-revisiones-c3c10': 'contabilidad',
  'politicas-autorizacion-c3c11': 'contabilidad', 'regularizacion-control-c3c9': 'contabilidad', 'validacion-precontable-c3c13': 'contabilidad',
  'fondos-vehiculos-compartidos': 'fondos/flota (sintaxis no soportada por el motor del sandbox)', 'flota-identidad-fisica': 'flota (depende de columnas de un módulo no instalado)',
});
const outOfScopeFile = (f) => Object.keys(OUT_OF_SCOPE_FILES).some((k) => f === `sql/migrate-2026-${k.startsWith('cb2-fondos') ? k : k}.sql` || f.endsWith(`-${k}.sql`) && f.startsWith('sql/migrate-2026-'));
/** Sentencias del esquema base que pertenecen al módulo de contabilidad (no instalado): se omiten y se cuentan (`outOfScope`). */
export const OUT_OF_SCOPE_STATEMENT = /\bcont_(?:regularizacion|asientos_origen)[a-z_]*\b/i;
export const tmsExcludedFiles = (repo) => fs.readdirSync(path.join(repo, 'sql')).filter((f) => /^migrate-2026-.*\.sql$/.test(f) && outOfScopeFile(`sql/${f}`)).sort().map((f) => `sql/${f}`);

/** Archivos SQL del TMS que arma el sandbox (mismo orden que el arnés `portal-e2e`), SIN los módulos fuera de alcance. Se aplican sentencia por sentencia con reintentos; NO forman parte del texto del paquete. */
export function tmsSchemaFiles(repo) {
  const migrations = fs.readdirSync(path.join(repo, 'sql')).filter((f) => /^migrate-2026-.*\.sql$/.test(f) && !f.includes('tms-parada-confirmaciones') && !outOfScopeFile(`sql/${f}`)).sort().map((f) => `sql/${f}`);
  return ['sql/schema.sql', 'sql/migrate-2026-08-rrhh-colaborador-auth.sql', ...migrations.filter((f) => f !== 'sql/migrate-2026-08-rrhh-colaborador-auth.sql'), 'sql/migrate-2026-11-tms-parada-confirmaciones.sql'];
}

/**
 * Fases del esquema del TMS (mismo orden que el arnés `portal-e2e`): `base` (antes de las tablas de PriceSmart, que las referencian), luego el «esquema de ejecución» del proyecto (lo crea el código con la cuenta de
 * la aplicación, en `finalize`), `migrations` (dependen de las tablas de ejecución; dos rondas) y `confirmations`. CADA fase debe quedar COMPLETA: una sentencia pendiente es un fallo, no un aviso.
 */
export function tmsSchemaPhases(repo) {
  const all = tmsSchemaFiles(repo); const base = ['sql/schema.sql', 'sql/migrate-2026-08-rrhh-colaborador-auth.sql']; const confirmations = ['sql/migrate-2026-11-tms-parada-confirmaciones.sql'];
  return { base, migrations: all.filter((f) => !base.includes(f) && !confirmations.includes(f)), confirmations };
}

/** Paquete SQL completo (texto): base, entorno, DDL de PriceSmart, cuentas y privilegios. Falla si la base ya existe (CREATE DATABASE sin IF NOT EXISTS). */
export function buildBootstrap(n, repo) {
  const names = homologNames(n);
  const ddl = [
    ...labDdlStatements(read(repo, 'docs/integraciones/pricesmart/api01/staging.sql.in')), ...securityDdlStatements(read(repo, 'docs/integraciones/pricesmart/api11/staging-security.sql.in')),
    ...attestationDdlStatements(read(repo, 'docs/integraciones/pricesmart/api18/staging-attestation.sql.in')),
    ...api12DdlStatements(read(repo, 'docs/integraciones/pricesmart/api12/staging-tms-link.sql.in')), ...api13DdlStatements(read(repo, 'docs/integraciones/pricesmart/api13/staging-link-retry.sql.in')),
  ];
  const head = [
    `CREATE DATABASE ${q(names.schema)} CHARACTER SET utf8mb4 COMMENT '${ownerComment(names)}'`, `USE ${q(names.schema)}`,
    "CREATE TABLE novalvion_environment (id TINYINT NOT NULL PRIMARY KEY CHECK (id = 1), environment VARCHAR(16) NOT NULL CHECK (environment = 'sandbox'), sandbox_id VARCHAR(48) NOT NULL) ENGINE=InnoDB",
    `INSERT INTO novalvion_environment (id, environment, sandbox_id) VALUES (1, 'sandbox', '${names.sandboxId}')`,
  ];
  const accounts = ROLES.flatMap((role) => createUser(names, role, PASSWORD_VARIABLE[role]));
  const grants = Object.fromEntries(ROLES.map((role) => [role, grantStatements(names, role, 'core')]));
  const ensuredGrants = Object.fromEntries(ROLES.map((role) => [role, grantStatements(names, role, 'ensured')]));
  const provisioning = [PROVISION_DDL];
  return Object.freeze({ names, head, provisioning, ddl, accounts, grants, ensuredGrants, passwordVariables: ROLES.map((role) => PASSWORD_VARIABLE[role]) });
}

/** Texto único para revisión (sin contraseñas: solo las variables de sesión que las reemplazan). */
export function renderBootstrapSql(bundle) {
  const all = [...bundle.head, ...bundle.provisioning, ...bundle.ddl, ...bundle.accounts, ...ROLES.flatMap((r) => bundle.grants[r]), '-- Tras el esquema de ejecución del proyecto (tablas creadas en tiempo de ejecución):', ...ROLES.flatMap((r) => bundle.ensuredGrants[r])];
  return [`-- PRICESMART API-26 — aprovisionamiento del sandbox ${bundle.names.sandboxId}. PARA REVISIÓN. Las contraseñas llegan como variables de sesión (${bundle.passwordVariables.join(', ')}); no están en este texto.`,
    '-- Se ejecuta SOLO por una persona, en el host del sandbox, tras confirmar HOMOLOG_ACK. Falla si la base ya existe.', ...all.map((s) => `${s};`)].join('\n');
}

// ---- Barreras del ejecutor.
const SECRET_RE = /^[A-Za-z0-9_\-+=/.:]{24,128}$/;
/** El ejecutor solo opera sobre loopback, con confirmación explícita, sin indicios de producción y con credenciales distintas entre sí. */
export function assertApplyTarget({ host, port, env, secrets, ack, expectedAck = HOMOLOG_ACK }) {
  if (host !== '127.0.0.1' && host !== '::1') fail('TARGET_NOT_LOOPBACK');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) fail('INVALID_PORT');
  if (ack !== expectedAck) fail('ACK_MISSING');
  if (env?.NOVALVION_ENV === 'production' || env?.NODE_ENV === 'production' || env?.PRICESMART_RUNTIME_ENVIRONMENT === 'production') fail('PRODUCTION_MARKERS_PRESENT');
  if (env?.PRICESMART_LAB_DEMO !== undefined || env?.PRICESMART_LAB_KEY !== undefined) fail('LAB_COMPOSITION_FLAGS_PRESENT');   // el verificador de laboratorio no convive con un sandbox externo
  if (secrets) {
    const values = Object.values(secrets); if (values.some((v) => typeof v !== 'string' || !SECRET_RE.test(v)) || new Set(values).size !== values.length) fail('WEAK_OR_REUSED_SECRETS');
  }
  return true;
}

/**
 * Divisor del esquema del TMS (comportamiento del cliente `mysql`): quita comentarios (de línea `--` y de bloque), respeta `DELIMITER <x>` (los .sql del proyecto SÍ lo usan: triggers y bloques `BEGIN NOT ATOMIC`) y,
 * con el delimitador por omisión, separa en `;` + fin de línea (el modismo de una línea `PREPARE ...; EXECUTE ...; DEALLOCATE ...` viaja como UNA sentencia múltiple). Las líneas `DELIMITER` NUNCA se envían al servidor.
 */
export function tmsStatements(text) {
  const lines = text.replace(/\/\*(?!!)[\s\S]*?\*\//g, '').split(/\r?\n/); const out = []; let delim = ';'; let buf = [];
  for (const line of lines) {
    const t = line.trim();
    if (buf.length === 0) { const m = /^DELIMITER\s+(\S+)\s*$/i.exec(t); if (m) { delim = m[1]; continue; } }
    if (t === '' || t.startsWith('--')) { if (buf.length) buf.push(''); continue; }
    buf.push(line);
    if (t.endsWith(delim)) {
      const stmt = buf.join('\n').trim().slice(0, -delim.length).trim(); buf = [];
      out.push(stmt);
    }
  }
  if (buf.join('').trim()) out.push(buf.join('\n').trim());
  // `PREPARE x ...; EXECUTE x; DEALLOCATE PREPARE x` es UNA unidad (el manejador solo vive en la conexión y se libera al final): se agrupa en una sola sentencia múltiple para reintentarla completa.
  const grouped = []; const items = out.map((x) => x.trim()).filter(Boolean);
  for (let i = 0; i < items.length; i++) {
    const m = /^PREPARE\s+(\w+)\s/i.exec(items[i]);
    if (m && !/DEALLOCATE\s+PREPARE/i.test(items[i])) { const end = items.findIndex((x, j) => j > i && /^DEALLOCATE\s+PREPARE\s+(\w+)/i.exec(x)?.[1]?.toLowerCase() === m[1].toLowerCase()); if (end > i) { grouped.push(items.slice(i, end + 1).join(';\n')); i = end; continue; } }
    grouped.push(items[i]);
  }
  return grouped;
}

/** Errores que significan «el objeto ya existe / ya estaba aplicado» (migraciones idempotentes): cuentan como aplicados, no como pendientes. Todo lo demás pendiente es un FALLO. */
const ALREADY_APPLIED = new Set(['ER_TABLE_EXISTS_ERROR', 'ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME', 'ER_FK_DUP_NAME', 'ER_DUP_ENTRY', 'ER_TRG_ALREADY_EXISTS', 'ER_SP_ALREADY_EXISTS']);
const oneLine = (sql) => sql.replace(/\s+/g, ' ').trim();
/** Errores que indican «depende de una tabla que otra fase del TMS todavía no creó» (el esquema del proyecto NO es un guion lineal: parte de él se crea en migraciones o en tiempo de ejecución). Solo estos pueden quedar DIFERIDOS en `apply`; en `finalize` NADA puede quedar. */
export const DEPENDENCY_CODES = Object.freeze(['ER_NO_SUCH_TABLE', 'ER_CANT_CREATE_TABLE', 'ER_UNKNOWN_STMT_HANDLER', 'ER_FK_CANNOT_OPEN_PARENT', 'ER_FK_NO_INDEX_PARENT']);
/** Fragmentos del PROYECTO que no son SQL (línea de prosa sin `--` en `sql/schema.sql`, defecto previo: también en `main`). Se identifican por SHA-256 del texto normalizado, se cuentan aparte (`knownNonSql`) y NO se envían al motor. Ampliar esta lista exige revisión. */
export const KNOWN_NON_SQL = Object.freeze(new Set(['0480f82558402855b419bcf4d8ff7d80d9ca0579324c9bd3a1ad636d9cf016d7']));
/** «Ya aplicado» que el motor informa con otro código: FK/clave duplicada (`ER_CANT_CREATE_TABLE` con errno 121) y borrado de algo que ya no está. Solo sirve para REAPLICAR migraciones; el diagnóstico nunca incluye el mensaje del motor. */
const isAlreadyAppliedError = (e, code) => (code === 'ER_CANT_CREATE_TABLE' && /errno: ?121\b/.test(String(e.sqlMessage ?? e.message ?? ''))) || code === 'ER_CANT_DROP_FIELD_OR_KEY';
const isKnownNonSql = (sql) => KNOWN_NON_SQL.has(createHash('sha256').update(oneLine(sql)).digest('hex'));
/** Aplica archivos .sql del TMS sentencia por sentencia con reintentos (dependencias no lineales). NO lanza: DEVUELVE lo que no se pudo crear (`pendingAtEnd`, `failures`); quien lo usa debe llamar a `assertSchemaComplete`. */
export async function applySchemaFiles(conn, repo, files, memo = new Map()) {   // `memo`: por archivo, sentencias YA aplicadas (no se reenvían: las migraciones no siempre son idempotentes)
  const report = [];
  for (const file of files) {
    const doneSet = memo.get(file) ?? new Set(); memo.set(file, doneSet);
    // Los archivos del proyecto pueden traer `USE <base>` (p. ej. el nombre de la base de PRODUCCIÓN): JAMÁS se envían por la conexión administrativa. La conexión ya está en la base del sandbox; el `USE` se OMITE y se cuenta aparte.
    const all = tmsStatements(read(repo, file)); const skippedUse = all.filter((sql) => /^USE\s/i.test(sql)).length;
    const candidates = all.filter((sql) => !/^USE\s/i.test(sql)); const knownNonSql = candidates.filter(isKnownNonSql).length; const outOfScope = candidates.filter((sql) => !isKnownNonSql(sql) && OUT_OF_SCOPE_STATEMENT.test(sql)).length;
    let pending = candidates.filter((sql) => !isKnownNonSql(sql) && !OUT_OF_SCOPE_STATEMENT.test(sql) && !doneSet.has(sql)); let ok = 0; let already = 0; const last = new Map();
    for (let pass = 0; pass < 6 && pending.length; pass++) {
      const next = [];
      for (const sql of pending) {
        try { await conn.query(sql); ok++; doneSet.add(sql); }
        catch (e) { const code = String(e.code ?? e.errno ?? 'ERR').slice(0, 40); if (ALREADY_APPLIED.has(code) || isAlreadyAppliedError(e, code)) { already++; doneSet.add(sql); } else { next.push(sql); last.set(sql, code); } }
      }
      if (next.length === pending.length && pass > 0) { pending = next; break; } pending = next;
    }
    // Diagnóstico seguro: comienzo de la sentencia del DISEÑO y CÓDIGO de error (nunca el mensaje del servidor).
    const deferred = pending.filter((sql) => DEPENDENCY_CODES.includes(last.get(sql))).length;
    report.push({ file, applied: ok, alreadyApplied: already, skippedUse, knownNonSql, outOfScope, pendingAtEnd: pending.length, deferred, blocking: pending.length - deferred, failures: pending.slice(0, 10).map((sql) => ({ statement: oneLine(sql).slice(0, 80), code: last.get(sql) })) });
  }
  return report;
}
/** Una instalación del esquema del TMS con sentencias pendientes es PARCIAL: se rechaza (los pasos dependientes —DDL de PriceSmart, cuentas, privilegios— no deben ejecutarse). */
export function assertSchemaComplete(report, phase, { allowDeferred = false } = {}) {
  const incomplete = report.filter((r) => (allowDeferred ? r.blocking : r.pendingAtEnd) > 0);
  if (incomplete.length) throw new ProvisioningError('TMS_SCHEMA_INCOMPLETE', { phase, allowDeferred, files: incomplete.map(({ file, applied, alreadyApplied, skippedUse, knownNonSql, pendingAtEnd, deferred, blocking, failures }) => ({ file, applied, alreadyApplied, skippedUse, knownNonSql, pendingAtEnd, deferred, blocking, failures })) });
  return report;
}

// ---- Estado del aprovisionamiento: preflight, marcadores y recuperación.
const stateRows = async (conn, schema) => { const [rows] = await conn.query(`SELECT step, state FROM ${q(schema)}.${q(PROVISION_TABLE)}`); return rows; };
/**
 * Preflight de SOLO LECTURA del estado de UN sandbox (por nombre). ABSENT = no existe; COMPLETE = ambos pasos completos; APPLIED = bootstrap completo y finalize sin iniciar; FINALIZE_FAILED = bootstrap completo y
 * finalize iniciado/fallido (se puede reintentar `finalize`); BOOTSTRAP_PARTIAL = la base existe pero el bootstrap no terminó (instalación PARCIAL: no hay reversión automática del DDL: ver `destroy` + `apply`);
 * FOREIGN = existe una base con ese nombre que NO es de este sandbox (sin marcador o con otro identificador): nunca se toca.
 */
export async function preflightProvision(conn, names) {
  const [[s]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [names.schema]);
  if (Number(s.n) === 0) {
    const orphans = []; for (const [role, user] of roleAccounts(names)) if (await accountExists(conn, user)) orphans.push(role);
    return orphans.length ? { state: 'ORPHAN_ACCOUNTS', steps: {}, accounts: orphans } : { state: 'ABSENT', steps: {} };   // cuentas SIN base: no se pueden atribuir al sandbox → nunca se tocan ni se reutiliza el nombre
  }
  const [[c]] = await conn.query('SELECT SCHEMA_COMMENT AS c FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [names.schema]);
  const comment = String(c?.c ?? ''); if (comment !== ownerComment(names)) return { state: 'FOREIGN', steps: {}, reason: comment.startsWith('novalvion-sandbox-owner:') ? 'OTHER_SANDBOX_ID' : 'NO_OWNER_COMMENT' };
  const [[t]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [names.schema, PROVISION_TABLE]);
  let env = null; try { [env] = await conn.query(`SELECT sandbox_id FROM ${q(names.schema)}.novalvion_environment WHERE id = 1`); } catch { env = null; }
  if (env && env.length && (env.length !== 1 || String(env[0].sandbox_id) !== names.sandboxId)) return { state: 'FOREIGN', steps: {}, reason: 'OTHER_SANDBOX_ID' };   // identidad distinta dentro de la base
  if (Number(t.n) === 0) return { state: 'BOOTSTRAP_PARTIAL', steps: {}, reason: 'BEFORE_MARKERS' };   // la base es nuestra (comentario) pero el fallo ocurrió antes de crear los marcadores
  if (!env || env.length !== 1) return { state: 'FOREIGN', steps: {}, reason: 'NO_ENVIRONMENT_ROW' };
  const steps = Object.fromEntries((await stateRows(conn, names.schema)).map((r) => [String(r.step), String(r.state)]));
  if (steps.bootstrap !== 'COMPLETE') return { state: 'BOOTSTRAP_PARTIAL', steps };
  if (steps.finalize === 'COMPLETE') return { state: 'COMPLETE', steps };
  return { state: steps.finalize === undefined ? 'APPLIED' : 'FINALIZE_FAILED', steps };
}
const roleAccounts = (names) => ROLES.map((role) => [role, names[ROLE_USER[role]]]);
const accountExists = async (conn, user) => { const [[r]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.USER_PRIVILEGES WHERE GRANTEE = ?', [`'${user}'@'${ACCOUNT_HOST}'`]); return Number(r.n) > 0; };
const markStep = (conn, schema, step, state, detail = null) => conn.query(
  `INSERT INTO ${q(schema)}.${q(PROVISION_TABLE)} (step, state, detail, updated_at) VALUES (?, ?, ?, UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE state = VALUES(state), detail = VALUES(detail), updated_at = VALUES(updated_at)`, [step, state, detail]);
const failureDetail = (error) => String(error instanceof ProvisioningError ? error.code : (error?.code ?? error?.errno ?? 'ERROR')).replace(/[^A-Za-z0-9_ -]/g, '').slice(0, 120);

/**
 * Ejecuta el paquete con una conexión YA abierta (la abre quien llama: TCP a loopback o, en el laboratorio, el pipe administrativo). No imprime contraseñas.
 * FALLA CERRADO: (1) solo si el sandbox está AUSENTE (preflight); (2) el esquema del TMS debe quedar COMPLETO antes de cualquier paso dependiente; (3) cualquier fallo deja el marcador en FAILED y relanza el error.
 * Un fallo NO revierte el DDL ya ejecutado (MariaDB confirma implícitamente cada sentencia de DDL): la base queda PARCIAL y se recupera con `destroy` (autorizado) + `apply` limpio.
 */
export async function executeBundle(conn, bundle, secrets, options = {}) {
  if (!ROLES.every((role) => typeof secrets?.[role] === 'string')) fail('SECRETS_INCOMPLETE');   // una contraseña por cada cuenta (CIERRE-02B: también la de Operaciones)
  const pw = Object.fromEntries(ROLES.map((role) => [PASSWORD_VARIABLE[role], secrets[role]]));
  assertApplyTarget({ host: '127.0.0.1', port: 3306, ack: HOMOLOG_ACK, secrets: { ...secrets } });   // misma validación de secretos (ack ya confirmado por quien llama)
  const before = await preflightProvision(conn, bundle.names);
  if (before.state !== 'ABSENT') throw new ProvisioningError('STATE_NOT_ABSENT', { state: before.state, steps: before.steps, hint: before.state === 'FOREIGN' ? 'la base existe y no pertenece a este sandbox: NO se toca' : before.state === 'ORPHAN_ACCOUNTS' ? 'existen cuentas con los nombres del sandbox sin su base: no se pueden atribuir; intervención humana' : 'ejecutar destroy (con comprobación de propiedad) y volver a aplicar' });
  for (const s of bundle.head) await conn.query(s);   // si la base ya existiera, CREATE DATABASE falla aquí: no se escribe nada
  for (const s of bundle.provisioning) await conn.query(s);
  const schema = bundle.names.schema; await markStep(conn, schema, 'bootstrap', 'STARTED');
  let tmsSchema = null;
  try {
    // El DDL de PriceSmart referencia tablas del TMS (FK): el esquema BASE del TMS se aplica ANTES y debe quedar completo. `options.tms = { repo, files }`.
    if (options.tms) { tmsSchema = await applySchemaFiles(conn, options.tms.repo, options.tms.files); assertSchemaComplete(tmsSchema, 'base', { allowDeferred: true }); }   // en `apply` solo pueden quedar DIFERIDAS (dependen de fases posteriores) las sentencias con error de dependencia; `finalize` exige 0
    for (const s of bundle.ddl) await conn.query(s);
    for (const [variable, value] of Object.entries(pw)) await conn.query(`SET ${variable} = ?`, [value]);
    for (const role of ROLES) await markStep(conn, schema, `account:${role}`, 'STARTED');   // procedencia: se anota ANTES de crear cada cuenta (el preflight garantizó que no existían)
    for (const s of bundle.accounts) await conn.query(s);
    for (const variable of Object.keys(pw)) await conn.query(`SET ${variable} = NULL`);
    for (const role of ROLES) for (const s of bundle.grants[role]) await conn.query(s);
    for (const role of ROLES) await markStep(conn, schema, `account:${role}`, 'COMPLETE');
    await markStep(conn, schema, 'bootstrap', 'COMPLETE');
  } catch (error) {
    try { for (const variable of Object.keys(pw)) await conn.query(`SET ${variable} = NULL`); await markStep(conn, schema, 'bootstrap', 'FAILED', failureDetail(error)); } catch { /* el diagnóstico no debe ocultar el error original */ }
    throw error;
  }
  return { schema, accounts: ROLES.map((role) => bundle.names[ROLE_USER[role]]), tables: bundle.ddl.length, state: 'APPLIED', tmsSchema: tmsSchema?.map(({ file, applied, alreadyApplied, knownNonSql, pendingAtEnd, deferred, blocking }) => ({ file, applied, alreadyApplied, knownNonSql, pendingAtEnd, deferred, blocking })) ?? null, complete: false };   // «aplicado» NO es «completo»: falta `finalize`
}

/**
 * CIERRE-02C — ACTUALIZACIÓN de un sandbox aprovisionado por el PR #709 (tres cuentas; marcador sin `account:ops`) para añadir la cuenta de Operaciones.
 * Una instalación LIMPIA no demuestra compatibilidad de actualización: esto es lo que cubre el CI con el instalador real de `main`.
 *  · FALLA CERRADO: solo sobre un sandbox propio y COMPLETO (preflight); jamás sobre una base ajena ni con una cuenta de Operaciones sin procedencia.
 *  · Amplía el CHECK del marcador (se localiza por su cláusula, se elimina y se vuelve a crear con `account:ops`): la tabla es del propio sandbox, nunca producción.
 *  · Idempotente y reanudable: un fallo deja el marcador `account:ops` en FAILED/STARTED y la siguiente ejecución recrea SOLO la cuenta que este paquete creó.
 *  · La contraseña llega por variable de sesión (nunca en el texto de las sentencias) y no se conceden más privilegios que `ROLE_POLICY.ops`.
 */
export async function upgradeOps(conn, names, password, options = {}) {
  const cut = typeof options.cut === 'function' ? options.cut : () => {};   // SOLO CI: SIGKILL simulado en un punto exacto (inerte si no se define; ver provision.mjs)
  if (typeof password !== 'string' || !SECRET_RE.test(password)) fail('SECRETS_INCOMPLETE');
  const before = await preflightProvision(conn, names);
  if (before.state !== 'COMPLETE') throw new ProvisioningError('STATE_NOT_COMPLETE', { state: before.state, steps: before.steps, hint: 'la actualización solo opera sobre un sandbox propio y completo' });
  const schema = names.schema; const user = names.opsUser; const marker = before.steps['account:ops'];
  const exists = await accountExists(conn, user);
  if (exists && marker === undefined) throw new ProvisioningError('ORPHAN_ACCOUNT', { account: user, hint: 'la cuenta de Operaciones existe sin procedencia: NO se toca' });
  // H-01: «completo» es la CONJUNCIÓN de procedencia COMPLETE + cuenta + CHECK ampliado + privilegios EFECTIVOS exactos. Cualquier otra combinación (cuenta huérfana a medias, marcador STARTED/FAILED, privilegios parciales o de más) se repara.
  const check = await stepCheckState(conn, schema);
  const privileges = exists ? await privilegeDiff(conn, names, 'ops') : null;
  const reasons = [];
  if (marker !== 'COMPLETE') reasons.push(`MARKER_${marker ?? 'ABSENT'}`);
  if (!exists) reasons.push('ACCOUNT_MISSING'); else if (!privileges.exact) reasons.push('PRIVILEGES_MISMATCH');
  if (check.state !== 'WIDE') reasons.push(`CHECK_${check.state}`);
  if (!reasons.length) return { state: 'ALREADY_UPGRADED', account: user, privileges: 'EXACT' };
  // 1) CHECK del marcador: UNA sola sentencia ALTER (DROP + ADD juntos): MariaDB la aplica de forma atómica; si se interrumpe queda la restricción anterior o la nueva, nunca ninguna.
  //    Un estado SIN restricción (restos de la versión anterior de esta actualización, que eliminaba y creaba por separado) se recupera añadiéndola: se valida contra las filas existentes.
  let widened = false;
  if (check.state !== 'WIDE') {
    cut('antes-alter');
    const add = `CHECK (step IN (${STEP_CHECK_LIST}))`; const table = `${q(schema)}.${q(PROVISION_TABLE)}`;
    if (check.state === 'NARROW') {
      const next = check.name === STEP_CHECK_NAME ? `${STEP_CHECK_NAME}_v2` : STEP_CHECK_NAME;   // un mismo nombre en DROP y ADD de la misma sentencia no es portable
      await conn.query(`ALTER TABLE ${table} DROP CONSTRAINT ${q(check.name)}, ADD CONSTRAINT ${q(next)} ${add}`);
    } else await conn.query(`ALTER TABLE ${table} ADD CONSTRAINT ${q(STEP_CHECK_NAME)} ${add}`);
    if ((await stepCheckState(conn, schema)).state !== 'WIDE') fail('STEP_CHECK_NOT_WIDENED');
    widened = true; cut('tras-alter');
  }
  // 2) cuenta: la procedencia se anota ANTES de tocar la cuenta (STARTED); la cuenta propia se recrea desde cero (DROP USER revoca todo privilegio parcial o sobrante)
  await markStep(conn, schema, 'account:ops', 'STARTED'); cut('tras-marca');
  try {
    if (exists) await conn.query(`DROP USER IF EXISTS ${q(user)}@${q(ACCOUNT_HOST)}`);
    await conn.query(`SET ${PASSWORD_VARIABLE.ops} = ?`, [password]);
    for (const s of createUser(names, 'ops', PASSWORD_VARIABLE.ops)) await conn.query(s);
    await conn.query(`SET ${PASSWORD_VARIABLE.ops} = NULL`); cut('tras-crear-cuenta');
    const grants = [...grantStatements(names, 'ops', 'core'), ...grantStatements(names, 'ops', 'ensured')];
    for (let i = 0; i < grants.length; i++) { await conn.query(grants[i]); if (i === Math.floor(grants.length / 2)) cut('tras-grant-parcial'); }
    cut('tras-grants');
    const diff = await privilegeDiff(conn, names, 'ops');   // COMPLETE solo si los privilegios EFECTIVOS son exactamente los de ROLE_POLICY.ops
    if (!diff.exact) throw new ProvisioningError('OPS_PRIVILEGES_MISMATCH', { missing: diff.missing.slice(0, 20), extra: diff.extra.slice(0, 20) });
    cut('tras-verificacion');
    await markStep(conn, schema, 'account:ops', 'COMPLETE');
  } catch (error) {
    try { await conn.query(`SET ${PASSWORD_VARIABLE.ops} = NULL`); await markStep(conn, schema, 'account:ops', 'FAILED', failureDetail(error)); } catch { /* el diagnóstico no debe ocultar el error original */ }
    throw error;
  }
  return { state: 'UPGRADED', account: user, checkWidened: widened, reasons, privileges: 'EXACT' };
}

export const STEP_CHECK_NAME = 'ck_homolog_step';
const STEP_CHECK_LIST = "'bootstrap','finalize','account:app','account:worker','account:monitor','account:ops'";
/**
 * Estado de las restricciones CHECK del marcador, validando la EXPRESIÓN COMPLETA (no la mera presencia de `account:ops`/`account:monitor`): WIDE (los 6 pasos exactos), NARROW (los 5 de #709), ABSENT (sin restricción de `step`).
 * Toda restricción de la tabla debe ser exactamente la de `step` o la de `state` (`STARTED`,`COMPLETE`,`FAILED`); cualquier otra, una de `step` con elementos de más o de menos, duplicada o una de `state` alterada → falla cerrado SIN tocar nada.
 */
export async function stepCheckState(conn, schema) {
  const [rows] = await conn.query('SELECT CONSTRAINT_NAME AS name, CHECK_CLAUSE AS clause FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME = ?', [schema, PROVISION_TABLE]);
  const kinds = rows.map((c) => ({ name: String(c.name), clause: String(c.clause), ...classifyCheckClause(String(c.clause)) }));
  const other = kinds.find((k) => k.kind === 'OTHER'); if (other) throw new ProvisioningError('CHECK_UNEXPECTED', { name: other.name, clause: other.clause.slice(0, 200) });
  const steps = kinds.filter((k) => k.kind === 'STEP'); const states = kinds.filter((k) => k.kind === 'STATE');
  if (steps.length > 1 || states.length > 1) fail('STEP_CHECK_AMBIGUOUS');
  const badStep = steps.find((k) => k.shape === 'UNKNOWN'); if (badStep) throw new ProvisioningError('STEP_CHECK_UNRECOGNIZED', { name: badStep.name, clause: badStep.clause.slice(0, 200) });
  const badState = states.find((k) => k.shape !== 'EXACT'); if (badState) throw new ProvisioningError('STATE_CHECK_UNRECOGNIZED', { name: badState.name, clause: badState.clause.slice(0, 200) });
  if (states.length === 0) fail('STATE_CHECK_MISSING');   // la restricción de `state` no es de esta actualización: su ausencia no se «repara» aquí
  if (steps.length === 0) return { state: 'ABSENT', name: null };
  return { state: steps[0].shape, name: steps[0].name };   // WIDE | NARROW
}
const STEP_ITEMS_NARROW = ['bootstrap', 'finalize', 'account:app', 'account:worker', 'account:monitor']; const STEP_ITEMS_WIDE = [...STEP_ITEMS_NARROW, 'account:ops']; const STATE_ITEMS = ['STARTED', 'COMPLETE', 'FAILED'];
/** Clasifica una cláusula CHECK por su EXPRESIÓN: `col in ('a','b',…)` con exactamente los elementos esperados (sin otros, sin repetidos, sin conectores AND/OR, sin otras columnas). El orden es indiferente. */
export function classifyCheckClause(clause) {
  const m = /^\s*\(?\s*`(step|state)`\s+in\s*\(\s*((?:'[^'`()]*'\s*,\s*)*'[^'`()]*')\s*\)\s*\)?\s*$/i.exec(clause);
  if (!m) return { kind: 'OTHER', shape: 'UNKNOWN' };
  const items = [...m[2].matchAll(/'([^']*)'/g)].map((x) => x[1]); const sameSet = (want) => items.length === want.length && new Set(items).size === items.length && want.every((w) => items.includes(w));
  if (m[1].toLowerCase() === 'state') return { kind: 'STATE', shape: sameSet(STATE_ITEMS) ? 'EXACT' : 'UNKNOWN' };
  return { kind: 'STEP', shape: sameSet(STEP_ITEMS_WIDE) ? 'WIDE' : sameSet(STEP_ITEMS_NARROW) ? 'NARROW' : 'UNKNOWN' };
}

/** Privilegios EFECTIVOS esperados de un rol, como claves canónicas (tabla completa `T:`, columna `C:`). Derivados de ROLE_POLICY: la única fuente. */
export function expectedPrivilegeKeys(role) {
  const keys = new Set();
  for (const [table, specs] of Object.entries(ROLE_POLICY[role] ?? fail('INVALID_ROLE'))) for (const spec of specs) {
    const m = /^([A-Z]+)(?:\(([a-z0-9_,]+)\))?$/.exec(spec) ?? fail('INVALID_POLICY');
    if (m[2] === undefined) keys.add(`T:${table}:${m[1]}`); else for (const column of m[2].split(',')) keys.add(`C:${table}:${column}:${m[1]}`);
  }
  return keys;
}
/** Privilegios EFECTIVOS de la cuenta (information_schema), como las mismas claves. Cualquier privilegio global, de esquema, ajeno al esquema del sandbox o con GRANT OPTION se marca (`G:`, `S:`, `X:`, `OPT:`) y por tanto cuenta como sobrante. */
export async function effectivePrivilegeKeys(conn, names, role) {
  const grantee = `'${names[ROLE_USER[role]]}'@'${ACCOUNT_HOST}'`; const keys = new Set(); const own = names.schema;
  const [globals] = await conn.query('SELECT PRIVILEGE_TYPE AS type, IS_GRANTABLE AS grantable FROM information_schema.USER_PRIVILEGES WHERE GRANTEE = ? AND PRIVILEGE_TYPE <> \'USAGE\'', [grantee]);
  for (const r of globals) keys.add(`G:${r.type}`);
  const [schemas] = await conn.query('SELECT TABLE_SCHEMA AS s, PRIVILEGE_TYPE AS type FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE = ?', [grantee]);
  for (const r of schemas) keys.add(`S:${r.s}:${r.type}`);
  const [tables] = await conn.query('SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, PRIVILEGE_TYPE AS type, IS_GRANTABLE AS grantable FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE = ?', [grantee]);
  for (const r of tables) { keys.add(r.s === own ? `T:${r.t}:${r.type}` : `X:${r.s}.${r.t}:${r.type}`); if (String(r.grantable).toUpperCase() === 'YES') keys.add(`OPT:${r.s}.${r.t}`); }
  const [columns] = await conn.query('SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c, PRIVILEGE_TYPE AS type, IS_GRANTABLE AS grantable FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE = ?', [grantee]);
  for (const r of columns) { keys.add(r.s === own ? `C:${r.t}:${r.c}:${r.type}` : `X:${r.s}.${r.t}.${r.c}:${r.type}`); if (String(r.grantable).toUpperCase() === 'YES') keys.add(`OPT:${r.s}.${r.t}.${r.c}`); }
  // Lo que information_schema NO enseña por tabla: roles SQL, rol por omisión, rutinas (EXECUTE), paquetes, PROXY y privilegios heredados de PUBLIC. SHOW GRANTS es la vista completa de la cuenta: toda línea fuera de las dos formas esperadas
  // (`GRANT USAGE ON *.*` y `GRANT <privilegios> ON `bd`.`tabla``, ambas sin GRANT OPTION) es un sobrante.
  const [lines] = await conn.query(`SHOW GRANTS FOR ${q(names[ROLE_USER[role]])}@${q(ACCOUNT_HOST)}`);
  for (const row of lines) {
    const line = String(Object.values(row)[0] ?? '').replace(/\s+IDENTIFIED\s+(BY|VIA|WITH)\b.*$/is, '');   // nunca se registra el verificador de la contraseña
    const usage = /^GRANT USAGE ON \*\.\* TO \S+$/i.test(line); const table = /^GRANT .+ ON `[^`]+`\.`[^`]+` TO \S+$/i.test(line) && !/\bON\s+(PROCEDURE|FUNCTION|PACKAGE)\b/i.test(line);
    if (!(usage || table) || /GRANT OPTION/i.test(line)) keys.add(`L:${line.slice(0, 90)}`);
  }
  const [mapped] = await conn.query('SELECT Role AS r FROM mysql.roles_mapping WHERE User = ? AND Host = ?', [names[ROLE_USER[role]], ACCOUNT_HOST]);
  for (const r of mapped) keys.add(`R:${r.r}`);
  const [defaults] = await conn.query('SELECT default_role AS d FROM mysql.user WHERE User = ? AND Host = ?', [names[ROLE_USER[role]], ACCOUNT_HOST]);
  for (const r of defaults) if (r.d) keys.add(`DEFAULT_ROLE:${r.d}`);
  const [procs] = await conn.query('SELECT Db AS d, Routine_name AS n, Routine_type AS t FROM mysql.procs_priv WHERE User = ? AND Host = ?', [names[ROLE_USER[role]], ACCOUNT_HOST]);
  for (const r of procs) keys.add(`ROUTINE:${r.d}.${r.n}:${r.t}`);
  try {   // PUBLIC (MariaDB ≥ 10.11): lo que conceda lo heredan TODAS las cuentas, también ésta
    const [pub] = await conn.query('SHOW GRANTS FOR PUBLIC');
    for (const row of pub) { const line = String(Object.values(row)[0] ?? ''); if (!/^GRANT USAGE ON \*\.\* TO [`']?PUBLIC[`']?\s*$/i.test(line)) keys.add(`PUBLIC:${line.slice(0, 90)}`); }
  } catch (e) { if (![1064, 1141, 1133, 1396].includes(Number(e?.errno))) throw e; }   // servidor sin PUBLIC / sin concesiones: nada que heredar
  return keys;
}
export async function privilegeDiff(conn, names, role) {
  const want = expectedPrivilegeKeys(role); const have = await effectivePrivilegeKeys(conn, names, role);
  const missing = [...want].filter((k) => !have.has(k)).sort(); const extra = [...have].filter((k) => !want.has(k)).sort();
  return { exact: missing.length === 0 && extra.length === 0, missing, extra };
}

/** Privilegios TEMPORALES del paso de «esquema de ejecución» (el código del proyecto crea tablas con la cuenta de la aplicación): se conceden, se ejecuta el paso y se REVOCAN; los privilegios por tabla/columna no se tocan. */
export function temporaryEnsureStatements(names) {
  const account = `${q(names.appUser)}@${q(ACCOUNT_HOST)}`;
  return { grant: `GRANT ALL PRIVILEGES ON ${q(names.schema)}.* TO ${account}`, revoke: `REVOKE ALL PRIVILEGES ON ${q(names.schema)}.* FROM ${account}` };
}
/** Concede, tras el esquema de ejecución, los privilegios sobre las tablas creadas en tiempo de ejecución. Falla si alguna no existe (el paso previo no se hizo). */
export async function applyEnsuredGrants(conn, bundle) {
  for (const role of ROLES) for (const s of bundle.ensuredGrants[role]) await conn.query(s);
  return ROLES.reduce((n, role) => n + bundle.ensuredGrants[role].length, 0);
}

/**
 * Segunda parte del aprovisionamiento: «esquema de ejecución» del proyecto (tablas que el código crea en tiempo de ejecución) con EL MISMO entorno que tendrá el sandbox (validateSandboxConfig lo valida) y la cuenta de la
 * aplicación con privilegios TEMPORALES (siempre revocados, también si el paso falla); después las migraciones (dos rondas), la de confirmaciones y los privilegios restantes.
 * FALLA CERRADO: solo corre sobre un sandbox con bootstrap COMPLETO (APPLIED o FINALIZE_FAILED); si CUALQUIER sentencia de las migraciones queda pendiente NO se conceden los privilegios finales ni se marca COMPLETE.
 * `o`: { repo, sandboxRoot, sandboxSecrets, dbPort, tmpDir } y, solo para pruebas, `runtimeSchemaStep(env)` (sustituye el proceso hijo) y `phases` (sustituye las fases del TMS).
 */
export async function finalizeBundle(conn, bundle, o) {
  const { names } = bundle; const { repo, sandboxRoot, sandboxSecrets, dbPort } = o; const schema = names.schema;
  if (!fs.existsSync(path.join(sandboxRoot, 'isolation.json'))) fail('MANIFEST_MISSING');
  const before = await preflightProvision(conn, names);
  if (!['APPLIED', 'FINALIZE_FAILED'].includes(before.state)) throw new ProvisioningError('STATE_NOT_APPLIED', { state: before.state, steps: before.steps, hint: before.state === 'COMPLETE' ? 'ya está completo' : 'ejecutar apply sobre un sandbox AUSENTE (destroy + apply si quedó parcial)' });
  const phases = o.phases ?? tmsSchemaPhases(repo);
  const sysRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT; const tmpDir = o.tmpDir ?? process.env.TEMP ?? '/tmp';
  const env = { ...(sysRoot ? { SystemRoot: sysRoot, WINDIR: sysRoot } : {}), TEMP: tmpDir, TMP: tmpDir, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`, NODE_ENV: 'test', NOVALVION_ENV: 'sandbox', SANDBOX_ID: names.sandboxId, SANDBOX_ROOT: sandboxRoot,
    NEXT_TELEMETRY_DISABLED: '1', DB_HOST: '127.0.0.1', DB_PORT: String(dbPort), DB_NAME: names.schema, DB_USER: names.appUser, ...sandboxSecrets, CB2_PUBLIC_ORIGIN: 'https://localhost', EMPRESA_DOMINIOS: '{"localhost":"kt-monaco"}', UPLOAD_DIR: path.join(sandboxRoot, 'uploads') };
  const spawnStep = (e) => { const run = cp.spawnSync(process.execPath, [path.join(repo, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--config', path.join(repo, 'scripts', 'ci', 'portal-e2e', 'vitest.e2e.config.mts'), 'scripts/ci/portal-e2e/ensure.e2e.ts'], { cwd: repo, env: e, windowsHide: true, encoding: 'utf8', timeout: 300000 });
    return { exit: run.status, tail: [run.stdout ?? '', run.stderr ?? ''].join('\n').split('\n').filter((l) => l.trim()).slice(-4).join(' | ').slice(0, 400) }; };
  const tmp = temporaryEnsureStatements(names); const report = {};
  await markStep(conn, schema, 'finalize', 'STARTED');
  try {
    await conn.query(tmp.grant);
    try { report.runtimeSchemaStep = await (o.runtimeSchemaStep ?? spawnStep)(env); } finally { await conn.query(tmp.revoke); }   // los privilegios temporales NUNCA quedan, ni siquiera si el paso falla
    if (report.runtimeSchemaStep.exit !== 0) throw new ProvisioningError('RUNTIME_SCHEMA_STEP_FAILED', { exit: report.runtimeSchemaStep.exit, tail: report.runtimeSchemaStep.tail });
    await conn.query(`USE ${q(schema)}`);
    // Migraciones del proyecto: dos rondas (las sentencias dependientes de tablas de ejecución pueden necesitar la segunda). Después de la 2.ª NADA puede quedar pendiente.
    // El esquema del proyecto NO es lineal (el base depende de migraciones y viceversa): se alterna base ↔ migraciones hasta CONVERGER (sin avance) y después NADA puede quedar pendiente.
    const memo = new Map(); const pendingOf = (r) => r.reduce((n, f) => n + f.pendingAtEnd, 0); let baseAgain; let second; let last = Infinity;
    for (let round = 0; round < 6; round++) {
      baseAgain = await applySchemaFiles(conn, repo, phases.base, memo); second = await applySchemaFiles(conn, repo, phases.migrations, memo);
      const now = pendingOf(baseAgain) + pendingOf(second); if (now === 0 || now >= last) break; last = now;
    }
    const summary = (r) => r.map(({ file, applied, alreadyApplied, skippedUse, knownNonSql, pendingAtEnd }) => ({ file, applied, alreadyApplied, skippedUse, knownNonSql, pendingAtEnd }));
    assertSchemaComplete(baseAgain, 'base');
    assertSchemaComplete(second, 'migrations'); const confirmations = await applySchemaFiles(conn, repo, phases.confirmations, memo); assertSchemaComplete(confirmations, 'confirmations');
    report.scope = { excludedFiles: tmsExcludedFiles(repo).map((f) => ({ file: f, module: OUT_OF_SCOPE_FILES[Object.keys(OUT_OF_SCOPE_FILES).find((k) => f.endsWith(`-${k}.sql`))] })), outOfScopeStatements: baseAgain.reduce((n, f) => n + f.outOfScope, 0) };
    report.migrations = { base: summary(baseAgain), migrations: summary(second), confirmations: summary(confirmations) };
    report.ensuredGrants = await applyEnsuredGrants(conn, bundle);   // solo aquí, con el esquema COMPLETO
    await markStep(conn, schema, 'finalize', 'COMPLETE');
  } catch (error) {
    try { await markStep(conn, schema, 'finalize', 'FAILED', failureDetail(error)); } catch { /* conservar el error original */ }
    throw error;
  }
  return report;
}

/** SOLO para revisión (`plan` → destroy.sql): NO se ejecuta a mano. La baja real es `destroySandbox`, que comprueba la propiedad de la base y la procedencia de cada cuenta ANTES de cualquier DROP. */
export function destroyStatements(n) {
  const names = homologNames(n);
  return [...ROLES.map((role) => `DROP USER IF EXISTS ${q(names[ROLE_USER[role]])}@${q(ACCOUNT_HOST)}`), `DROP DATABASE IF EXISTS ${q(names.schema)}`];
}

/** ¿Todos los privilegios de la cuenta apuntan SOLO a la base del sandbox (y `USAGE` global)? Una cuenta con privilegios en otro sitio no se atribuye al sandbox. */
const grantsConfined = async (conn, user, schema) => {
  let rows; try { [rows] = await conn.query(`SHOW GRANTS FOR ${q(user)}@${q(ACCOUNT_HOST)}`); } catch { return false; }
  return rows.length > 0 && rows.every((r) => {
    const m = /^GRANT (.+?) ON (.+?) TO /s.exec(String(Object.values(r)[0])); if (!m) return false;
    const [, privileges, object] = m; if (object === '*.*') return privileges.trim().toUpperCase() === 'USAGE';
    return object.replaceAll('\\_', '_').startsWith(`${q(schema)}.`);
  });
};
/** Preflight OBLIGATORIO de `destroy` (solo lectura). `refused` ≠ null → no se ejecuta NINGÚN DROP y se exige intervención humana. */
export async function planDestroy(conn, names) {
  const state = await preflightProvision(conn, names);
  const plan = { state: state.state, reason: state.reason ?? null, accounts: [], refused: null };
  if (state.state === 'FOREIGN') return { ...plan, refused: 'FOREIGN' };
  if (state.state === 'ORPHAN_ACCOUNTS') return { ...plan, accounts: state.accounts.map((role) => ({ role, exists: true, owned: false })), refused: 'ORPHAN_ACCOUNTS' };
  if (state.state === 'ABSENT') return plan;   // nada que destruir (ejecución repetida): idempotente
  for (const [role, user] of roleAccounts(names)) {
    if (!(await accountExists(conn, user))) { plan.accounts.push({ role, exists: false, owned: true }); continue; }   // ya eliminada (destrucción interrumpida)
    let marked = false; if (state.reason !== 'BEFORE_MARKERS') { try { marked = (await stateRows(conn, names.schema)).some((r) => String(r.step) === `account:${role}`); } catch { marked = false; } }
    const confined = marked && await grantsConfined(conn, user, names.schema);
    plan.accounts.push({ role, exists: true, owned: marked && confined, why: marked ? (confined ? null : 'GRANTS_OUTSIDE_SANDBOX') : 'NO_PROVENANCE_MARKER' });
  }
  if (plan.accounts.some((a) => a.exists && !a.owned)) plan.refused = 'ACCOUNT_PROVENANCE';
  return plan;
}
/**
 * Baja de UN sandbox con barreras: (1) preflight de propiedad de la base (comentario de propiedad + identidad) y procedencia de cada cuenta (marcador + privilegios confinados); cualquier duda → `DESTROY_REFUSED` SIN ejecutar nada;
 * (2) primero las cuentas demostradas (si la baja se interrumpe, la base —y su prueba de propiedad— sigue ahí), (3) re-comprobación y por último la base. Repetir la baja es seguro (ausente = no hace nada).
 */
export async function destroySandbox(conn, n) {
  const names = homologNames(n); const plan = await planDestroy(conn, names);
  if (plan.refused) throw new ProvisioningError('DESTROY_REFUSED', { refused: plan.refused, state: plan.state, reason: plan.reason, accounts: plan.accounts, hint: 'la propiedad no se puede demostrar: intervención humana; nunca se hace DROP por suposición' });
  const dropped = { accounts: [], schema: false };
  for (const a of plan.accounts.filter((x) => x.exists)) { const user = roleAccounts(names).find(([role]) => role === a.role)[1]; await conn.query(`DROP USER ${q(user)}@${q(ACCOUNT_HOST)}`); dropped.accounts.push(a.role); }
  if (plan.state === 'ABSENT') return { ...dropped, state: 'ABSENT' };
  const again = await preflightProvision(conn, names); if (['FOREIGN', 'ORPHAN_ACCOUNTS', 'ABSENT'].includes(again.state)) throw new ProvisioningError('DESTROY_REFUSED', { refused: again.state, state: again.state, hint: 'el estado cambió durante la baja: no se elimina la base' });
  await conn.query(`DROP DATABASE ${q(names.schema)}`); dropped.schema = true;
  return { ...dropped, state: 'ABSENT' };
}

// ---- Revocación y alta de credenciales de integración (las ejecuta la cuenta ADMINISTRATIVA: el runtime solo lee el catálogo).
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
/** Revoca una credencial: el motor M2M lee las revocaciones en CADA solicitud, así que surte efecto de inmediato (sin reinicio). */
export function revokeStatement(ids) {
  const { issuer, subject, credentialReference } = ids ?? {};
  if (![issuer, subject, credentialReference].every((v) => typeof v === 'string' && REF_RE.test(v))) fail('INVALID_CREDENTIAL_REFERENCE');
  return { sql: 'INSERT INTO ps_api11_revocations (issuer, subject, credential_reference, revision, revoked_at_ms) VALUES (?, ?, ?, 0, ?)', params: [Buffer.from(issuer), Buffer.from(subject), Buffer.from(credentialReference), Date.now()] };
}
/** Alta de una integración: TODOS los valores los aporta la persona que opera (no hay valores por omisión atribuibles a PriceSmart). Los alcances y clubes son listas cerradas. */
export function registerIntegrationStatement(input) {
  const { issuer, subject, credentialReference, tenantId, clientId, integrationId, allowedClubs, scopes, validFromMs, validUntilMs } = input ?? {};
  const SCOPES = ['orders:create', 'orders:read', 'orders:cancel'];
  if (![issuer, subject, credentialReference, integrationId].every((v) => typeof v === 'string' && REF_RE.test(v))) fail('INVALID_CREDENTIAL_REFERENCE');
  if (![tenantId, clientId].every((v) => Number.isSafeInteger(v) && v > 0)) fail('INVALID_SCOPE');
  if (!Array.isArray(scopes) || !scopes.length || scopes.some((s) => !SCOPES.includes(s)) || new Set(scopes).size !== scopes.length) fail('INVALID_SCOPES');
  if (!Array.isArray(allowedClubs) || !allowedClubs.length || allowedClubs.some((c) => typeof c !== 'string' || !REF_RE.test(c))) fail('INVALID_CLUBS');
  if (![validFromMs, validUntilMs].every(Number.isSafeInteger) || validUntilMs <= validFromMs || validUntilMs - validFromMs > 400 * 86400000) fail('INVALID_VALIDITY');   // vigencia acotada: sin credenciales eternas
  return { sql: "INSERT INTO ps_api11_integrations (issuer, subject, credential_reference, environment, tenant_id, client_id, integration_id, revision, status, valid_from_ms, valid_until_ms, credential_valid_from_ms, credential_valid_until_ms, rotated_at_ms, allowed_clubs_json, scopes_json) VALUES (?, ?, ?, _binary'sandbox', ?, ?, ?, 1, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?)",
    params: [Buffer.from(issuer), Buffer.from(subject), Buffer.from(credentialReference), tenantId, clientId, Buffer.from(integrationId), validFromMs, validUntilMs, validFromMs, validUntilMs, validFromMs, JSON.stringify(allowedClubs), JSON.stringify(scopes)] };
}

// ---- Monitoreo: SOLO lectura, con la cuenta `monitor` (columnas acotadas).
export const MONITORING_QUERIES = Object.freeze({
  outbox_pending: "SELECT COUNT(*) AS n, COALESCE(TIMESTAMPDIFF(SECOND, MIN(next_attempt_at), UTC_TIMESTAMP(6)), 0) AS oldest_due_seconds FROM ps_api01_outbox WHERE status = 'PENDING' AND next_attempt_at <= UTC_TIMESTAMP(6)",
  outbox_leased_expired: "SELECT COUNT(*) AS n FROM ps_api01_outbox WHERE status = 'LEASED' AND lease_until <= UTC_TIMESTAMP(6)",
  outbox_review: "SELECT COUNT(*) AS n FROM ps_api01_outbox WHERE status = 'REVIEW'",
  link_jobs_blocked: "SELECT COUNT(*) AS n FROM ps_api13_link_jobs WHERE status IN ('BLOCKED','EXHAUSTED')",
  link_jobs_retrying: "SELECT COUNT(*) AS n FROM ps_api13_link_jobs WHERE status = 'PENDING' AND attempts > 0",
  quota_peak: 'SELECT COALESCE(MAX(used), 0) AS max_used FROM ps_api11_rate_counters WHERE window_start_ms >= ?',
  revocations: 'SELECT COUNT(*) AS n FROM ps_api11_revocations',
});
/** Umbrales de alerta (valores acotados y revisables): cualquier fila que los supere debe avisar a una persona. */
export const ALERT_RULES = Object.freeze([
  { id: 'outbox_stuck', query: 'outbox_pending', field: 'oldest_due_seconds', above: 300 }, { id: 'outbox_leases_expired', query: 'outbox_leased_expired', field: 'n', above: 0 },
  { id: 'outbox_review', query: 'outbox_review', field: 'n', above: 0 }, { id: 'link_blocked', query: 'link_jobs_blocked', field: 'n', above: 0 },
]);

// ---- Proxy inverso HTTPS (plantilla). Solo se exponen las TRES rutas de la integración; todo lo demás responde 404 en el borde.
const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const PATH_RE = /^\/[A-Za-z0-9._\/-]{3,200}$/;
const octetsOk = (c) => !/^\d/.test(c) || c.split('/')[0].split('.').every((o) => Number(o) <= 255);
const CIDR_RE = /^(?:(?:\d{1,3}\.){3}\d{1,3}(?:\/(?:[0-9]|[12]\d|3[0-2]))?|[0-9a-f:]{2,39}(?:\/(?:[0-9]|[1-9]\d|1[01]\d|12[0-8]))?)$/i;
export function renderNginx(o) {
  const { publicHostname, certPath, keyPath, allowlist, appPort = 3100, ratePerSecond = 20, burst = 40 } = o ?? {};
  if (typeof publicHostname !== 'string' || !HOST_RE.test(publicHostname)) fail('INVALID_HOSTNAME');
  if (![certPath, keyPath].every((p) => typeof p === 'string' && PATH_RE.test(p))) fail('INVALID_TLS_PATH');
  if (!Array.isArray(allowlist) || !allowlist.length || allowlist.length > 32 || allowlist.some((c) => typeof c !== 'string' || !CIDR_RE.test(c) || !octetsOk(c) || c === '0.0.0.0/0' || c === '::/0' || /^0\.0\.0\.0/.test(c))) fail('INVALID_ALLOWLIST');
  if (![appPort, ratePerSecond, burst].every(Number.isInteger) || appPort < 1024 || appPort > 65535 || ratePerSecond < 1 || ratePerSecond > 200 || burst < 1 || burst > 400) fail('INVALID_LIMITS');
  const api = '/api/integrations/pricesmart/v1/orders';
  return [`# PRICESMART API-26 — proxy inverso del sandbox de homologación (PLANTILLA para revisión; no se instala desde este repositorio).`,
    `limit_req_zone $binary_remote_addr zone=ps_sandbox:10m rate=${ratePerSecond}r/s;`, 'server_tokens off;',
    'server {', '  listen 80;', `  server_name ${publicHostname};`, '  return 301 https://$host$request_uri;', '}',
    'server {', '  listen 443 ssl;', `  server_name ${publicHostname};`, `  ssl_certificate ${certPath};`, `  ssl_certificate_key ${keyPath};`,
    '  ssl_protocols TLSv1.2 TLSv1.3;', '  ssl_prefer_server_ciphers off;', '  add_header Strict-Transport-Security "max-age=31536000" always;', '  add_header X-Content-Type-Options "nosniff" always;',
    '  client_max_body_size 8k;', '  client_body_timeout 10s;', '  client_header_timeout 10s;', '  keepalive_timeout 15s;', '  access_log /var/log/nginx/pricesmart-sandbox.access.log;   # el formato por omisión no registra cuerpos ni cabeceras',
    '  # Allowlist de red: solo los orígenes acordados con PriceSmart.', ...allowlist.map((c) => `  allow ${c};`), '  deny all;',
    `  location = ${api} {`, '    limit_req zone=ps_sandbox burst=' + burst + ' nodelay;', '    limit_except POST { deny all; }', `    proxy_pass http://127.0.0.1:${appPort};`, '    include /etc/nginx/pricesmart-sandbox-proxy.conf;', '  }',
    `  location ~ "^${api}/[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$" {`, '    limit_req zone=ps_sandbox burst=' + burst + ' nodelay;', '    limit_except GET { deny all; }', `    proxy_pass http://127.0.0.1:${appPort};`, '    include /etc/nginx/pricesmart-sandbox-proxy.conf;', '  }',
    `  location ~ "^${api}/[A-Za-z0-9][A-Za-z0-9._:-]{0,119}/cancellation-requests$" {`, '    limit_req zone=ps_sandbox burst=' + burst + ' nodelay;', '    limit_except POST { deny all; }', `    proxy_pass http://127.0.0.1:${appPort};`, '    include /etc/nginx/pricesmart-sandbox-proxy.conf;', '  }',
    '  location / { return 404; }', '}'].join('\n');
}
/** Cabeceras comunes del proxy: elimina cualquier cabecera de laboratorio y fija el origen real. */
export const NGINX_PROXY_INCLUDE = ['proxy_http_version 1.1;', 'proxy_set_header Host 127.0.0.1;', 'proxy_set_header X-Real-IP $remote_addr;', 'proxy_set_header X-Forwarded-For $remote_addr;', 'proxy_set_header x-lab-evidence "";', 'proxy_set_header Connection "";', 'proxy_read_timeout 25s;', 'proxy_connect_timeout 5s;'].join('\n');

/** Unidad systemd de la aplicación (loopback, usuario sin privilegios, secretos en un EnvironmentFile FUERA del repositorio). */
export function renderSystemd(o) {
  const { root = '/opt/pricesmart-sandbox', envFile = '/etc/pricesmart-sandbox/runtime.env', user = 'pricesmart-sandbox', appPort = 3100, operaciones = false } = o ?? {};
  if (![root, envFile].every((p) => typeof p === 'string' && PATH_RE.test(p)) || !/^[a-z][a-z0-9_-]{1,31}$/.test(user) || !Number.isInteger(appPort) || appPort < 1024 || appPort > 65535) fail('INVALID_SYSTEMD_OPTIONS');
  // CIERRE-02B: el proceso de Operaciones usa el MISMO artefacto (`${root}/app`) con otro usuario, otro entorno, otro puerto (loopback) y el rol fijado EN LA UNIDAD:
  // no escribe cargas (sin ReadWritePaths) y no depende de variables del runtime M2M (instrumentation.ts lo rechaza si aparecen).
  return [operaciones ? '# PRICESMART CIERRE-02B — unidad del proceso de OPERACIONES del sandbox (PLANTILLA para revisión). Solo loopback; nunca se publica en nginx.' : '# PRICESMART API-26 — unidad de la aplicación del sandbox (PLANTILLA para revisión).',
    '[Unit]', operaciones ? 'Description=PriceSmart sandbox: proceso de Operaciones (solo loopback)' : 'Description=PriceSmart sandbox de homologacion (aislado)', 'After=network.target mariadb.service', 'Requires=mariadb.service', '',
    '[Service]', `User=${user}`, `WorkingDirectory=${root}/app`, `EnvironmentFile=${envFile}`, ...(operaciones ? ['Environment=NOVALVION_PROCESS_ROLE=OPERACIONES'] : []),
    `ExecStart=/usr/bin/node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port ${appPort}`, 'Restart=on-failure', 'RestartSec=5',
    'NoNewPrivileges=true', 'ProtectSystem=strict', 'ProtectHome=true', 'PrivateTmp=true', ...(operaciones ? [] : [`ReadWritePaths=${root}/sandbox/uploads`]), 'PrivateDevices=true', 'RestrictAddressFamilies=AF_INET AF_UNIX', 'MemoryMax=1G', '', '[Install]', 'WantedBy=multi-user.target'].join('\n');
}

/** CIERRE-02B — entorno del proceso de Operaciones: SOLO marcadores. Sin variables del runtime M2M, del worker ni del laboratorio (instrumentation.ts no arranca si aparecen). */
export function renderOperacionesEnvTemplate(names, o = {}) {
  const { root = '/opt/pricesmart-sandbox', dbPort = 3306 } = o;
  if (typeof root !== 'string' || !PATH_RE.test(root) || !Number.isInteger(dbPort) || dbPort < 1024 || dbPort > 65535) fail('INVALID_ENV_OPTIONS');
  return [`# PRICESMART CIERRE-02B — plantilla de entorno del proceso de Operaciones del sandbox ${names.sandboxId}. FUERA del repositorio, root:pricesmart-ops 0640. Los valores <...> los genera \`provision.mjs init-ops-secrets\`.`,
    'NOVALVION_ENV=sandbox', `SANDBOX_ID=${names.sandboxId}`, `SANDBOX_ROOT=${root}/operaciones`, 'NEXT_TELEMETRY_DISABLED=1', 'DB_HOST=127.0.0.1', `DB_PORT=${dbPort}`, `DB_NAME=${names.schema}`, `DB_USER=${names.opsUser}`,
    'DB_PASSWORD=<sandbox:ID:64hex>', 'AUTH_SECRET=<ídem; DISTINTO del proceso M2M>', 'PORTAL_CREDENTIALS_KEY=<ídem>', 'CB2_PUBLIC_ORIGIN=https://localhost', 'EMPRESA_DOMINIOS={"localhost":"kt-monaco"}', `UPLOAD_DIR=${root}/operaciones/uploads`,
    'PRICESMART_RUNTIME_MODE=DISABLED', 'PRICESMART_RUNTIME_ENVIRONMENT=sandbox', `PRICESMART_DB_SCHEMA=${names.schema}`, `PRICESMART_DB_RUNTIME_USER=${names.opsUser}`].join('\n');
}

/** Variables de entorno del sandbox: SOLO marcadores. El modo del runtime nace DISABLED y ninguna decisión figura como ratificada. */
export function renderEnvTemplate(names, o = {}) {
  const { root = '/opt/pricesmart-sandbox', dbPort = 3306, originClub = '<CLUB-SINTETICO>' } = o;
  if (typeof root !== 'string' || !PATH_RE.test(root) || !Number.isInteger(dbPort) || dbPort < 1024 || dbPort > 65535) fail('INVALID_ENV_OPTIONS');
  return [`# PRICESMART API-26 — plantilla de entorno del sandbox ${names.sandboxId}. Copiar a ${root}/../etc (FUERA del repositorio, permisos 0600). Los valores <...> los genera el operador en el host; NUNCA se versionan.`,
    'NOVALVION_ENV=sandbox', `SANDBOX_ID=${names.sandboxId}`, `SANDBOX_ROOT=${root}/sandbox`, 'NEXT_TELEMETRY_DISABLED=1', 'DB_HOST=127.0.0.1', `DB_PORT=${dbPort}`, `DB_NAME=${names.schema}`, `DB_USER=${names.appUser}`,
    'DB_PASSWORD=<sandbox:ID:64hex — generado por `provision.mjs init-secrets`>', 'AUTH_SECRET=<ídem>', 'PORTAL_CREDENTIALS_KEY=<ídem>', 'CB2_PUBLIC_ORIGIN=https://localhost', 'EMPRESA_DOMINIOS={"localhost":"kt-monaco"}', `UPLOAD_DIR=${root}/sandbox/uploads`,
    `PS_HOMOLOG_WORKER_USER=${names.workerUser}`, 'PS_HOMOLOG_WORKER_PASSWORD=<generada por el operador>', `PS_HOMOLOG_KILLSWITCH_FILE=${root}/sandbox/killswitch`,
    '# Runtime PriceSmart: APAGADO por omisión. Solo se enciende con las decisiones ratificadas por PriceSmart, un verificador aprobado (D02) y un adaptador KMS revisado.',
    'PRICESMART_RUNTIME_MODE=DISABLED', 'PRICESMART_RUNTIME_ENVIRONMENT=sandbox', `PRICESMART_ORIGIN_CLUB=${originClub}`, `PRICESMART_DB_SCHEMA=${names.schema}`, `PRICESMART_DB_RUNTIME_USER=${names.appUser}`, 'PRICESMART_RATIFIED_DECISIONS='].join('\n');
}

/** Configuración del servidor MariaDB del sandbox (PLANTILLA para revisión): solo loopback, sin resolución de nombres, sin carga de archivos locales, sin acceso remoto. NO se instala desde este repositorio. */
export function renderMariaDbConfig(o = {}) {
  const { dbPort = 3306, dataDir = '/var/lib/pricesmart-sandbox-mysql', maxConnections = 100 } = o;
  if (!Number.isInteger(dbPort) || dbPort < 1024 || dbPort > 65535 || typeof dataDir !== 'string' || !PATH_RE.test(dataDir) || !Number.isInteger(maxConnections) || maxConnections < 20 || maxConnections > 1000) fail('INVALID_MARIADB_OPTIONS');
  return ['# PRICESMART — configuración de MariaDB 11.8.x del sandbox de homologación (PLANTILLA para revisión). Servidor DEDICADO: nunca el de producción ni el hosting compartido.', '[mysqld]',
    `datadir=${dataDir}`, 'bind-address=127.0.0.1', `port=${dbPort}`, 'skip-name-resolve', 'local-infile=0', `secure-file-priv=${dataDir}-archivos`, 'symbolic-links=0', `max_connections=${maxConnections}`,
    'character-set-server=utf8mb4', 'sql_mode=STRICT_ALL_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO', 'innodb_flush_log_at_trx_commit=1', 'innodb_lock_wait_timeout=10',
    'log_error=/var/log/pricesmart-sandbox-mysql/error.log', '# Sin skip-grant-tables, sin plugins de acceso remoto, sin replicación: nada de esto debe aparecer en este archivo.'].join('\n');
}

/** Aviso que acompaña SIEMPRE al informe: pasar la verificación local NO es una autorización para exponer el sandbox. */
export const EXPOSURE_NOTICE = 'ESTA VERIFICACIÓN LOCAL NO AUTORIZA EXPONER EL SANDBOX. Solo detecta errores de configuración comprobables en este host. Exponerlo exige la aprobación humana del perfil (evaluateSandboxExposure sin bloqueantes), el verificador D02 acordado con PriceSmart y un adaptador KMS revisado.';

/**
 * VERIFICACIÓN PREVIA A LA EXPOSICIÓN (solo lectura, sin red): evalúa los archivos que el operador instalará/instaló en el host. Función PURA: recibe textos y metadatos, devuelve una lista de comprobaciones.
 * `ok:true` en todas NO autoriza la exposición (eso exige la aprobación humana de `evaluateSandboxExposure`, D02 y KMS); solo detecta errores de configuración que se pueden comprobar localmente.
 * entrada: { nginx, systemd, mariadb, env?: { text, mode, insideRepo }, killswitch?: { text, exists }, tls?: { certNotAfter, certNames, keyMode } , expectedHostname? }
 */
export function evaluateExposureArtifacts(i = {}) {
  const checks = []; const check = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), ...(ok || !detail ? {} : { detail }) });
  const nginx = String(i.nginx ?? ''); const unit = String(i.systemd ?? ''); const maria = String(i.mariadb ?? '');
  check('NGINX_PRESENT', nginx.length > 0, 'falta nginx-pricesmart-sandbox.conf');
  if (nginx) {
    check('NGINX_TLS_ONLY_12_13', /ssl_protocols TLSv1\.2 TLSv1\.3;/.test(nginx) && !/TLSv1(?!\.[23])|SSLv/.test(nginx.replace(/TLSv1\.[23]/g, '')));
    check('NGINX_HTTP_REDIRECTS_ONLY', /listen 80;[\s\S]*?return 301 https:\/\/\$host\$request_uri;/.test(nginx) && (nginx.match(/listen 80;/g) ?? []).length === 1);
    check('NGINX_ALLOWLIST_AND_DENY_ALL', /\n\s+allow [^\n;]+;/.test(nginx) && /\n\s+deny all;/.test(nginx) && !/allow (all|0\.0\.0\.0\/0|::\/0);/.test(nginx));
    check('NGINX_ONLY_THREE_ROUTES_REST_404', (nginx.match(/^\s+location /gm) ?? []).length === 4 && /location \/ \{ return 404; \}/.test(nginx));
    check('NGINX_PROXY_LOOPBACK_ONLY', (nginx.match(/proxy_pass [^\n;]+;/g) ?? []).every((x) => /^proxy_pass http:\/\/127\.0\.0\.1:\d+;$/.test(x)) && /proxy_pass/.test(nginx));
    check('NGINX_BODY_AND_RATE_LIMITS', /client_max_body_size \d+k;/.test(nginx) && /limit_req_zone/.test(nginx) && /limit_req zone=/.test(nginx));
    check('NGINX_HSTS_AND_NO_SERVER_TOKENS', /Strict-Transport-Security/.test(nginx) && /server_tokens off;/.test(nginx));
    if (i.expectedHostname) check('NGINX_HOSTNAME_MATCHES', new RegExp(`server_name ${String(i.expectedHostname).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};`).test(nginx), 'server_name no coincide');
  }
  check('SYSTEMD_PRESENT', unit.length > 0, 'falta pricesmart-sandbox.service');
  if (unit) {
    check('SYSTEMD_NOT_ROOT', /^User=(?!root$)[a-z][a-z0-9_-]+$/m.test(unit));
    check('SYSTEMD_LISTENS_ON_LOOPBACK', /--hostname 127\.0\.0\.1\b/.test(unit) && !/--hostname 0\.0\.0\.0/.test(unit));
    check('SYSTEMD_HARDENING', ['NoNewPrivileges=true', 'ProtectSystem=strict', 'ProtectHome=true', 'PrivateTmp=true', 'PrivateDevices=true'].every((x) => unit.includes(x)));
    check('SYSTEMD_SECRETS_FROM_ENVIRONMENT_FILE', /^EnvironmentFile=\/(?!opt\/[^\n]*\/app\/)[^\n]+$/m.test(unit) && !/^Environment=.*(PASSWORD|SECRET|KEY)=/m.test(unit));
  }
  check('MARIADB_PRESENT', maria.length > 0, 'falta mariadb-pricesmart-sandbox.cnf');
  if (maria) {
    check('MARIADB_BIND_LOOPBACK', /^bind-address=127\.0\.0\.1$/m.test(maria) && !/bind-address=(0\.0\.0\.0|::)/.test(maria));
    check('MARIADB_NO_UNSAFE_OPTIONS', /^skip-name-resolve$/m.test(maria) && /^local-infile=0$/m.test(maria) && !/skip-grant-tables|skip-networking=0|^secure-file-priv=\/?$/m.test(maria.replace(/#.*$/gm, '')));
  }
  if (i.env) {
    const text = String(i.env.text ?? ''); const get = (k) => (text.match(new RegExp(`^${k}=(.*)$`, 'm')) ?? [])[1];
    check('ENV_FILE_PERMISSIONS_0600', typeof i.env.mode === 'number' && (i.env.mode & 0o077) === 0, 'el archivo de entorno debe ser 0600');
    check('ENV_FILE_OUTSIDE_REPOSITORY', i.env.insideRepo === false);
    check('ENV_NO_PLACEHOLDERS_LEFT', !/<[^>\n]+>/.test(text.replace(/^#.*$/gm, '')), 'quedan marcadores <...> sin reemplazar');
    check('ENV_DECLARES_SANDBOX', get('NOVALVION_ENV') === 'sandbox' && get('PRICESMART_RUNTIME_ENVIRONMENT') === 'sandbox' && /^sandbox_api02_homolog_[a-z0-9_]+$/.test(get('DB_NAME') ?? ''));
    check('ENV_DB_LOOPBACK_AND_SANDBOX_USER', get('DB_HOST') === '127.0.0.1' && /^sandbox_[a-z0-9_]+$/.test(get('DB_USER') ?? ''));
    check('ENV_NO_PRODUCTION_OR_LAB_FLAGS', !/^(PRICESMART_LAB_KEY|PRICESMART_LAB_DEMO|PRICESMART_ENABLED|PS_HOMOLOG_SYNTHETIC_PROVIDERS|PS_HOMOLOG_SYNTHETIC_KEY|FEL_CREDENTIALS_KEY|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)=/mi.test(text) && !/^NOVALVION_ENV=production/m.test(text));
    check('ENV_SECRETS_SANDBOX_FORMAT', ['DB_PASSWORD', 'AUTH_SECRET', 'PORTAL_CREDENTIALS_KEY'].every((k) => new RegExp(`^sandbox:[a-z0-9-]{3,48}:[a-f0-9]{64}$`).test(get(k) ?? '')) || /^# secretos en archivo aparte/m.test(text), 'los secretos deben tener el formato sandbox:<id>:<64 hex>');
    check('RUNTIME_STARTS_DISABLED_OR_READ_ONLY', ['DISABLED', 'READ_ONLY'].includes(get('PRICESMART_RUNTIME_MODE') ?? ''), 'ENABLED exige aprobación humana y decisiones ratificadas: no se verifica aquí');
    check('RUNTIME_NO_RATIFIED_DECISIONS_DECLARED', !get('PRICESMART_RATIFIED_DECISIONS'), 'ninguna decisión figura ratificada hoy');
  }
  if (i.killswitch) check('KILLSWITCH_PRESENT_AND_OFF', i.killswitch.exists === true && String(i.killswitch.text ?? '').trim() !== 'ON', 'el kill switch debe existir y NO estar en ON antes de exponer');
  if (i.tls) {
    const now = i.now ?? Date.now(); check('TLS_CERT_NOT_EXPIRED', typeof i.tls.certNotAfter === 'number' && i.tls.certNotAfter > now + 7 * 864e5, 'certificado vencido o a menos de 7 días');
    check('TLS_CERT_COVERS_HOSTNAME', !i.expectedHostname || (Array.isArray(i.tls.certNames) && i.tls.certNames.some((n) => n === i.expectedHostname || (n.startsWith('*.') && i.expectedHostname.endsWith(n.slice(1)) && i.expectedHostname.split('.').length === n.split('.').length))));
    check('TLS_KEY_PERMISSIONS', typeof i.tls.keyMode === 'number' && (i.tls.keyMode & 0o037) === 0, 'la llave privada no debe ser legible por otros');
  }
  return { ok: checks.every((c) => c.ok), authorizesExposure: false, aviso: EXPOSURE_NOTICE, checks };
}

// ---- Secretos internos del sandbox (formato exigido por validateSandboxConfig). NO son credenciales de PriceSmart. Se generan en el host y nunca se imprimen.
export const generateSandboxSecrets = (names) => Object.fromEntries(['DB_PASSWORD', 'AUTH_SECRET', 'PORTAL_CREDENTIALS_KEY'].map((k) => [k, `sandbox:${names.sandboxId}:${randomBytes(32).toString('hex')}`]));
/** Manifiesto de aislamiento (`isolation.json`) que valida `validateSandboxConfig`; guarda solo los hashes de los secretos. */
export function buildIsolationManifest(names, secrets, o = {}) {
  const { dbPort = 3306, origin = 'https://localhost', dbUser = names.appUser } = o;   // dbUser: names.opsUser para el proceso de Operaciones (CIERRE-02B)
  if (dbUser !== names.appUser && dbUser !== names.opsUser) fail('INVALID_MANIFEST_USER');
  return { environment: 'sandbox', id: names.sandboxId, origin, database: { DB_HOST: '127.0.0.1', DB_PORT: String(dbPort), DB_NAME: names.schema, DB_USER: dbUser },
    secretSha256: Object.fromEntries(Object.entries(secrets).map(([k, v]) => [k, createHash('sha256').update(v).digest('hex')])) };
}
