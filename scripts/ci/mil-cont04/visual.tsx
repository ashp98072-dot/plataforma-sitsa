import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { RecepcionPreparada } from "../../../src/components/compras/recepcion-preparada";
function Demo() {
  const [modo, setModo] = useState("bien");
  const [resultado, setResultado] = useState("");
  return <main><p>DATOS SINTÉTICOS · DEMOSTRACIÓN EN MEMORIA · SIN ENVÍO NI ESCRITURA</p><h1>Compras · requerimiento de prueba</h1>
    <RecepcionPreparada eventos={[{ id: "9007199254740993", tipo: "Recepción parcial", receptor: "Receptor sintético", usuario: "Operador sintético", registradoEn: "2026-12-03 10:00", detalle: "2 unidades" }]} />
    <section aria-label="Simulación"><h2>Simulación del recorrido</h2><p>Ejemplo visual: no registra ni acredita recepción.</p>
      <label>Modalidad de simulación <select aria-label="Modalidad de simulación" value={modo} onChange={e => { setModo(e.target.value); setResultado(""); }}><option value="bien">Bienes</option><option value="servicio">Servicio por período</option></select></label>
      <label>Nombre de ejemplo <input aria-label="Nombre de ejemplo" /></label>
      {modo === "bien" ? <><label>Cantidad de ejemplo <input aria-label="Cantidad de ejemplo" /></label><label>Unidad de ejemplo <input aria-label="Unidad de ejemplo" /></label></> : <><label>Período desde <input type="date" aria-label="Período desde" /></label><label>Período hasta <input type="date" aria-label="Período hasta" /></label></>}
      <button type="button" onClick={() => setResultado(modo === "bien" ? "Resumen sintético de recepción de bienes" : "Resumen sintético de conformidad de servicio")}>Ver resumen de ejemplo</button>
      {resultado && <p role="status">{resultado}. No guardado.</p>}
    </section>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Demo />);
