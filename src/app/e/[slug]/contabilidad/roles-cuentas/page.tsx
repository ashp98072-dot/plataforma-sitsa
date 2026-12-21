import { requireTenantModulo } from "@/lib/tenant";
import { RolesCuentasPantalla } from "@/components/contabilidad/roles-cuentas-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Cuentas por rol en esta empresa.</p>;
  return <RolesCuentasPantalla key={slug} slug={slug} />;
}
