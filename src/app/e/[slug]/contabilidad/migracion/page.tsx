import { requireTenantModulo } from "@/lib/tenant";
import { MigracionPantalla } from "@/components/contabilidad/migracion-pantalla";

export default async function MigracionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Migración en esta empresa.</p>;
  return <MigracionPantalla key={slug} slug={slug} />;
}
