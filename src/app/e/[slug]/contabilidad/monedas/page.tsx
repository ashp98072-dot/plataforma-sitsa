import { requireTenantModulo } from "@/lib/tenant";
import { MonedasPantalla } from "@/components/contabilidad/monedas-pantalla";

export default async function MonedasPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Multimoneda en esta empresa.</p>;
  return <MonedasPantalla key={slug} slug={slug} />;
}
