import {describe,it,expect} from 'vitest';
import {evaluarLimiteCredito,type PoliticaLimiteCredito} from './limite-credito-contrato';
const solicitud={empresaId:1,entidadId:10,clienteId:20,moneda:'GTQ',saldoActual:'999.99',incremento:'0.01'};
const politica:PoliticaLimiteCredito={empresaId:1,entidadId:10,clienteId:20,moneda:'GTQ',limite:'1000.00',accion:'BLOQUEAR',estado:'APROBADA',version:1};
describe('contrato de límite de crédito',()=>{
 it('calcula con precisión y respeta la decisión expresamente aprobada',()=>{
  expect(evaluarLimiteCredito(politica,solicitud)).toMatchObject({proyectado:'1000.00',excede:false,decision:'PERMITIR'});
  expect(evaluarLimiteCredito(politica,{...solicitud,incremento:'0.02'})).toMatchObject({proyectado:'1000.01',decision:'BLOQUEAR'});
  expect(evaluarLimiteCredito({...politica,accion:'ADVERTIR'},{...solicitud,incremento:'0.02'}).decision).toBe('ADVERTIR');
 });
 it('rechaza ausencia, revocación, moneda o ámbito incompatibles y montos no exactos',()=>{
  expect(()=>evaluarLimiteCredito(null,solicitud)).toThrowError(expect.objectContaining({codigo:'POLITICA_NO_APROBADA'}));
  expect(()=>evaluarLimiteCredito({...politica,estado:'REVOCADA'},solicitud)).toThrowError(expect.objectContaining({codigo:'POLITICA_NO_APROBADA'}));
  for(const cambio of [{empresaId:2},{entidadId:11},{clienteId:21},{moneda:'USD'}])expect(()=>evaluarLimiteCredito({...politica,...cambio},solicitud)).toThrowError(expect.objectContaining({codigo:'POLITICA_INCOMPATIBLE'}));
  for(const incremento of ['-1','0.001','1e2','NaN'])expect(()=>evaluarLimiteCredito(politica,{...solicitud,incremento})).toThrowError(expect.objectContaining({codigo:'DATOS_INVALIDOS'}));
 });
});
