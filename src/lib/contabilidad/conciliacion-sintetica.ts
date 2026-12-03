/** Laboratorio sin almacenamiento ni conexión bancaria. No representa un formato bancario real. */
export type Ambito = { empresa: string; entidad: string; cuenta: string };
export type Tipo = 'DEPOSITO'|'CHEQUE'|'TRANSFERENCIA'|'COMISION'|'OTRO'|'REVERSO';
export type Movimiento = Ambito & { id: string; fecha: string; importe: string; tipo: Tipo; referencia: string; reversaDe?: string };
export type LineaMayor = Ambito & { id: string; fecha: string; importe: string; referencia: string };
const tipos = new Set<Tipo>(['DEPOSITO','CHEQUE','TRANSFERENCIA','COMISION','OTRO','REVERSO']);
const identificador = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(v);
const fechaValida = (s: unknown): s is string => {
  if(typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s) || s < '1000-01-01' || s > '9999-12-31') return false;
  const d = new Date(`${s}T00:00:00Z`); return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === s;
};
export function centavos(s: unknown): bigint {
  if(typeof s !== 'string' || !/^-?(?:0|[1-9]\d{0,11})\.\d{2}$/.test(s) || s === '-0.00') throw Error('Importe sintético inválido');
  const negativo=s.startsWith('-');const [e,d]=(negativo?s.slice(1):s).split('.');const n=BigInt(e)*BigInt(100)+BigInt(d);
  if(n===BigInt(0)) throw Error('Importe cero no permitido en el laboratorio');return negativo?-n:n;
}
function validarAmbito(a: Ambito) { if(!a || ![a.empresa,a.entidad,a.cuenta].every(identificador)) throw Error('Ámbito inválido'); }
function mismo(a: Ambito,b: Ambito){return a.empresa===b.empresa&&a.entidad===b.entidad&&a.cuenta===b.cuenta;}
function validarMovimiento(m: Movimiento,a: Ambito) {
  if(!m || !mismo(m,a)) throw Error('Movimiento fuera de ámbito');
  if(!identificador(m.id)||!fechaValida(m.fecha)||!tipos.has(m.tipo)||typeof m.referencia!=='string'||m.referencia.length>100) throw Error('Movimiento inválido');
  centavos(m.importe);
  if(m.tipo==='REVERSO' ? !identificador(m.reversaDe) || m.reversaDe===m.id : m.reversaDe !== undefined) throw Error('Reverso inválido');
  const permitidos=['empresa','entidad','cuenta','id','fecha','importe','tipo','referencia','reversaDe'];
  if(Object.keys(m).some(k=>!permitidos.includes(k)))throw Error('Campo no admitido');
}
/** JSON de prueba versionado. El documento no implica un archivo ni formato bancario aceptado. */
export function importarSintetico(texto: string, ambito: Ambito, anteriores: readonly Movimiento[] = []) {
  validarAmbito(ambito);
  if(typeof texto!=='string'||texto.length>1_000_000)throw Error('Archivo inválido');
  const doc: unknown=JSON.parse(texto);
  if(!doc || typeof doc!=='object'||Array.isArray(doc))throw Error('Documento inválido');
  const x=doc as Record<string,unknown>;
  if(x.version!=='LAB-1'||!Array.isArray(x.movimientos)||x.movimientos.length>1000||Object.keys(x).some(k=>!['version','movimientos'].includes(k)))throw Error('Formato sintético inválido');
  const porId=new Map<string,Movimiento>();
  const copia=(m:Movimiento):Movimiento=>({empresa:m.empresa,entidad:m.entidad,cuenta:m.cuenta,id:m.id,fecha:m.fecha,importe:m.importe,tipo:m.tipo,referencia:m.referencia,...(m.reversaDe===undefined?{}:{reversaDe:m.reversaDe})});
  const clave=(m:Movimiento)=>JSON.stringify(copia(m));
  for(const m of anteriores){validarMovimiento(m,ambito);if(porId.has(m.id))throw Error('Historial duplicado');porId.set(m.id,copia(m));}
  const nuevos:Movimiento[]=[], duplicados:string[]=[];
  for(const valor of x.movimientos){const m=valor as Movimiento;validarMovimiento(m,ambito);const previo=porId.get(m.id);if(previo){if(clave(previo)!==clave(m))throw Error('Identificador reutilizado con contenido distinto');duplicados.push(m.id);continue;}const c=copia(m);porId.set(c.id,c);nuevos.push(c);}
  for(const m of nuevos.filter(m=>m.tipo==='REVERSO')){const original=porId.get(m.reversaDe!);if(!original||original.tipo==='REVERSO'||centavos(original.importe)!==-centavos(m.importe))throw Error('Reverso sin original compatible');}
  return { movimientos:[...porId.values()], nuevos, duplicados };
}
/** Candidatos para revisión; nunca acredita conciliación ni el pago efectivo. */
export function compararSintetico(ambito: Ambito,banco: readonly Movimiento[],mayor: readonly LineaMayor[]) {
  validarAmbito(ambito);const ids=new Set<string>();
  for(const m of banco){validarMovimiento(m,ambito);if(ids.has(m.id))throw Error('Movimiento bancario duplicado');ids.add(m.id);}
  const idsMayor=new Set<string>();for(const l of mayor){if(!mismo(l,ambito)||!identificador(l.id)||!fechaValida(l.fecha)||typeof l.referencia!=='string'||l.referencia.length>100)throw Error('Línea de Mayor inválida o fuera de ámbito');centavos(l.importe);if(idsMayor.has(l.id))throw Error('Línea de Mayor duplicada');idsMayor.add(l.id);}
  const usados=new Set<string>();
  const resultados=banco.map(m=>{const candidatos=mayor.filter(l=>l.fecha===m.fecha&&centavos(l.importe)===centavos(m.importe)).map(l=>l.id);for(const id of candidatos)usados.add(id);
    const diferencias=mayor.filter(l=>m.referencia!==''&&l.referencia===m.referencia&&(l.fecha!==m.fecha||centavos(l.importe)!==centavos(m.importe))).map(l=>l.id);
    return {id:m.id,estado:candidatos.length?'CANDIDATO_REVISION' as const:diferencias.length?'DIFERENCIA_REVISION' as const:'PENDIENTE' as const,candidatos,diferencias};});
  return {resultados,mayorSinCandidato:mayor.filter(l=>!usados.has(l.id)).map(l=>l.id),conciliado:false as const};
}
