import { requireTenantModulo } from "@/lib/tenant";
import { ReportesFiscalesPantalla } from "@/components/contabilidad/reportes-fiscales-pantalla";

export default async function ReportesFiscalesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Reportes fiscales en esta empresa.</p>;
  return <ReportesFiscalesPantalla key={slug} slug={slug} />;
}
