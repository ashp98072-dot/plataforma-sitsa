import { requireTenantModulo } from "@/lib/tenant";
import { ActivosPresupuestosPantalla } from "@/components/contabilidad/activos-presupuestos-pantalla";

export default async function ActivosPresupuestosPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Activos fijos y presupuestos en esta empresa.</p>;
  return <ActivosPresupuestosPantalla key={slug} slug={slug} />;
}
