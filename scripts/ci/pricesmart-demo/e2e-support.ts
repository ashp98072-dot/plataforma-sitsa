// Soporte compartido de las pruebas E2E de API-13 (cliente de laboratorio con firma HMAC, sesión de Operaciones y acceso directo a la base desechable). Solo se usa desde demo.mjs.
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { createSessionToken, SESSION_COOKIE } from "@/lib/session";
import { requestBindingDigest } from "../../../src/lib/integrations/pricesmart/m2m-security";
import type { Operation } from "../../../src/lib/integrations/pricesmart/security-contracts";

type State = { app: { port: number }; demo: { labKey: string; empresas: Record<"a" | "b", { empresaId: number; clienteId: number; slug: string }>; staff: { id: number; username: string } } };
const runDir = String(process.env.PS_DEMO_RUNDIR);
// `PS_DEMO_STATE_FILE` permite a las pruebas del arranque real (otra base y otra app) usar su PROPIO estado sin tocar el del laboratorio.
export const state = JSON.parse(readFileSync(path.join(runDir, process.env.PS_DEMO_STATE_FILE ?? "state.json"), "utf8")) as State;
export const BASE = `http://127.0.0.1:${state.app.port}`;
export const API = `${BASE}/api/integrations/pricesmart/v1/orders`;
export const { labKey, empresas, staff } = state.demo;
export const INTEGRATION = "pricesmart-lab"; export const CLUB = "QA-CLUB";
export type Key = "a" | "b" | "c" | "d" | "rev" | "ghost";
export type Row = Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any
export const scopeOfKey = (k: Key) => ({ tenantId: k === "b" ? empresas.b.empresaId : empresas.a.empresaId, clientId: k === "c" ? 2 : k === "d" ? 3 : 1 });
export const scopeFull = (k: Key) => ({ environment: "sandbox" as const, ...scopeOfKey(k), integrationId: INTEGRATION });

export async function connect() {
  const db = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.PS_DEMO_OWNER_USER ?? process.env.DB_USER, password: process.env.PS_DEMO_OWNER_PASSWORD ?? process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const cookie = `${SESSION_COOKIE}=${await createSessionToken({ id: staff.id, username: staff.username, rol: "Admin", nombre: "Operaciones Ficticio", accesoTodas: true })}`;
  const rows = async (sql: string, p: unknown[] = []) => (await db.query(sql, p))[0] as Row[];
  const count = async (sql: string, p: unknown[] = []) => Number((await rows(sql, p))[0].n);
  return { db, cookie, rows, count };
}

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
export type Over = { proofId?: string; tamper?: boolean; issuedAtMs?: number; expiresAtMs?: number; environment?: string };
export function evidence(key: Key, op: Operation, externalId: string, body: Uint8Array, over: Over = {}) {
  const now = Date.now();
  const target = { environment: (over.environment ?? "sandbox") as "sandbox", ...scopeOfKey(key), integrationId: INTEGRATION, originClubReference: CLUB, externalOrderId: externalId };
  const proof = { id: over.proofId ?? `p${randomBytes(8).toString("hex")}`, issuedAtMs: over.issuedAtMs ?? now, expiresAtMs: over.expiresAtMs ?? now + 60000, bindingDigest: requestBindingDigest(op, target, body) };
  const payload = Buffer.from(JSON.stringify({ k: key, proof })).toString("base64url");
  const sig = over.tamper ? "00".repeat(32) : createHmac("sha256", labKey).update(`api12-lab:${payload}`).digest("hex");
  return `${payload}.${sig}`;
}
/** `headers`: solo las cabeceras ESTABLES del contrato (las demás varían por entorno: fecha, longitud, etc.). */
export type Sent = { status: number; json: Row; headers: Record<string, string> };
export const STABLE_HEADERS = ["content-type", "cache-control", "pragma", "x-content-type-options", "content-disposition"] as const;
export const stableHeaders = (h: Headers): Record<string, string> => { const o: Record<string, string> = {}; for (const k of STABLE_HEADERS) { const v = h.get(k); if (v !== null) o[k] = v; } if (h.get("x-correlation-id") !== null) o["x-correlation-id"] = "<present>"; return o; };
export async function call(method: "GET" | "POST", url: string, op: Operation, key: Key | null, externalId: string, body?: unknown, over: Over = {}): Promise<Sent> {
  const bytes = body === undefined ? new Uint8Array(0) : enc(body);
  const headers: Record<string, string> = { accept: "application/json" }; if (method === "POST") headers["content-type"] = "application/json";
  // `next dev` compila cada ruta en su primer uso y, bajo carga, puede devolver una página HTML de error en vez de JSON (no es una respuesta de la API). Solo en ese caso se reintenta UNA vez con evidencia nueva.
  for (let attempt = 1; ; attempt++) {
    if (key) headers["x-lab-evidence"] = evidence(key, op, externalId, bytes, attempt === 1 ? over : { ...over, proofId: undefined });
    const res = await fetch(url, { method, headers, body: method === "POST" ? Buffer.from(bytes) : undefined });
    const text = await res.text();
    try { return { status: res.status, json: JSON.parse(text) as Row, headers: stableHeaders(res.headers) }; }
    catch { if (attempt >= 2 || !text.trimStart().startsWith("<")) throw new Error(`Respuesta no JSON (${res.status})`); await new Promise((r) => setTimeout(r, 1500)); }
  }
}
export const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };
export const uid = () => `PS${randomBytes(5).toString("hex")}`;
export const labOrder = (id: string, over: Record<string, unknown> = {}) => ({ schemaVersion: "lab-demo-1", externalOrderId: id, originClubReference: CLUB, recipient: { name: "Club Ficticio Zona 10" }, address: "Avenida Ficticia 12-34, Zona 10, Ciudad de Guatemala", deliveryDate: day(3), ...over });
/** API-15: cuerpo con los nombres EXACTOS del contrato recibido de PriceSmart (ejemplo de Leticia Mesén), datos FICTICIOS, ventana de entrega en el futuro (el TMS rechaza fechas pasadas). `typeDelivery` va como valor individual. */
export const receivedOrder = (id: string, over: Record<string, unknown> = {}) => ({ clubId: CLUB, contactInfo: { address: "Avenida Ficticia 56-78, Zona 4, Ciudad de Guatemala", name: "Destinatario Ficticio Recibido", phone_number: "55501234" },
  latitude: 14.6349, longitude: -90.5069, orderId: id, typeDelivery: "SAME_DAY", deliveryWindowTime: `${day(3)}T13:00:00Z`, endWindowTime: `${day(3)}T14:00:00Z`, ...over });
export const post = (key: Key | null, id: string, body: unknown = labOrder(id), over?: Over) => call("POST", API, "orders:create", key, id, body, over);
export const get = (key: Key | null, id: string) => call("GET", `${API}/${id}`, "orders:read", key, id);
export const cancel = (key: Key | null, id: string, reason = "ORIGIN_REQUEST") => call("POST", `${API}/${id}/cancellation-requests`, "orders:cancel", key, id, { reason });
