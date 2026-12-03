"use client";
import { useState } from "react";
type Evento = { id: string; tipo: string; receptor: string; usuario: string; registradoEn: string; detalle: string };
type Modalidad = "bien" | "rechazo_bien" | "periodo" | "avance" | "rechazo_servicio";

/** Componente no conectado a rutas ni a datos de producción. */
export function RecepcionPreparada({ eventos }: { eventos: Evento[] }) {
  const [modalidad, setModalidad] = useState<Modalidad>("bien");
  return <section aria-labelledby="recepcion-titulo" className="space-y-4 rounded border p-4">
    <h2 id="recepcion-titulo" className="text-lg font-semibold">Recepción y conformidad</h2>
    <p>Registro no disponible. El nombre declarado no es una firma ni identifica al usuario autenticado.</p>
    <h3 className="font-medium">Historial</h3>
    {eventos.length === 0 ? <p>Sin registros.</p> : <ul>{eventos.map(e => <li key={e.id} className="border-t py-2">
      <strong>{e.tipo}</strong> · {e.detalle}<br />Receptor declarado: {e.receptor} · Registrado por: {e.usuario} · {e.registradoEn}
    </li>)}</ul>}
    <p>Total recibido: indeterminado, sin base contractual verificada.</p>
    <label className="block">Vista de modalidad <select aria-label="Vista de modalidad" value={modalidad} onChange={e => setModalidad(e.target.value as Modalidad)}>
      <option value="bien">Recepción de bienes</option><option value="rechazo_bien">Rechazo de bienes</option><option value="periodo">Servicio por período</option><option value="avance">Servicio por avance</option><option value="rechazo_servicio">Inconformidad de servicio</option>
    </select></label>
    <fieldset disabled className="space-y-2 rounded border p-3">
      <legend>Registrar hecho</legend>
      <label className="block">Nombre declarado <input aria-label="Nombre declarado" /></label>
      {(modalidad === "bien" || modalidad === "rechazo_bien") && <><label className="block">Cantidad <input aria-label="Cantidad" /></label><label className="block">Unidad <input aria-label="Unidad" /></label></>}
      {modalidad === "periodo" && <><label className="block">Desde <input type="date" aria-label="Desde" /></label><label className="block">Hasta <input type="date" aria-label="Hasta" /></label></>}
      {modalidad === "avance" && <label className="block">Avance declarado <textarea aria-label="Avance declarado" /></label>}
      {modalidad === "rechazo_servicio" && <label className="block">Alcance rechazado <textarea aria-label="Alcance rechazado" /></label>}
      {(modalidad === "rechazo_bien" || modalidad === "rechazo_servicio") && <label className="block">Motivo <textarea aria-label="Motivo" /></label>}
      <label className="block">Observaciones <textarea aria-label="Observaciones" /></label>
      <button type="button">Registrar</button>
    </fieldset>
  </section>;
}
