import { requireTenantModulo } from "@/lib/tenant";
import { ImportacionExtractosPantalla } from "@/components/contabilidad/importacion-extractos-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Importación de extractos en esta empresa.</p>;
  return <ImportacionExtractosPantalla key={slug} slug={slug} />;
}
