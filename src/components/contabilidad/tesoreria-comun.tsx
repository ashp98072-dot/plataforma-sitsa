"use client";
export type Entidad = { id: number; codigo: string; nombre: string; activa: number };
export async function leer(res: Response) {
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(Error(data?.error ?? "No se pudo completar la operación."), { codigo: data?.codigo, status: res.status });
  return data;
}
export const CLASE_CAMPO = "rounded border border-[var(--border)] bg-[var(--input)] p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring,currentColor)]";
export const CLASE_BOTON = "rounded border border-[var(--border)] px-3 py-1 hover:bg-[var(--card)] focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 print:hidden";
export const CLASE_TABLA = "overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 print:border-0 print:p-0";
/** Celdas de cabecera y de importes: cabecera en negrita; importes alineados a la derecha con cifras tabulares. */
export const CLASE_TH = "p-2 font-medium";
export const CLASE_NUM = "p-2 text-right tabular-nums";
/** Importe decimal en texto con separador de miles (sin pasar por números flotantes). Lo que no es un decimal se muestra tal cual. */
export function fmtMonto(v: string | null | undefined): string {
  if (v == null) return "—";
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(String(v).trim());
  return m ? `${m[1]}${m[2].replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${m[3] ?? ""}` : String(v);
}
export function nuevaClave(prefijo: string) { return `${prefijo}-${crypto.randomUUID()}`.slice(0, 64); }
export function Aviso({ error, ok }: { error: string; ok: string }) {
  return <>{error && <p role="alert" className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-500 print:hidden">{error}</p>}{ok && <p role="status" className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 print:hidden">{ok}</p>}</>;
}
