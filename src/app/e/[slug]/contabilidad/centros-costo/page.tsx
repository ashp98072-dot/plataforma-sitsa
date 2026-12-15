import { requireTenantModulo } from "@/lib/tenant";
import { CentrosCostoPantalla } from "@/components/contabilidad/centros-costo-pantalla";

export default async function CentrosCostoPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Centros de costo en esta empresa.</p>;
  return <CentrosCostoPantalla key={slug} slug={slug} />;
}
