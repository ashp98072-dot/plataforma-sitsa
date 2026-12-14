import { requireTenantModulo } from "@/lib/tenant";
import { TesoreriaPantalla } from "@/components/contabilidad/tesoreria-pantalla";

export default async function TesoreriaPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Tesorería en esta empresa.</p>;
  return <TesoreriaPantalla key={slug} slug={slug} />;
}
