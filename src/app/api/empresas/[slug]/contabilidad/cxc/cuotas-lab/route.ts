import { protegerSaturacion } from "@/lib/saturacion-http";
import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { requireTenantCxc } from '@/lib/tenant';
import { ambitoDesdeRequest } from '@/lib/contabilidad/ambito';
import { AccesoFiscalB1, conAccionFiscalB1 } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { cuerpo, json, manejarError, NO_STORE } from '@/lib/contabilidad/http-comun';
import { esLaboratorioTx } from '@/lib/contabilidad/motor';
import { modoLaboratorioSintetico } from '@/lib/contabilidad/reportes/modo-laboratorio';
import { crearPlanCuotasLab, ErrorCobro } from '@/lib/facturacion/cobros';

type Contexto = { params: Promise<{ slug: string }> };
const esquema = z.object({facturaId:z.number().int().positive().max(2147483647),clave:z.string().regex(/^[a-zA-Z0-9_-]{16,80}$/),politica:z.enum(['VENCIMIENTO','ORDEN_INDICADO']),cuotas:z.array(z.object({vencimiento:z.string(),monto:z.string()}).strict()).min(1).max(120)}).strict();
const habilitado = () => modoLaboratorioSintetico() && process.env.MIL_CXC_CUOTAS_LAB === 'si';

async function POST_b10(req: Request, ctx: Contexto) {
  const g=await requireTenantCxc((await ctx.params).slug,'cxc_cobros','editar'); if(g.error)return g.error;
  try {
    const entrada=esquema.safeParse(await cuerpo(req));
    if(!entrada.success)return json({error:'Plan inválido.'},400);
    const entidadId=ambitoDesdeRequest(req,g.session).entidadId;
    const r=await crearPlanCuotasLab({empresaId:g.empresa.id,usuarioId:g.session.id,usuario:g.session.username},entidadId,entrada.data);
    return json(r,r.repetido?200:201);
  } catch(e) { if(e instanceof ErrorCobro)return json({error:e.message,codigo:e.codigo},e.status); return manejarError(e,'cxc-cuotas'); }
}

async function GET_b10(req: Request, ctx: Contexto) {
  const g=await requireTenantCxc((await ctx.params).slug,'cxc_cuentas','ver'); if(g.error)return g.error;
  try {
    const params=new URL(req.url).searchParams, factura=params.get('facturaId'), formato=params.get('formato');
    if(!factura||!/^[1-9]\d{0,9}$/.test(factura)||Number(factura)>2147483647||params.getAll('facturaId').length!==1||params.getAll('formato').length>1||(formato!==null&&formato!=='xlsx'))return json({error:'Consulta inválida.'},400);
    if(!habilitado())return json({error:'Laboratorio no disponible.'},404);
    const entidadId=ambitoDesdeRequest(req,g.session).entidadId;
    return await conAccionFiscalB1({empresaId:g.empresa.id,entidadId,usuarioId:g.session.id,accion:'consulta'},async(_ids,c)=>{
      if(!await esLaboratorioTx(c))return json({error:'Laboratorio no disponible.'},404);
      const [planes]=await c.query<RowDataPacket[]>('SELECT id,factura_id,politica,CAST(total AS CHAR) total FROM cxc_plan_cuotas_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?',[g.empresa.id,entidadId,Number(factura)]);
      if(!planes.length)return json({error:'Plan no disponible.'},404);
      const [cuotas]=await c.query<RowDataPacket[]>(`SELECT q.numero,DATE_FORMAT(q.vencimiento,'%Y-%m-%d') vencimiento,CAST(q.monto AS CHAR) monto,CAST(q.monto-COALESCE((SELECT SUM(a.monto) FROM cxc_cuota_aplicacion_lab a JOIN fact_cobros cb ON cb.id=a.cobro_id AND cb.empresa_id=a.empresa_id AND cb.entidad_id=a.entidad_id AND cb.estado='VIGENTE' WHERE a.empresa_id=q.empresa_id AND a.entidad_id=q.entidad_id AND a.cuota_id=q.id),0) AS CHAR) saldo FROM cxc_cuota_lab q WHERE q.empresa_id=? AND q.entidad_id=? AND q.plan_id=? ORDER BY q.numero`,[g.empresa.id,entidadId,planes[0].id]);
      const revision=createHash('sha256').update(JSON.stringify([g.empresa.id,entidadId,planes[0],cuotas])).digest('hex');
      if(formato==='xlsx'){
        if(params.getAll('revision').length!==1 || params.get('revision')!==revision)return json({error:'El plan cambió. Consulta de nuevo antes de exportar.'},409);
        const libro=new ExcelJS.Workbook(),hoja=libro.addWorksheet('Cuotas');
        hoja.addRow(['Plan de cuotas sintético',`Factura #${factura}`]);
        hoja.addRow(['Número','Vencimiento','Importe','Saldo']);
        for(const q of cuotas)hoja.addRow([Number(q.numero),String(q.vencimiento),String(q.monto),String(q.saldo)]);
        hoja.columns=[{width:14},{width:18},{width:20},{width:20}];
        return new Response(new Uint8Array(await libro.xlsx.writeBuffer()),{headers:{...NO_STORE,'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="plan-cuotas.xlsx"'}});
      }
      return json({plan:planes[0],cuotas,revision});
    });
  } catch(e) { if(e instanceof AccesoFiscalB1)return json({error:e.message},403); return manejarError(e,'cxc-cuotas'); }
}

export const POST = protegerSaturacion(POST_b10);
export const GET = protegerSaturacion(GET_b10);
