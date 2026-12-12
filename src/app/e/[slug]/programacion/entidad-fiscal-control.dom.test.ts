// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EntidadFiscalControl } from "./entidad-fiscal-control";

let host: HTMLDivElement, root: Root;
const respuesta = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } }));
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe("atribución fiscal en Programación", () => {
  it("mantiene pendiente el viaje nuevo y muestra solo el catálogo autorizado", async () => {
    vi.stubGlobal("fetch", vi.fn(() => respuesta({ entidades: [{ id: 5, nombre: "Entidad A" }] })));
    await act(async () => root.render(createElement(EntidadFiscalControl, { slug: "qa", clienteId: 11 })));
    await vi.waitFor(() => expect(host.textContent).toContain("Entidad A"));
    expect(host.textContent).toContain("Pendiente de asignación fiscal");
    expect(host.querySelector("select")?.disabled).toBe(true);
    expect(host.textContent).toContain("El viaje se creará pendiente");
  });
  it("oculta los controles si el usuario no está autorizado", async () => {
    vi.stubGlobal("fetch", vi.fn(() => respuesta({ error: "prohibido" }, 403)));
    await act(async () => root.render(createElement(EntidadFiscalControl, { slug: "qa", clienteId: 11, planId: 4 })));
    await act(async () => { await Promise.resolve(); });
    expect(host.querySelector("fieldset")).toBeNull();
  });
  it("muestra entidad actual e historial sin habilitar escritura", async () => {
    const fetch = vi.fn((url: string) => url.includes("entidades-fiscales") ? respuesta({ entidades: [{ id: 5, nombre: "Entidad A" }] }) : respuesta({ entidadId: 5, historial: [{ entidad_anterior_id: null, entidad_nueva_id: 5, motivo: "Alta sintética", usuario_id: 3, creado_en: "2026-12-12" }] }));
    vi.stubGlobal("fetch", fetch);
    await act(async () => root.render(createElement(EntidadFiscalControl, { slug: "qa", clienteId: 11, planId: 4 })));
    await vi.waitFor(() => expect(host.textContent).toContain("Entidad asignada: Entidad A"));
    const boton = [...host.querySelectorAll("button")].find(b => b.textContent === "Consultar historial")!;
    await act(async () => boton.click());
    expect(host.textContent).toContain("Alta sintética");
  });
  it("explica el bloqueo de escritura y conserva el viaje pendiente", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") return respuesta({ codigo: "INTEGRACION_PENDIENTE" }, 503);
      return url.includes("entidades-fiscales") ? respuesta({ entidades: [{ id: 5, nombre: "Entidad A" }] }) : respuesta({ entidadId: null, historial: [] });
    }));
    await act(async () => root.render(createElement(EntidadFiscalControl, { slug: "qa", clienteId: 11, planId: 4 })));
    await vi.waitFor(() => expect(host.textContent).toContain("Entidad A"));
    const select = host.querySelector("select")!, input = host.querySelector("input")!;
    await act(async () => { select.value = "5"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; setter.call(input, "Clasificación"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === "Asignar entidad")!.click());
    expect(host.textContent).toContain("La asignación fiscal no está disponible");
    expect(host.textContent).toContain("Pendiente de asignación fiscal");
  });
  it.each([403, 503])("descarta datos fiscales si falla una consulta posterior (%s)", async status => {
    let lecturas = 0;
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url.includes("entidades-fiscales")) return respuesta({ entidades: [{ id: 5, nombre: "Entidad A" }] });
      return ++lecturas === 1 ? respuesta({ entidadId: 5, historial: [{ entidad_anterior_id: null, entidad_nueva_id: 5, motivo: "Dato anterior", usuario_id: 3, creado_en: "2026-12-12" }] }) : respuesta({ error: "No disponible" }, status);
    }));
    await act(async () => root.render(createElement(EntidadFiscalControl, { slug: "qa", clienteId: 11, planId: 4 })));
    await vi.waitFor(() => expect(host.textContent).toContain("Entidad asignada: Entidad A"));
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === "Consultar historial")!.click());
    expect(host.textContent).not.toContain("Entidad asignada: Entidad A");
    expect(host.textContent).not.toContain("Dato anterior");
    if (status === 403) expect(host.querySelector("fieldset")).toBeNull();
    else expect(host.textContent).toContain("No se pudo consultar");
  });
  it("una respuesta antigua no restaura datos tras una revocación", async () => {
    let resolver!: (response: Response) => void; let lecturas = 0;
    const antigua = new Promise<Response>(resolve => { resolver = resolve; });
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url.includes("entidades-fiscales")) return respuesta({ entidades: [{ id: 5, nombre: "Entidad A" }] });
      return ++lecturas === 1 ? antigua : respuesta({ error: "prohibido" }, 403);
    }));
    await act(async () => root.render(createElement(EntidadFiscalControl, { slug: "qa", clienteId: 11, planId: 4 })));
    await vi.waitFor(() => expect(host.textContent).toContain("Consultar historial"));
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === "Consultar historial")!.click());
    expect(host.querySelector("fieldset")).toBeNull();
    await act(async () => resolver(new Response(JSON.stringify({ entidadId: 5, historial: [{ motivo: "Antiguo" }] }), { status: 200 })));
    expect(host.textContent).not.toContain("Antiguo"); expect(host.querySelector("fieldset")).toBeNull();
  });
});
