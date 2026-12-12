import { randomUUID,createHash } from 'node:crypto';
import mysql, { type Pool,type RowDataPacket } from 'mysql2/promise';
import { beforeAll,afterAll,describe,it,expect } from 'vitest';
import { importarSintetico, type Movimiento } from './conciliacion-sintetica';
const enabled=process.env.CI==='true'&&process.env.MIL05C_LAB==='aislado-3399'&&!!process.env.MIL_BAN03_DATADIR_SHA256;
const db=`ban_qa05c_${randomUUID().replaceAll('-','')}`,token=randomUUID();let admin:mysql.Connection,pool:Pool,created=false;
const a={empresa:'E1',entidad:'L1',cuenta:'B1'};
const movimiento=(importe='100.00',ambito=a):Movimiento=>({...ambito,id:'X',fecha:'2026-11-01',importe,tipo:'TRANSFERENCIA',referencia:'SINTETICO'});
async function reservar(m:Movimiento, barrera?:()=>Promise<void>) {
 const v=importarSintetico(JSON.stringify({version:'LAB-1',movimientos:[m]}),m).nuevos[0];const c=await pool.getConnection();
 try {await c.beginTransaction();if(barrera)await barrera();let nueva=true;
 try {await c.execute('INSERT INTO reservas (empresa,entidad,cuenta,id,contenido) VALUES (?,?,?,?,?)',[v.empresa,v.entidad,v.cuenta,v.id,JSON.stringify(v)]);}catch(e){if((e as {code?:string}).code!=='ER_DUP_ENTRY')throw e;nueva=false;}
 const [rows]=await c.query<RowDataPacket[]>('SELECT contenido FROM reservas WHERE empresa=? AND entidad=? AND cuenta=? AND id=? FOR UPDATE',[v.empresa,v.entidad,v.cuenta,v.id]);
 if(String(rows[0].contenido)!==JSON.stringify(v))throw Error('COLISION');await c.commit();return nueva?'NUEVA':'REPETIDA';
 }catch(e){await c.rollback();throw e;}finally{c.release();}
}
describe.skipIf(!enabled)('reserva idempotente demostrativa / MariaDB aislada',()=>{
 beforeAll(async()=>{
  admin=await mysql.createConnection({host:'127.0.0.1',port:3399,user:'root',password:''});const [[r]]=await admin.query<RowDataPacket[]>('SELECT VERSION() v,@@port p,@@datadir d');
  if(!String(r.v).startsWith('11.8.9-MariaDB')||Number(r.p)!==3399||createHash('sha256').update(String(r.d)).digest('hex')!==process.env.MIL_BAN03_DATADIR_SHA256)throw Error('Servidor de laboratorio no verificado');
  await admin.query(`CREATE DATABASE \`${db}\``);created=true;await admin.query(`CREATE TABLE \`${db}\`.propiedad(token CHAR(36) PRIMARY KEY)`);await admin.execute(`INSERT INTO \`${db}\`.propiedad VALUES (?)`,[token]);
  pool=mysql.createPool({host:'127.0.0.1',port:3399,user:'root',password:'',database:db,connectionLimit:4});
  await pool.query('CREATE TABLE reservas (empresa VARBINARY(60) NOT NULL,entidad VARBINARY(60) NOT NULL,cuenta VARBINARY(60) NOT NULL,id VARBINARY(60) NOT NULL,contenido TEXT NOT NULL,PRIMARY KEY(empresa,entidad,cuenta,id)) ENGINE=InnoDB');
 });
 afterAll(async()=>{await pool?.end();if(admin&&created){if(!/^ban_qa05c_[a-f0-9]{32}$/.test(db))throw Error('Esquema ajeno');const [r]=await admin.query<RowDataPacket[]>(`SELECT token FROM \`${db}\`.propiedad`);if(r.length!==1||r[0].token!==token)throw Error('Propiedad incorrecta');await admin.query(`DROP DATABASE \`${db}\``);}await admin?.end();});
 it('dos conexiones simultáneas reservan una identidad una sola vez',async()=>{let llegadas=0,abrir!:()=>void;const puerta=new Promise<void>(r=>{abrir=r;});const barrera=async()=>{if(++llegadas===2)abrir();await puerta;};const [x,y]=await Promise.all([reservar(movimiento(),barrera),reservar(movimiento(),barrera)]);expect(llegadas).toBe(2);expect([x,y].sort()).toEqual(['NUEVA','REPETIDA']);const [r]=await pool.query<RowDataPacket[]>('SELECT COUNT(*) n FROM reservas');expect(Number(r[0].n)).toBe(1);});
 it('misma identidad con un centavo distinto falla y no cambia el original',async()=>{await expect(reservar(movimiento('100.01'))).rejects.toThrow('COLISION');const [r]=await pool.query<RowDataPacket[]>('SELECT contenido FROM reservas WHERE empresa=?',['E1']);expect(JSON.parse(r[0].contenido).importe).toBe('100.00');});
 it('identidades iguales en otra empresa o cuenta quedan aisladas',async()=>{expect(await reservar(movimiento('1.00',{...a,empresa:'E2'}))).toBe('NUEVA');expect(await reservar(movimiento('2.00',{...a,cuenta:'B2'}))).toBe('NUEVA');const [r]=await pool.query<RowDataPacket[]>('SELECT COUNT(*) n FROM reservas');expect(Number(r[0].n)).toBe(3);});
 it('distingue mayúsculas en identificador y ámbito, coherente con memoria',async()=>{expect(await reservar({...movimiento(),id:'x'})).toBe('NUEVA');expect(await reservar(movimiento('1.00',{...a,empresa:'e1'}))).toBe('NUEVA');expect(await reservar({...movimiento(),id:'x'})).toBe('REPETIDA');});
 it('errores SQL distintos de duplicado se propagan',async()=>{await pool.query("CREATE TRIGGER fallo_sintetico BEFORE INSERT ON reservas FOR EACH ROW BEGIN IF NEW.id = 'ERR' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo sintetico'; END IF; END");try{await expect(reservar({...movimiento(),id:'ERR'})).rejects.toMatchObject({code:'ER_SIGNAL_EXCEPTION'});}finally{await pool.query('DROP TRIGGER fallo_sintetico');}});
});
