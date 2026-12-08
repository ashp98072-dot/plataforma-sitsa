// Diagnóstico SEGURO de un error inesperado de CB2: solo metadatos técnicos, nunca datos. Sin valores de parámetros, sin cuerpo de petición, sin credenciales ni datos personales o comerciales.
// El mensaje SQL solo se incluye para errores de ESQUEMA (columna/tabla inexistente), que nombran identificadores y no valores; el resto (p. ej. «Duplicate entry 'valor'») se omite.
const ESQUEMA = new Set(["ER_BAD_FIELD_ERROR", "ER_NO_SUCH_TABLE", "ER_BAD_TABLE_ERROR", "ER_WRONG_FIELD_WITH_GROUP", "ER_NON_UNIQ_ERROR"]);
// Mensajes ESTÁTICOS de src/lib/sandbox-db.ts (no contienen datos): identifican si el error lo lanzó la envoltura de la conexión del sandbox (uso tras liberar, identidad no verificada, operación no permitida).
const MENSAJES_ESTATICOS = /^(Operación de (conexión|pool) no permitida en sandbox\.|Conexión sandbox liberada\.|No se pudo (conectar a|verificar la identidad de) la base sandbox\.|Configuración sandbox modificada durante la ejecución\.|El registro de pools verificados fue alterado; se rechaza\.)$/;
const limpiar = (t: string, max: number) => t.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").slice(0, max);

export function diagnosticoErrorSeguro(e: unknown): string {
  if (!(e instanceof Error)) return `tipo=${typeof e}`;
  const x = e as Error & { code?: unknown; errno?: unknown; sqlState?: unknown; sqlMessage?: unknown };
  const partes = [`nombre=${limpiar(e.name, 60)}`];
  if (typeof x.code === "string" && /^[A-Z0-9_]{1,64}$/.test(x.code)) partes.push(`codigo=${x.code}`);
  if (typeof x.errno === "number") partes.push(`errno=${x.errno}`);
  if (typeof x.sqlState === "string" && /^[0-9A-Z]{5}$/.test(x.sqlState)) partes.push(`sqlState=${x.sqlState}`);
  if (typeof x.code === "string" && ESQUEMA.has(x.code) && typeof x.sqlMessage === "string") partes.push(`esquema="${limpiar(x.sqlMessage, 160)}"`);
  if (MENSAJES_ESTATICOS.test(e.message)) partes.push(`mensaje="${e.message}"`);
  const marcos = (e.stack ?? "").split("\n").slice(1).map((l) => l.trim()).filter((l) => /^at /.test(l) && !/node_modules/.test(l)).filter((l) => !/node:internal|task_queues|processTicksAndRejections/.test(l)).slice(0, 8)
    .map((l) => limpiar(l.replace(/\(.*?([^/\\()]+:\d+):\d+\)$/, "($1)").replace(/^at (.*?) \(.*?([^/\\()]+:\d+):\d+\)$/, "at $1 ($2)").replace(/^at .*?([^/\\ ]+:\d+):\d+$/, "at $1"), 120));
  if (marcos.length) partes.push(`pila=[${marcos.join(" < ")}]`);
  return partes.join(" ");
}
