/** Laboratorio sin almacenamiento ni conexión bancaria. No representa un formato bancario real. */
export type Ambito = { empresa: string; entidad: string; cuenta: string };
export type Tipo = 'DEPOSITO'|'CHEQUE'|'TRANSFERENCIA'|'COMISION'|'OTRO'|'REVERSO';
export type Movimiento = Ambito & { id: string; fecha: string; importe: string; tipo: Tipo; referencia: string; reversaDe?: string };
export type LineaMayor = Ambito & { id: string; fecha: string; importe: string; referencia: string };
const tipos = new Set<Tipo>(['DEPOSITO','CHEQUE','TRANSFERENCIA','COMISION','OTRO','REVERSO']);
/** Límites de laboratorio, no políticas bancarias. Identidad ASCII sensible a mayúsculas. */
export const LIMITES = { archivo:1_000_000, lote:1000, historial:1000, movimientos:2000, mayor:2000, relaciones:20000 } as const;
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
function validarReversos(porId: Map<string,Movimiento>) {
  const originales = new Set<string>();
  for (const m of porId.values()) if(m.tipo==='REVERSO') {
    const original=porId.get(m.reversaDe!);
    if(!original||original.tipo==='REVERSO'||centavos(original.importe)!==-centavos(m.importe))throw Error('Reverso sin original compatible');
    if(originales.has(original.id))throw Error('Múltiples reversos no definidos');
    originales.add(original.id);
  }
}
/** JSON de prueba versionado. El documento no implica un archivo ni formato bancario aceptado. */
export function importarSintetico(texto: string, ambito: Ambito, anteriores: readonly Movimiento[] = []) {
  validarAmbito(ambito);
  if(typeof texto!=='string'||texto.length>LIMITES.archivo||anteriores.length>LIMITES.historial)throw Error('Archivo o historial excede el límite');
  const doc: unknown=JSON.parse(texto);
  if(!doc || typeof doc!=='object'||Array.isArray(doc))throw Error('Documento inválido');
  const x=doc as Record<string,unknown>;
  if(x.version!=='LAB-1'||!Array.isArray(x.movimientos)||x.movimientos.length>LIMITES.lote||Object.keys(x).some(k=>!['version','movimientos'].includes(k)))throw Error('Formato sintético inválido');
  const porId=new Map<string,Movimiento>();
  const copia=(m:Movimiento):Movimiento=>({empresa:m.empresa,entidad:m.entidad,cuenta:m.cuenta,id:m.id,fecha:m.fecha,importe:m.importe,tipo:m.tipo,referencia:m.referencia,...(m.reversaDe===undefined?{}:{reversaDe:m.reversaDe})});
  const clave=(m:Movimiento)=>JSON.stringify(copia(m));
  for(const m of anteriores){validarMovimiento(m,ambito);if(porId.has(m.id))throw Error('Historial duplicado');porId.set(m.id,copia(m));}
  const nuevos:Movimiento[]=[], duplicados:string[]=[];
  for(const valor of x.movimientos){const m=valor as Movimiento;validarMovimiento(m,ambito);const previo=porId.get(m.id);if(previo){if(clave(previo)!==clave(m))throw Error('Identificador reutilizado con contenido distinto');duplicados.push(m.id);continue;}const c=copia(m);porId.set(c.id,c);nuevos.push(c);}
  if(porId.size>LIMITES.movimientos)throw Error('Demasiados movimientos');
  validarReversos(porId);
  return { movimientos:[...porId.values()], nuevos, duplicados };
}
/** Candidatos para revisión; nunca acredita conciliación ni el pago efectivo. */
export function compararSintetico(ambito: Ambito,banco: readonly Movimiento[],mayor: readonly LineaMayor[]) {
  validarAmbito(ambito);
  if(banco.length>LIMITES.movimientos||mayor.length>LIMITES.mayor)throw Error('Límite de entradas excedido');
  const ids=new Map<string,Movimiento>();
  for(const m of banco){validarMovimiento(m,ambito);if(ids.has(m.id))throw Error('Movimiento bancario duplicado');ids.set(m.id,m);}validarReversos(ids);
  const indices=new Map<string,string[]>(), referencias=new Map<string,Map<string,string[]>>(), idsMayor=new Set<string>();
  const clave=(fecha:string,importe:string)=>`${fecha}|${centavos(importe)}`;
  for(const l of mayor){if(!l||!mismo(l,ambito)||!identificador(l.id)||!fechaValida(l.fecha)||typeof l.referencia!=='string'||l.referencia.length>100)throw Error('Línea de Mayor inválida o fuera de ámbito');const k=clave(l.fecha,l.importe);if(idsMayor.has(l.id))throw Error('Línea de Mayor duplicada');idsMayor.add(l.id);
    const grupo=indices.get(k)??[];grupo.push(l.id);indices.set(k,grupo);
    if(l.referencia){const ref=referencias.get(l.referencia)??new Map<string,string[]>();const grupoRef=ref.get(k)??[];grupoRef.push(l.id);ref.set(k,grupoRef);referencias.set(l.referencia,ref);}}
  const porLinea=new Map<string,string[]>();let relaciones=0;
  const resultados=banco.map(m=>{const k=clave(m.fecha,m.importe), encontrados=indices.get(k)??[];
    relaciones+=encontrados.length;if(relaciones>LIMITES.relaciones)throw Error('Límite de relaciones excedido');
    const candidatos=[...encontrados],diferencias:string[]=[];
    for(const id of candidatos){const relacionados=porLinea.get(id)??[];relacionados.push(m.id);porLinea.set(id,relacionados);}
    for(const [otraClave,grupo] of referencias.get(m.referencia)??[]){if(otraClave===k)continue;relaciones+=grupo.length;if(relaciones>LIMITES.relaciones)throw Error('Límite de relaciones excedido');diferencias.push(...grupo);}
    return {id:m.id,estado:candidatos.length?'CANDIDATO_REVISION' as const:diferencias.length?'DIFERENCIA_REVISION' as const:'PENDIENTE' as const,candidatos,diferencias};});
  const conflictosMayor=[...porLinea].filter(([,movimientos])=>movimientos.length>1).map(([id,movimientos])=>({id,movimientos}));
  const conflictos=new Set(conflictosMayor.map(x=>x.id));
  return {resultados:resultados.map(r=>({...r,ambiguo:r.candidatos.length>1||r.candidatos.some(id=>conflictos.has(id)),compartidas:r.candidatos.filter(id=>conflictos.has(id))})),conflictosMayor,mayorSinCandidato:mayor.filter(l=>!porLinea.has(l.id)).map(l=>l.id),conciliado:false as const};
}
