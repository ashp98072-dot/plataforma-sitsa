import { requireTenantModulo } from "@/lib/tenant";
import { NotasFiscalesPantalla } from "@/components/contabilidad/notas-fiscales-pantalla";

export default async function NotasFiscalesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Notas fiscales en esta empresa.</p>;
  return <NotasFiscalesPantalla key={slug} slug={slug} />;
}
