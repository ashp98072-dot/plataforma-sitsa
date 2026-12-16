import { requireTenantModulo } from "@/lib/tenant";
import { NumeracionesPantalla } from "@/components/contabilidad/numeraciones-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Numeraciones en esta empresa.</p>;
  return <NumeracionesPantalla key={slug} slug={slug} />;
}
