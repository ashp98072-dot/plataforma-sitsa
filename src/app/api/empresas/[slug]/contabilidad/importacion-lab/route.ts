import { protegerSaturacion } from "@/lib/saturacion-http";
import {NextResponse} from 'next/server';
import {requireTenantModulo} from '@/lib/tenant';
import {permisosEfectivos} from '@/lib/permisos';
import {tienePermiso} from '@/lib/permisos-shared';
import {ambitoDesdeRequest,errorAmbito} from '@/lib/contabilidad/ambito';
import {AsientoInvalido} from '@/lib/contabilidad/asientos';
import {importarHistoricoLab} from '@/lib/contabilidad/importacion-lab';

async function POST_b10(req:Request,ctx:{params:Promise<{slug:string}>}){
 const g=await requireTenantModulo((await ctx.params).slug,'contabilidad',true);if(g.error)return g.error;
 if(g.session.rol!=='Admin'&&!tienePermiso(await permisosEfectivos(g.session.id,g.session.rol),'contabilidad','editar'))return NextResponse.json({error:'Sin permiso de edición.'},{status:403});
 try{const b=await req.json();if(!b||typeof b.documento!=='string'||!['previsualizar','confirmar'].includes(b.accion)||(b.tipo!==undefined&&!['historico','apertura'].includes(b.tipo))||(b.accion==='confirmar'&&typeof b.token!=='string'))return NextResponse.json({error:'Solicitud inválida.'},{status:400});
  const r=await importarHistoricoLab(g.empresa.id,ambitoDesdeRequest(req,g.session),g.session.username,b.documento,b.accion==='confirmar',b.token,b.tipo??'historico',g.session.sessionId);return NextResponse.json(r,{headers:{'Cache-Control':'private, no-store'}});
 }catch(e){if(e instanceof AsientoInvalido)return NextResponse.json({error:e.message},{status:400});if((e as {code?:string}).code==='ER_DUP_ENTRY')return NextResponse.json({error:'Número u origen ya registrado en el libro.'},{status:409});return errorAmbito(e)??NextResponse.json({error:'No se pudo procesar el lote sintético.'},{status:500});}
}

export const POST = protegerSaturacion(POST_b10);
