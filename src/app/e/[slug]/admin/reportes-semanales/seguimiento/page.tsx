import SeguimientoClient from "./seguimiento-client";

type Props = { params: Promise<{ slug: string }> };

/** Administración → Reportes semanales → Seguimiento por cliente y excepciones (NOVALVION 2027). Solo lectura; el acceso real lo decide el servidor. */
export default async function SeguimientoPage({ params }: Props) {
  const { slug } = await params;
  return <SeguimientoClient key={slug} slug={slug} />;
}
