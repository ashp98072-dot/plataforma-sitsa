import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolConnection } from 'mysql2/promise';
import { exigirLab, TOKEN_LAB_CI } from './estados-lab';

vi.mock('@/lib/db', () => ({ getPool: () => { throw new Error('no se usa'); } }));
vi.mock('@/lib/auditoria', () => ({ registrarAuditoriaTx: async () => {} }));

type Fila = Record<string, unknown>;
function conexion(o: { db?: string; version?: string; usuario?: string; token?: string | null; motor?: boolean; sinTabla?: boolean } = {}) {
  const e = { db: 'mil_ci_sintetico', version: '11.8.9-MariaDB-ubu2404', usuario: 'mil_ci_app@172.17.0.1', token: TOKEN_LAB_CI as string | null, motor: true, sinTabla: false, ...o };
  return { query: async (sql: string) => {
    if (sql.includes('DATABASE()')) return [[{ db: e.db, datadir: '/var/lib/mysql/', binding: '*', port: 3306, version: e.version, usuario: e.usuario }] as Fila[]];
    if (sql.includes('cont_lab_desechable')) { if (e.sinTabla) throw new Error("Table doesn't exist"); return [(e.token === null ? [] : [{ token: e.token }]) as Fila[]]; }
    if (sql.includes('cont_motor_laboratorio')) return [(e.motor ? [{ id: 1 }] : []) as Fila[]];
    throw new Error('consulta inesperada');
  } } as unknown as PoolConnection;
}
const entornoCi = () => {
  vi.stubEnv('NODE_ENV', 'test'); vi.stubEnv('MIL06_ESTADOS_LAB', 'si'); vi.stubEnv('MIL_LAB_PERFIL', 'ci-desechable'); vi.stubEnv('GITHUB_ACTIONS', 'true'); vi.stubEnv('CI', 'true');
  vi.stubEnv('DB_USER', 'mil_ci_app'); vi.stubEnv('DB_NAME', 'mil_ci_sintetico'); vi.stubEnv('DB_HOST', '127.0.0.1'); vi.stubEnv('DB_PORT', '3407');
};
const rechaza = (c: PoolConnection) => expect(exigirLab(c)).rejects.toMatchObject({ status: 404 });
afterEach(() => vi.unstubAllEnvs());

describe('exigirLab: perfil de CI desechable', () => {
  it('acepta solo con entorno, identidad de base, versión, usuario y marca completos', async () => {
    entornoCi(); await expect(exigirLab(conexion())).resolves.toBeUndefined();
  });
  it.each([
    ['producción', () => vi.stubEnv('NODE_ENV', 'production')],
    ['sin modo laboratorio', () => vi.stubEnv('MIL06_ESTADOS_LAB', 'no')],
    ['sin perfil declarado', () => vi.stubEnv('MIL_LAB_PERFIL', '')],
    ['fuera de GitHub Actions', () => vi.stubEnv('GITHUB_ACTIONS', 'false')],
    ['sin CI', () => vi.stubEnv('CI', '')],
    ['usuario distinto', () => vi.stubEnv('DB_USER', 'root')],
    ['base distinta', () => vi.stubEnv('DB_NAME', 'novalvion')],
    ['host remoto', () => vi.stubEnv('DB_HOST', 'db.interna')],
    ['puerto distinto', () => vi.stubEnv('DB_PORT', '3306')],
  ])('rechaza por entorno: %s', async (_n, mutar) => { entornoCi(); mutar(); await rechaza(conexion()); });
  it.each([
    ['otra base', { db: 'novalvion' }],
    ['versión distinta', { version: '10.11.14-MariaDB' }],
    ['usuario conectado distinto', { usuario: 'root@localhost' }],
    ['sin token de laboratorio', { token: null }],
    ['token ajeno', { token: 'otro' }],
    ['sin marca del motor', { motor: false }],
    ['sin tabla de marca', { sinTabla: true }],
  ])('rechaza por la base: %s', async (_n, o) => { entornoCi(); await rechaza(conexion(o)); });
  it('sin ninguna variable: rechaza (producción por defecto)', async () => { await rechaza(conexion()); });
});
