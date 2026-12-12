import { notFound } from 'next/navigation';
import { requireTenantContReporte } from '@/lib/tenant';
import EstadosLabClient from '@/components/contabilidad/estados-lab-client';

export default async function EstadosLabPage({params}:{params:Promise<{slug:string}>}) {
  if (process.env.MIL06_ESTADOS_LAB !== 'si') notFound();
  const {slug}=await params;
  const guard=await requireTenantContReporte(slug,'contabilidad_balance');
  if (guard.error) return <p>Sin permiso para ver los estados financieros.</p>;
  return <EstadosLabClient />;
}
