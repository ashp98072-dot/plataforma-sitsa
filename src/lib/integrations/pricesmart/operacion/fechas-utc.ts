// PS-H14 — fechas UTC de PriceSmart. Módulo PURO (sin base de datos, sin reloj, sin zona del proceso).
//
// Causa raíz del desfase de +6 h observado en el laboratorio de Windows (America/Guatemala, UTC-6): las columnas `DATETIME(6)` de PriceSmart guardan HORA UTC SIN ZONA (se escriben con `UTC_TIMESTAMP(6)`),
// pero el pool de mysql2 usa `timezone: 'local'`, de modo que el controlador interpreta ese reloj como hora LOCAL del servidor y entrega un `Date` desplazado (14:33 UTC → 14:33 «local» = 20:33 UTC). En un
// servidor en UTC (CI, Linux típico) local = UTC y el defecto no aparece.
//
// Corrección: el INSTANTE lo formatea SQL (`DATE_FORMAT(col, '%Y-%m-%dT%H:%i:%s.%fZ')`, igual que `received_at_iso` del repositorio de órdenes) y el código solo acepta ese texto. No se resta ninguna constante
// de seis horas: la salida no depende de la zona del proceso, de la del pool ni de la del servidor MariaDB. Un `Date` o cualquier otra forma indica una consulta sin formatear y se RECHAZA en lugar de mostrar
// una hora equivocada.
const ISO_SQL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** Fragmento SELECT: `utcIso('l.cancellation_requested_at')` → `DATE_FORMAT(l.cancellation_requested_at, …) AS cancellation_requested_at_iso`. Solo nombres de columna simples (alias opcional). */
export function utcIso(columna: string): string {
  if (!/^(?:[a-z]\w{0,15}\.)?[a-z_]\w{0,63}$/.test(columna)) throw new Error('Nombre de columna no válido para utcIso.');
  return `DATE_FORMAT(${columna}, '%Y-%m-%dT%H:%i:%s.%fZ') AS ${columna.replace(/^\w+\./, '')}_iso`;
}

/** Texto `AAAA-MM-DDTHH:MM:SS.ffffffZ` producido por `utcIso` → ISO-8601 UTC con milisegundos. `null` → `null`. Cualquier otra cosa (incluido un `Date`) lanza. */
export function iso(valor: unknown): string | null {
  if (valor == null) return null;
  if (typeof valor !== 'string' || !ISO_SQL.test(valor)) throw new Error('Fecha sin formatear en SQL (PS-H14): se esperaba DATE_FORMAT(...) en UTC.');
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) throw new Error('Fecha UTC no válida (PS-H14).');
  return fecha.toISOString();
}
