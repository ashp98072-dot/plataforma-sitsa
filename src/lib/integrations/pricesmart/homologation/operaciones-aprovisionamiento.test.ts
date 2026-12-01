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

// CIERRE-02C — actualización de un sandbox aprovisionado por #709 (tres cuentas, CHECK sin `account:ops`). El CI lo prueba además con el instalador REAL de main (job «Actualización desde #709»).
describe('CIERRE-02C upgradeOps (conexión simulada)', () => {
  const names = B.homologNames('sbx1'); const PW = 'p'.repeat(32);
  type Opt = { steps?: Record<string, string>; opsExists?: boolean; comment?: string; checkClause?: string; noCheck?: boolean };
  function conn(o: Opt = {}) {
    const sql: string[] = []; const params: unknown[][] = [];
    const steps = o.steps ?? { bootstrap: 'COMPLETE', finalize: 'COMPLETE', 'account:app': 'COMPLETE', 'account:worker': 'COMPLETE', 'account:monitor': 'COMPLETE' };
    const c = { sql, params, query: async (q: string, p: unknown[] = []) => {
      sql.push(q); params.push(p);
      if (/COUNT\(\*\) AS n FROM information_schema\.SCHEMATA/.test(q)) return [[{ n: 1 }]];
      if (/SCHEMA_COMMENT/.test(q)) return [[{ c: o.comment ?? B.ownerComment(names) }]];
      if (/FROM information_schema\.TABLES/.test(q)) return [[{ n: 1 }]];
      if (/FROM `[^`]+`\.novalvion_environment/.test(q)) return [[{ sandbox_id: names.sandboxId }]];
      if (/SELECT step, state FROM/.test(q)) return [Object.entries(steps).map(([step, state]) => ({ step, state }))];
      if (/USER_PRIVILEGES WHERE GRANTEE/.test(q)) return [[{ n: String(p[0]).includes('_osbx1') && o.opsExists ? 1 : 0 }]];
      if (/CHECK_CONSTRAINTS/.test(q)) return [o.noCheck ? [] : [{ name: 'CONSTRAINT_1', clause: o.checkClause ?? "`step` in ('bootstrap','finalize','account:app','account:worker','account:monitor')" }]];
      return [[]];
    } };
    return c;
  }
  it('sandbox de #709: amplía el CHECK (eliminar y volver a crear), anota la procedencia ANTES de crear la cuenta, concede solo ROLE_POLICY.ops y marca COMPLETE, sin la contraseña en el SQL', async () => {
    const c = conn(); const r = await B.upgradeOps(c, names, PW);
    expect(r).toMatchObject({ state: 'UPGRADED', account: 'sandbox_api02_homolog_osbx1', checkWidened: true });
    const i = (re: RegExp) => c.sql.findIndex((x: string) => re.test(x));
    expect(i(/DROP CONSTRAINT `CONSTRAINT_1`/)).toBeGreaterThan(-1);
    expect(i(/DROP CONSTRAINT/)).toBeLessThan(i(/ADD CONSTRAINT `ck_homolog_step` CHECK .*'account:ops'/)); expect(i(/ADD CONSTRAINT/)).toBeLessThan(i(/INSERT INTO .*ps_homolog_provisioning/));
    const marks = c.params.filter((_: unknown, k: number) => /INSERT INTO .*ps_homolog_provisioning/.test(c.sql[k])).map((p: unknown[]) => `${p[0]}:${p[1]}`);
    expect(marks).toEqual(['account:ops:STARTED', 'account:ops:COMPLETE']);
    expect(i(/INSERT INTO .*ps_homolog_provisioning/)).toBeLessThan(i(/PREPARE ps_stmt/)); expect(i(/PREPARE ps_stmt/)).toBeLessThan(i(/^GRANT /));
    expect(c.sql.filter((x: string) => /^GRANT /.test(x))).toEqual(B.grantStatements(names, 'ops', 'core'));
    expect(c.sql.join('\n')).not.toContain(PW); expect(c.params.filter((p: unknown[]) => p.includes(PW))).toHaveLength(1);   // solo en `SET @ps_ops_pw = ?`
    expect(c.sql.at(-1)).toMatch(/ps_homolog_provisioning/); expect(c.sql.some((x: string) => /^SET @ps_ops_pw = NULL$/.test(x))).toBe(true);
  });
  it('si el CHECK ya admite account:ops no se toca; si la cuenta ya está COMPLETE no hace nada (idempotente)', async () => {
    const a = conn({ checkClause: "`step` in ('bootstrap','account:monitor','account:ops')" }); expect(await B.upgradeOps(a, names, PW)).toMatchObject({ checkWidened: false }); expect(a.sql.some((x: string) => /DROP CONSTRAINT/.test(x))).toBe(false);
    const b = conn({ steps: { bootstrap: 'COMPLETE', finalize: 'COMPLETE', 'account:ops': 'COMPLETE' }, opsExists: true }); expect(await B.upgradeOps(b, names, PW)).toEqual({ state: 'ALREADY_UPGRADED', account: 'sandbox_api02_homolog_osbx1' });
    expect(b.sql.some((x: string) => /CREATE USER|PREPARE|^GRANT |ALTER TABLE/.test(x))).toBe(false);
  });
  it('FALLA CERRADO: base ajena, sandbox incompleto, cuenta de Operaciones sin procedencia o contraseña débil → no ejecuta nada', async () => {
    for (const [o, re] of [[{ comment: 'otra-cosa' }, /STATE_NOT_COMPLETE/], [{ steps: { bootstrap: 'COMPLETE' } }, /STATE_NOT_COMPLETE/], [{ opsExists: true }, /ORPHAN_ACCOUNT/]] as const) {
      const c = conn(o); await expect(B.upgradeOps(c, names, PW)).rejects.toThrow(re); expect(c.sql.some((x: string) => /CREATE USER|^GRANT |ALTER TABLE|PREPARE/.test(x))).toBe(false);
    }
    await expect(B.upgradeOps(conn(), names, 'corta')).rejects.toThrow(/SECRETS_INCOMPLETE/);
  });
  it('reanudable: con una cuenta propia de un intento anterior (marcador FAILED) la recrea; sin CHECK de pasos → falla cerrado', async () => {
    const c = conn({ steps: { bootstrap: 'COMPLETE', finalize: 'COMPLETE', 'account:ops': 'FAILED' }, opsExists: true }); expect(await B.upgradeOps(c, names, PW)).toMatchObject({ state: 'UPGRADED' });
    expect(c.sql.findIndex((x: string) => /DROP USER IF EXISTS `sandbox_api02_homolog_osbx1`/.test(x))).toBeGreaterThan(-1);
    await expect(B.upgradeOps(conn({ noCheck: true }), names, PW)).rejects.toThrow(/STEP_CHECK_NOT_FOUND/);
  });
});

