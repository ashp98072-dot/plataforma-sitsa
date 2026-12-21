import { requireTenantModulo } from "@/lib/tenant";
import { ReconciliacionFiscalPantalla } from "@/components/contabilidad/reconciliacion-fiscal-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Reconciliación fiscal en esta empresa.</p>;
  return <ReconciliacionFiscalPantalla key={slug} slug={slug} />;
}
