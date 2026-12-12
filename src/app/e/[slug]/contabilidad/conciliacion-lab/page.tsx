import {notFound} from 'next/navigation';
import {requireTenantModulo} from '@/lib/tenant';
import ConciliacionLabClient from '@/components/contabilidad/conciliacion-lab-client';
import {permisosEfectivos} from '@/lib/permisos';
import {tienePermiso} from '@/lib/permisos-shared';
export default async function Pagina({params}:{params:Promise<{slug:string}>}){
  if(process.env.MIL06_ESTADOS_LAB!=='si')notFound();
  const {slug}=await params;const g=await requireTenantModulo(slug,'contabilidad');if(g.error)return <p>Sin permiso de Contabilidad.</p>;
  const escribir=await requireTenantModulo(slug,'contabilidad',true);
  const permitido=!escribir.error&&(g.session.rol==='Admin'||tienePermiso(await permisosEfectivos(g.session.id,g.session.rol),'contabilidad','editar'));
  return <ConciliacionLabClient slug={slug} puedeEditar={permitido}/>;
}
