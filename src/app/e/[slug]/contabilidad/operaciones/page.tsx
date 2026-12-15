import { requireTenantModulo } from "@/lib/tenant";
import { OperacionesPantalla } from "@/components/contabilidad/operaciones-pantalla";

export default async function OperacionesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Operaciones → Contabilidad en esta empresa.</p>;
  return <OperacionesPantalla key={slug} slug={slug} />;
}
