import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql, { type PoolConnection, type RowDataPacket } from 'mysql2/promise';
import { expect, it } from 'vitest';
import { cambiarAsignacionFiscalTx, leerAsignacionFiscalTx } from '@/lib/contabilidad/fuente-fiscal-preparada';

it('concede, revoca y audita en una transacción sintética real', async () => {
  if (process.platform !== 'win32' || process.env.MIL06_FUENTE_FISCAL !== 'si') throw Error('Solo laboratorio sintético explícito');
  const raiz = 'D:/Desarrollo/Novalvion/Milenium-Laboratorio';
  const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`,'utf8'))?.[1];
  if (!password) throw Error('Credencial sintética no disponible');
  const c = await mysql.createConnection({host:'127.0.0.1',port:3407,user:'root',password,database:'mil06_sintetico'});
  try {
    const [[s]] = await c.query<RowDataPacket[]>('SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port');
    if (s.db !== 'mil06_sintetico' || !String(s.version).startsWith('11.8.9-MariaDB') || String(s.dir).replaceAll('\\','/').replace(/\/$/,'').toLowerCase() !== `${raiz}/datos-sinteticos`.toLowerCase() || s.binding !== '127.0.0.1' || Number(s.port) !== 3407) throw Error('Servidor ajeno al laboratorio');
    await c.beginTransaction();
    const actor = randomInt(100000000,400000000), usuario = randomInt(500000000,900000000);
    for (const id of [actor,usuario]) {
      await c.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas) VALUES(?,?,?,'Contabilidad',1,0)",[id,`fiscal_fuente_${id}`,'Prueba fiscal']);
      await c.execute('INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)',[id]);
    }
    await c.execute('INSERT INTO cont_fiscal_autoridades(empresa_id,usuario_id,activa) VALUES(1,?,1)',[actor]);
    const tx = c as unknown as PoolConnection, ambito = {empresaId:1,entidadId:5,usuarioId:usuario};
    expect(await leerAsignacionFiscalTx(tx,ambito)).toBe(false);
    await expect(cambiarAsignacionFiscalTx(tx,1,5,actor,actor,true,'Autoasignación',0)).rejects.toThrow('Autoasignación');
    expect(await cambiarAsignacionFiscalTx(tx,1,5,actor,usuario,true,'Concesión de prueba',0)).toBe(1);
    expect(await leerAsignacionFiscalTx(tx,ambito)).toBe(true);
    expect(await leerAsignacionFiscalTx(tx,{...ambito,empresaId:2})).toBe(false);
    await c.execute('UPDATE usuarios SET activo=0 WHERE id=?',[usuario]);
    expect(await leerAsignacionFiscalTx(tx,ambito)).toBe(false);
    await c.execute('UPDATE usuarios SET activo=1 WHERE id=?',[usuario]);
    expect(await cambiarAsignacionFiscalTx(tx,1,5,actor,usuario,true,'Reintento',1)).toBe(1);
    expect(await cambiarAsignacionFiscalTx(tx,1,5,actor,usuario,false,'Revocación de prueba',1)).toBe(2);
    await expect(cambiarAsignacionFiscalTx(tx,1,5,actor,usuario,true,'Concesión antigua',0)).rejects.toThrow('Versión fiscal desactualizada');
    expect(await leerAsignacionFiscalTx(tx,ambito)).toBe(false);
    const [eventos] = await c.query<RowDataPacket[]>('SELECT vigente_anterior,vigente_nuevo FROM cont_fiscal_eventos WHERE empresa_id=1 AND usuario_id=? ORDER BY id',[usuario]);
    expect(eventos.map(r=>[Number(r.vigente_anterior),Number(r.vigente_nuevo)])).toEqual([[0,1],[1,0]]);
    await c.rollback();
    const [persistidos] = await c.query<RowDataPacket[]>('SELECT id FROM cont_fiscal_eventos WHERE empresa_id=1 AND usuario_id=?',[usuario]);
    expect(persistidos).toHaveLength(0);
  } finally { await c.rollback(); await c.end(); }
});
