import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from 'next/server';
import { requireTenantContReporte, requireTenantModulo } from '@/lib/tenant';
import { ambitoDesdeRequest, errorAmbito } from '@/lib/contabilidad/ambito';
import { clasificarLab, consultarEstadosLab } from '@/lib/contabilidad/reportes/estados-lab';
import { permisosEfectivos } from '@/lib/permisos';
import { tienePermiso } from '@/lib/permisos-shared';

type Contexto = {params:Promise<{slug:string}>};
const headers={'Cache-Control':'private, no-store'};
async function GET_b10(req:Request,ctx:Contexto) {
  const {slug}=await ctx.params; const g=await requireTenantContReporte(slug,'contabilidad_balance'); if(g.error)return g.error;
  try { const entidad=ambitoDesdeRequest(req,g.session).entidadId; const values=new URL(req.url).searchParams.getAll('periodo');
    if(values.length!==1 || !/^[1-9]\d{0,9}$/.test(values[0]) || Number(values[0])>2147483647) return NextResponse.json({error:'Selecciona un período.'},{status:400,headers});
    return NextResponse.json(await consultarEstadosLab(g.empresa.id,entidad,Number(values[0])),{headers});
  } catch(e) { return errorAmbito(e) ?? NextResponse.json({error:'No se pudieron consultar los estados.'},{status:500,headers}); }
}
async function POST_b10(req:Request,ctx:Contexto) {
  const {slug}=await ctx.params; const lectura=await requireTenantContReporte(slug,'contabilidad_balance'); if(lectura.error)return lectura.error;
  const g=await requireTenantModulo(slug,'contabilidad',true); if(g.error)return g.error;
  if(g.session.rol!=='Admin' && !tienePermiso(await permisosEfectivos(g.session.id,g.session.rol),'contabilidad','editar')) return NextResponse.json({error:'Sin permiso para editar clasificaciones.'},{status:403,headers});
  try { const entidad=ambitoDesdeRequest(req,g.session).entidadId; const d=await req.json();
    if(!d || typeof d.cuentaId!=='number' || typeof d.grupo!=='string') return NextResponse.json({error:'Clasificación inválida.'},{status:400,headers});
    await clasificarLab(g.empresa.id,entidad,g.session.id,g.session.username,d.cuentaId,d.grupo); return NextResponse.json({ok:true},{headers});
  } catch(e) { return errorAmbito(e) ?? NextResponse.json({error:'No se pudo guardar la clasificación.'},{status:500,headers}); }
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
