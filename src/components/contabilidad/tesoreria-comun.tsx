"use client";
export type Entidad = { id: number; codigo: string; nombre: string; activa: number };
export async function leer(res: Response) {
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(Error(data?.error ?? "No se pudo completar la operación."), { codigo: data?.codigo });
  return data;
}
export const CLASE_CAMPO = "rounded border border-[var(--border)] bg-[var(--input)] p-2";
export const CLASE_BOTON = "rounded border border-[var(--border)] px-3 py-1 hover:bg-[var(--card)]";
export const CLASE_TABLA = "overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-4";
export function nuevaClave(prefijo: string) { return `${prefijo}-${crypto.randomUUID()}`.slice(0, 64); }
export function Aviso({ error, ok }: { error: string; ok: string }) {
  return <>{error && <p role="alert" className="text-red-500">{error}</p>}{ok && <p role="status">{ok}</p>}</>;
}
