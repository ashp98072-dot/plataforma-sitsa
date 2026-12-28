"use client";
import { MENU_CONTABLE, rutaContable } from "@/lib/contabilidad/menu-contable";

/** Índice de módulos de la portada de Contabilidad (UAT-01): agrupado por área, plegable; los enlaces salen de la misma fuente que la barra superior. */
export function IndiceModulos({ slug }: { slug: string }) {
  return <section id="modulos" aria-label="Módulos de Contabilidad" className="space-y-2">
    <h2 className="text-lg font-semibold">Módulos</h2>
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {MENU_CONTABLE.map(g => <details key={g.id} open data-grupo-menu={g.id} className="rounded border border-[var(--border)] bg-[var(--card)] p-3">
        <summary className="cursor-pointer font-semibold">{g.titulo}</summary>
        <ul className="mt-2 space-y-1 text-sm">{g.items.map(i => <li key={i.href || "inicio"}><a className="underline" href={rutaContable(slug, i.href)}>{i.texto}{i.lab ? " (laboratorio)" : ""}</a></li>)}</ul>
      </details>)}
    </div>
  </section>;
}
