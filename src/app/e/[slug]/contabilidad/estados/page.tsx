import { requireTenantContReporte } from "@/lib/tenant";
import { EstadosClient } from "@/components/contabilidad/estados-client";

/** Estados financieros persistentes (MIL-ACEL-05). Permiso: «contabilidad_balance» (ver); el servidor lo exige otra vez en cada endpoint. */
export default async function EstadosPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const g = await requireTenantContReporte(slug, "contabilidad_balance");
  if (g.error) return <p>Sin permiso para ver los estados financieros.</p>;
  return <EstadosClient slug={slug} />;
}
