"use client";
import type { ReactNode } from "react";

/** MIL-ACEL-UAT-01 (P1-5/6): estilo ÚNICO de pestaña activa, legible en tema claro y oscuro (usa --accent del tema; texto blanco sobre #1f6aa5 ≈ 5,6:1). */
export const CLASE_PESTANA = "rounded border border-[var(--border)] px-3 py-1 text-sm hover:bg-[var(--input)] focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 print:hidden";
export const CLASE_PESTANA_ACTIVA = "rounded border border-[var(--accent)] bg-[var(--accent)] px-3 py-1 text-sm font-semibold text-white focus-visible:ring-2 print:hidden";
export const clasePestana = (activa: boolean) => (activa ? CLASE_PESTANA_ACTIVA : CLASE_PESTANA);

export type GrupoPestanas = { titulo: string; tabs: readonly string[] };
/** Agrupa una lista plana de pestañas bajo títulos; lo no listado cae en «Otras» (nada se pierde ni se renombra). */
export function agrupar(tabs: readonly string[], grupos: readonly GrupoPestanas[]): GrupoPestanas[] {
  const presentes = new Set(tabs), usados = new Set<string>();
  const res = grupos.map(g => ({ titulo: g.titulo, tabs: g.tabs.filter(t => presentes.has(t)) })).filter(g => g.tabs.length);
  res.forEach(g => g.tabs.forEach(t => usados.add(t)));
  const resto = tabs.filter(t => !usados.has(t)); if (resto.length) res.push({ titulo: "Otras", tabs: resto });
  return res;
}

/** Pestañas agrupadas con título de grupo; la activa lleva `aria-selected` + `aria-current` y el estilo único. */
export function PestanasAgrupadas({ etiqueta, tabs, grupos, activa, onSelect }: { etiqueta: string; tabs: readonly string[]; grupos?: readonly GrupoPestanas[]; activa: string; onSelect: (t: string) => void }) {
  const gs = grupos ? agrupar(tabs, grupos) : [{ titulo: "", tabs }];
  return <div role="tablist" aria-label={etiqueta} className="flex flex-wrap gap-x-4 gap-y-2 border-b border-[var(--border)] pb-2 print:hidden">
    {gs.map(g => <div key={g.titulo} role="presentation" className="flex flex-wrap items-center gap-2" data-grupo-pestanas={g.titulo || undefined}>
      {g.titulo && <span aria-hidden="true" className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{g.titulo}</span>}
      {g.tabs.map(t => <button key={t} type="button" role="tab" aria-selected={activa === t} aria-current={activa === t ? "true" : undefined} data-activa={activa === t ? "si" : "no"} className={clasePestana(activa === t)} onClick={() => onSelect(t)}>{t}</button>)}
    </div>)}
  </div>;
}

/** Fila de botones de vista (aria-pressed) con títulos de grupo, para pantallas que ya usan botones y no role=tab. */
export function GrupoBotones({ titulo, children }: { titulo: string; children: ReactNode }) {
  return <div role="group" aria-label={titulo} className="flex flex-wrap items-center gap-2"><span aria-hidden="true" className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{titulo}</span>{children}</div>;
}
