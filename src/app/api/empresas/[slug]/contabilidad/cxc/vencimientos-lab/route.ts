import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from 'next/server';
import type { RowDataPacket } from 'mysql2/promise';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { AccesoFiscalB1, conAccionFiscalB1 } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { esLaboratorioTx } from '@/lib/contabilidad/motor';
import { listarAntiguedadParaExportar } from '@/lib/facturacion/antiguedad-cxc';
import { diasEntre, filtrosAntiguedadDesdeParams } from '@/lib/facturacion/antiguedad-cxc-shared';
import { vencimientosAExcel } from '@/lib/contabilidad/cxc/vencimientos-excel';

const headers = { 'Cache-Control': 'private, no-store' };
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const g=await requireTenantCxc((await ctx.params).slug,'cxc_cuentas','ver'); if(g.error)return g.error;
  try {
    const entidadId=ambitoDesdeRequest(req,g.session).entidadId;
    const params=new URL(req.url).searchParams;
    const formato=params.getAll('formato');
    if(formato.length>1 || (formato.length===1 && formato[0]!=='xlsx'))return NextResponse.json({error:'Formato inválido.'},{status:400,headers});
    const filtros=filtrosAntiguedadDesdeParams(params);
    if(!filtros.ok)return NextResponse.json({error:filtros.error},{status:400,headers});
    return await conAccionFiscalB1({empresaId:g.empresa.id,entidadId,usuarioId:g.session.id,accion:'consulta'},async(_ids,c)=>{
      if(!await esLaboratorioTx(c))return NextResponse.json({error:'Laboratorio no disponible.'},{status:404,headers});
      const cartera=await listarAntiguedadParaExportar(g.empresa.id,{...filtros.filtros,entidad:entidadId,entidadesPermitidas:[entidadId]});
      if(!cartera.ok)return NextResponse.json({error:cartera.error},{status:400,headers});
      const fechas=new Map<number,string>();
      for(let i=0;i<cartera.filas.length;i+=500){
        const ids=cartera.filas.slice(i,i+500).map(f=>f.facturaId);
        const [rows]=await c.query<RowDataPacket[]>(`SELECT v.factura_id,DATE_FORMAT(v.fecha_vencimiento,'%Y-%m-%d') fecha FROM cxc_vencimiento_lab v JOIN (SELECT factura_id,MAX(id) id FROM cxc_vencimiento_lab WHERE empresa_id=? AND entidad_id=? AND factura_id IN (?) GROUP BY factura_id) ult ON ult.id=v.id WHERE v.empresa_id=? AND v.entidad_id=?`,[g.empresa.id,entidadId,ids,g.empresa.id,entidadId]);
        for(const row of rows)fechas.set(Number(row.factura_id),String(row.fecha));
      }
      const filas=cartera.filas.map(f=>{const vencimiento=fechas.get(f.facturaId)??null; const dias=vencimiento===null?null:Math.max(0,diasEntre(vencimiento,cartera.fechaCorte)); return {...f,vencimiento,diasVencidos:dias,situacion:vencimiento===null?'SIN_VENCIMIENTO':vencimiento<cartera.fechaCorte?'VENCIDA':'VIGENTE'};});
      if(formato[0]==='xlsx') {
        const libro=await vencimientosAExcel(filas,cartera.fechaCorte);
        return new Response(new Uint8Array(libro),{headers:{...headers,'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="vencimientos-cxc.xlsx"'}});
      }
      return NextResponse.json({fechaCorte:cartera.fechaCorte,filas,nota:'Saldos actuales; no representa un saldo histórico.'},{headers});
    });
  } catch(e){if(e instanceof AccesoFiscalB1)return NextResponse.json({error:e.message},{status:403,headers});return errorAmbito(e)??NextResponse.json({error:'No se pudo consultar vencimientos.'},{status:500,headers});}
}

export const GET = protegerSaturacion(GET_b10);
