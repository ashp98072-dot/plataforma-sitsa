import DetalleClient from "./detalle-client";

type Props = { params: Promise<{ slug: string; id: string }> };

/** Detalle de un borrador (REP-SEM-05, F3): líneas con revalidación, edición, incorporación/retiro e historial. */
export default async function ReporteDetallePage({ params }: Props) {
  const { slug, id } = await params;
  return <DetalleClient slug={slug} id={id} />;
}
