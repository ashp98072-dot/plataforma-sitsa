/** Utilidades HTTP comunes de los módulos de laboratorio de contabilidad (MIL-ACEL-09): respuestas sin caché y traducción uniforme de errores de dominio. */
import { NextResponse } from "next/server";
import { AccesoContable, errorAmbito } from "./ambito";

export const NO_STORE = { "Cache-Control": "private, no-store" };
export const json = (d: unknown, status = 200) => NextResponse.json(d, { status, headers: NO_STORE });
export const csv = (texto: string, nombre: string) => new NextResponse(texto, { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${nombre}"` } });
export const idRuta = (v: string | undefined) => { if (!v || !/^[1-9]\d{0,9}$/.test(v)) throw new AccesoContable("Identificador inválido.", 400); return Number(v); };
export async function cuerpo(req: Request): Promise<Record<string, unknown>> {
  const t = await req.text();
  if (t.length > 6 * 1024 * 1024) throw new AccesoContable("Cuerpo demasiado grande.", 413);
  try { const v = t ? JSON.parse(t) : {}; return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { throw new AccesoContable("JSON inválido.", 400); }
}
/** Errores de dominio (con `codigo`), de ámbito/autorización y de esquema; cualquier otro → 500 sin detalles. */
export function manejarError(e: unknown, etiqueta: string): NextResponse {
  if (e instanceof AccesoContable) return NextResponse.json({ error: e.message, codigo: (e as { codigo?: string }).codigo }, { status: e.status, headers: NO_STORE });
  // Un interbloqueo o espera agotada NUNCA es una denegación: se informa como conflicto reintentable.
  if (["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes((e as { code?: string })?.code ?? "")) return NextResponse.json({ error: "Conflicto de concurrencia; reintenta la operación.", codigo: "CONFLICTO" }, { status: 409, headers: NO_STORE });
  const acceso = errorAmbito(e);
  if (acceso) { acceso.headers.set("Cache-Control", NO_STORE["Cache-Control"]); return acceso; }
  console.error(`[${etiqueta}]`, { code: (e as { code?: string })?.code ?? "desconocido" });
  return json({ error: "No se pudo completar la operación." }, 500);
}
