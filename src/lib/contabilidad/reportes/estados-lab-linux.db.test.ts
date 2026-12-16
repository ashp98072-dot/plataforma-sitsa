import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mysql, { type Connection } from 'mysql2/promise';
import { exigirLab } from './estados-lab';

// Solo el servicio desechable de este job; nunca se conecta con credenciales de aplicación reales.
describe.skipIf(process.env.MIL06_CI_PRUEBA !== 'si')('guarda Linux con MariaDB real', () => {
  let admin: Connection;
  let app: Connection;
  beforeAll(async () => {
    if (process.platform !== 'linux' || process.env.GITHUB_ACTIONS !== 'true') throw Error('Entorno de CI requerido');
    admin = await mysql.createConnection({ host: '127.0.0.1', port: 3407, user: 'root' });
    const [r] = await admin.query<mysql.RowDataPacket[]>('SELECT @@datadir d, @@port p, VERSION() v');
    if (r[0].d !== '/var/lib/mysql/' || Number(r[0].p) !== 3306 || !String(r[0].v).startsWith('11.8.9-MariaDB')) throw Error('Servidor inesperado');
    await admin.query('CREATE DATABASE mil06_ci_desechable');
    await admin.query("CREATE USER 'mil06_ci'@'%' IDENTIFIED BY 'ci-local-desechable'");
    await admin.query("GRANT SELECT ON mil06_ci_desechable.* TO 'mil06_ci'@'%'");
    await admin.query('CREATE TABLE mil06_ci_desechable.cont_motor_laboratorio (id INT PRIMARY KEY)');
    await admin.query('INSERT INTO mil06_ci_desechable.cont_motor_laboratorio VALUES (1)');
    app = await mysql.createConnection({ host:'127.0.0.1', port:3407, user:'mil06_ci', password:'ci-local-desechable', database:'mil06_ci_desechable' });
  });
  afterAll(async () => { await app?.end(); await admin?.end(); });
  it('acepta la base y cuenta restringidas con marca persistente', async () => {
    await expect(exigirLab(app)).resolves.toBeUndefined();
  });
  it('rechaza la cuenta privilegiada, otra base y la ausencia de marca', async () => {
    await admin.query('USE mil06_ci_desechable');
    await expect(exigirLab(admin)).rejects.toThrow('Laboratorio no disponible');
    await app.query('USE information_schema');
    await expect(exigirLab(app)).rejects.toThrow('Laboratorio no disponible');
    await app.query('USE mil06_ci_desechable');
    await admin.query('DELETE FROM mil06_ci_desechable.cont_motor_laboratorio');
    await expect(exigirLab(app)).rejects.toThrow('Laboratorio no disponible');
    await admin.query('INSERT INTO mil06_ci_desechable.cont_motor_laboratorio VALUES (1)');
  });
  it('rechaza un perfil o identidad ambiental incompatibles', async () => {
    const usuario = process.env.DB_USER;
    process.env.DB_USER = 'root';
    try { await expect(exigirLab(app)).rejects.toThrow('Laboratorio no disponible'); }
    finally { process.env.DB_USER = usuario; }
  });
});
