import ExcelJS from 'exceljs';
import type { estadoCuentaLab } from './estado-cuenta-lab';

type Estado = Awaited<ReturnType<typeof estadoCuentaLab>>;

export async function estadoCuentaAExcel(estado:Estado,cliente:number,moneda:string):Promise<Buffer> {
 const libro=new ExcelJS.Workbook(),resumen=libro.addWorksheet('Resumen');
 resumen.addRow(['Estado de cuenta — laboratorio']);
 resumen.addRow([`Cliente #${cliente}`,`Moneda: ${moneda}`]);
 resumen.addRow([`Movimientos desde: ${estado.periodo.desde??'sin límite'}`,`hasta: ${estado.periodo.hasta??'sin límite'}`]);
 resumen.addRow(['Saldo actual de facturas',estado.totales.saldoFacturas]);
 resumen.addRow(['Anticipos calculados, con reservas — provisional, incluye no acreditados',estado.totales.anticiposCalculados]);
 resumen.addRow(['Saldo actual de documentos migrados',estado.saldoMigradoActual]);
 resumen.addRow(['Anticipos disponibles con ingreso acreditado',estado.totales.anticiposAcreditados]);
 resumen.addRow(['Anticipos sin ingreso acreditado — informativos',estado.totales.anticiposNoAcreditados]);
 for(const limitacion of estado.limitaciones)resumen.addRow([limitacion]);
 resumen.getRow(1).font={bold:true};resumen.columns=[{width:85},{width:30}];
 const secciones:[string,Record<string,unknown>[]][]=[['Facturas',estado.facturas],['Documentos migrados',estado.documentosMigrados],['Cobros migrados',estado.aplicacionesMigradas],['Anticipos migrados',estado.aplicacionesAnticipoMigradas],['Pagos individuales',estado.pagos],['Cobros',estado.cobros],['Aplicaciones',estado.aplicaciones],['Compensaciones',estado.compensaciones??[]],['Anticipos',estado.anticipos],['Aplicaciones anticipo',estado.aplicacionesAnticipo],['Reservas',estado.reservas],['Conciliación cobros',estado.conciliacionCobros]];
 for(const [nombre,registros] of secciones){
  const hoja=libro.addWorksheet(nombre),columnas=[...new Set(registros.flatMap(x=>Object.keys(x)))];
  if(!columnas.length){hoja.addRow(['Sin movimientos para el período']);continue;}
  hoja.addRow(columnas);hoja.getRow(1).font={bold:true};
  for(const registro of registros)hoja.addRow(columnas.map(k=>{const v=registro[k];return typeof v==='string'||typeof v==='number'||typeof v==='boolean'?v:v==null?null:String(v);}));
  hoja.columns=columnas.map(()=>({width:24}));
 }
 return Buffer.from(await libro.xlsx.writeBuffer());
}
