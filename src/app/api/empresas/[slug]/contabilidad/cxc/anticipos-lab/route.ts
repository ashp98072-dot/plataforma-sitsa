import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from 'next/server';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { ErrorCobro, transaccionCobro } from '@/lib/facturacion/cobros';
import { exigirAccesoTx, listarAnticiposLab, listarAnticiposPaginadosLab, registrarAnticipoLab, reversarAnticipoIntegradoLab } from '@/lib/facturacion/anticipos-lab';
import type { RowDataPacket } from 'mysql2/promise';
import {aplicarAnticipoLab,reversarAplicacionAnticipoLab} from '@/lib/facturacion/aplicaciones-anticipo-lab';
import { ErrorTes } from '@/lib/tesoreria/errores';

const headers={'Cache-Control':'private, no-store'};
function fechaFiltroValida(fecha:string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
  const fechaUtc = new Date(`${fecha}T00:00:00.000Z`);
  return Number.isFinite(fechaUtc.getTime()) && fechaUtc.toISOString().slice(0,10) === fecha;
}
function error(e:unknown){
  if(e instanceof ErrorCobro)return NextResponse.json({error:e.message,codigo:e.codigo},{status:e.status,headers});
  if(e instanceof ErrorTes)return NextResponse.json({error:e.message,codigo:e.codigo},{status:e.status,headers});
  if((e as {code?:string})?.code==='ER_DUP_ENTRY')return NextResponse.json({error:'Ya existe un anticipo con esa referencia para el cliente.',codigo:'REFERENCIA_DUPLICADA'},{status:409,headers});
  return errorAmbito(e) ?? NextResponse.json({error:'No se pudo procesar el anticipo sintético.'},{status:500,headers});
}
async function GET_b10(req:Request,ctx:{params:Promise<{slug:string}>}){
  const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','ver');if(g.error)return g.error;
  try {const a=ambitoDesdeRequest(req,g.session),actor={empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username};
    const sp=new URL(req.url).searchParams;
    if(sp.get('paginado')==='1') {
      const pagina=Number(sp.get('pagina')??'1'),paginaMovimientos=Number(sp.get('paginaMovimientos')??'1');
      const fecha=sp.get('fecha')??'',moneda=sp.get('moneda')??'',estado=sp.get('estado')??'';
      if(!Number.isSafeInteger(pagina)||pagina<1||pagina>100000||!Number.isSafeInteger(paginaMovimientos)||paginaMovimientos<1||paginaMovimientos>100000||(fecha!==''&&!fechaFiltroValida(fecha))||!['','GTQ','USD','SIN_MONEDA'].includes(moneda)||!['','Vigente','Reversado'].includes(estado))throw new ErrorCobro('Filtros inválidos.',400,'DATOS_INVALIDOS');
      const texto=(nombre:string)=>(sp.get(nombre)??'').trim().slice(0,120);
      return NextResponse.json(await listarAnticiposPaginadosLab(actor,a.entidadId,{cliente:texto('cliente'),referencia:texto('referencia'),factura:texto('factura'),fecha,moneda,estado,pagina,paginaMovimientos}),{headers});
    }
    if(new URL(req.url).searchParams.get('opciones')==='1') {
      const datos=await transaccionCobro(async c=>{
        const [libros]=await c.query<RowDataPacket[]>('SELECT id FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1 FOR UPDATE',[actor.empresaId,a.entidadId]);
        if(libros.length!==1)throw new ErrorCobro('Entidad no disponible.',404,'ENTIDAD_NO_DISPONIBLE');
        await exigirAccesoTx(c,actor,a.entidadId,false);
        if(sp.get('selectores')==='1') {
          const paginaCliente=Number(sp.get('paginaCliente')??'1'),paginaFactura=Number(sp.get('paginaFactura')??'1'),cliente=Number(sp.get('clienteId')??'0'),moneda=sp.get('monedaFactura')??'';
          if(!Number.isSafeInteger(paginaCliente)||paginaCliente<1||paginaCliente>100000||!Number.isSafeInteger(paginaFactura)||paginaFactura<1||paginaFactura>100000||!Number.isSafeInteger(cliente)||cliente<0||cliente>2147483647||!['','GTQ','USD'].includes(moneda))throw new ErrorCobro('Filtros inválidos.',400,'DATOS_INVALIDOS');
          const buscarCliente=`%${(sp.get('buscarCliente')??'').trim().slice(0,120)}%`,buscarFactura=`%${(sp.get('buscarFactura')??'').trim().slice(0,120)}%`;
          const [[totalClientes]]=await c.query<RowDataPacket[]>('SELECT COUNT(*) total FROM clientes WHERE empresa_id=? AND nombre LIKE ?',[actor.empresaId,buscarCliente]);
          const [clientes]=await c.query<RowDataPacket[]>('SELECT id,nombre FROM clientes WHERE empresa_id=? AND nombre LIKE ? ORDER BY nombre,id LIMIT 20 OFFSET ?',[actor.empresaId,buscarCliente,(paginaCliente-1)*20]);
          const args=[actor.empresaId,a.entidadId,cliente,moneda,buscarFactura];
          const [[totalFacturas]]=await c.query<RowDataPacket[]>("SELECT COUNT(*) total FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? AND estado_admin='Emitida' AND COALESCE(numero_factura,'') LIKE ?",args);
          const [facturas]=await c.query<RowDataPacket[]>("SELECT id,cliente_id,numero_factura,moneda FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? AND estado_admin='Emitida' AND COALESCE(numero_factura,'') LIKE ? ORDER BY id DESC LIMIT 20 OFFSET ?",[...args,(paginaFactura-1)*20]);
          return {clientes,facturas,totalClientes:Number(totalClientes.total),totalFacturas:Number(totalFacturas.total)};
        }
        const [clientes]=await c.query<RowDataPacket[]>('SELECT id,nombre FROM clientes WHERE empresa_id=? ORDER BY nombre,id LIMIT 501',[actor.empresaId]);
        const [facturas]=await c.query<RowDataPacket[]>("SELECT id,cliente_id,numero_factura,moneda FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND estado_admin='Emitida' ORDER BY id DESC LIMIT 501",[actor.empresaId,a.entidadId]);
        return {clientes:clientes.slice(0,500),facturas:facturas.slice(0,500),limitado:clientes.length>500||facturas.length>500};});
      return NextResponse.json(datos,{headers});
    }
    return NextResponse.json({anticipos:await listarAnticiposLab(actor,a.entidadId)},{headers});}catch(e){return error(e);}
}
async function POST_b10(req:Request,ctx:{params:Promise<{slug:string}>}){
  const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','editar');if(g.error)return g.error;
  try {const a=ambitoDesdeRequest(req,g.session),b=await req.json();
    if(!b||typeof b!=='object'||Array.isArray(b))return NextResponse.json({error:'Solicitud inválida.'},{status:400,headers});
    if(b.accion==='aplicar'){
      const r=await aplicarAnticipoLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},a.entidadId,{anticipoId:b.anticipoId,facturaId:b.facturaId,fecha:b.fecha,monto:b.monto,clave:b.clave});
      return NextResponse.json(r,{status:r.repetida?200:201,headers});
    }
    if(b.accion!==undefined)return NextResponse.json({error:'Acción inválida.'},{status:400,headers});
    const r=await registrarAnticipoLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},a.entidadId,{clienteId:b.clienteId,fecha:b.fecha,monto:b.monto,referencia:b.referencia,clave:b.clave,moneda:b.moneda,cuentaBancariaId:b.cuentaBancariaId});
    return NextResponse.json(r,{status:r.repetido?200:201,headers});
  }catch(e){return error(e);}
}
async function PATCH_b10(req:Request,ctx:{params:Promise<{slug:string}>}){
  const slug=(await ctx.params).slug,g=await requireTenantCxc(slug,'cxc_cobros','editar');if(g.error)return g.error;
  const rev=await requireTenantCxc(slug,'cxc_anular_cobro','editar');if(rev.error)return rev.error;
  try{const a=ambitoDesdeRequest(req,g.session),b=await req.json();
    if(b?.accion==='reversar_anticipo'){
      const r=await reversarAnticipoIntegradoLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},a.entidadId,b.id,b.motivo);return NextResponse.json(r,{headers});
    }
    if(b?.accion!==undefined)return NextResponse.json({error:'Acción inválida.'},{status:400,headers});
    const r=await reversarAplicacionAnticipoLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},a.entidadId,b?.id,b?.motivo);return NextResponse.json(r,{headers});
  }catch(e){return error(e);}
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
