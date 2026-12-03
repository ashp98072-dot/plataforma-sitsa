type Evento = { id: string; tipo: string; receptor: string; usuario: string; registradoEn: string; detalle: string };

/** Componente no conectado a rutas ni a datos de producción. */
export function RecepcionPreparada({ eventos }: { eventos: Evento[] }) {
  return <section aria-labelledby="recepcion-titulo" className="space-y-4 rounded border p-4">
    <h2 id="recepcion-titulo" className="text-lg font-semibold">Recepción y conformidad</h2>
    <p>Registro no disponible. El nombre declarado no es una firma ni identifica al usuario autenticado.</p>
    <h3 className="font-medium">Historial</h3>
    {eventos.length === 0 ? <p>Sin registros.</p> : <ul>{eventos.map(e => <li key={e.id} className="border-t py-2">
      <strong>{e.tipo}</strong> · {e.detalle}<br />Receptor declarado: {e.receptor} · Registrado por: {e.usuario} · {e.registradoEn}
    </li>)}</ul>}
    <p>Total recibido: indeterminado, sin base contractual verificada.</p>
    <fieldset disabled className="space-y-2 rounded border p-3">
      <legend>Registrar hecho</legend>
      <label className="block">Tipo <select aria-label="Tipo"><option>Recepción de bienes</option><option>Rechazo de bienes</option><option>Conformidad de servicio</option><option>Inconformidad de servicio</option></select></label>
      <label className="block">Nombre declarado <input aria-label="Nombre declarado" /></label>
      <label className="block">Cantidad <input aria-label="Cantidad" /></label>
      <label className="block">Unidad <input aria-label="Unidad" /></label>
      <label className="block">Observaciones <textarea aria-label="Observaciones" /></label>
      <button type="button">Registrar</button>
    </fieldset>
  </section>;
}
