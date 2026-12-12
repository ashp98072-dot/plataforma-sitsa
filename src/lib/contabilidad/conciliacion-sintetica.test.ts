import { describe, expect, it } from 'vitest';
import { LIMITES, centavos, compararSintetico, importarSintetico, type Movimiento } from './conciliacion-sintetica';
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
 it('valida reversos presentes en historial y bloquea múltiples o parciales',()=>{const o=mov('1'),r=mov('2','-100.00',{tipo:'REVERSO',reversaDe:'1'});expect(()=>importarSintetico(archivo([]),a,[r])).toThrow('original');expect(()=>importarSintetico(archivo([]),a,[o,{...r,importe:'100.00'}])).toThrow('original');expect(()=>importarSintetico(archivo([mov('3','-100.00',{tipo:'REVERSO',reversaDe:'1'})]),a,[o,r])).toThrow('Múltiples');expect(()=>importarSintetico(archivo([]),a,[o,r,{...r,id:'3'}])).toThrow('Múltiples');expect(()=>importarSintetico(archivo([mov('4','-50.00',{tipo:'REVERSO',reversaDe:'1'})]),a,[o])).toThrow('original');});
 it('identidad sintética ASCII distingue mayúsculas y minúsculas',()=>{const r=importarSintetico(archivo([mov('X'),mov('x')]),a);expect(r.nuevos.map(m=>m.id)).toEqual(['X','x']);expect(()=>importarSintetico(archivo([mov('X','1.00',{empresa:'e1'})]),a)).toThrow('ámbito');});
 it('rechaza lote, historial y archivo por encima de límites',()=>{expect(()=>importarSintetico(archivo(Array.from({length:LIMITES.lote+1},(_,i)=>mov(`L${i}`))),a)).toThrow();expect(()=>importarSintetico(archivo([]),a,Array.from({length:LIMITES.historial+1},(_,i)=>mov(`H${i}`)))).toThrow();expect(()=>importarSintetico(' '.repeat(LIMITES.archivo+1),a)).toThrow();});
 it('admite tipos sin inferir su signo o significado bancario',()=>{for(const tipo of ['DEPOSITO','CHEQUE','TRANSFERENCIA','COMISION','OTRO'] as const)expect(importarSintetico(archivo([mov(tipo,'-0.01',{tipo})]),a).nuevos).toHaveLength(1);});
 it('dos evaluaciones concurrentes aisladas son deterministas; no simulan exclusión persistente',async()=>{const [x,y]=await Promise.all([Promise.resolve().then(()=>importarSintetico(archivo([mov('X')]),a)),Promise.resolve().then(()=>importarSintetico(archivo([mov('X')]),a))]);expect(x).toEqual(y);expect(x.nuevos).toHaveLength(1);});
});
describe('comparación candidata, jamás definitiva',()=>{
 const l=(id:string,importe='100.00',referencia='R1')=>({...a,id,fecha:'2026-11-01',importe,referencia});
 it('coincidencia de fecha y monto produce candidatos, incluso ambiguos, sin conciliación',()=>{const r=compararSintetico(a,[mov('1')],[l('M1'),l('M2')]);expect(r.resultados[0]).toMatchObject({estado:'CANDIDATO_REVISION',candidatos:['M1','M2']});expect(r.conciliado).toBe(false);});
 it('diferencia de un centavo y signo por referencia se señalan y no se concilian',()=>{const r=compararSintetico(a,[mov('1')],[l('M1','100.01'),l('M2','-100.00')]);expect(r.resultados[0]).toMatchObject({estado:'DIFERENCIA_REVISION',diferencias:['M1','M2']});expect(r.mayorSinCandidato).toEqual(['M1','M2']);});
 it('marca pendiente si no hay candidato ni referencia y conserva líneas no propuestas',()=>{const r=compararSintetico(a,[mov('1','2.00',{referencia:''})],[l('M1')]);expect(r.resultados[0].estado).toBe('PENDIENTE');expect(r.mayorSinCandidato).toEqual(['M1']);});
 it('rechaza línea ajena y repetida, sin mezclar empresas',()=>{expect(()=>compararSintetico(a,[mov('1')],[{...l('M1'),empresa:'E2'}])).toThrow();expect(()=>compararSintetico(a,[mov('1')],[l('M1'),l('M1')])).toThrow();});
 it('identifica relaciones uno a muchos, muchos a uno y muchos a muchos',()=>{
  const uno=compararSintetico(a,[mov('B1')],[l('M1'),l('M2')]);expect(uno.resultados[0]).toMatchObject({ambiguo:true,candidatos:['M1','M2'],compartidas:[]});
  const varios=compararSintetico(a,[mov('B1'),mov('B2')],[l('M1')]);expect(varios.conflictosMayor).toEqual([{id:'M1',movimientos:['B1','B2']}]);expect(varios.resultados.every(r=>r.ambiguo&&r.compartidas[0]==='M1')).toBe(true);
  const ambos=compararSintetico(a,[mov('B1'),mov('B2')],[l('M1'),l('M2')]);expect(ambos.conflictosMayor).toHaveLength(2);expect(ambos.resultados.every(r=>r.ambiguo&&r.candidatos.length===2&&r.compartidas.length===2)).toBe(true);expect(ambos.conciliado).toBe(false);
 });
 it('indexa volúmenes amplios y falla cerrado ante exceso de relaciones o entradas',()=>{
  const banco=Array.from({length:100},(_,i)=>mov(`B${i}`)), lineas=Array.from({length:200},(_,i)=>l(`M${i}`));
  const r=compararSintetico(a,banco,lineas);expect(r.resultados).toHaveLength(100);expect(r.conflictosMayor).toHaveLength(200);expect(r.resultados[0].candidatos).toHaveLength(200);
  expect(()=>compararSintetico(a,[...banco,mov('EXTRA')],lineas)).toThrow('relaciones');
  expect(()=>compararSintetico(a,Array.from({length:LIMITES.movimientos+1},(_,i)=>mov(`B${i}`)),[])).toThrow('entradas');
  expect(()=>compararSintetico(a,[],Array.from({length:LIMITES.mayor+1},(_,i)=>l(`M${i}`)))).toThrow('entradas');
 });
 it('procesa el máximo de entradas con coincidencias diferenciadas',()=>{
  const banco=Array.from({length:LIMITES.movimientos},(_,i)=>mov(`B${i}`,`${i+1}.00`,{referencia:`R${i}`}));
  const lineas=Array.from({length:LIMITES.mayor},(_,i)=>l(`M${i}`,`${i+1}.00`,`R${i}`));
  const r=compararSintetico(a,banco,lineas);expect(r.resultados).toHaveLength(2000);expect(r.conflictosMayor).toEqual([]);expect(r.mayorSinCandidato).toEqual([]);expect(r.resultados[1999].candidatos).toEqual(['M1999']);
 });
});
