// PRICESMART-CIERRE-02B — ROL DEL PROCESO. El mismo artefacto de la aplicación puede ejecutarse como:
//  · GENERAL (sin NOVALVION_PROCESS_ROLE): el comportamiento de siempre (producción, laboratorio y el proceso M2M del sandbox);
//  · OPERACIONES: el proceso de Operaciones del sandbox de homologación. Solo en loopback, con su propia cuenta SQL. NO atiende rutas M2M ni arranca
//    workers: lo imponen el SERVIDOR (este módulo, `instrumentation.ts`, el manejador de PriceSmart y la lista de rutas del middleware), no la interfaz.
// Módulo PURO: recibe el entorno como parámetro (por omisión, process.env) y no abre conexiones.
export const ROL_OPERACIONES = 'OPERACIONES';
export type RolProceso = 'GENERAL' | 'OPERACIONES' | 'INVALIDO';

export function rolProceso(env: Record<string, string | undefined> = process.env): RolProceso {
  const r = env.NOVALVION_PROCESS_ROLE;
  if (r === undefined || r === '') return 'GENERAL';
  return r === ROL_OPERACIONES ? 'OPERACIONES' : 'INVALIDO';
}

/**
 * Condiciones de ARRANQUE del proceso de Operaciones (fallo rápido: `instrumentation.ts` aborta el arranque si hay alguna).
 * Solo sandbox; ninguna variable del runtime M2M habilitado, del worker de la outbox, de proveedores sintéticos ni del laboratorio.
 */
export function problemasProcesoOperaciones(env: Record<string, string | undefined>): string[] {
  const p: string[] = [];
  if (env.NOVALVION_ENV !== 'sandbox') p.push('NO_SANDBOX');
  const modo = env.PRICESMART_RUNTIME_MODE;
  if (modo !== undefined && modo !== '' && modo !== 'DISABLED') p.push('RUNTIME_NO_DESHABILITADO');
  for (const k of Object.keys(env)) {
    if (env[k] === undefined || env[k] === '') continue;
    if (k.startsWith('PRICESMART_LAB_')) p.push(`VARIABLE_PROHIBIDA:${k}`);
    else if (k.startsWith('PS_HOMOLOG_')) p.push(`VARIABLE_PROHIBIDA:${k}`);   // credenciales del worker, interruptor, consumidor y proveedores sintéticos
    else if (k === 'PRICESMART_RUNTIME_ACK' || k === 'PRICESMART_RATIFIED_DECISIONS') p.push(`VARIABLE_PROHIBIDA:${k}`);
  }
  return p;   // la escucha en loopback la impone start-sandbox.mjs (`-H 127.0.0.1` en modo sandbox) y la comprueban el postcheck y el CI
}

const SLUG = '[a-z0-9][a-z0-9-]{0,62}';
/** Lista CERRADA de rutas que atiende el proceso de Operaciones. Todo lo demás → 404 (incluidas /api/integrations/** y cualquier otra ruta de la app). */
const PERMITIDAS: ReadonlyArray<{ metodos: readonly string[]; re: RegExp }> = [
  { metodos: ['GET'], re: /^\/$/ },
  { metodos: ['GET'], re: /^\/login\/?$/ },
  { metodos: ['GET'], re: /^\/select-empresa\/?$/ },
  { metodos: ['GET'], re: new RegExp(`^/e/${SLUG}/?$`) },   // el middleware lo redirige a la bandeja
  { metodos: ['GET'], re: new RegExp(`^/e/${SLUG}/tms/solicitudes-clientes/?$`) },
  { metodos: ['POST'], re: /^\/api\/auth\/(login|logout|activity|select-empresa)$/ },
  { metodos: ['GET'], re: /^\/api\/auth\/(me|activity)$/ },
  { metodos: ['GET'], re: new RegExp(`^/api/empresas/${SLUG}/tms/solicitudes-clientes$`) },
  { metodos: ['GET'], re: new RegExp(`^/api/empresas/${SLUG}/tms/solicitudes-clientes/pricesmart$`) },
  { metodos: ['POST'], re: new RegExp(`^/api/empresas/${SLUG}/tms/solicitudes-clientes/pricesmart/(reconocer|cancelacion)$`) },
];
const ESTATICOS = /^\/(_next\/(static|image)\/|favicon\.ico$|icon\.png$)/;

export function rutaPermitidaOperaciones(metodo: string, pathname: string): boolean {
  if ((metodo === 'GET' || metodo === 'HEAD') && ESTATICOS.test(pathname)) return true;
  const m = metodo === 'HEAD' ? 'GET' : metodo;
  return PERMITIDAS.some((r) => r.metodos.includes(m) && r.re.test(pathname));
}

/** `/e/<slug>` en el proceso de Operaciones → la bandeja (su única página de trabajo). */
export function redireccionOperaciones(pathname: string): string | null {
  const m = new RegExp(`^/e/(${SLUG})/?$`).exec(pathname);
  return m ? `/e/${m[1]}/tms/solicitudes-clientes` : null;
}
