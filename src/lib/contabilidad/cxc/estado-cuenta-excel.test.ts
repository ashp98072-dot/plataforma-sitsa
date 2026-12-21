import {describe,expect,it} from 'vitest';
import ExcelJS from 'exceljs';
import {estadoCuentaAExcel} from './estado-cuenta-excel';
import type {estadoCuentaLab} from './estado-cuenta-lab';

describe('Excel de estado de cuenta',()=>{
 it('incluye documentos y aplicaciones migradas junto al saldo actual',async()=>{
  const estado={periodo:{},saldoMigradoActual:'700.00',documentosMigrados:[{id:1,documento:'HIST-1',saldo:'700.00'}],aplicacionesMigradas:[],aplicacionesAnticipoMigradas:[{id:2,abierto_id:1,monto:'300.00'}],facturas:[],pagos:[],cobros:[],aplicaciones:[],compensaciones:[{factura_id:11,monto:'400.00',reversado_en:'2026-12-12'}],anticipos:[],aplicacionesAnticipo:[],reservas:[],conciliacionCobros:[],totales:{saldoFacturas:'0.00',anticiposDisponibles:'200.00',anticiposCalculados:'235.00',anticiposAcreditados:'200.00',anticiposNoAcreditados:'35.00'},limitaciones:[]} as unknown as Awaited<ReturnType<typeof estadoCuentaLab>>;
  const libro=new ExcelJS.Workbook();await libro.xlsx.load(await estadoCuentaAExcel(estado,20,'GTQ') as never);
  expect(libro.getWorksheet('Resumen')?.getCell('B6').value).toBe('700.00');
  expect(libro.getWorksheet('Resumen')?.getCell('B7').value).toBe('200.00');
  expect(libro.getWorksheet('Resumen')?.getCell('B8').value).toBe('35.00');
  expect(libro.getWorksheet('Compensaciones')?.getCell('B2').value).toBe('400.00');
  expect(libro.getWorksheet('Documentos migrados')?.getCell('B2').value).toBe('HIST-1');
  expect(libro.getWorksheet('Anticipos migrados')?.getCell('C2').value).toBe('300.00');
 });
});
