import ExcelJS from 'exceljs';
import { valorCeldaImporte, type FilaAntiguedad } from '@/lib/facturacion/antiguedad-cxc-shared';

export type FilaVencimiento = FilaAntiguedad & { vencimiento:string|null; diasVencidos:number|null; situacion:string };

/** El corte clasifica fechas; los saldos son actuales y no acreditan una posición histórica. */
export async function vencimientosAExcel(filas:FilaVencimiento[], fechaCorte:string):Promise<Buffer> {
 const libro=new ExcelJS.Workbook(), hoja=libro.addWorksheet('Vencimientos');
 hoja.addRow(['Vencimientos acreditados — laboratorio']);
 hoja.addRow(['Saldos actuales; no representan saldos históricos ni confirmación bancaria.']);
 hoja.addRow([`Fecha de clasificación: ${fechaCorte}`]);
 hoja.addRow(['Cliente','Factura','Emisión','Vencimiento','Situación','Días vencidos','Moneda','Saldo pendiente','Entidad']);
 hoja.getRow(1).font={bold:true};hoja.getRow(4).font={bold:true};
 for(const f of filas){
  const fila=hoja.addRow([f.cliente,f.numeroFactura??`#${f.facturaId}`,f.fechaEmision,f.vencimiento??'Sin vencimiento',f.situacion,f.diasVencidos,f.moneda,valorCeldaImporte(f.saldoPendiente),f.entidad]);
  if(typeof fila.getCell(8).value==='number')fila.getCell(8).numFmt='#,##0.00';
 }
 hoja.columns=[{width:36},{width:24},{width:16},{width:20},{width:22},{width:18},{width:12},{width:22},{width:28}];
 return Buffer.from(await libro.xlsx.writeBuffer());
}
