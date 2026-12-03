import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as B from '../../../../../scripts/ci/pricesmart-homologation/bundle.mjs';

// PRICESMART-CIERRE-02B — cuenta y proceso de OPERACIONES del sandbox: privilegios mínimos por columna, separación de la cuenta M2M y unidad/entorno propios.
const repo = path.resolve(__dirname, '../../../../..');
const P = B.ROLE_POLICY as Record<string, Record<string, string[]>>;
const cols = (spec: string) => (/\(([^)]*)\)/.exec(spec)?.[1] ?? '').split(',').filter(Boolean);

describe('CIERRE-02B aprovisionamiento de Operaciones', () => {
  it('cuatro cuentas por sandbox; la de Operaciones es `sandbox_api02_homolog_o<n>`', () => {
    expect(B.ROLES).toEqual(['app', 'worker', 'monitor', 'ops']);
    expect(B.homologNames('sbx1').opsUser).toBe('sandbox_api02_homolog_osbx1');
  });
  it('la cuenta M2M (app) NO cambia: sigue sin acceso a identidades del personal (ni hashes, ni salt, ni empresas ni permisos)', () => {
    for (const t of ['usuarios', 'empresas', 'usuario_empresa', 'usuario_modulo']) expect(P.app[t], t).toBeUndefined();
    expect(JSON.stringify(P.app)).not.toMatch(/password_hash|salt/);
  });
  it('Operaciones: SIN órdenes, cargas, credenciales M2M, outbox, eventos, auditoría de PriceSmart, aprovisionamiento ni registros de atestación', () => {
    for (const t of Object.keys(P.ops)) expect(t, t).not.toMatch(/^ps_api01_|^ps_api11_|^ps_api18_|^ps_homolog_provisioning$|^ps_api13_link_attempts$|^ps_api12_tms_mapping$/);
  });
  it('Operaciones: privilegios por COLUMNA; sin DELETE, DDL, GRANT ni privilegios de tabla completa salvo SELECT del entorno e INSERT de auditoría', () => {
    for (const [t, specs] of Object.entries(P.ops)) for (const s of specs) {
      expect(s, `${t} ${s}`).not.toMatch(/DELETE|DROP|ALTER|CREATE|GRANT|ALL/);
      if (!s.includes('(')) expect([`${t}:${s}`]).toEqual([t === 'novalvion_environment' ? 'novalvion_environment:SELECT' : 'auditoria:INSERT']);
    }
  });
  it('identidades del personal: solo SELECT y solo las columnas que leen el login, la sesión, la empresa y los permisos (sin UPDATE)', () => {
    expect(P.ops.usuarios).toEqual(['SELECT(id,username,password_hash,salt,nombre,email,rol_global,activo,acceso_todas_empresas)']);
    expect(P.ops.empresas).toEqual(['SELECT(id,codigo,nombre,slug,logo_url,activa,modulos_json)']);
    expect(P.ops.usuario_empresa).toEqual(['SELECT(usuario_id,empresa_id)']);
    expect(P.ops.usuario_modulo).toEqual(['SELECT(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar)']);
  });
  it('escrituras de Operaciones: solo las columnas de la constancia (reconocer y resolver) y la auditoría', () => {
    const escrituras = Object.entries(P.ops).flatMap(([t, specs]) => specs.filter((s) => /^(UPDATE|INSERT)/.test(s)).map((s) => `${t}:${s}`));
    expect(escrituras.sort()).toEqual(['auditoria:INSERT', 'ps_api12_tms_links:UPDATE(cancellation_resolution,cancellation_resolved_by,cancellation_resolved_at,cancellation_resolution_note)', 'ps_api13_link_jobs:UPDATE(ack_by,ack_at)']);
    expect(cols(P.ops.ps_api13_link_jobs[0])).not.toContain('claim_token');
  });
  it('GRANT generados: una sentencia por columna/privilegio sobre el esquema del sandbox y la cuenta de Operaciones', () => {
    const names = B.homologNames('sbx1'); const g: string[] = B.grantStatements(names, 'ops');
    expect(g.length).toBeGreaterThan(10); for (const s of g) expect(s).toMatch(/^GRANT [A-Z]+( \(.+\))? ON `sandbox_api02_homolog_sbx1`\.`[a-z0-9_]+` TO `sandbox_api02_homolog_osbx1`@`127\.0\.0\.1`$/);
    const b = B.buildBootstrap('sbx1', repo); expect(b.passwordVariables).toContain('@ps_ops_pw'); expect(b.grants.ops).toEqual(B.grantStatements(names, 'ops', 'core'));
  });
  it('executeBundle exige la contraseña de las CUATRO cuentas (fallo cerrado)', async () => {
    const b = B.buildBootstrap('sbx1', repo);
    await expect(B.executeBundle({ query: async () => [[]] }, b, { app: 'a'.repeat(32), worker: 'w'.repeat(32), monitor: 'm'.repeat(32) })).rejects.toThrow(/SECRETS_INCOMPLETE/);
  });
  it('unidad de Operaciones: mismo artefacto, otro usuario y entorno, rol FIJADO en la unidad, solo loopback, sin escritura de cargas', () => {
    const u: string = B.renderSystemd({ appPort: 3101, user: 'pricesmart-ops', envFile: '/etc/pricesmart-sandbox/operaciones.env', operaciones: true });
    expect(u).toMatch(/^User=pricesmart-ops$/m); expect(u).toMatch(/^WorkingDirectory=\/opt\/pricesmart-sandbox\/app$/m); expect(u).toMatch(/^EnvironmentFile=\/etc\/pricesmart-sandbox\/operaciones\.env$/m);
    expect(u).toMatch(/^Environment=NOVALVION_PROCESS_ROLE=OPERACIONES$/m); expect(u).toMatch(/--hostname 127\.0\.0\.1 --port 3101$/m); expect(u).not.toMatch(/ReadWritePaths/);
    const m2m: string = B.renderSystemd({ appPort: 3100 }); expect(m2m).not.toMatch(/NOVALVION_PROCESS_ROLE/); expect(m2m).toMatch(/^User=pricesmart-sandbox$/m);
  });
  it('entorno de Operaciones: su cuenta SQL y su propia raíz; NINGUNA variable del worker, del runtime habilitado ni del laboratorio', () => {
    const t: string = B.renderOperacionesEnvTemplate(B.homologNames('sbx1'));
    expect(t).toMatch(/^PRICESMART_DB_RUNTIME_USER=sandbox_api02_homolog_osbx1$/m); expect(t).toMatch(/^PRICESMART_DB_SCHEMA=sandbox_api02_homolog_sbx1$/m);   // sin ambas, homologationGate cierra la bandeja en el host real
    expect(t).toMatch(/^DB_USER=sandbox_api02_homolog_osbx1$/m); expect(t).toMatch(/^SANDBOX_ROOT=\/opt\/pricesmart-sandbox\/operaciones$/m); expect(t).toMatch(/^PRICESMART_RUNTIME_MODE=DISABLED$/m);
    expect(t).not.toMatch(/^PS_HOMOLOG_|^PRICESMART_LAB_|^PRICESMART_RUNTIME_ACK|^PRICESMART_RATIFIED_DECISIONS/m);
  });
  it('manifiesto de aislamiento de Operaciones: su cuenta; cualquier otra cuenta se rechaza', () => {
    const names = B.homologNames('sbx1'); const s = B.generateSandboxSecrets(names);
    expect(B.buildIsolationManifest(names, s, { dbUser: names.opsUser }).database.DB_USER).toBe(names.opsUser);
    expect(() => B.buildIsolationManifest(names, s, { dbUser: names.workerUser })).toThrow();
  });
});

// CIERRE-02C — actualización de un sandbox aprovisionado por #709 (tres cuentas, CHECK sin `account:ops`). El CI lo prueba además con el instalador REAL de main fijado por SHA (job «Actualización desde #709»).
describe('CIERRE-02C upgradeOps (conexión simulada)', () => {
  const names = B.homologNames('sbx1'); const PW = 'p'.repeat(32);
  const NARROW = "`step` in ('bootstrap','finalize','account:app','account:worker','account:monitor')"; const WIDE = "`step` in ('bootstrap','finalize','account:app','account:worker','account:monitor','account:ops')";
  const DONE = { bootstrap: 'COMPLETE', finalize: 'COMPLETE', 'account:app': 'COMPLETE', 'account:worker': 'COMPLETE', 'account:monitor': 'COMPLETE' };
  type Opt = { steps?: Record<string, string>; opsExists?: boolean; comment?: string; checkClause?: string; noCheck?: boolean; extraChecks?: { name: string; clause: string }[]; privileges?: 'none' | 'exact' | 'partial' | 'extra' | 'optioned' | 'foreign'; stateClause?: string; noStateCheck?: boolean; roles?: string[]; defaultRole?: string; procs?: { d: string; n: string; t: string }[]; grantLines?: string[]; publicLines?: string[]; publicError?: number };
  // filas de information_schema para las claves canónicas de ROLE_POLICY.ops (la única fuente de la comparación)
  function rows(kind: 'T' | 'C', keys: string[], schema = names.schema) {
    return keys.filter((k) => k.startsWith(`${kind}:`)).map((k) => { const p = k.split(':'); return kind === 'T' ? { s: schema, t: p[1], type: p[2], grantable: 'NO' } : { s: schema, t: p[1], c: p[2], type: p[3], grantable: 'NO' }; });
  }
  function conn(o: Opt = {}) {
    const sql: string[] = []; const params: unknown[][] = []; let granted = 0; let dropped = false;
    const want = [...B.expectedPrivilegeKeys('ops')];
    const keysNow = (): string[] => {
      const mode = granted > 0 ? 'exact' : (o.privileges ?? (o.opsExists ? 'exact' : 'none'));
      if (dropped && granted === 0) return [];
      if (mode === 'none') return []; if (mode === 'partial') return want.slice(0, Math.floor(want.length / 2));
      return want;
    };
    const c = { sql, params, query: async (q: string, p: unknown[] = []) => {
      sql.push(q); params.push(p);
      if (/^GRANT /.test(q)) granted++; if (/^DROP USER/.test(q)) dropped = true;
      if (/COUNT\(\*\) AS n FROM information_schema\.SCHEMATA/.test(q)) return [[{ n: 1 }]];
      if (/SCHEMA_COMMENT/.test(q)) return [[{ c: o.comment ?? B.ownerComment(names) }]];
      if (/FROM information_schema\.TABLES/.test(q)) return [[{ n: 1 }]];
      if (/FROM `[^`]+`\.novalvion_environment/.test(q)) return [[{ sandbox_id: names.sandboxId }]];
      if (/SELECT step, state FROM/.test(q)) return [Object.entries(o.steps ?? DONE).map(([step, state]) => ({ step, state }))];
      if (/COUNT\(\*\) AS n FROM information_schema\.USER_PRIVILEGES/.test(q)) return [[{ n: String(p[0]).includes('_osbx1') && (o.opsExists && !dropped || granted > 0) ? 1 : 0 }]];
      if (/CHECK_CONSTRAINTS/.test(q)) { const widened = sql.some((x) => /ADD CONSTRAINT/.test(x)); return [[...(o.noCheck && !widened ? [] : [{ name: widened ? 'ck_homolog_step' : 'CONSTRAINT_1', clause: widened ? WIDE : (o.checkClause ?? NARROW) }]), ...(o.noStateCheck ? [] : [{ name: 'CONSTRAINT_2', clause: o.stateClause ?? "`state` in ('STARTED','COMPLETE','FAILED')" }]), ...(o.extraChecks ?? [])]]; }
      if (/information_schema\.USER_PRIVILEGES/.test(q)) return [o.privileges === 'extra' && granted === 0 ? [{ type: 'FILE', grantable: 'NO' }] : []];
      if (/information_schema\.SCHEMA_PRIVILEGES/.test(q)) return [o.privileges === 'extra' && granted === 0 ? [{ s: names.schema, type: 'DELETE' }] : []];
      if (/information_schema\.TABLE_PRIVILEGES/.test(q)) { const t = rows('T', keysNow()); if (granted === 0 && o.privileges === 'optioned') t[0] = { ...t[0], grantable: 'YES' }; if (granted === 0 && o.privileges === 'foreign') t.push({ s: 'otra_base', t: 'x', type: 'SELECT', grantable: 'NO' }); return [t]; }
      if (/information_schema\.COLUMN_PRIVILEGES/.test(q)) return [rows('C', keysNow())];
      const dirty = !(granted > 0 || dropped);   // tras DROP USER + recreación no queda nada heredado
      if (/^SHOW GRANTS FOR PUBLIC/.test(q)) { if (o.publicError) throw Object.assign(new Error('x'), { errno: o.publicError }); return [(o.publicLines ?? []).map((g) => ({ g }))]; }
      if (/^SHOW GRANTS FOR/.test(q)) return [[{ g: "GRANT USAGE ON *.* TO `sandbox_api02_homolog_osbx1`@`127.0.0.1` IDENTIFIED BY PASSWORD '*ABCDEF'" }, { g: 'GRANT SELECT (`id`, `username`) ON `sandbox_api02_homolog_sbx1`.`usuarios` TO `sandbox_api02_homolog_osbx1`@`127.0.0.1`' }, { g: 'GRANT SELECT, INSERT ON `sandbox_api02_homolog_sbx1`.`auditoria` TO `sandbox_api02_homolog_osbx1`@`127.0.0.1`' }, ...(dirty ? (o.grantLines ?? []) : []).map((g) => ({ g }))]];
      if (/FROM mysql\.roles_mapping/.test(q)) return [dirty ? (o.roles ?? []).map((r) => ({ r })) : []];
      if (/default_role AS d FROM mysql\.user/.test(q)) return [dirty && o.defaultRole ? [{ d: o.defaultRole }] : []];
      if (/FROM mysql\.procs_priv/.test(q)) return [dirty ? (o.procs ?? []) : []];
      return [[]];
    } };
    return c;
  }
  const i = (c: { sql: string[] }, re: RegExp) => c.sql.findIndex((x: string) => re.test(x));
  const marks = (c: { sql: string[]; params: unknown[][] }) => c.params.filter((_: unknown, k: number) => /INSERT INTO .*ps_homolog_provisioning/.test(c.sql[k])).map((p: unknown[]) => `${p[0]}:${p[1]}`);

  it('las claves esperadas salen de ROLE_POLICY.ops y coinciden con lo que concede grantStatements (sin DELETE, sin GRANT OPTION, sin otras tablas)', () => {
    const want = [...B.expectedPrivilegeKeys('ops')]; expect(want.length).toBeGreaterThan(40);
    expect(want.some((k) => /DELETE|GRANT|ps_api01_|ps_api11_/.test(k))).toBe(false);
    const stmts = [...B.grantStatements(names, 'ops', 'core'), ...B.grantStatements(names, 'ops', 'ensured')].join('\n');
    expect(stmts).not.toMatch(/GRANT OPTION|ALL PRIVILEGES|DELETE/); expect(stmts).toContain('`usuarios`'); expect(want.filter((k) => k.startsWith('C:usuarios:')).length).toBe(9);
  });
  it('sandbox de #709: UNA sola sentencia ALTER (DROP + ADD juntos, atómica), procedencia ANTES de crear la cuenta, solo ROLE_POLICY.ops, privilegios verificados antes de COMPLETE y sin la contraseña en el SQL', async () => {
    const c = conn(); const r = await B.upgradeOps(c, names, PW);
    expect(r).toMatchObject({ state: 'UPGRADED', account: 'sandbox_api02_homolog_osbx1', checkWidened: true, privileges: 'EXACT' }); expect(r.reasons ?? []).toEqual(expect.arrayContaining(['MARKER_ABSENT', 'ACCOUNT_MISSING', 'CHECK_NARROW']));
    const alters = c.sql.filter((x: string) => /^ALTER TABLE/.test(x)); expect(alters).toHaveLength(1);   // H-02: nunca DROP y ADD en sentencias separadas
    expect(alters[0]).toMatch(/DROP CONSTRAINT `CONSTRAINT_1`, ADD CONSTRAINT `ck_homolog_step` CHECK \(step IN \(.*'account:ops'\)\)/);
    expect(c.sql.some((x: string) => /^ALTER TABLE .* DROP CONSTRAINT [^,]*$/.test(x))).toBe(false);
    expect(i(c, /^ALTER TABLE/)).toBeLessThan(i(c, /INSERT INTO .*ps_homolog_provisioning/));
    expect(marks(c)).toEqual(['account:ops:STARTED', 'account:ops:COMPLETE']);
    expect(i(c, /INSERT INTO .*ps_homolog_provisioning/)).toBeLessThan(i(c, /PREPARE ps_stmt/)); expect(i(c, /PREPARE ps_stmt/)).toBeLessThan(i(c, /^GRANT /));
    const lastGrant = c.sql.map((x: string, k: number) => /^GRANT /.test(x) ? k : -1).reduce((a: number, b: number) => Math.max(a, b)); const verify = c.sql.findIndex((x: string, k: number) => k > lastGrant && /information_schema\.TABLE_PRIVILEGES/.test(x));
    expect(verify).toBeGreaterThan(lastGrant); expect(verify).toBeLessThan(c.sql.findLastIndex((x: string) => /INSERT INTO .*ps_homolog_provisioning/.test(x)));   // COMPLETE solo tras verificar los privilegios efectivos
    expect(c.sql.filter((x: string) => /^GRANT /.test(x))).toEqual(B.grantStatements(names, 'ops', 'core'));
    expect(c.sql.join('\n')).not.toContain(PW); expect(c.params.filter((p: unknown[]) => p.includes(PW))).toHaveLength(1);
  });
  it('H-01: COMPLETO = procedencia COMPLETE + cuenta + CHECK ampliado + privilegios exactos; entonces no hace nada (idempotente)', async () => {
    const b = conn({ steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: true, checkClause: WIDE });
    expect(await B.upgradeOps(b, names, PW)).toEqual({ state: 'ALREADY_UPGRADED', account: 'sandbox_api02_homolog_osbx1', privileges: 'EXACT' });
    expect(b.sql.some((x: string) => /CREATE USER|PREPARE|^GRANT |^ALTER TABLE|DROP USER|INSERT INTO/.test(x))).toBe(false);
  });
  it('H-01: estados PARCIALES nunca se aceptan como completos: cada uno se repara (cuenta recreada desde cero) y termina COMPLETE con privilegios exactos', async () => {
    const casos: [string, Opt, RegExp][] = [
      ['cuenta creada, marcador STARTED, sin privilegios', { steps: { ...DONE, 'account:ops': 'STARTED' }, opsExists: true, checkClause: WIDE, privileges: 'none' }, /MARKER_STARTED/],
      ['privilegios a medias con marcador STARTED', { steps: { ...DONE, 'account:ops': 'STARTED' }, opsExists: true, checkClause: WIDE, privileges: 'partial' }, /MARKER_STARTED,PRIVILEGES_MISMATCH/],
      ['todos los privilegios pero marcador STARTED (corte antes de COMPLETE)', { steps: { ...DONE, 'account:ops': 'STARTED' }, opsExists: true, checkClause: WIDE, privileges: 'exact' }, /MARKER_STARTED/],
      ['marcador FAILED', { steps: { ...DONE, 'account:ops': 'FAILED' }, opsExists: true, checkClause: WIDE }, /MARKER_FAILED/],
      ['marcador COMPLETE pero privilegios incompletos', { steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: true, checkClause: WIDE, privileges: 'partial' }, /PRIVILEGES_MISMATCH/],
      ['marcador COMPLETE pero privilegios de MÁS (globales y de esquema)', { steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: true, checkClause: WIDE, privileges: 'extra' }, /PRIVILEGES_MISMATCH/],
      ['marcador COMPLETE pero con GRANT OPTION', { steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: true, checkClause: WIDE, privileges: 'optioned' }, /PRIVILEGES_MISMATCH/],
      ['marcador COMPLETE pero privilegios sobre otra base', { steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: true, checkClause: WIDE, privileges: 'foreign' }, /PRIVILEGES_MISMATCH/],
      ['marcador COMPLETE pero la cuenta desapareció', { steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: false, checkClause: WIDE }, /ACCOUNT_MISSING/],
      ['marcador COMPLETE pero el CHECK volvió a ser el de #709', { steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: true, privileges: 'exact' }, /CHECK_NARROW/],
    ];
    for (const [nombre, o, re] of casos) {
      const c = conn(o); const r = await B.upgradeOps(c, names, PW); expect(r, nombre).toMatchObject({ state: 'UPGRADED', privileges: 'EXACT' }); expect((r.reasons ?? []).join(','), nombre).toMatch(re);
      expect(marks(c), nombre).toEqual(['account:ops:STARTED', 'account:ops:COMPLETE']);
      if (o.opsExists) expect(i(c, /DROP USER IF EXISTS `sandbox_api02_homolog_osbx1`/), nombre).toBeGreaterThan(-1);   // se recrea desde cero: ningún privilegio sobrante sobrevive
    }
  });
  it('H-02: sin restricción CHECK (restos de la versión anterior, que eliminaba y creaba por separado) se recupera AÑADIÉNDOLA; con el CHECK ya ampliado no se toca', async () => {
    const c = conn({ noCheck: true }); const r = await B.upgradeOps(c, names, PW); expect(r).toMatchObject({ state: 'UPGRADED', checkWidened: true }); expect(r.reasons ?? []).toContain('CHECK_ABSENT');
    const alters = c.sql.filter((x: string) => /^ALTER TABLE/.test(x)); expect(alters).toHaveLength(1); expect(alters[0]).toMatch(/ADD CONSTRAINT `ck_homolog_step` CHECK/); expect(alters[0]).not.toMatch(/DROP CONSTRAINT/);
    const w = conn({ checkClause: WIDE }); await B.upgradeOps(w, names, PW); expect(w.sql.some((x: string) => /^ALTER TABLE/.test(x))).toBe(false);
  });
  it('H-02: el nombre de la restricción nueva nunca coincide con el de la eliminada dentro de la misma sentencia; dos restricciones de `step` o una irreconocible → falla cerrado sin tocar nada', async () => {
    const same = conn({}); const original = same.query; same.query = async (q: string, p: unknown[] = []) => /CHECK_CONSTRAINTS/.test(q) && !same.sql.some((x) => /ADD CONSTRAINT/.test(x)) ? (same.sql.push(q), [[{ name: 'ck_homolog_step', clause: NARROW }, { name: 'CONSTRAINT_2', clause: "`state` in ('STARTED','COMPLETE','FAILED')" }]]) : original(q, p);
    await B.upgradeOps(same, names, PW); expect(same.sql.find((x: string) => /^ALTER TABLE/.test(x))).toMatch(/DROP CONSTRAINT `ck_homolog_step`, ADD CONSTRAINT `ck_homolog_step_v2`/);
    const rechazos: [Opt, RegExp][] = [[{ extraChecks: [{ name: 'otra', clause: "`step` in ('x')" }] }, /STEP_CHECK_AMBIGUOUS/], [{ checkClause: "`step` in ('x')" }, /STEP_CHECK_UNRECOGNIZED/]];
    for (const [o, re] of rechazos) {
      const c = conn(o); await expect(B.upgradeOps(c, names, PW)).rejects.toThrow(re); expect(c.sql.some((x: string) => /CREATE USER|^GRANT |^ALTER TABLE|PREPARE|DROP USER/.test(x))).toBe(false);
    }
  });
  it('FALLA CERRADO: base ajena, sandbox incompleto, cuenta de Operaciones SIN procedencia o contraseña débil → no ejecuta nada (la cuenta huérfana no se toca)', async () => {
    for (const [o, re] of [[{ comment: 'otra-cosa' }, /STATE_NOT_COMPLETE/], [{ steps: { bootstrap: 'COMPLETE' } }, /STATE_NOT_COMPLETE/], [{ opsExists: true }, /ORPHAN_ACCOUNT/], [{ opsExists: true, checkClause: WIDE, privileges: 'exact' }, /ORPHAN_ACCOUNT/]] as const) {
      const c = conn(o); await expect(B.upgradeOps(c, names, PW)).rejects.toThrow(re); expect(c.sql.some((x: string) => /CREATE USER|^GRANT |^ALTER TABLE|PREPARE|DROP USER|INSERT INTO/.test(x))).toBe(false);
    }
    await expect(B.upgradeOps(conn(), names, 'corta')).rejects.toThrow(/SECRETS_INCOMPLETE/);
  });
  it('si la verificación de privilegios falla NO se marca COMPLETE (queda FAILED) y la contraseña se borra de la sesión', async () => {
    const c = conn(); const q0 = c.query; c.query = async (q: string, p: unknown[] = []) => { const r = await q0(q, p); return /information_schema\.USER_PRIVILEGES WHERE GRANTEE = \? AND/.test(q) ? [[{ type: 'FILE', grantable: 'NO' }]] : r; };
    await expect(B.upgradeOps(c, names, PW)).rejects.toThrow(/OPS_PRIVILEGES_MISMATCH/); expect(marks(c)).toEqual(['account:ops:STARTED', 'account:ops:FAILED']); expect(c.sql.filter((x: string) => /^SET @ps_ops_pw = NULL$/.test(x)).length).toBeGreaterThan(0);
  });
  it('observación 1: la EXPRESIÓN COMPLETA del CHECK se valida (no basta con que aparezca account:ops o account:monitor)', () => {
    const k = (c: string) => B.classifyCheckClause(c);
    expect(k(WIDE)).toEqual({ kind: 'STEP', shape: 'WIDE' }); expect(k(NARROW)).toEqual({ kind: 'STEP', shape: 'NARROW' });
    expect(k("(`step` in ('account:ops','bootstrap','finalize','account:app','account:worker','account:monitor'))")).toEqual({ kind: 'STEP', shape: 'WIDE' });   // orden y paréntesis indiferentes
    expect(k("`state` in ('STARTED','COMPLETE','FAILED')")).toEqual({ kind: 'STATE', shape: 'EXACT' });
    const malos = [
      WIDE.replace(')', ",'account:extra')"),                      // un paso de MÁS
      WIDE.replace(",'finalize'", ''),                              // un paso de MENOS (sigue conteniendo account:ops)
      NARROW.replace(')', ",'account:extra')"),                    // estrecha con uno de más (sigue conteniendo account:monitor)
      WIDE.replace(')', ",'bootstrap')"),                           // repetido
      WIDE.replace("'account:ops'", "'xaccount:ops'"),               // subcadena engañosa
      WIDE + ' or 1=1', WIDE.replace('`step` in', '`step` not in'), "`step` in ('bootstrap','finalize','account:app','account:worker','account:monitor') and `state` <> 'x'", "`step` <> 'zz'", "`step` like 'account:%'",
    ];
    for (const m of malos) expect(k(m).shape, m).not.toMatch(/^(WIDE|NARROW|EXACT)$/);
    expect(k("`state` in ('STARTED','COMPLETE','FAILED','OTRO')").shape).toBe('UNKNOWN'); expect(k("`state` in ('STARTED','COMPLETE')").shape).toBe('UNKNOWN');
  });
  it('observación 1: CHECK alterado → falla cerrado SIN tocar nada (ni cuenta, ni privilegios, ni marcador, ni ALTER)', async () => {
    const casos: [string, Opt, RegExp][] = [
      ['ancha con un paso de más', { checkClause: WIDE.replace(')', ",'account:extra')"), steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: true }, /STEP_CHECK_UNRECOGNIZED/],
      ['ancha sin finalize', { checkClause: WIDE.replace(",'finalize'", '') }, /STEP_CHECK_UNRECOGNIZED/],
      ['estrecha con un paso de más', { checkClause: NARROW.replace(')', ",'account:extra')") }, /STEP_CHECK_UNRECOGNIZED/],
      ['subcadena engañosa', { checkClause: WIDE.replace("'account:ops'", "'xaccount:ops'") }, /STEP_CHECK_UNRECOGNIZED/],
      ['restricción adicional ajena', { extraChecks: [{ name: 'otra', clause: "`step` <> 'zz'" }] }, /CHECK_UNEXPECTED/],
      ['dos restricciones de step', { extraChecks: [{ name: 'otra', clause: WIDE }] }, /STEP_CHECK_AMBIGUOUS/],
      ['restricción de state alterada', { stateClause: "`state` in ('STARTED','COMPLETE','FAILED','OTRO')" }, /STATE_CHECK_UNRECOGNIZED/],
      ['restricción de state ausente', { noStateCheck: true }, /STATE_CHECK_MISSING/],
    ];
    for (const [nombre, o, re] of casos) { const c = conn(o); await expect(B.upgradeOps(c, names, PW), nombre).rejects.toThrow(re); expect(c.sql.some((x: string) => /CREATE USER|^GRANT |^ALTER TABLE|PREPARE|DROP USER|INSERT INTO/.test(x)), nombre).toBe(false); }
  });
  it('observación 2: roles SQL, rol por omisión, rutinas, PROXY, GRANT OPTION y herencia de PUBLIC cuentan como privilegios de MÁS: se detectan y la cuenta se recrea', async () => {
    const OPS = 'sandbox_api02_homolog_osbx1'; const U = '`' + OPS + '`@`127.0.0.1`';
    const casos: [string, Opt, RegExp][] = [
      ['rol SQL concedido', { roles: ['rol_extra'], grantLines: ['GRANT `rol_extra` TO ' + U] }, /R:rol_extra/],
      ['solo mapeo de rol', { roles: ['otro'] }, /R:otro/],
      ['rol por omisión', { defaultRole: 'rol_extra' }, /DEFAULT_ROLE:rol_extra/],
      ['EXECUTE sobre un procedimiento', { procs: [{ d: names.schema, n: 'p_x', t: 'PROCEDURE' }], grantLines: ['GRANT EXECUTE ON PROCEDURE `' + names.schema + '`.`p_x` TO ' + U] }, /ROUTINE:.*p_x/],
      ['EXECUTE sobre una función (solo en SHOW GRANTS)', { grantLines: ['GRANT EXECUTE ON FUNCTION `' + names.schema + '`.`f_x` TO ' + U] }, /L:GRANT EXECUTE ON FUNCTION/],
      ['PROXY', { grantLines: ["GRANT PROXY ON 'root'@'%' TO " + U] }, /L:GRANT PROXY/],
      ['privilegio de tabla con GRANT OPTION', { grantLines: ['GRANT SELECT ON `' + names.schema + '`.`tms_clientes` TO ' + U + ' WITH GRANT OPTION'] }, /L:GRANT SELECT ON/],
      ['privilegio de esquema completo', { grantLines: ['GRANT ALL PRIVILEGES ON `' + names.schema + '`.* TO ' + U] }, /L:GRANT ALL/],
    ];
    for (const [nombre, o, re] of casos) {
      const d = await B.privilegeDiff(conn({ opsExists: true, ...o }), names, 'ops'); expect(d.exact, nombre).toBe(false); expect(d.extra.join('|'), nombre).toMatch(re);
      const c = conn({ steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: true, checkClause: WIDE, ...o }); const r = await B.upgradeOps(c, names, PW);
      expect(r.reasons ?? [], nombre).toContain('PRIVILEGES_MISMATCH'); expect(i(c, /DROP USER IF EXISTS/), nombre).toBeGreaterThan(-1);   // se recrea desde cero: roles, rutinas y mapeos desaparecen con la cuenta
    }
    // herencia de PUBLIC: es de TODO el servidor; recrear la cuenta NO la arregla → la verificación posterior falla y la cuenta NO queda COMPLETE
    const pub = ['GRANT SELECT ON `' + names.schema + '`.`usuarios` TO `PUBLIC`'];
    expect((await B.privilegeDiff(conn({ opsExists: true, publicLines: pub }), names, 'ops')).extra.join('|')).toMatch(/PUBLIC:GRANT SELECT/);
    const p = conn({ steps: { ...DONE, 'account:ops': 'COMPLETE' }, opsExists: true, checkClause: WIDE, publicLines: pub });
    const q0 = p.query; p.query = async (q: string, a: unknown[] = []) => /^SHOW GRANTS FOR PUBLIC/.test(q) ? [pub.map((g) => ({ g }))] : q0(q, a);
    await expect(B.upgradeOps(p, names, PW)).rejects.toThrow(/OPS_PRIVILEGES_MISMATCH/); expect(marks(p).at(-1)).toBe('account:ops:FAILED');
  });
  it('observación 2: las formas legítimas (USAGE con verificador, tabla, columnas) NO son sobrantes; un servidor sin PUBLIC no rompe la comprobación; otros errores sí', async () => {
    expect((await B.privilegeDiff(conn({ opsExists: true }), names, 'ops')).exact).toBe(true);
    expect((await B.privilegeDiff(conn({ opsExists: true, publicLines: ['GRANT USAGE ON *.* TO `PUBLIC`'] }), names, 'ops')).exact).toBe(true);
    for (const errno of [1064, 1141, 1133, 1396]) expect((await B.privilegeDiff(conn({ opsExists: true, publicError: errno }), names, 'ops')).exact, String(errno)).toBe(true);
    await expect(B.privilegeDiff(conn({ opsExists: true, publicError: 1045 }), names, 'ops')).rejects.toThrow();   // un error de acceso NO se interpreta como «no hay nada»
    const d = await B.privilegeDiff(conn({ opsExists: true, grantLines: ["GRANT PROXY ON 'root'@'%' TO `x`@`y` IDENTIFIED BY PASSWORD '*SECRETO'"] }), names, 'ops'); expect(JSON.stringify(d)).not.toContain('SECRETO');   // nunca se registra el verificador
  });
  it('puntos de corte (CI): el gancho se invoca en el orden exacto y un corte deja el estado que la recuperación sabe reparar', async () => {
    const seen: string[] = []; await B.upgradeOps(conn(), names, PW, { cut: (p: string) => seen.push(p) });
    expect(seen).toEqual(['antes-alter', 'tras-alter', 'tras-marca', 'tras-crear-cuenta', 'tras-grant-parcial', 'tras-grants', 'tras-verificacion']);
    for (const p of seen) { const c = conn(); const stop = new Error('SIGKILL'); await expect(B.upgradeOps(c, names, PW, { cut: (x: string) => { if (x === p) throw stop; } })).rejects.toBe(stop); }
  });
});

