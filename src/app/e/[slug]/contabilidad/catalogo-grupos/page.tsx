import { requireTenantModulo } from "@/lib/tenant";
import { CatalogoGruposPantalla } from "@/components/contabilidad/catalogo-grupos-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Catálogo por grupos en esta empresa.</p>;
  return <CatalogoGruposPantalla key={slug} slug={slug} />;
}
