// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { CxpPrepararCompra } from "./cxp-preparar-compra";

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });
it("prepara solo después de confirmar entidad y nunca registra la factura", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/preview")) return Response.json({ diferencia: "-12.00", calculo: { proveedorNombre: "Proveedor QA", baseNeto: "100.00", ivaMonto: "0.00", isrMonto: "0.00", totalDocumento: "100.00", totalNetoPagar: "100.00", advertencias: [] } });
    expect(init?.method ?? "GET").toBe("GET");
    if (url.includes("/3/7?")) return Response.json({ origen: { requerimientoId: 3, lineaId: 7, proveedorId: 4, serie: "A", numero: "10", estado: "Autorizada", totalReferencia: "112.00" } });
    return Response.json({ origenes: [{ requerimientoId: 3, lineaId: 7, codigo: "RC-QA", estado: "Autorizada", proveedor: "Proveedor QA", numero: "10" }] });
  });
  vi.stubGlobal("fetch", fetchMock);
  const el = document.createElement("div"); document.body.append(el); const root = createRoot(el);
  await act(async () => root.render(createElement(CxpPrepararCompra, { slug: "qa", entidadId: "5" })));
  expect(fetchMock).not.toHaveBeenCalled();
  await act(async () => el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  const select = el.querySelector<HTMLSelectElement>("select")!;
  await act(async () => { select.value = "3/7"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  const inputs = [...el.querySelectorAll<HTMLInputElement>("input")];
  expect(inputs[4].value).toBe(""); expect(inputs[6].value).toBe(""); expect(inputs[7].value).toBe("");
  expect(el.textContent).toContain("no registra la factura");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  for (const [index, value] of [[4, "2026-11-30"], [6, "100"], [7, "0"]] as const) {
    await act(async () => { setter.call(inputs[index], value); inputs[index].dispatchEvent(new Event("input", { bubbles: true })); inputs[index].dispatchEvent(new Event("change", { bubbles: true })); });
  }
  const boton = [...el.querySelectorAll("button")].find(b => b.textContent === "Previsualizar factura")!;
  expect(boton.disabled).toBe(false);
  await act(async () => boton.click());
  expect(el.textContent).toContain("Diferencia numérica informativa frente a Compras: -12.00");
  await act(async () => { setter.call(inputs[6], "101"); inputs[6].dispatchEvent(new Event("input", { bubbles: true })); });
  expect(el.textContent).not.toContain("Diferencia numérica informativa frente a Compras");
  expect([...el.querySelectorAll("button")].some(b => /registrar/i.test(b.textContent ?? ""))).toBe(false);
  expect(fetchMock.mock.calls.every(([url]) => !String(url).includes("/facturas?"))).toBe(true);
  await act(async () => root.unmount());
});

it("descarta listas tardías al desconfirmar y cambiar la entidad", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const pendientes: Array<(r: Response) => void> = [];
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => pendientes.push(resolve))));
  const el = document.createElement("div"); document.body.append(el); const root = createRoot(el);
  await act(async () => root.render(createElement(CxpPrepararCompra, { slug: "qa", entidadId: "5" })));
  const check = el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  await act(async () => check.click());
  await act(async () => check.click());
  await act(async () => check.click());
  await act(async () => root.render(createElement(CxpPrepararCompra, { slug: "qa", entidadId: "6" })));
  expect(el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
  await act(async () => el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  expect(pendientes).toHaveLength(3);
  const respuesta = (nombre: string) => Response.json({ origenes: [{ requerimientoId: 3, lineaId: 7, codigo: nombre, estado: "Autorizada", proveedor: nombre, descripcion: "Filtro", serie: null, numero: null }], hayMas: false });
  await act(async () => pendientes[2](respuesta("Vigente")));
  await act(async () => pendientes[0](respuesta("Antigua")));
  await act(async () => pendientes[1](respuesta("Obsoleta")));
  expect(el.textContent).toContain("Vigente");
  expect(el.textContent).not.toContain("Antigua"); expect(el.textContent).not.toContain("Obsoleta");
  await act(async () => root.unmount());
});

it.each(["entidad", "empresa"])("reinicia todo el formulario al cambiar %s", async cambio => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Error anterior" }, { status: 503 })));
  const el = document.createElement("div"); document.body.append(el); const root = createRoot(el);
  await act(async () => root.render(createElement(CxpPrepararCompra, { slug: "qa", entidadId: "5" })));
  await act(async () => el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  expect(el.textContent).toContain("Error anterior");
  const buscar = el.querySelector<HTMLInputElement>('input[maxlength="100"]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { setter.call(buscar, "datos anteriores"); buscar.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => root.render(createElement(CxpPrepararCompra, { slug: cambio === "empresa" ? "otra" : "qa", entidadId: cambio === "entidad" ? "6" : "5" })));
  expect(el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
  expect(el.textContent).not.toContain("Error anterior"); expect(el.textContent).not.toContain("datos anteriores");
  expect(el.querySelector("select")).toBeNull(); expect(el.querySelector('[aria-label="Previsualización"]')).toBeNull();
  await act(async () => root.unmount());
});
