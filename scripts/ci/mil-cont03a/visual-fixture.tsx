"use client";
import { useEffect } from "react";
import { CxpPrepararCompra } from "@/components/contabilidad/cxp-preparar-compra";

/** Solo fixture visual; intercepta todas las solicitudes y no usa sesión ni base real. */
export function VisualFixture() {
  useEffect(() => {
    const anterior = window.fetch;
    window.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/preview")) return Response.json({ diferencia: "-12.00", calculo: { proveedorNombre: "Proveedor sintético", baseNeto: "100.00", ivaMonto: "0.00", isrMonto: "0.00", totalDocumento: "100.00", totalNetoPagar: "100.00", advertencias: [] } });
      if (url.includes("/3/7?")) return Response.json({ origen: { requerimientoId: 3, lineaId: 7, proveedorId: 4, serie: "QA", numero: "10", estado: "Autorizada", totalReferencia: "112.00" } });
      if (url.includes("/origen-compra?")) return Response.json({ origenes: [{ requerimientoId: 3, lineaId: 7, codigo: "RC-QA", estado: "Autorizada", proveedor: "Proveedor sintético", numero: "10" }] });
      throw new Error("Solicitud fuera del fixture visual");
    };
    const timers = [
      setTimeout(() => { document.querySelector("summary")?.click(); document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); }, 400),
      setTimeout(() => { const e = document.querySelector<HTMLSelectElement>("select"); if (e) { e.value = "3/7"; e.dispatchEvent(new Event("change", { bubbles: true })); } }, 1000),
      setTimeout(() => {
        const elementos = [...document.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')];
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        for (const [i, value] of [[2, "2026-11-30"], [4, "100"], [5, "0"]] as const) {
          const e = elementos[i]; if (e && setter) { setter.call(e, value); e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }
        }
      }, 1500),
      setTimeout(() => { [...document.querySelectorAll("button")].find(b => b.textContent === "Previsualizar factura")?.click(); }, 2200),
    ];
    return () => { timers.forEach(clearTimeout); window.fetch = anterior; };
  }, []);
  return <main className="mx-auto max-w-4xl space-y-4 p-8"><p>DEMO SINTÉTICA · respuestas simuladas · sin base de datos</p><h1 className="text-2xl font-semibold">Cuentas por pagar</h1><p>Entidad seleccionada: QA · Libro de prueba</p><CxpPrepararCompra slug="qa" entidadId="5" /></main>;
}
