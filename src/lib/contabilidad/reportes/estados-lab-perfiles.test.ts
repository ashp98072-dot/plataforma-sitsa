import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolConnection } from 'mysql2/promise';
import { exigirLab, TOKEN_LAB_CI } from './estados-lab';

vi.mock('@/lib/db', () => ({ getPool: () => { throw new Error('no se usa'); } }));
vi.mock('@/lib/auditoria', () => ({ registrarAuditoriaTx: async () => {} }));

type Fila = Record<string, unknown>;
/** Conexión simulada con la identidad que reportaría MariaDB. `perfil` fija los valores por omisión; cada prueba los altera. */
function conexion(perfil: 'claude' | 'codex' | 'windows', o: Fila = {}) {
  const base: Record<string, Fila> = {
    claude: { db: 'mil_ci_sintetico', datadir: '/var/lib/mysql/', binding: '*', port: 3306, version: '11.8.9-MariaDB-ubu2404', usuario: 'mil_ci_app@172.17.0.1', token: TOKEN_LAB_CI, motor: true },
    codex: { db: 'mil06_ci_desechable', datadir: '/var/lib/mysql/', binding: '*', port: 3306, version: '11.8.9-MariaDB-ubu2404', usuario: 'mil06_ci@%', token: null, motor: true },
    windows: { db: 'mil06_sintetico', datadir: 'D:\\Desarrollo\\Novalvion\\Milenium-Laboratorio\\datos-sinteticos\\', binding: '127.0.0.1', port: 3407, version: '11.8.9-MariaDB', usuario: 'mil06_app@localhost', token: null, motor: true },
  };
  const e = { ...base[perfil], ...o };
  return { query: async (sql: string) => {
    if (sql.includes('DATABASE()')) return [[{ db: e.db, datadir: e.datadir, binding: e.binding, port: e.port, version: e.version, usuario: e.usuario }] as Fila[]];
    if (sql.includes('cont_lab_desechable')) return [(e.token === null ? [] : [{ token: e.token }]) as Fila[]];
    if (sql.includes('cont_motor_laboratorio')) return [(e.motor ? [{ id: 1 }] : []) as Fila[]];
    throw new Error('consulta inesperada');
  } } as unknown as PoolConnection;
}
const base = () => { vi.stubEnv('NODE_ENV', 'test'); vi.stubEnv('MIL06_ESTADOS_LAB', 'si'); vi.stubEnv('DB_HOST', '127.0.0.1'); vi.stubEnv('DB_PORT', '3407'); vi.stubEnv('MIL_LAB_PERFIL', ''); vi.stubEnv('MIL06_PERFIL_LAB', ''); vi.stubEnv('GITHUB_ACTIONS', ''); vi.stubEnv('CI', ''); };
const claude = () => { base(); vi.stubEnv('MIL_LAB_PERFIL', 'ci-desechable'); vi.stubEnv('GITHUB_ACTIONS', 'true'); vi.stubEnv('CI', 'true'); vi.stubEnv('DB_USER', 'mil_ci_app'); vi.stubEnv('DB_NAME', 'mil_ci_sintetico'); };
const codex = () => { base(); vi.stubEnv('MIL06_PERFIL_LAB', 'github-actions-linux'); vi.stubEnv('GITHUB_ACTIONS', 'true'); vi.stubEnv('DB_USER', 'mil06_ci'); vi.stubEnv('DB_NAME', 'mil06_ci_desechable'); };
const windows = () => { base(); vi.stubEnv('DB_USER', 'mil06_app'); vi.stubEnv('DB_NAME', 'mil06_sintetico'); };
const rechaza = (c: PoolConnection) => expect(exigirLab(c)).rejects.toMatchObject({ status: 404 });
afterEach(() => vi.unstubAllEnvs());

describe('exigirLab: tres perfiles excluyentes (MIL-CONSOL-01 B)', () => {
  it('acepta cada perfil completo con su propia identidad', async () => {
    claude(); await expect(exigirLab(conexion('claude'))).resolves.toBeUndefined();
    vi.unstubAllEnvs(); codex(); await expect(exigirLab(conexion('codex'))).resolves.toBeUndefined();
    vi.unstubAllEnvs(); windows(); await expect(exigirLab(conexion('windows'))).resolves.toBeUndefined();
  });

  describe('configuraciones híbridas y ambiguas', () => {
    it('ambas declaraciones a la vez (entorno Claude)', async () => { claude(); vi.stubEnv('MIL06_PERFIL_LAB', 'github-actions-linux'); await rechaza(conexion('claude')); });
    it('ambas declaraciones a la vez (entorno Codex)', async () => { codex(); vi.stubEnv('MIL_LAB_PERFIL', 'ci-desechable'); await rechaza(conexion('codex')); });
    it('declaración desconocida', async () => { claude(); vi.stubEnv('MIL_LAB_PERFIL', 'cualquiera'); await rechaza(conexion('claude')); codex(); vi.stubEnv('MIL06_PERFIL_LAB', 'otro'); await rechaza(conexion('codex')); });
    it('perfil Claude con usuario/base de Codex', async () => { claude(); vi.stubEnv('DB_USER', 'mil06_ci'); await rechaza(conexion('claude')); claude(); vi.stubEnv('DB_NAME', 'mil06_ci_desechable'); await rechaza(conexion('claude')); });
    it('perfil Codex con usuario/base de Claude', async () => { codex(); vi.stubEnv('DB_USER', 'mil_ci_app'); await rechaza(conexion('codex')); codex(); vi.stubEnv('DB_NAME', 'mil_ci_sintetico'); await rechaza(conexion('codex')); });
    it('entorno Claude contra una base con la identidad de Codex y viceversa', async () => { claude(); await rechaza(conexion('codex')); vi.unstubAllEnvs(); codex(); await rechaza(conexion('claude')); });
    it('entorno Windows con identidad de CI o con declaración de CI', async () => {
      windows(); await rechaza(conexion('claude')); await rechaza(conexion('codex'));
      windows(); vi.stubEnv('MIL06_PERFIL_LAB', 'github-actions-linux'); await rechaza(conexion('windows'));
      windows(); vi.stubEnv('MIL_LAB_PERFIL', 'ci-desechable'); await rechaza(conexion('windows'));
    });
    it('sin ninguna declaración ni identidad: rechaza (producción por defecto)', async () => { await rechaza(conexion('claude')); await rechaza(conexion('codex')); await rechaza(conexion('windows')); });
    it('el usuario root nunca es válido en ningún perfil', async () => { for (const [f, p] of [[claude, 'claude'], [codex, 'codex'], [windows, 'windows']] as const) { f(); vi.stubEnv('DB_USER', 'root'); await rechaza(conexion(p)); vi.unstubAllEnvs(); } });
  });

  describe('perfil Codex conserva todas sus comprobaciones', () => {
    it.each([
      ['producción', () => vi.stubEnv('NODE_ENV', 'production')],
      ['sin modo laboratorio', () => vi.stubEnv('MIL06_ESTADOS_LAB', 'no')],
      ['fuera de GitHub Actions', () => vi.stubEnv('GITHUB_ACTIONS', 'false')],
      ['host remoto', () => vi.stubEnv('DB_HOST', 'db.externa')],
      ['puerto externo distinto', () => vi.stubEnv('DB_PORT', '3306')],
    ])('entorno: %s', async (_n, mutar) => { codex(); mutar(); await rechaza(conexion('codex')); });
    it.each([
      ['otra base', { db: 'novalvion' }],
      ['usuario conectado privilegiado', { usuario: 'root@localhost' }],
      ['usuario con otro host', { usuario: 'mil06_ci@localhost' }],
      ['datadir distinto', { datadir: '/datos/real/' }],
      ['puerto interno distinto', { port: 3307 }],
      ['versión 10.11', { version: '10.11.14-MariaDB' }],
      ['sin marca del motor', { motor: false }],
    ])('base: %s', async (_n, o) => { codex(); await rechaza(conexion('codex', o)); });
  });

  describe('perfil Claude conserva todas sus comprobaciones (incluido el token)', () => {
    it.each([
      ['sin CI', () => vi.stubEnv('CI', '')],
      ['fuera de GitHub Actions', () => vi.stubEnv('GITHUB_ACTIONS', 'false')],
      ['host remoto', () => vi.stubEnv('DB_HOST', 'db.externa')],
    ])('entorno: %s', async (_n, mutar) => { claude(); mutar(); await rechaza(conexion('claude')); });
    it.each([
      ['sin token', { token: null }], ['token ajeno', { token: 'otro' }], ['sin marca del motor', { motor: false }], ['versión 10.11', { version: '10.11.14-MariaDB' }], ['usuario conectado distinto', { usuario: 'root@localhost' }],
    ])('base: %s', async (_n, o) => { claude(); await rechaza(conexion('claude', o)); });
  });

  describe('perfil Windows conserva sus comprobaciones', () => {
    it.each([
      ['datadir distinto', { datadir: 'C:\\otro' }], ['bind distinto', { binding: '0.0.0.0' }], ['puerto distinto', { port: 3306 }], ['versión 10.11', { version: '10.11.14-MariaDB' }], ['otra base', { db: 'novalvion' }],
    ])('base: %s', async (_n, o) => { windows(); await rechaza(conexion('windows', o)); });
  });
});
