import {notFound} from 'next/navigation';
import {requireTenantModulo} from '@/lib/tenant';
import ConciliacionLabClient from '@/components/contabilidad/conciliacion-lab-client';
export default async function Pagina({params}:{params:Promise<{slug:string}>}){
  if(process.env.MIL06_ESTADOS_LAB!=='si')notFound();
  const {slug}=await params;const g=await requireTenantModulo(slug,'contabilidad');if(g.error)return <p>Sin permiso de Contabilidad.</p>;
  const escribir=await requireTenantModulo(slug,'contabilidad',true);
  return <ConciliacionLabClient slug={slug} puedeEditar={!escribir.error}/>;
}
