import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const m = vi.hoisted(() => ({ guard: vi.fn(), ch: vi.fn(), cu: vi.fn(), pol: vi.fn(), ev: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantTes: m.guard }));
vi.mock("./chequeras", () => ({ listarChequeras: m.ch, crearChequera: m.ch, cambiarEstadoChequera: m.ch, consumirNumero: m.ch, inutilizarNumero: m.ch, anularNumero: m.ch, listarNumeros: m.ch, listarEventos: m.ev }));
vi.mock("./cuentas", () => ({ listarCuentasBancarias: m.cu, crearCuentaBancaria: m.cu, actualizarCuentaBancaria: m.cu }));
vi.mock("./politica", () => ({ obtenerPolitica: m.pol, guardarPolitica: m.pol }));
import * as h from "./http";

const sesion = { session: { id: 7, username: "u", rol: "Contabilidad" }, empresa: { id: 3 } };
const req = (url: string, body?: unknown) => new Request(`http://x/${url}`, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json" } });
beforeEach(() => { m.guard.mockReset(); m.ch.mockReset(); m.cu.mockReset(); m.pol.mockReset(); m.ev.mockReset(); });

describe("HTTP Tesorería T1: permisos, entidad y confianza en el cliente", () => {
  const casos: [string, () => Promise<Response>, string, string][] = [
    ["listar cuentas", () => h.listarCuentasHttp(req("a?entidad=5"), "s"), "tes_bancos", "ver"],
    ["crear cuenta", () => h.crearCuentaHttp(req("a?entidad=5", {}), "s"), "tes_bancos", "editar"],
    ["editar cuenta", () => h.actualizarCuentaHttp(req("a?entidad=5", {}), "s", "9"), "tes_bancos", "editar"],
    ["listar chequeras", () => h.listarChequerasHttp(req("a?entidad=5"), "s"), "tes_chequeras", "ver"],
    ["crear chequera", () => h.crearChequeraHttp(req("a?entidad=5", {}), "s"), "tes_chequeras", "editar"],
    ["estado chequera", () => h.estadoChequeraHttp(req("a?entidad=5", {}), "s", "9"), "tes_chequeras", "editar"],
    ["listar números", () => h.listarNumerosHttp(req("a?entidad=5"), "s", "9"), "tes_chequeras", "ver"],
    ["numerar", () => h.numerarHttp(req("a?entidad=5", { accion: "CONSUMIR" }), "s", "9"), "tes_numeros", "editar"],
    ["anular número", () => h.anularNumeroHttp(req("a?entidad=5", {}), "s", "9"), "tes_numeros", "editar"],
    ["ver política", () => h.obtenerPoliticaHttp(req("a?entidad=5"), "s"), "tes_politica", "ver"],
    ["guardar política", () => h.guardarPoliticaHttp(req("a?entidad=5", {}), "s"), "tes_politica", "editar"],
    ["eventos", () => h.listarEventosHttp(req("a?entidad=5"), "s"), "tes_bitacora", "ver"],
  ];
  it.each(casos)("%s exige su fila y acción propias y, sin permiso, no toca servicios", async (_n, llamar, fila, accion) => {
    m.guard.mockResolvedValue({ error: NextResponse.json({ error: "no" }, { status: 403 }) });
    const r = await llamar();
    expect(r.status).toBe(403);
    expect(m.guard).toHaveBeenCalledWith("s", fila, accion, expect.any(String));
    for (const f of [m.ch, m.cu, m.pol, m.ev]) expect(f).not.toHaveBeenCalled();
  });
  it("la identidad y la empresa vienen de la sesión, nunca del cuerpo", async () => {
    m.guard.mockResolvedValue(sesion); m.cu.mockResolvedValue({ id: 1 });
    await h.crearCuentaHttp(req("a?entidad=5", { empresaId: 99, usuarioId: 88, banco: "B" }), "s");
    expect(m.cu).toHaveBeenCalledWith({ empresaId: 3, entidadId: 5 }, { id: 7 }, expect.objectContaining({ banco: "B" }));
  });
  it.each(["a", "a?entidad=0", "a?entidad=abc", "a?entidad=1&entidad=2"])("entidad inválida (%s) → 400 sin servicio", async url => {
    m.guard.mockResolvedValue(sesion);
    expect((await h.listarCuentasHttp(req(url), "s")).status).toBe(400);
    expect(m.cu).not.toHaveBeenCalled();
  });
  it("los errores internos no filtran detalles y los de dominio conservan estado y código", async () => {
    m.guard.mockResolvedValue(sesion);
    const { ErrorTes } = await import("./errores");
    m.ch.mockRejectedValue(new ErrorTes("Rango", 409, "RANGO_TRASLAPADO"));
    const r1 = await h.crearChequeraHttp(req("a?entidad=5", {}), "s");
    expect(r1.status).toBe(409); expect((await r1.json()).codigo).toBe("RANGO_TRASLAPADO");
    m.ch.mockRejectedValue(Object.assign(new Error("SELECT secreto FROM tabla"), { code: "ER_PARSE_ERROR" }));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r2 = await h.crearChequeraHttp(req("a?entidad=5", {}), "s");
    expect(r2.status).toBe(500); expect(JSON.stringify(await r2.json())).not.toContain("secreto");
    m.ch.mockRejectedValue(Object.assign(new Error("x"), { code: "ER_NO_SUCH_TABLE" }));
    expect((await h.crearChequeraHttp(req("a?entidad=5", {}), "s")).status).toBe(503);
    spy.mockRestore();
  });
  it("acción de numeración desconocida → 400", async () => {
    m.guard.mockResolvedValue(sesion);
    expect((await h.numerarHttp(req("a?entidad=5", { accion: "BORRAR" }), "s", "9")).status).toBe(400);
  });
});
