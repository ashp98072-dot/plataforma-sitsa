import { requireTenantModulo } from "@/lib/tenant";
import { ParametrosPantalla } from "@/components/contabilidad/parametros-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a los parámetros contables de esta empresa.</p>;
  return <ParametrosPantalla key={slug} slug={slug} vista="inventario" />;
}
