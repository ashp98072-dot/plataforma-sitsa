import React from "react";
import { createRoot } from "react-dom/client";
import { RecepcionPreparada } from "../../../src/components/compras/recepcion-preparada";
createRoot(document.getElementById("root")!).render(<main><p>DATOS SINTÉTICOS · PREPARACIÓN SIN ESCRITURA</p><h1>Compras · requerimiento de prueba</h1><RecepcionPreparada eventos={[{ id: "9007199254740993", tipo: "Recepción parcial", receptor: "Receptor sintético", usuario: "Operador sintético", registradoEn: "2026-12-03 10:00", detalle: "2 unidades" }]} /></main>);
