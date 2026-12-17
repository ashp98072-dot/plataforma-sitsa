import { requireTenantModulo } from "@/lib/tenant";
import { ReportesFinancierosPantalla } from "@/components/contabilidad/reportes-financieros-pantalla";

export default async function ReportesFinancierosPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Reportes financieros en esta empresa.</p>;
  return <ReportesFinancierosPantalla key={slug} slug={slug} />;
}
