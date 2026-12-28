"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MENU_CONTABLE, itemActivo, rutaContable } from "@/lib/contabilidad/menu-contable";

/** Barra de Contabilidad por áreas (UAT-01): enlace activo resaltado (aria-current) en tema claro y oscuro. `visibles` = hrefs permitidos, calculados en el servidor. */
export function NavContable({ slug, visibles }: { slug: string; visibles: readonly string[] }) {
  const pathname = usePathname() ?? "";
  const todos = MENU_CONTABLE.flatMap(g => g.items.map(i => i.href));
  const principales = ["", "/cxc", "/cxp", "/reportes", "/tesoreria", "/calendario", "/periodos", "/configuracion", "/entidades"];
  return <nav aria-label="Contabilidad" className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] p-4 text-sm">
    {principales.filter(h => visibles.includes(h)).map(h => { const it = MENU_CONTABLE.flatMap(g => g.items).find(i => i.href === h)!, on = itemActivo(slug, pathname, h, todos);
      return <Link key={h} href={rutaContable(slug, h)} aria-current={on ? "page" : undefined} data-activa={on ? "si" : "no"} className={on ? "rounded bg-[var(--accent)] px-3 py-1 font-semibold text-white" : "rounded px-3 py-1 hover:bg-[var(--nav-hover)]"}>{it.texto}</Link>; })}
    <Link href={rutaContable(slug, "#modulos")} className="rounded border border-[var(--border)] px-3 py-1 hover:bg-[var(--nav-hover)]">Todos los módulos</Link>
  </nav>;
}
