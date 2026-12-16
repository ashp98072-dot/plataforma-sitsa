import { requireTenantModulo } from "@/lib/tenant";
import { MigracionNeutralPantalla } from "@/components/contabilidad/migracion-neutral-pantalla";

export default async function MigracionNeutralPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Migración en esta empresa.</p>;
  return <MigracionNeutralPantalla key={slug} slug={slug} />;
}
