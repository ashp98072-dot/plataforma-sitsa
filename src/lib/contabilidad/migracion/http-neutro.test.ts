import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  guard: { empresa: { id: 5 }, session: { id: 9, username: "u9" }, error: null as null | Response },
  req: vi.fn(),
  mn: { esFormatoNeutro: (f: string) => f.startsWith("NEUTRO-"), conciliarNeutro: vi.fn(), importarNeutro: vi.fn(), manifiestoNeutro: vi.fn(), plantillaNeutra: vi.fn(), previsualizarNeutro: vi.fn(), revertirNeutro: vi.fn() },
  im: { csvRechazos: vi.fn(() => "csv-rech"), listarLotes: vi.fn(), rechazosDelLote: vi.fn() },
  pr: { conciliarAuxiliarApertura: vi.fn(), listarPreparados: vi.fn(), promover: vi.fn(), NO_PROMOVIBLES: { DOC_CXP: "x" }, CLASES_PREPARADAS: ["PERIODO"] },
}));
vi.mock("@/lib/tenant", () => ({ requireTenantModulo: (...a: unknown[]) => { m.req(...a); return Promise.resolve(m.guard); } }));
vi.mock("../ambito", async () => { const real = await vi.importActual<typeof import("../ambito")>("../ambito"); return { ...real, ambitoDesdeRequest: () => ({ entidadId: 10, usuarioId: 9, admin: false }) }; });
vi.mock("./motor-neutro", () => m.mn);
vi.mock("./importador", () => m.im);
vi.mock("./promocion", () => m.pr);
import { migracionNeutraHttp } from "./http-neutro";

const AMB = { entidadId: 10, usuarioId: 9, admin: false };
const rq = (metodo: string, qs = "", body?: unknown) => new Request(`http://x/api?${qs}`, { method: metodo, body: body === undefined ? undefined : JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); m.guard.error = null; });

describe("API de migración NEUTRAL (MIL-ACEL-18 A)", () => {
  it("formatos y plantillas: sin caché; el módulo se exige en lectura; formato desconocido rechazado", async () => {
    const r = await migracionNeutraHttp(rq("GET"), "s", ["formatos"]);
    expect(r.status).toBe(200); expect(r.headers.get("Cache-Control")).toBe("private, no-store"); expect((await r.json()).formatos).toHaveLength(10);
    m.mn.plantillaNeutra.mockResolvedValue("a,b\n1,2\n");
    const p = await migracionNeutraHttp(rq("GET", "entidad=10"), "s", ["plantillas", "NEUTRO-CUENTAS-1"]);
    expect(p.status).toBe(200); expect(await p.text()).toBe("a,b\n1,2\n"); expect(m.mn.plantillaNeutra).toHaveBeenCalledWith("NEUTRO-CUENTAS-1", "csv");
    expect((await migracionNeutraHttp(rq("GET", "entidad=10"), "s", ["plantillas", "SINT-CUENTAS-1"])).status).toBe(400);
    expect(m.req).toHaveBeenLastCalledWith("s", "contabilidad", false);
  });
  it("previsualizar: empresa y usuario salen de la sesión, el cuerpo no los inyecta; exige módulo con edición", async () => {
    m.mn.previsualizarNeutro.mockResolvedValue({ loteId: 3 });
    const r = await migracionNeutraHttp(rq("POST", "entidad=10", { formato: "NEUTRO-CLIENTES-1", tipo: "csv", texto: "codigo,nombre\nC1,Uno\n", mapeo: { codigo: "codigo" }, empresaId: 99, usuarioId: 1 }), "s", ["previsualizar"]);
    expect(r.status).toBe(201); expect(m.req).toHaveBeenLastCalledWith("s", "contabilidad", true);
    const [e, u, a, o] = m.mn.previsualizarNeutro.mock.calls[0];
    expect([e, u, a]).toEqual([5, 9, AMB]); expect(o.formato).toBe("NEUTRO-CLIENTES-1"); expect(o.tabla.columnas).toEqual(["codigo", "nombre"]); expect(Object.keys(o).sort()).toEqual(["formato", "mapaTipos", "mapeo", "nombreOrigen", "tabla"]);
    expect((await migracionNeutraHttp(rq("POST", "entidad=10", { formato: "SINT-CUENTAS-1", texto: "a\n1" }), "s", ["previsualizar"])).status).toBe(400);
    expect((await migracionNeutraHttp(rq("POST", "entidad=10", { formato: "NEUTRO-CLIENTES-1", tipo: "xlsx", base64: "" }), "s", ["previsualizar"])).status).toBe(400);
    expect((await migracionNeutraHttp(rq("POST", "entidad=10", { formato: "NEUTRO-CLIENTES-1", mapeo: [1], texto: "a\n1" }), "s", ["previsualizar"])).status).toBe(400);
  });
  it("lotes: detalle, manifiesto, rechazos (JSON/CSV), conciliación, importar y revertir con el usuario de la sesión", async () => {
    m.mn.manifiestoNeutro.mockResolvedValue({ loteId: 4 }); m.mn.conciliarNeutro.mockResolvedValue({}); m.mn.importarNeutro.mockResolvedValue({ loteId: 4 }); m.mn.revertirNeutro.mockResolvedValue({ loteId: 4 }); m.im.rechazosDelLote.mockResolvedValue([]); m.im.listarLotes.mockResolvedValue([{ formato: "NEUTRO-CUENTAS-1" }, { formato: "SINT-CUENTAS-1" }]);
    expect(await (await migracionNeutraHttp(rq("GET", "entidad=10"), "s", ["lotes"])).json()).toEqual({ lotes: [{ formato: "NEUTRO-CUENTAS-1" }] });
    for (const [met, ruta] of [["GET", ["lotes", "4"]], ["GET", ["lotes", "4", "manifiesto"]], ["GET", ["lotes", "4", "rechazos"]], ["GET", ["lotes", "4", "conciliacion"]], ["POST", ["lotes", "4", "importar"]], ["POST", ["lotes", "4", "revertir"]]] as const)
      expect((await migracionNeutraHttp(rq(met, "entidad=10", met === "POST" ? {} : undefined), "s", [...ruta])).status, ruta.join("/")).toBe(200);
    expect(m.mn.importarNeutro).toHaveBeenCalledWith(5, 9, AMB, 4); expect(m.mn.revertirNeutro).toHaveBeenCalledWith(5, 9, AMB, 4);
    expect(await (await migracionNeutraHttp(rq("GET", "entidad=10&formato=csv"), "s", ["lotes", "4", "rechazos"])).text()).toBe("csv-rech");
    expect((await migracionNeutraHttp(rq("GET", "entidad=10&formato=xml"), "s", ["lotes", "4", "rechazos"])).status).toBe(400);
    expect((await migracionNeutraHttp(rq("POST", "entidad=10", {}), "s", ["lotes", "abc", "importar"])).status).toBe(400);
    expect((await migracionNeutraHttp(rq("GET", "empresaId=9"), "s", ["lotes"])).status).toBe(400);
    expect((await migracionNeutraHttp(rq("DELETE", "entidad=10"), "s", ["lotes", "4"])).status).toBe(404);
  });
  it("promoción y conciliación con la apertura: la sesión decide usuario; clase y opciones pasan tal cual al servicio", async () => {
    m.pr.listarPreparados.mockResolvedValue([]); m.pr.promover.mockResolvedValue({ promovidos: 1 }); m.pr.conciliarAuxiliarApertura.mockResolvedValue({ cuadra: true });
    expect((await migracionNeutraHttp(rq("GET", "entidad=10&clase=PERIODO"), "s", ["preparados"])).status).toBe(200); expect(m.pr.listarPreparados).toHaveBeenCalledWith(5, AMB, "PERIODO");
    const r = await migracionNeutraHttp(rq("POST", "entidad=10", { clase: "SALDO_BANCARIO", autorizo: true, bancos: { "1101": { banco: "B", alias: "A" } }, empresaId: 99 }), "s", ["preparados", "promover"]);
    expect(r.status).toBe(200); const [e, usuario, a, clase, o] = m.pr.promover.mock.calls[0];
    expect([e, usuario, a, clase]).toEqual([5, "u9", AMB, "SALDO_BANCARIO"]); expect(o.autorizo).toBe(true); expect(o).not.toHaveProperty("empresaId");
    expect((await migracionNeutraHttp(rq("GET", "entidad=10&corte=2026-12-31"), "s", ["conciliacion-apertura"])).status).toBe(200); expect(m.pr.conciliarAuxiliarApertura).toHaveBeenCalledWith(5, AMB, "2026-12-31");
  });
  it("sin acceso al módulo no se toca ningún servicio; errores internos no filtran detalles", async () => {
    m.guard.error = new Response(JSON.stringify({ error: "no" }), { status: 403 });
    expect((await migracionNeutraHttp(rq("POST", "entidad=10", {}), "s", ["lotes", "4", "importar"])).status).toBe(403);
    expect(m.mn.importarNeutro).not.toHaveBeenCalled();
    m.guard.error = null; m.mn.importarNeutro.mockRejectedValue(Object.assign(new Error("secreto interno"), { code: "ER_X" }));
    const r = await migracionNeutraHttp(rq("POST", "entidad=10", {}), "s", ["lotes", "4", "importar"]);
    expect(r.status).toBe(500); expect(JSON.stringify(await r.json())).not.toContain("secreto");
  });
});
