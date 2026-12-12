import { proveedorFiscalBloqueado } from "./fiscal-tx";
import { NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { responderConfigurar, responderExportar, responderHistorialExportaciones, responderPlantillasCliente, type DepsExportacion } from "./http-exportacion";

const sesion = { id: 7, rol: "Admin" };
/** Guard con acciones CONCEDIDAS y, por acción, las entidades que cada una autoriza. */
const guardPorAccion = (m: Record<string, number[]>) => (async (_s: string, accion?: string) => accion && accion in m
  ? { session: sesion, empresa: { id: 3 }, entidadIds: m[accion] } : { error: NextResponse.json({ error: "no", codigo: "SIN_PERMISO" }, { status: 403 }) }) as unknown as DepsExportacion["guard"];
const guardCon = (acciones: string[], ents = [5]) => guardPorAccion(Object.fromEntries(acciones.map((a) => [a, ents])));
const mk = (guard: DepsExportacion["guard"]) => {
  const servicio = {
    exportarReporte: vi.fn(async () => ({ ok: true, resultado: { buffer: Buffer.from("PK-xlsx"), nombreArchivo: "RS-2026-000001-PRELIMINAR.xlsx", resumen: { preliminar: true }, exportacion: { codigo: "c-1", huellaArchivo: "h".repeat(64) } } })),
    historialExportaciones: vi.fn(async () => ({ ok: true, entidadId: 5, exportaciones: [] })),
    listarPlantillasCliente: vi.fn(async () => ({ ok: true, plantillas: [] })),
    configurarPlantilla: vi.fn(async () => ({ ok: true, plantilla: { id: 9 } })),
  };
  return { deps: { guard, pool: () => ({}) as never, servicio: servicio as never } satisfies DepsExportacion, servicio };
};
const post = (body: unknown, headers: Record<string, string> = {}) => new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json", host: "app.test", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const CLI = ["ver_reportes", "exportar_reportes", "ver_tarifas"], INT = [...CLI, "ajustar_montos"], CFG = ["configurar_plantillas", "ver_tarifas"];

describe("http-exportacion", () => {
  it("exportar para el CLIENTE exige ver_reportes + exportar_reportes + ver_tarifas: falta cualquiera ⇒ 403 y el servicio no se invoca", async () => {
    for (const falta of CLI) {
      const m = mk(guardCon(INT.filter((x) => x !== falta)));
      expect((await responderExportar("e", "1", post({ audiencia: "CLIENTE" }), m.deps)).status).toBe(403);
      expect(m.servicio.exportarReporte).not.toHaveBeenCalled();
    }
  });
  it("exportar de USO INTERNO exige además ajustar_montos; con solo los permisos de cliente ⇒ 403", async () => {
    const m = mk(guardCon(CLI));
    expect((await responderExportar("e", "1", post({ audiencia: "INTERNO" }), m.deps)).status).toBe(403);
    expect(m.servicio.exportarReporte).not.toHaveBeenCalled();
    expect((await responderExportar("e", "1", post({ audiencia: "CLIENTE" }), m.deps)).status).toBe(200);
  });
  it("entregable: binario xlsx con attachment, sin caché, nosniff, cabeceras de trazabilidad; actor de la SESIÓN (no del cuerpo)", async () => {
    const m = mk(guardCon(INT));
    const r = await responderExportar("e", "1", post({ audiencia: "INTERNO", usuarioId: 999, empresaId: 999, entidadIds: [999] }), m.deps);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="RS-2026-000001-PRELIMINAR.xlsx"');
    expect(r.headers.get("cache-control")).toBe("private, no-store"); expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("x-exportacion-codigo")).toBe("c-1"); expect(r.headers.get("x-exportacion-preliminar")).toBe("1"); expect(r.headers.get("content-length")).toBe(String(Buffer.from("PK-xlsx").length));
    expect(Buffer.from(await r.arrayBuffer()).toString()).toBe("PK-xlsx");
    const [, actor, id, ent] = (m.servicio.exportarReporte as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as unknown as [unknown, unknown, number, unknown];
    expect(actor).toEqual({ usuarioId: 7, empresaId: 3, entidadIds: [5], fiscal: proveedorFiscalBloqueado }); expect(id).toBe(1); expect(ent).toEqual({ audiencia: "INTERNO" });
  });
  it("permisos sobre entidades DISTINTAS o sin coincidencia ⇒ 403 sin invocar; parcial ⇒ el servicio recibe solo la intersección", async () => {
    let m = mk(guardPorAccion({ ver_reportes: [5], exportar_reportes: [6], ver_tarifas: [5] }));
    const r = await responderExportar("e", "1", post({ audiencia: "CLIENTE" }), m.deps);
    expect(r.status).toBe(403); expect((await r.json()).codigo).toBe("SIN_AUTORIZACION_ENTIDAD"); expect(m.servicio.exportarReporte).not.toHaveBeenCalled();
    m = mk(guardPorAccion({ ver_reportes: [5, 6], exportar_reportes: [6, 7], ver_tarifas: [6, 5] }));
    expect((await responderExportar("e", "1", post({ audiencia: "CLIENTE" }), m.deps)).status).toBe(200);
    expect((m.servicio.exportarReporte as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1]).toEqual({ usuarioId: 7, empresaId: 3, entidadIds: [6], fiscal: proveedorFiscalBloqueado });
  });
  it("origen ajeno ⇒ 403; cuerpo inválido/enorme o audiencia inválida ⇒ 400; id inválido ⇒ 404; el servicio no se invoca", async () => {
    const m = mk(guardCon(INT));
    expect((await responderExportar("e", "1", post({ audiencia: "CLIENTE" }, { origin: "https://evil.test" }), m.deps)).status).toBe(403);
    for (const b of ["{no json", "[1]", JSON.stringify({ audiencia: "X" }), JSON.stringify({}), JSON.stringify({ audiencia: "CLIENTE", x: "a".repeat(70_000) })]) expect((await responderExportar("e", "1", post(b), m.deps)).status).toBe(400);
    for (const id of ["0", "-1", "abc", "1.5", "99999999999"]) expect((await responderExportar("e", id, post({ audiencia: "CLIENTE" }), m.deps)).status).toBe(404);
    expect(m.servicio.exportarReporte).not.toHaveBeenCalled();
  });
  it("errores del servicio se traducen con su estado (409 versión, 503 no disponible, 404) y un fallo inesperado ⇒ 500 genérico sin detalles internos", async () => {
    const m = mk(guardCon(INT));
    for (const [codigo, status] of [["CONFLICTO_VERSION", 409], ["EXPORTACION_NO_DISPONIBLE", 503], ["NO_ENCONTRADO", 404], ["ESTADO_NO_EXPORTABLE", 409]] as const) {
      m.servicio.exportarReporte.mockResolvedValueOnce({ ok: false, codigo, status, mensaje: "m" } as never);
      const r = await responderExportar("e", "1", post({ audiencia: "CLIENTE" }), m.deps); expect(r.status).toBe(status); expect((await r.json()).codigo).toBe(codigo);
    }
    m.servicio.exportarReporte.mockRejectedValueOnce(new Error("SELECT secreto FROM tabla"));
    const r = await responderExportar("e", "1", post({ audiencia: "CLIENTE" }), m.deps); expect(r.status).toBe(500); expect(JSON.stringify(await r.json())).not.toMatch(/SELECT|secreto/);
  });
  it("historial: exige los permisos de cliente; los indicadores de exportar se calculan sobre la ENTIDAD del reporte (interno solo si ajustar_montos también cubre esa entidad)", async () => {
    let m = mk(guardCon(CLI.slice(1)));
    expect((await responderHistorialExportaciones("e", "1", m.deps)).status).toBe(403); expect(m.servicio.historialExportaciones).not.toHaveBeenCalled();
    m = mk(guardPorAccion({ ver_reportes: [5, 8], exportar_reportes: [5, 8], ver_tarifas: [5, 8], ajustar_montos: [8] }));
    m.servicio.historialExportaciones.mockResolvedValue({ ok: true, entidadId: 5, exportaciones: [] } as never);
    const g = guardPorAccion({ ver_reportes: [5, 8], exportar_reportes: [5, 8], ver_tarifas: [5, 8], ajustar_montos: [8] });
    const r = await responderHistorialExportaciones("e", "1", { ...m.deps, guard: (async (s: string, a?: string, ent?: number) => (ent !== undefined && a === "ajustar_montos" && ent === 5 ? { error: NextResponse.json({}, { status: 403 }) } : (g as never as (s: string, a?: string, e?: number) => unknown)(s, a, ent))) as never });
    expect((await r.json()).permisos).toEqual({ cliente: true, interno: false });
  });
  it("configuración: exige configurar_plantillas + ver_tarifas; cuerpo → servicio con la huella esperada; sin permisos ⇒ 403", async () => {
    for (const falta of CFG) {
      const m = mk(guardCon(CFG.filter((x) => x !== falta)));
      expect((await responderConfigurar("e", "1", new Request("http://x", { method: "PUT", headers: { "content-type": "application/json", host: "app.test" }, body: JSON.stringify({ formato: "QUEDELY", motivo: "mmmmm", huella: "a".repeat(64) }) }), m.deps)).status).toBe(403);
      expect((await responderPlantillasCliente("e", "1", m.deps)).status).toBe(403);
      expect(m.servicio.configurarPlantilla).not.toHaveBeenCalled(); expect(m.servicio.listarPlantillasCliente).not.toHaveBeenCalled();
    }
    const m = mk(guardCon(CFG));
    const put = (b: unknown, h: Record<string, string> = {}) => new Request("http://x", { method: "PUT", headers: { "content-type": "application/json", host: "app.test", ...h }, body: typeof b === "string" ? b : JSON.stringify(b) });
    expect((await responderConfigurar("e", "1", put({ formato: "QUEDELY", motivo: "mmmmm", huella: "a".repeat(64), empresaId: 999 }), m.deps)).status).toBe(200);
    expect((m.servicio.configurarPlantilla as unknown as { mock: { calls: unknown[][] } }).mock.calls[0].slice(1)).toEqual([{ usuarioId: 7, empresaId: 3, entidadIds: [5], fiscal: proveedorFiscalBloqueado }, 1, { formato: "QUEDELY", config: undefined, motivo: "mmmmm", huellaEsperada: "a".repeat(64) }]);
    expect((await responderConfigurar("e", "1", put({}, { origin: "https://evil.test" }), m.deps)).status).toBe(403);
    expect((await responderConfigurar("e", "1", put("{x"), m.deps)).status).toBe(400);
    expect((await responderConfigurar("e", "abc", put({}), m.deps)).status).toBe(404);
  });
  it("plantillas por cliente: devuelve el catálogo de columnas SIN claves de costos/márgenes; cliente inválido ⇒ 404", async () => {
    const m = mk(guardCon(CFG));
    const r = await responderPlantillasCliente("e", "4", m.deps); const j = await r.json();
    expect(r.status).toBe(200); expect(j.formatos).toEqual(["GENERICO", "QUEDELY", "ULTRUS"]);
    expect(j.columnas.map((c: { clave: string }) => c.clave).join(",")).not.toMatch(/costo|margen|rentab|utilidad/i); expect(j.columnas.some((c: { clave: string; soloInterna: boolean }) => c.clave === "monto_calculado" && c.soloInterna)).toBe(true);
    expect((await responderPlantillasCliente("e", null, m.deps)).status).toBe(404); expect((await responderPlantillasCliente("e", "x", m.deps)).status).toBe(404);
  });
});
