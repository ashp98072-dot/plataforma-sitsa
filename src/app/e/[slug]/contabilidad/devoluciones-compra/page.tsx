import { requireTenantModulo } from "@/lib/tenant";
import { DevolucionesCompraPantalla } from "@/components/contabilidad/devoluciones-compra-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Devoluciones de compra en esta empresa.</p>;
  return <DevolucionesCompraPantalla key={slug} slug={slug} />;
}
