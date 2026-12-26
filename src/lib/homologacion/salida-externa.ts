/**
 * MIL-ACEL-HOSTINGER-02 — Prohibición de operaciones externas en el perfil de homologación (correo, certificadores, cualquier HTTP/TCP saliente).
 * Actúa en la capa de sockets (`net.Socket.prototype.connect`), por debajo de fetch, http(s), tls y los clientes de base de datos: solo se permite
 * loopback o socket Unix local. Un intento remoto falla con error explícito. Se instala SOLO cuando el perfil queda verificado.
 */
import net from "node:net";

const LOCALES = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "::ffff:127.0.0.1"]);
export class SalidaExternaBloqueada extends Error { constructor(destino: string) { super(`Salida externa bloqueada en homologación: ${destino}`); this.name = "SalidaExternaBloqueada"; } }

/** Destino de los argumentos de `Socket.connect` (options | (port[, host]) | (path)). */
export function destinoDeConexion(argsIn: unknown[]): { host: string | null; local: boolean } {
  // `net.connect` invoca `socket.connect([opciones, cb])` (argumentos ya normalizados en un arreglo): se desenvuelve.
  const args = Array.isArray(argsIn[0]) ? (argsIn[0] as unknown[]) : argsIn;
  const a0 = args[0];
  if (a0 && typeof a0 === "object" && !Array.isArray(a0)) {
    const o = a0 as { path?: string; host?: string };
    if (typeof o.path === "string") return { host: null, local: true };
    const host = (o.host ?? "localhost").toLowerCase(); return { host, local: LOCALES.has(host) };
  }
  if (typeof a0 === "number" || (typeof a0 === "string" && /^\d+$/.test(a0))) { const host = (typeof args[1] === "string" ? args[1] : "localhost").toLowerCase(); return { host, local: LOCALES.has(host) }; }
  if (typeof a0 === "string") return { host: null, local: true };   // ruta de socket Unix
  return { host: String(a0), local: false };                      // forma desconocida: fail-closed
}

let instalado: (() => void) | null = null;
/** Devuelve la función que restaura el comportamiento original (solo para pruebas). */
export function instalarBloqueoSalidaExterna(): () => void {
  if (instalado) return instalado;
  const original = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const d = destinoDeConexion(args);
    if (!d.local) { const e = new SalidaExternaBloqueada(`${d.host}`); process.nextTick(() => this.destroy(e)); return this; }
    return (original as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;
  instalado = () => { net.Socket.prototype.connect = original; instalado = null; };
  return instalado;
}
