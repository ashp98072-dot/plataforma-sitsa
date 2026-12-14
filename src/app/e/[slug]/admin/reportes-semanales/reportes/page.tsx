import ReportesClient from "./reportes-client";

type Props = { params: Promise<{ slug: string }> };

/** Administración → Reportes semanales → Reportes guardados (REP-SEM-05, F3): lista de borradores persistentes. El acceso real lo decide el servidor. */
export default async function ReportesGuardadosPage({ params }: Props) {
  const { slug } = await params;
  return <ReportesClient slug={slug} />;
}
