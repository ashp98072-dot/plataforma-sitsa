import { requireTenantModulo } from "@/lib/tenant";
import { AdjuntosPantalla } from "@/components/contabilidad/adjuntos-pantalla";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guard = await requireTenantModulo(slug, "contabilidad");
  if (guard.error) return <p role="alert">Sin acceso a Documentos de respaldo en esta empresa.</p>;
  return <AdjuntosPantalla key={slug} slug={slug} />;
}
