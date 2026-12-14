import PlantillasClient from "./plantillas-client";

type Props = { params: Promise<{ slug: string }> };

/**
 * Administración → Reportes semanales → Plantillas de exportación (REP-SEM-06, F5). Columnas y formato del Excel por cliente (Quedely, Ultrus, genérico). Solo quien tiene
 * `configurar_plantillas` + `ver_tarifas`; el servidor decide y registra cada cambio con motivo. Las columnas disponibles son una lista cerrada: sin costos operativos, márgenes ni rentabilidad.
 */
export default async function PlantillasPage({ params }: Props) {
  const { slug } = await params;
  return <PlantillasClient key={slug} slug={slug} />;
}
