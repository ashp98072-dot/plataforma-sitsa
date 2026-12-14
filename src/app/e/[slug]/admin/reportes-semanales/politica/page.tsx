import PoliticaClient from "./politica-client";

type Props = { params: Promise<{ slug: string }> };

/**
 * Administración → Reportes semanales → Política de aprobación (REP-SEM-08, F6). Segregación de funciones configurable: quien prepara o modifica un reporte no lo aprueba, y los ajustes y cortesías
 * exigen autorización independiente. La PROPUESTA rige por defecto y queda PENDIENTE DE RATIFICACIÓN ADMINISTRATIVA antes de producción. Cambiarla exige `configurar_politica`; el servidor decide.
 */
export default async function PoliticaPage({ params }: Props) {
  const { slug } = await params;
  return <PoliticaClient key={slug} slug={slug} />;
}
