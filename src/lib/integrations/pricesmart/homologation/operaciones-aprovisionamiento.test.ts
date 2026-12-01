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
    expect(t).toMatch(/^DB_USER=sandbox_api02_homolog_osbx1$/m); expect(t).toMatch(/^SANDBOX_ROOT=\/opt\/pricesmart-sandbox\/operaciones$/m); expect(t).toMatch(/^PRICESMART_RUNTIME_MODE=DISABLED$/m);
    expect(t).not.toMatch(/^PS_HOMOLOG_|^PRICESMART_LAB_|^PRICESMART_RUNTIME_ACK|^PRICESMART_RATIFIED_DECISIONS/m);
  });
  it('manifiesto de aislamiento de Operaciones: su cuenta; cualquier otra cuenta se rechaza', () => {
    const names = B.homologNames('sbx1'); const s = B.generateSandboxSecrets(names);
    expect(B.buildIsolationManifest(names, s, { dbUser: names.opsUser }).database.DB_USER).toBe(names.opsUser);
    expect(() => B.buildIsolationManifest(names, s, { dbUser: names.workerUser })).toThrow();
  });
});
