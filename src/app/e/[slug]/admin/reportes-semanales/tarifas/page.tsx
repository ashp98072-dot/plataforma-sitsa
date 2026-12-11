import TarifasClient from "./tarifas-client";

type Props = { params: Promise<{ slug: string }> };

/**
 * Administración → Reportes semanales → Tarifas (REP-SEM-06, F4d). Catálogo comercial INTERNO de la empresa transportista (no forma parte del contrato de la API de PriceSmart).
 * Consulta, gestión y adopción tienen permisos distintos y los decide el servidor; la interfaz solo oculta lo que el servidor informa que el usuario no puede hacer.
 */
export default async function TarifasPage({ params }: Props) {
  const { slug } = await params;
  return <TarifasClient key={slug} slug={slug} />;
}
