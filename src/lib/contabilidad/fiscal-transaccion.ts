import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { autorizarFiscalB1Tx, type SolicitudFiscalB1 } from "./autorizacion-fiscal-b1";
import { conConexionFiscal, conexionFiscalActual } from "./conexion-fiscal-contexto";
import { bloquearEstadoReportesFiscalTx, leerEstadoReportesFiscalTx } from "./estado-reportes-fiscal";

export type CabeceraFiscal = { tipo: "factura" | "reporte"; id: number };
export type SolicitudTransaccionFiscal = SolicitudFiscalB1 & { viajes: readonly number[]; cabeceras: readonly CabeceraFiscal[]; permitirSinEntidad?: boolean;
  /** Orden global de bloqueos: permite tomar ANTES de la autorización fiscal los bloqueos de empresa/entidad (contabilidad integrada, solo laboratorio). Corre con la conexión de la transacción, sin llamadas externas. */
  antesDeAutorizar?: (conexion: PoolConnection) => Promise<void> };
export type ViajeFiscalBloqueado = { id: number; clienteId: number; entidadId: number | null };
export type ConexionFiscalRestringida = Pick<PoolConnection, "query" | "execute">;
export type ContextoTransaccionFiscal = { conexion: ConexionFiscalRestringida; entidades: readonly number[]; viajes: readonly ViajeFiscalBloqueado[]; cabeceras: readonly CabeceraFiscal[] };
export class ErrorTransaccionFiscal extends Error {
  constructor(readonly codigo: "ENTRADA_INVALIDA" | "NO_AUTORIZADO" | "CONFLICTO" | "ANIDADA" | "COMMIT_INCIERTO", mensaje: string) { super(mensaje); }
}

const idValido = (id: number) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647;
const ordenar = (ids: readonly number[]) => [...new Set(ids)].sort((a, b) => a - b);
const esConflictoSql = (e: unknown) => ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes((e as { code?: string })?.code ?? "");

/** API cerrada: no expone commit, release, configuración de sesión ni acceso al pool. */
function conexionRestringida(c: PoolConnection): ConexionFiscalRestringida {
  const validar = (sql: unknown) => {
    if (typeof sql !== "string" || /;|\/\*|--|#/.test(sql) || !/^\s*(?:SELECT|INSERT|UPDATE|DELETE)\b/i.test(sql)) {
      throw new ErrorTransaccionFiscal("ENTRADA_INVALIDA", "Sentencia no permitida en la transacción fiscal.");
    }
  };
  return {
    query: ((sql: string, ...args: unknown[]) => { validar(sql); return (c.query as (...a: unknown[]) => unknown).call(c, sql, ...args); }) as PoolConnection["query"],
    execute: ((sql: string, ...args: unknown[]) => { validar(sql); return (c.execute as (...a: unknown[]) => unknown).call(c, sql, ...args); }) as PoolConnection["execute"],
  };
}

/**
 * Una transacción dueña de la conexión. El callback DEBE revalidar versiones,
 * pertenencia y elegibilidad antes de escribir; solo puede usar la conexión recibida.
 * Todos los escritores relacionados deben adoptar este mismo protocolo.
 * No ejecutar efectos externos en el callback: puede repetirse tras rollback.
 */
export async function conTransaccionFiscal<T>(
  solicitud: SolicitudTransaccionFiscal,
  revalidarYEscribir: (contexto: ContextoTransaccionFiscal) => Promise<T>,
): Promise<T> {
  if (conexionFiscalActual()) throw new ErrorTransaccionFiscal("ANIDADA", "No se permiten transacciones fiscales anidadas.");
  if (!solicitud.viajes.length || !solicitud.viajes.every(idValido) || !solicitud.cabeceras.every(x => idValido(x.id) && (x.tipo === "factura" || x.tipo === "reporte"))) {
    throw new ErrorTransaccionFiscal("ENTRADA_INVALIDA", "Identificadores inválidos.");
  }
  const viajes = ordenar(solicitud.viajes);
  const cabeceras = (["factura", "reporte"] as const).flatMap(tipo => ordenar(solicitud.cabeceras.filter(x => x.tipo === tipo).map(x => x.id)).map(id => ({ tipo, id })));
  for (let intento = 0; intento < 3; intento++) {
    const c = await getPool().getConnection();
    let limpia = false, confirmando = false;
    try {
      await c.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await c.beginTransaction();
      if (solicitud.antesDeAutorizar) await solicitud.antesDeAutorizar(c);
      const permiso = await autorizarFiscalB1Tx(c, solicitud);
      if (!permiso.permitido) throw new ErrorTransaccionFiscal("NO_AUTORIZADO", "Autorización fiscal no disponible.");
      const estadoReportes = await bloquearEstadoReportesFiscalTx(c, solicitud.empresaId);
      const bloqueados: ViajeFiscalBloqueado[] = [];
      for (const id of viajes) {
        const [filas] = await c.query<RowDataPacket[]>("SELECT cliente_id, entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id=? AND id=? FOR UPDATE", [solicitud.empresaId, id]);
        // Un viaje inexistente o de otra empresa es indistinguible de uno sin autorización: no es una carrera de concurrencia.
        if (!filas.length) throw new ErrorTransaccionFiscal("NO_AUTORIZADO", "Viaje no disponible.");
        const entidadId = filas[0].entidad_fiscal_id == null ? null : Number(filas[0].entidad_fiscal_id);
        if (entidadId === null && !solicitud.permitirSinEntidad || entidadId !== null && !permiso.entidadIds.includes(entidadId)) throw new ErrorTransaccionFiscal("NO_AUTORIZADO", "Viaje sin autorización fiscal.");
        bloqueados.push({ id, clienteId: Number(filas[0].cliente_id), entidadId });
      }
      for (const viaje of [...bloqueados].sort((a, b) => a.clienteId - b.clienteId || (a.entidadId ?? 0) - (b.entidadId ?? 0))) {
        if (viaje.entidadId !== null) {
          const [vinculo] = await c.query<RowDataPacket[]>("SELECT v.entidad_id FROM tms_cliente_entidad_fiscal v JOIN cont_entidades e ON e.empresa_id=v.empresa_id AND e.id=v.entidad_id AND e.activa=1 WHERE v.empresa_id=? AND v.cliente_id=? AND v.entidad_id=? AND v.vigente=1 FOR UPDATE", [solicitud.empresaId, viaje.clienteId, viaje.entidadId]);
          if (!vinculo.length) throw new ErrorTransaccionFiscal("CONFLICTO", "Vínculo fiscal no vigente.");
        }
      }
      for (const cabecera of cabeceras) {
        const tabla = cabecera.tipo === "factura" ? "fact_facturas" : "rep_reportes";
        const [filas] = await c.query<RowDataPacket[]>(`SELECT entidad_id FROM ${tabla} WHERE empresa_id=? AND id=? FOR UPDATE`, [solicitud.empresaId, cabecera.id]);
        if (!filas.length || !permiso.entidadIds.includes(Number(filas[0].entidad_id))) throw new ErrorTransaccionFiscal("NO_AUTORIZADO", "Cabecera no disponible.");
      }
      // Bloquear relaciones existentes después de todas las cabeceras. La fila del viaje
      // serializa altas futuras únicamente si TODOS los escritores usan este protocolo.
      for (const id of viajes) {
        await c.query("SELECT plan_id FROM fact_factura_viajes WHERE plan_id=? FOR UPDATE", [id]);
      }
      const lineas: number[] = [];
      for (const id of viajes) {
        const [filas] = await c.query<RowDataPacket[]>("SELECT id FROM rep_reporte_lineas WHERE empresa_id=? AND plan_id=? AND vigente=1 ORDER BY id FOR UPDATE", [solicitud.empresaId, id]);
        lineas.push(...filas.map(fila => Number(fila.id)));
      }
      // Incluso sin líneas se consulta el esquema: una tabla ausente no significa ausencia de vínculos.
      if (!lineas.length) await c.query("SELECT id FROM rep_linea_facturas WHERE empresa_id=? AND 1=0 FOR UPDATE", [solicitud.empresaId]);
      for (const id of ordenar(lineas)) await c.query("SELECT id FROM rep_linea_facturas WHERE empresa_id=? AND linea_id=? ORDER BY id FOR UPDATE", [solicitud.empresaId, id]);
      // Deshabilitado solo es utilizable si el esquema íntegro confirma que no
      // hay reportes ni vínculos; nunca equivale a tablas ausentes. Todos los
      // escritores deben adoptar la puerta antes de retirar el bloqueo operativo.
      if (estadoReportes.estado === "DESHABILITADO") await leerEstadoReportesFiscalTx(c, solicitud.empresaId);
      const restringida = conexionRestringida(c);
      const resultado = await conConexionFiscal(restringida as PoolConnection, () => revalidarYEscribir({ conexion: restringida, entidades: permiso.entidadIds, viajes: bloqueados, cabeceras }));
      confirmando = true;
      await c.commit();
      limpia = true;
      return resultado;
    } catch (e) {
      if (confirmando) throw new ErrorTransaccionFiscal("COMMIT_INCIERTO", "No se pudo confirmar el resultado; no reintentar automáticamente.");
      try { await c.rollback(); limpia = true; } catch { /* conexión incierta: destruir */ }
      if (limpia && esConflictoSql(e) && intento < 2) continue;
      if (esConflictoSql(e)) throw new ErrorTransaccionFiscal("CONFLICTO", "Conflicto de concurrencia.");   // agotados los intentos: conflicto (409), nunca autorización
      throw e;
    } finally { if (limpia) c.release(); else c.destroy(); }
  }
  throw new ErrorTransaccionFiscal("CONFLICTO", "Conflicto de concurrencia.");
}
