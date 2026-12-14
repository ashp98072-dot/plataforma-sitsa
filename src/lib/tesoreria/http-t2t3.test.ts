import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const m = vi.hoisted(() => ({ guard: vi.fn(), des: vi.fn(), chk: vi.fn(), obt: vi.fn(), pdf: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantTes: m.guard }));
vi.mock("./chequeras", () => ({}));
vi.mock("./cuentas", () => ({}));
vi.mock("./politica", () => ({}));
vi.mock("./desembolsos", () => ({ listarDesembolsos: m.des, crearDesembolso: m.des, solicitarDesembolso: m.des, devolverDesembolso: m.des, autorizarDesembolso: m.des, anularDesembolso: m.des, emitirTransferencia: m.des, obtenerDesembolso: m.obt }));
vi.mock("./cheques", () => ({ listarCheques: m.chk, emitirCheque: m.chk, entregarCheque: m.chk, anularCheque: m.chk, imprimirCheque: m.pdf }));
import * as h from "./http";

const sesion = { session: { id: 7, username: "u", rol: "Contabilidad" }, empresa: { id: 3 } };
const req = (url: string, body?: unknown) => new Request(`http://x/${url}`, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json" } });
beforeEach(() => { for (const f of Object.values(m)) f.mockReset(); });

describe("HTTP Tesorería T2/T3: permisos propios y confianza en el cliente", () => {
  const casos: [string, () => Promise<Response>, string, string][] = [
    ["listar desembolsos", () => h.listarDesembolsosHttp(req("a?entidad=5"), "s"), "tes_desembolsos", "ver"],
    ["crear desembolso", () => h.crearDesembolsoHttp(req("a?entidad=5", {}), "s"), "tes_desembolsos", "editar"],
    ["ver desembolso", () => h.obtenerDesembolsoHttp(req("a?entidad=5"), "s", "9"), "tes_desembolsos", "ver"],
    ["solicitar", () => h.solicitarDesembolsoHttp(req("a?entidad=5", {}), "s", "9"), "tes_desembolsos", "editar"],
    ["anular desembolso", () => h.anularDesembolsoHttp(req("a?entidad=5", {}), "s", "9"), "tes_desembolsos", "editar"],
    ["autorizar", () => h.autorizarDesembolsoHttp(req("a?entidad=5", {}), "s", "9"), "tes_autorizar", "editar"],
    ["devolver", () => h.devolverDesembolsoHttp(req("a?entidad=5", {}), "s", "9"), "tes_autorizar", "editar"],
    ["emitir", () => h.emitirDesembolsoHttp(req("a?entidad=5", {}), "s", "9"), "tes_cheques", "editar"],
    ["listar cheques", () => h.listarChequesHttp(req("a?entidad=5"), "s"), "tes_cheques", "ver"],
    ["imprimir", () => h.imprimirChequeHttp(req("a?entidad=5", {}), "s", "9"), "tes_cheques", "editar"],
    ["entregar", () => h.entregarChequeHttp(req("a?entidad=5", {}), "s", "9"), "tes_cheques", "editar"],
    ["anular cheque", () => h.anularChequeHttp(req("a?entidad=5", {}), "s", "9"), "tes_cheques", "editar"],
  ];
  it.each(casos)("%s exige su fila y acción propias y, sin permiso, no toca servicios", async (_n, llamar, fila, accion) => {
    m.guard.mockResolvedValue({ error: NextResponse.json({ error: "no" }, { status: 403 }) });
    expect((await llamar()).status).toBe(403);
    expect(m.guard).toHaveBeenCalledWith("s", fila, accion, expect.any(String));
    for (const f of [m.des, m.chk, m.obt, m.pdf]) expect(f).not.toHaveBeenCalled();
  });
  it("preparar y autorizar son filas distintas: quien solo prepara no autoriza", async () => {
    m.guard.mockImplementation(async (_s: string, fila: string) => fila === "tes_desembolsos" ? sesion : { error: NextResponse.json({ error: "no" }, { status: 403 }) });
    m.des.mockResolvedValue({ id: 1 });
    expect((await h.solicitarDesembolsoHttp(req("a?entidad=5", { version: 1 }), "s", "1")).status).toBe(200);
    expect((await h.autorizarDesembolsoHttp(req("a?entidad=5", { version: 1 }), "s", "1")).status).toBe(403);
  });
  it("el actor sale de la sesión aunque el cuerpo diga otra cosa", async () => {
    m.guard.mockResolvedValue(sesion); m.des.mockResolvedValue({ id: 1 });
    await h.autorizarDesembolsoHttp(req("a?entidad=5", { version: 2, usuarioId: 1, autorizadoPor: 1, empresaId: 99 }), "s", "4");
    expect(m.des).toHaveBeenCalledWith({ empresaId: 3, entidadId: 5 }, { id: 7 }, 4, expect.objectContaining({ version: 2 }));
  });
  it("emitir despacha por instrumento: cheque → emitirCheque; transferencia → emitirTransferencia", async () => {
    m.guard.mockResolvedValue(sesion);
    m.obt.mockResolvedValue({ instrumento: "CHEQUE" }); m.chk.mockResolvedValue({ id: 1 });
    expect((await h.emitirDesembolsoHttp(req("a?entidad=5", { version: 1, chequeraId: 2 }), "s", "4")).status).toBe(201);
    expect(m.chk).toHaveBeenCalledTimes(1); expect(m.des).not.toHaveBeenCalled();
    m.obt.mockResolvedValue({ instrumento: "TRANSFERENCIA" }); m.des.mockResolvedValue({ id: 1 });
    expect((await h.emitirDesembolsoHttp(req("a?entidad=5", { version: 1, referenciaPago: "T" }), "s", "4")).status).toBe(200);
    expect(m.des).toHaveBeenCalledTimes(1);
  });
  it("imprimir responde un PDF con huella y secuencia en cabeceras, sin caché", async () => {
    m.guard.mockResolvedValue(sesion);
    m.pdf.mockResolvedValue({ pdf: Buffer.from("%PDF-1.3 x"), cheque: { numero: 5001, version: 4 }, secuencia: 2, reimpresion: true, huella: "a".repeat(64) });
    const r = await h.imprimirChequeHttp(req("a?entidad=5", { version: 3, motivo: "m" }), "s", "9");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("x-impresion-secuencia")).toBe("2"); expect(r.headers.get("x-impresion-huella")).toBe("a".repeat(64));
    expect(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
  });
  it("los errores de dominio conservan estado y código", async () => {
    const { ErrorTes } = await import("./errores");
    m.guard.mockResolvedValue(sesion); m.des.mockRejectedValue(new ErrorTes("seg", 403, "SEGREGACION_FUNCIONES"));
    const r = await h.autorizarDesembolsoHttp(req("a?entidad=5", { version: 1 }), "s", "9");
    expect(r.status).toBe(403); expect(await r.json()).toEqual({ error: "seg", codigo: "SEGREGACION_FUNCIONES" });
  });
});
