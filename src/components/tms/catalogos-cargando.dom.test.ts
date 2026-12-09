// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ClienteSearch } from "./cliente-search";
import { PilotoSelect } from "./piloto-select";
import { PlacaSelect } from "./placa-select";

// PS-H12B — mientras los catálogos se cargan, las listas vacías son provisionales: no deben presentarse como datos («0 disponibles», «Sin pilotos», «Sin coincidencia exacta»).
let host: HTMLElement; let root: Root;
afterEach(() => { act(() => root?.unmount()); host?.remove(); });
async function montar(el: ReturnType<typeof createElement>) { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); await act(async () => { root.render(el); }); return host.textContent ?? ""; }
const noop = () => undefined;

describe("PS-H12B avisos mientras cargan los catálogos", () => {
  it("PlacaSelect: «Cargando unidades…» en vez de «0 disponibles · 0 taller · 0 en ruta»", async () => {
    const props = { value: "", options: [], resumen: { disponibles: 0, enTaller: 0, enRuta: 0 }, inputClassName: "", onChange: noop };
    expect(await montar(createElement(PlacaSelect, { ...props, cargando: true }))).toContain("Cargando unidades…");
    act(() => root.unmount()); host.remove();
    const listo = await montar(createElement(PlacaSelect, { ...props, cargando: false }));
    expect(listo).toContain("0 disponibles"); expect(listo).not.toContain("Cargando");
  });
  it("PilotoSelect: «Cargando pilotos de RRHH…» en vez de «Sin pilotos en RRHH»; terminada la carga vuelve el aviso real", async () => {
    const props = { pilotos: [], empleadoId: 0, nombre: "", inputClassName: "", onChange: noop };
    const cargando = await montar(createElement(PilotoSelect, { ...props, cargando: true })); expect(cargando).toContain("Cargando pilotos de RRHH…"); expect(cargando).not.toContain("Sin pilotos");
    act(() => root.unmount()); host.remove();
    expect(await montar(createElement(PilotoSelect, { ...props, cargando: false }))).toContain("Sin pilotos en RRHH");
  });
  it("ClienteSearch: con el catálogo cargando NO avisa «Sin coincidencia exacta»; cargado y sin coincidencia, sí (aviso real)", async () => {
    const props = { clientes: [], valueNombre: "PriceSmart Guatemala", valueId: 0, inputClassName: "", onChange: noop };
    const cargando = await montar(createElement(ClienteSearch, { ...props, cargando: true })); expect(cargando).toContain("Cargando catálogo de clientes…"); expect(cargando).not.toContain("Sin coincidencia exacta");
    act(() => root.unmount()); host.remove();
    expect(await montar(createElement(ClienteSearch, { ...props, cargando: false }))).toContain("Sin coincidencia exacta");
  });
});
