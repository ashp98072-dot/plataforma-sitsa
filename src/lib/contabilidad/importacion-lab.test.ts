import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({getConnection:vi.fn()}));
vi.mock('@/lib/db',()=>({getPool:()=>m}));
import {importarHistoricoLab} from './importacion-lab';
const ambito={entidadId:5,usuarioId:93,admin:false};
const partida={origen:'A',numero:'N1',fecha:'2026-01-02',glosa:'Sintetico',lineas:[{cuentaId:51,debe:'10.00',haber:'0.00'},{cuentaId:52,debe:'0.00',haber:'10.00'}]};
const doc=(partidas:unknown[])=>JSON.stringify({version:'MIL06-HIST-1',partidas});
beforeEach(()=>{vi.clearAllMocks();});
it('rechaza lotes descuadrados y partidas duplicadas antes de tocar la base',async()=>{
 const descuadrada={...partida,lineas:[partida.lineas[0],{...partida.lineas[1],haber:'9.99'}]};
 await expect(importarHistoricoLab(1,ambito,'qa',doc([descuadrada]),false)).rejects.toThrow('no cuadra');
 await expect(importarHistoricoLab(1,ambito,'qa',doc([partida,partida]),false)).rejects.toThrow('repetido');expect(m.getConnection).not.toHaveBeenCalled();
});
it('rechaza una confirmación que no coincide con la vista previa',async()=>{
 await expect(importarHistoricoLab(1,ambito,'qa',doc([partida]),true,'incorrecta')).rejects.toThrow('vista previa');expect(m.getConnection).not.toHaveBeenCalled();
});
it('rechaza importes con más de dos decimales antes de tocar la base',async()=>{
 const invalida={...partida,lineas:[{...partida.lineas[0],debe:'10.001'},partida.lineas[1]]};
 await expect(importarHistoricoLab(1,ambito,'qa',doc([invalida]),false)).rejects.toThrow('Formato');
 expect(m.getConnection).not.toHaveBeenCalled();
});
