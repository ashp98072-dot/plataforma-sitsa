import { describe, expect, it } from 'vitest';
import { centavos, compararSintetico, importarSintetico, type Movimiento } from './conciliacion-sintetica';
const a={empresa:'E1',entidad:'L1',cuenta:'B1'};
const mov=(id:string,importe='100.00',extra:Partial<Movimiento>={}):Movimiento=>({...a,id,fecha:'2026-11-01',importe,tipo:'DEPOSITO',referencia:'R1',...extra});
const archivo=(movimientos:Movimiento[])=>JSON.stringify({version:'LAB-1',movimientos});
describe('importación sintética sin escrituras',()=>{
 it('reintento es idempotente y devuelve copias, sin mutar historial',()=>{const m=mov('1');const r=importarSintetico(archivo([m] ),a);const siguiente=importarSintetico(archivo([m]),a,r.movimientos);expect(siguiente.nuevos).toEqual([]);expect(siguiente.duplicados).toEqual(['1']);m.importe='2.00';expect(r.movimientos[0].importe).toBe('100.00');});
 it('detecta duplicados dentro del lote y colisión con contenido distinto',()=>{expect(importarSintetico(archivo([mov('1'),mov('1')]),a).duplicados).toEqual(['1']);expect(()=>importarSintetico(archivo([mov('1'),mov('1','100.01')]),a)).toThrow('distinto');});
 it('no confunde movimientos distintos con mismo importe y fecha',()=>{expect(importarSintetico(archivo([mov('1'),mov('2')]),a).nuevos).toHaveLength(2);});
 it('rechaza empresas, entidades y cuentas ajenas',()=>{for(const cambio of [{empresa:'E2'},{entidad:'L2'},{cuenta:'B2'}])expect(()=>importarSintetico(archivo([mov('1','10.00',cambio)]),a)).toThrow('ámbito');});
 it('rechaza formato, montos, fechas y campos no aceptados',()=>{for(const s of ['0.00','-0.00','1.001','1e2','-01.00','9999999999999.00'])expect(()=>centavos(s)).toThrow();expect(centavos('-999999999999.99')).toBe(BigInt('-99999999999999'));expect(()=>importarSintetico(archivo([mov('1','1.00',{fecha:'2026-02-30'})]),a)).toThrow();expect(()=>importarSintetico('{"version":"BANCO","movimientos":[]}',a)).toThrow();expect(()=>importarSintetico(JSON.stringify({version:'LAB-1',movimientos:[{...mov('1'),extra:'x'}]}),a)).toThrow();});
 it('requiere reverso explícito, original y signo contrario',()=>{const original=mov('1');const reverso=mov('2','-100.00',{tipo:'REVERSO',reversaDe:'1'});expect(importarSintetico(archivo([reverso,original]),a).nuevos).toHaveLength(2);expect(()=>importarSintetico(archivo([reverso]),a)).toThrow();expect(()=>importarSintetico(archivo([original,{...reverso,importe:'-99.99'}]),a)).toThrow();});
 it('admite tipos sin inferir su signo o significado bancario',()=>{for(const tipo of ['DEPOSITO','CHEQUE','TRANSFERENCIA','COMISION','OTRO'] as const)expect(importarSintetico(archivo([mov(tipo,'-0.01',{tipo})]),a).nuevos).toHaveLength(1);});
 it('dos evaluaciones concurrentes aisladas son deterministas; no simulan exclusión persistente',async()=>{const [x,y]=await Promise.all([Promise.resolve().then(()=>importarSintetico(archivo([mov('X')]),a)),Promise.resolve().then(()=>importarSintetico(archivo([mov('X')]),a))]);expect(x).toEqual(y);expect(x.nuevos).toHaveLength(1);});
});
describe('comparación candidata, jamás definitiva',()=>{
 const l=(id:string,importe='100.00',referencia='R1')=>({...a,id,fecha:'2026-11-01',importe,referencia});
 it('coincidencia de fecha y monto produce candidatos, incluso ambiguos, sin conciliación',()=>{const r=compararSintetico(a,[mov('1')],[l('M1'),l('M2')]);expect(r.resultados[0]).toMatchObject({estado:'CANDIDATO_REVISION',candidatos:['M1','M2']});expect(r.conciliado).toBe(false);});
 it('diferencia de un centavo y signo por referencia se señalan y no se concilian',()=>{const r=compararSintetico(a,[mov('1')],[l('M1','100.01'),l('M2','-100.00')]);expect(r.resultados[0]).toMatchObject({estado:'DIFERENCIA_REVISION',diferencias:['M1','M2']});expect(r.mayorSinCandidato).toEqual(['M1','M2']);});
 it('marca pendiente si no hay candidato ni referencia y conserva líneas no propuestas',()=>{const r=compararSintetico(a,[mov('1','2.00',{referencia:''})],[l('M1')]);expect(r.resultados[0].estado).toBe('PENDIENTE');expect(r.mayorSinCandidato).toEqual(['M1']);});
 it('rechaza línea ajena y repetida, sin mezclar empresas',()=>{expect(()=>compararSintetico(a,[mov('1')],[{...l('M1'),empresa:'E2'}])).toThrow();expect(()=>compararSintetico(a,[mov('1')],[l('M1'),l('M1')])).toThrow();});
});
