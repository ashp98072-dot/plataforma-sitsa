import { requireTenantModulo } from "@/lib/tenant";
import { FlujoEfectivoPantalla } from "@/components/contabilidad/flujo-efectivo-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Flujo de efectivo en esta empresa.</p>;
  return <FlujoEfectivoPantalla key={slug} slug={slug} />;
}
