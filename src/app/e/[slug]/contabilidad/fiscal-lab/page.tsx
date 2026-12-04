import {notFound} from 'next/navigation';
import {requireTenantModulo} from '@/lib/tenant';
import FiscalLabClient from '@/components/contabilidad/fiscal-lab-client';
export default async function FiscalLabPage({params}:{params:Promise<{slug:string}>}){
  if(process.env.MIL06_ESTADOS_LAB!=='si')notFound();
  const {slug}=await params;const g=await requireTenantModulo(slug,'contabilidad');
  if(g.error)return <p>Sin permiso de Contabilidad.</p>;
  return <FiscalLabClient slug={slug}/>;
}
