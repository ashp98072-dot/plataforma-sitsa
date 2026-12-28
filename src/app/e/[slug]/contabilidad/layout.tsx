import type { ReactNode } from "react";
import { NavContable } from "@/components/contabilidad/nav-contable";
import { MENU_CONTABLE, itemVisible } from "@/lib/contabilidad/menu-contable";
import { getSession } from "@/lib/session";
import { permisosEfectivos } from "@/lib/permisos";
import { tienePermiso } from "@/lib/permisos-shared";

export default async function ContabilidadLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await getSession();
  const admin = session?.rol === "Admin";
  const permisos = !session || admin ? [] : await permisosEfectivos(session.id, session.rol);
  const puede = (fila: string) => tienePermiso(permisos, fila, "ver");
  const visibles = MENU_CONTABLE.flatMap(g => g.items).filter(i => itemVisible(i, puede, admin)).map(i => i.href);
  return <>
    <NavContable slug={slug} visibles={visibles} />
    {children}
  </>;
}
