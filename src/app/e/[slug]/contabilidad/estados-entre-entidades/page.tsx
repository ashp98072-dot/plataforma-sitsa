import { requireTenantModulo } from "@/lib/tenant";
import { EstadosEntreEntidadesPantalla } from "@/components/contabilidad/estados-entre-entidades-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Estados entre entidades en esta empresa.</p>;
  return <EstadosEntreEntidadesPantalla key={slug} slug={slug} />;
}
