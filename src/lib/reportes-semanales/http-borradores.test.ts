import { NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { origenPermitido, responderCrear, responderDetalle, responderLista, responderModificar, type DepsBorradores } from "./http-borradores";

const sesion = { id: 7, rol: "Admin" };
const guardOk = (entidadIds = [5]) => (async () => ({ session: sesion, empresa: { id: 3 }, entidadIds })) as unknown as DepsBorradores["guard"];
const guardNo = (async () => ({ error: NextResponse.json({ error: "no", codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403 }) })) as unknown as DepsBorradores["guard"];
const mk = (guard: DepsBorradores["guard"], s: Partial<DepsBorradores["servicio"]> = {}) => {
  const servicio = {
    crearBorrador: vi.fn(async () => ({ ok: true, reporte: { reporteId: 1, numero: "RS-2026-000001", version: 1, lineas: 1, noCerrados: 0, repetido: false } })),
    incorporarViajes: vi.fn(), retirarLineas: vi.fn(), editarPeriodo: vi.fn(), contextoCliente: vi.fn(), listarReportes: vi.fn(async () => ({ ok: true, reportes: [], total: 0, page: 1, pageSize: 25, totalPaginas: 0 })),
    obtenerReporte: vi.fn(async () => ({ ok: false, codigo: "NO_ENCONTRADO", status: 404, mensaje: "Reporte no encontrado." })), historialReporte: vi.fn(), ...s,
  };
  return { deps: { guard, pool: () => ({ getConnection: vi.fn() }) as never, servicio: servicio as never } satisfies DepsBorradores, servicio };
};
const post = (body: unknown, headers: Record<string, string> = {}) => new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", host: "app.test", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

describe("http-borradores", () => {
  it("origen: rechaza cross-site y orígenes distintos; permite mismo origen y peticiones sin Origin", () => {
    expect(origenPermitido(post({}, { "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(origenPermitido(post({}, { origin: "https://otro.test" }))).toBe(false);
    expect(origenPermitido(post({}, { origin: "https://app.test" }))).toBe(true);
    expect(origenPermitido(post({}))).toBe(true);
    expect(origenPermitido(post({}, { origin: "no es url" }))).toBe(false);
  });
  it("crear: el actor sale de la SESIÓN, nunca del cuerpo; devuelve 201", async () => {
    const { deps, servicio } = mk(guardOk([5]));
    const r = await responderCrear("e", post({ clienteId: 1, entidadId: 5, planIds: [1], usuarioId: 999, empresaId: 999, entidadIds: [999], clave: "abcdefgh" }), deps);
    expect(r.status).toBe(201);
    const [, actor] = (servicio.crearBorrador as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as unknown as [unknown, { usuarioId: number; empresaId: number; entidadIds: number[] }];
    expect(actor).toEqual({ usuarioId: 7, empresaId: 3, entidadIds: [5] });
  });
  it("crear: sin autorización fiscal → 403 y el servicio no se invoca; origen ajeno → 403; cuerpo inválido → 400", async () => {
    const no = mk(guardNo);
    expect((await responderCrear("e", post({}), no.deps)).status).toBe(403);
    expect(no.servicio.crearBorrador).not.toHaveBeenCalled();
    const ok = mk(guardOk());
    expect((await responderCrear("e", post({}, { origin: "https://evil.test" }), ok.deps)).status).toBe(403);
    expect((await responderCrear("e", post("{no json"), ok.deps)).status).toBe(400);
    expect((await responderCrear("e", post("[1,2]"), ok.deps)).status).toBe(400);
    expect((await responderCrear("e", post("x".repeat(70_000)), ok.deps)).status).toBe(400);
    expect(ok.servicio.crearBorrador).not.toHaveBeenCalled();
  });
  it("traduce los fallos del servicio con su código, rechazos y versión actual", async () => {
    const { deps } = mk(guardOk(), { incorporarViajes: vi.fn(async () => ({ ok: false, codigo: "CONFLICTO_VERSION", status: 409, mensaje: "cambió", versionActual: 4 })) as never });
    const r = await responderModificar("incorporar", "e", "10", post({}), deps);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ codigo: "CONFLICTO_VERSION", versionActual: 4 });
  });
  it("ids de ruta no válidos → 404 sin llamar al servicio; un 404 del servicio no revela más", async () => {
    const { deps, servicio } = mk(guardOk());
    for (const x of ["0", "-1", "abc", "1.5", "99999999999", "1 OR 1=1"]) expect((await responderDetalle("e", x, deps)).status).toBe(404);
    expect((await responderModificar("retirar", "e", "abc", post({}), deps)).status).toBe(404);
    expect(servicio.obtenerReporte).not.toHaveBeenCalled();
    const r = await responderDetalle("e", "5", deps);
    expect(r.status).toBe(404);
  });
  it("lista: valida parámetros y exige autorización de lectura", async () => {
    const { deps, servicio } = mk(guardOk());
    expect((await responderLista("e", new URL("http://x/?page=abc"), deps)).status).toBe(400);
    expect((await responderLista("e", new URL("http://x/?clienteId=-3"), deps)).status).toBe(400);
    expect((await responderLista("e", new URL("http://x/?clienteId=2&page=2"), deps)).status).toBe(200);
    expect(servicio.listarReportes).toHaveBeenCalledTimes(1);
    expect((await responderLista("e", new URL("http://x/"), mk(guardNo).deps)).status).toBe(403);
  });
  it("respuestas sin caché", async () => {
    const { deps } = mk(guardOk());
    expect((await responderLista("e", new URL("http://x/"), deps)).headers.get("cache-control")).toBe("private, no-store");
  });
});
