import { createHash } from 'node:crypto';

// API-18D — diagnóstico SEGURO compartido (vinculación, trabajador y transacciones de órdenes): solo una causa de lista cerrada, nunca el mensaje crudo del error ni el identificador real de la orden.
export const safeCause = (error: unknown): string => {
  const e = error as { code?: unknown; errno?: unknown; name?: unknown; message?: unknown } | null | undefined;
  if (typeof e?.code === 'string' && /^[A-Z0-9_]{3,60}$/.test(e.code)) return e.code;
  if (typeof e?.errno === 'number') return `errno ${e.errno}`;
  if (typeof e?.message === 'string') {
    // Lista CERRADA de mensajes conocidos (no se copia ningún texto). En modo sandbox, `sandboxPool` reemplaza el fallo de conexión (incluida la cola del pool llena) por un mensaje genérico: la causa de origen no es distinguible desde aquí.
    if (/Queue limit reached/i.test(e.message)) return 'POOL_QUEUE_LIMIT';
    if (/^No se pudo conectar a la base sandbox\.?$/.test(e.message)) return 'SANDBOX_CONNECT_FAILED';
    if (/^No se pudo verificar la identidad de la base sandbox\.?$/.test(e.message)) return 'SANDBOX_IDENTITY_FAILED';
    if (/Too many connections/i.test(e.message)) return 'TOO_MANY_CONNECTIONS';
  }
  return typeof e?.name === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(e.name) ? e.name : 'ERROR';
};
export const opaqueOrder = (externalOrderId: string): string => createHash('sha256').update(`pricesmart-diag:${externalOrderId}`).digest('hex').slice(0, 12);
export const warnDiagnostic = (tag: string, d: Record<string, unknown>): void => { try { console.warn(`[${tag}] ${JSON.stringify(d)}`); } catch { /* el diagnóstico nunca rompe el flujo */ } };
