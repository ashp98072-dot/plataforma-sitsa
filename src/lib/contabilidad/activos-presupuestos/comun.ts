/** Utilidades comunes de activos fijos y presupuestos (MIL-ACEL-09 §6, laboratorio). Aritmética exacta en centavos (BigInt); todo escritor exige B1 «gestión» y todo lector B1 «consulta». */
import type { PoolConnection } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";

export class ErrorActivos extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
export const idv = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw new ErrorActivos(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
export const cod = (v: unknown) => { const s = typeof v === "string" ? v.trim().toUpperCase() : ""; if (!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(s)) throw new ErrorActivos("Código inválido (A-Z, 0-9, punto, guion; hasta 30).", "CAMPO_INVALIDO", 400); return s; };
export const txt = (v: unknown, campo: string, max: number, min = 1) => { const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : ""; if (s.length < min || s.length > max) throw new ErrorActivos(`${campo} inválido (${min}–${max} caracteres).`, "CAMPO_INVALIDO", 400); return s; };
export const fechaIso = (v: unknown, campo = "Fecha") => { const s = typeof v === "string" ? v : ""; if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + "T00:00:00Z")) || new Date(s + "T00:00:00Z").toISOString().slice(0, 10) !== s) throw new ErrorActivos(`${campo} inválida (AAAA-MM-DD).`, "FECHA_INVALIDA", 400); return s; };
/** Monto positivo con hasta 2 decimales, como centavos. */
export const centavos = (v: unknown, campo: string, permiteCero = false): bigint => {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
  if (!/^\d{1,14}(\.\d{1,2})?$/.test(s)) throw new ErrorActivos(`${campo} inválido (hasta 2 decimales).`, "MONTO_INVALIDO", 400);
  const [e, f = ""] = s.split("."), c = BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2));
  if (c === BigInt(0) && !permiteCero) throw new ErrorActivos(`${campo} debe ser mayor que cero.`, "MONTO_INVALIDO", 400);
  return c;
};
export const dec = (c: bigint) => { const neg = c < BigInt(0), a = neg ? -c : c; return `${neg ? "-" : ""}${a / BigInt(100)}.${String(a % BigInt(100)).padStart(2, "0")}`; };
export const escritor = <T>(e: number, a: AmbitoContable, fn: (c: PoolConnection) => Promise<T>) => conTx(async c => { await exigirGestionTx(c, e, a, "gestion"); return fn(c); });
export const lector = <T>(e: number, a: AmbitoContable, fn: (c: PoolConnection) => Promise<T>) => conTx(async c => {
  const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" });
  if (!r.permitido) throw new ErrorActivos("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
  return fn(c);
});
export const celdaCsv = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
