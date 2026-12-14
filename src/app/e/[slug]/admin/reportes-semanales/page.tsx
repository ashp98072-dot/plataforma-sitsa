import ViajesRepSemClient from "./viajes-client";

type Props = { params: Promise<{ slug: string }> };

/**
 * Administración → Reportes semanales (REP-SEM-04, F2). Pantalla de CONSULTA: recupera viajes de Programación para preparar
 * reportes. No guarda nada ni genera reportes todavía (F3). El acceso real lo decide el servidor (puerto de autorización).
 */
export default async function ReportesSemanalesPage({ params }: Props) {
  const { slug } = await params;
  return <ViajesRepSemClient key={slug} slug={slug} />;
}
