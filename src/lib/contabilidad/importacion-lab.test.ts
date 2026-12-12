import {createHash} from 'node:crypto';
import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({getConnection:vi.fn()}));
vi.mock('@/lib/db',()=>({getPool:()=>m}));
import {importarHistoricoLab} from './importacion-lab';
const ambito={entidadId:5,usuarioId:93,admin:false};
const sesion='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const partida={origen:'A',numero:'N1',fecha:'2026-01-02',glosa:'Sintetico',lineas:[{cuentaId:51,debe:'10.00',haber:'0.00'},{cuentaId:52,debe:'0.00',haber:'10.00'}]};
const doc=(partidas:unknown[])=>JSON.stringify({version:'MIL06-HIST-1',partidas});
beforeEach(()=>{vi.clearAllMocks();});
it('rechaza lotes descuadrados y partidas duplicadas antes de tocar la base',async()=>{
 const descuadrada={...partida,lineas:[partida.lineas[0],{...partida.lineas[1],haber:'9.99'}]};
 await expect(importarHistoricoLab(1,ambito,'qa',doc([descuadrada]),false)).rejects.toThrow('no cuadra');
 await expect(importarHistoricoLab(1,ambito,'qa',doc([partida,partida]),false)).rejects.toThrow('repetido');expect(m.getConnection).not.toHaveBeenCalled();
});
it('rechaza una confirmación que no coincide con la vista previa',async()=>{
 await expect(importarHistoricoLab(1,ambito,'qa',doc([partida]),true,'incorrecta','historico',sesion)).rejects.toThrow('vista previa');expect(m.getConnection).not.toHaveBeenCalled();
});
it('rechaza importes con más de dos decimales antes de tocar la base',async()=>{
 const invalida={...partida,lineas:[{...partida.lineas[0],debe:'10.001'},partida.lineas[1]]};
 await expect(importarHistoricoLab(1,ambito,'qa',doc([invalida]),false)).rejects.toThrow('Formato');
 expect(m.getConnection).not.toHaveBeenCalled();
});
it('rechaza un libro cuyo control de períodos no esté activo',async()=>{
 for(const [k,v] of Object.entries({MIL06_ESTADOS_LAB:'si',DB_USER:'mil06_app',DB_NAME:'mil06_sintetico',DB_HOST:'127.0.0.1',DB_PORT:'3407'}))vi.stubEnv(k,v);
 const query=vi.fn().mockResolvedValueOnce([[{db:'mil06_sintetico',datadir:'D:\\Desarrollo\\Novalvion\\Milenium-Laboratorio\\datos-sinteticos\\',binding:'127.0.0.1',port:3407,version:'11.8.9-MariaDB'}]])
  .mockResolvedValueOnce([[{id:1}]]).mockResolvedValueOnce([[{id:5,activa:1}]]).mockResolvedValueOnce([[{activo:1,rol_global:'Contabilidad',acceso_todas_empresas:0}]]).mockResolvedValueOnce([[{usuario_id:93}]]).mockResolvedValueOnce([[{puede_ver:1,puede_editar:1}]]).mockResolvedValueOnce([[{estado:'NO_ACTIVADO'}]]);
 const c={query,beginTransaction:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn()};m.getConnection.mockResolvedValueOnce(c);
 await expect(importarHistoricoLab(1,ambito,'qa',doc([partida]),false,undefined,'historico',sesion)).rejects.toThrow('control de períodos activo');expect(c.rollback).toHaveBeenCalledOnce();expect(c.release).toHaveBeenCalledOnce();
});
it('exige una sola partida para apertura',async()=>{
 const otra={...partida,origen:'B',numero:'N2'};
 await expect(importarHistoricoLab(1,ambito,'qa',doc([partida,otra]),false,undefined,'apertura')).rejects.toThrow('exactamente una');expect(m.getConnection).not.toHaveBeenCalled();
});
it('rechaza apertura cuando el libro ya contiene partidas',async()=>{
 for(const [k,v] of Object.entries({MIL06_ESTADOS_LAB:'si',DB_USER:'mil06_app',DB_NAME:'mil06_sintetico',DB_HOST:'127.0.0.1',DB_PORT:'3407'}))vi.stubEnv(k,v);
 const query=vi.fn().mockResolvedValueOnce([[{db:'mil06_sintetico',datadir:'D:\\Desarrollo\\Novalvion\\Milenium-Laboratorio\\datos-sinteticos\\',binding:'127.0.0.1',port:3407,version:'11.8.9-MariaDB'}]])
  .mockResolvedValueOnce([[{id:1}]]).mockResolvedValueOnce([[{id:5,activa:1}]]).mockResolvedValueOnce([[{activo:1,rol_global:'Contabilidad',acceso_todas_empresas:0}]]).mockResolvedValueOnce([[{usuario_id:93}]]).mockResolvedValueOnce([[{puede_ver:1,puede_editar:1}]]).mockResolvedValueOnce([[{estado:'ACTIVO'}]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{id:9}]]);
 const c={query,beginTransaction:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn()};m.getConnection.mockResolvedValueOnce(c);
 await expect(importarHistoricoLab(1,ambito,'qa',doc([partida]),false,undefined,'apertura',sesion)).rejects.toThrow('libro sin partidas');expect(c.rollback).toHaveBeenCalledOnce();
});
it('revalida el permiso dentro de la transacción antes de leer la vista',async()=>{
 for(const [k,v] of Object.entries({MIL06_ESTADOS_LAB:'si',DB_USER:'mil06_app',DB_NAME:'mil06_sintetico',DB_HOST:'127.0.0.1',DB_PORT:'3407'}))vi.stubEnv(k,v);
 const query=vi.fn().mockResolvedValueOnce([[{db:'mil06_sintetico',datadir:'D:\\Desarrollo\\Novalvion\\Milenium-Laboratorio\\datos-sinteticos\\',binding:'127.0.0.1',port:3407,version:'11.8.9-MariaDB'}]])
  .mockResolvedValueOnce([[{id:1}]]).mockResolvedValueOnce([[{id:5,activa:1}]]).mockResolvedValueOnce([[{activo:1,rol_global:'Contabilidad',acceso_todas_empresas:0}]]).mockResolvedValueOnce([[{usuario_id:93}]]).mockResolvedValueOnce([[{puede_ver:1,puede_editar:0}]]);
 const c={query,beginTransaction:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn()};m.getConnection.mockResolvedValueOnce(c);
 await expect(importarHistoricoLab(1,ambito,'qa',doc([partida]),true,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','historico',sesion)).rejects.toThrow('Permiso de edición no vigente');expect(c.rollback).toHaveBeenCalledOnce();expect(query).toHaveBeenCalledTimes(6);
});
it.each(['expirada','otra sesión','confirmada'])('controla la recuperación de una vista %s',async caso=>{
 for(const [k,v] of Object.entries({MIL06_ESTADOS_LAB:'si',DB_USER:'mil06_app',DB_NAME:'mil06_sintetico',DB_HOST:'127.0.0.1',DB_PORT:'3407'}))vi.stubEnv(k,v);
 const huella=createHash('sha256').update(JSON.stringify({tipo:'historico',documento:JSON.parse(doc([partida]))})).digest('hex');
 const vista={empresa_id:1,entidad_id:5,actor_id:93,sesion_id:caso==='otra sesión'?'cccccccc-cccc-4ccc-8ccc-cccccccccccc':sesion,tipo:'historico',huella,estado:caso==='confirmada'?'CONFIRMADA':'PREVISTA',vigente:caso==='expirada'?0:1,resultado:JSON.stringify({confirmado:true,partidas:[{id:9}]})};
 const query=vi.fn().mockResolvedValueOnce([[{db:'mil06_sintetico',datadir:'D:\\Desarrollo\\Novalvion\\Milenium-Laboratorio\\datos-sinteticos\\',binding:'127.0.0.1',port:3407,version:'11.8.9-MariaDB'}]])
  .mockResolvedValueOnce([[{id:1}]]).mockResolvedValueOnce([[{id:5,activa:1}]]).mockResolvedValueOnce([[{activo:1,rol_global:'Contabilidad',acceso_todas_empresas:0}]]).mockResolvedValueOnce([[{usuario_id:93}]]).mockResolvedValueOnce([[{puede_ver:1,puede_editar:1}]]).mockResolvedValueOnce([[vista]]);
 const c={query,beginTransaction:vi.fn(),commit:vi.fn(),rollback:vi.fn(),release:vi.fn(),destroy:vi.fn()};m.getConnection.mockResolvedValueOnce(c);
 const llamada=importarHistoricoLab(1,ambito,'qa',doc([partida]),true,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','historico',sesion);
 if(caso==='confirmada') {expect(await llamada).toMatchObject({confirmado:true,repetida:true,partidas:[{id:9}]});expect(c.commit).toHaveBeenCalledOnce();}
 else {await expect(llamada).rejects.toThrow(caso==='expirada'?'expiró':'no disponible');expect(c.rollback).toHaveBeenCalledOnce();}
 expect(query).toHaveBeenCalledTimes(7);
});
