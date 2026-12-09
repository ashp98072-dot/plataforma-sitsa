import { createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { crearSolicitudCliente } from '@/lib/tms/solicitudes-cliente';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import type { OrderView, Scope } from '../contracts';
import type { OrderRepository } from '../ports';
import { assessCancellation, projectExternalStatus } from '../tms-contract-proposal';
import { assessDeliveryEvidence, deliveryEvidenceUnavailable } from '../delivery-evidence';
import { translateOrderForTms } from '../lab-demo/contract';
import { sharedLinkSlots, type LinkSlots } from './link-slots';

// PRICESMART API-12 — vinculación REAL (solo laboratorio) de una orden recibida con UNA solicitud del TMS en estado SOLICITADA.
// Qué hace: crea la solicitud con crearSolicitudCliente (misma función y validaciones que el Portal del Cliente) para que Operaciones la vea en su bandeja
// existente («Solicitudes de clientes») y decida: tomar en revisión, rechazar o programar. Qué NO hace: no crea viajes/planes, asignaciones, tarifas ni estados de entrega;
// no cambia el estado de la solicitud después de crearla; no cancela nada automáticamente.
// Modelo de seguridad: el destino (empresa, cliente y usuario de la solicitud) sale SOLO de la tabla administrativa ps_api12_tms_mapping, ligada al alcance autenticado
// (tenant/cliente/integración del catálogo M2M); el cuerpo de la solicitud HTTP no puede elegirlo.
//
// IDENTIDAD DEL VÍNCULO (API-12 auditoría + API-13): una solicitud solo se asocia a una orden si su pertenencia está DEMOSTRADA, nunca por coincidir en referencia.
//   1) Antes de crear la solicitud se persiste, en el vínculo de la orden (clave: alcance + orden), un token aleatorio de 128 bits (`claim_token`, UNIQUE) con la solicitud aún en NULL.
//   2) La solicitud se crea con `crearSolicitudCliente` y su gancho `dentroDeTransaccion`: el UPDATE que escribe `solicitud_id` en el vínculo ocurre EN LA MISMA TRANSACCIÓN que el alta de la
//      solicitud (ACID). No existe ventana de caída entre «crear la solicitud» y «anotar el vínculo»: o quedan ambas o ninguna. La pertenencia vive en una columna con FK y UNIQUE,
//      no en texto editable.
//   3) El token también se escribe al inicio de `observaciones` ([PS:<32 hex>]) SOLO como trazabilidad para personas y como compatibilidad con vínculos pendientes creados por API-12
//      (esos se recuperan por token). Que un usuario edite ese texto ya no puede romper ni falsear la identidad de los vínculos nuevos.
//   Una solicitud preexistente con la misma referencia, o creada por otra integración que comparta cliente y usuario de servicio, NO se reutiliza jamás.

export type LinkResult =
  | { state: 'LINKED' | 'ALREADY_LINKED'; solicitudId: number; warning?: string }
  | { state: 'UNMAPPED' | 'ORDER_NOT_FOUND' | 'LOCK_TIMEOUT' | 'REJECTED_BY_TMS' | 'RECOVERY_AMBIGUOUS' | 'CONTRACT_NOT_MAPPED'; detail?: string; warning?: string };

export type TmsLinkerDeps = {
  pool: Pool; schema: string; repository: OrderRepository;
  /** Solo pruebas: sustituye la creación de la solicitud (p. ej. para simular una caída antes o después de crearla). Por defecto, la función real del TMS. */
  createRequest?: typeof crearSolicitudCliente;
  /** Solo pruebas: sustituye la escritura de la auditoría de cancelación (p. ej. para simular su fallo). Por defecto, `registrarAuditoriaTx` (que, a diferencia de `registrarAuditoria`, NO oculta los errores). */
  auditTx?: typeof registrarAuditoriaTx;
  /** API-18D: límite de vinculaciones simultáneas del proceso (ver link-slots.ts). Por omisión, el compartido del proceso; las pruebas pueden inyectar uno propio. */
  slots?: LinkSlots;
};

const hex = (s: string) => createHash('sha256').update(s).digest('hex');
const uuidBuf = (s: string) => Buffer.from(s.replaceAll('-', ''), 'hex');
export const claimMarker = (token: Buffer) => `[PS:${token.toString('hex')}]`;

export function createTmsLinker(deps: TmsLinkerDeps) {
  const { pool, schema, repository } = deps;
  const createRequest = deps.createRequest ?? crearSolicitudCliente;
  const auditTx = deps.auditTx ?? registrarAuditoriaTx;
  const slots = deps.slots ?? sharedLinkSlots();
  if (!/^sandbox_api02_[a-z0-9_]+$/.test(schema)) throw new Error('esquema inválido');
  const t = (name: string) => `\`${schema}\`.\`ps_api12_${name}\``;
  const ns = (s: Scope): [Buffer, number, number, Buffer] => [Buffer.from(s.environment), s.tenantId, s.clientId, Buffer.from(s.integrationId)];
  const where = 'environment=? AND tenant_id=? AND client_id=? AND integration_id=?';

  async function linkLocked(conn: PoolConnection, scope: Scope, externalOrderId: string): Promise<LinkResult> {
    const [maps] = await conn.execute<RowDataPacket[]>(`SELECT empresa_id, tms_cliente_id, tms_usuario_cliente_id, pickup_place, dropoff_place FROM ${t('tms_mapping')} WHERE ${where}`, ns(scope));
    if (maps.length !== 1) return { state: 'UNMAPPED' };
    const map = maps[0];
    const stored = (await repository.runAtomic(scope, (tx) => tx.findForUpdate(externalOrderId))).value;
    if (!stored) return { state: 'ORDER_NOT_FOUND' };
    // Este vínculo solo sabe TRADUCIR los contratos `lab-demo-1` y `pricesmart-received-1` (API-15; ver `translateOrderForTms`) al crear la solicitud. Con otro contrato (p. ej. el diccionario D06 definitivo, aún sin capa de mapeo) NO se adivinan campos:
    // antes el acceso a `input.recipient.name` lanzaba una excepción que se reintentaba durante horas mientras el GET decía «RECEIVED». Ahora se bloquea de inmediato. La comprobación se hace SOLO donde la traducción
    // hace falta (crear la solicitud): una orden ya vinculada, o con un reclamo cuya solicitud se recupera por token, NO la necesita y no se ve afectada (recuperación y reintentos siguen igual).
    const mapping = (marker = `[PS:${'0'.repeat(32)}]`) => translateOrderForTms(stored.input, marker);
    const notMapped = (): LinkResult => ({ state: 'CONTRACT_NOT_MAPPED', detail: 'la orden no tiene la forma de un contrato que entienda el vínculo con el TMS (lab-demo-1 o pricesmart-received-1; D06 pendiente)' });
    const orderKey = [...ns(scope), uuidBuf(stored.id)];
    const [links] = await conn.execute<RowDataPacket[]>(`SELECT claim_token, solicitud_id FROM ${t('tms_links')} WHERE ${where} AND order_id=?`, orderKey);
    if (links.length && links[0].solicitud_id != null) return { state: 'ALREADY_LINKED', solicitudId: Number(links[0].solicitud_id) };
    // Paso 1: reclamo persistido ANTES de crear nada en el TMS (o el de un intento anterior interrumpido).
    let token: Buffer;
    if (links.length) token = links[0].claim_token as Buffer;
    else {
      if (mapping() === null) return notMapped();   // sin reclamo previo habrá que crear la solicitud: si no se sabe traducir, no se escribe NADA
      token = randomBytes(16);
      await conn.execute(`INSERT INTO ${t('tms_links')} (environment, tenant_id, client_id, integration_id, order_id, empresa_id, claim_token, created_at) VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(6))`, [...orderKey, map.empresa_id, token]);
    }
    const marker = claimMarker(token);
    // Recuperación: SOLO por token. El marcador es hexadecimal puro (sin comodines de LIKE) y los demás filtros fijan empresa/cliente/usuario del mapeo.
    const [found] = await conn.execute<RowDataPacket[]>(
      'SELECT id FROM tms_solicitudes_cliente WHERE empresa_id=? AND cliente_id=? AND creado_por_usuario_cliente_id=? AND LEFT(observaciones, ?) = ? ORDER BY id LIMIT 2',
      [map.empresa_id, map.tms_cliente_id, map.tms_usuario_cliente_id, marker.length, marker]);
    if (found.length > 1) return { state: 'RECOVERY_AMBIGUOUS', detail: 'más de una solicitud con el mismo reclamo' };
    let solicitudId: number;
    if (found.length === 1) solicitudId = Number(found[0].id);
    else {
      const mapped = mapping(marker);   // reclamo pendiente sin solicitud recuperable: también hay que crearla (el reclamo ya existe; no se escribe nada más)
      if (mapped === null) return notMapped();
      const created = await createRequest(
        { empresaId: Number(map.empresa_id), clienteId: Number(map.tms_cliente_id), usuarioClienteId: Number(map.tms_usuario_cliente_id) },
        {
          fechaSolicitada: mapped.fechaSolicitada, referenciaCliente: mapped.referenciaCliente,
          observaciones: mapped.observaciones,   // la recepción ya garantiza que cabe (≤ 500): nunca se trunca
          origen: { lugarNombre: String(map.pickup_place) },
          entregas: [{ lugarNombre: mapped.entrega.lugarNombre, referencia: mapped.entrega.referencia }],
          destino: { lugarNombre: String(map.dropoff_place) },
        },
        {
          // Misma transacción que el alta de la solicitud: si este UPDATE no afecta exactamente 1 fila, se revierte la solicitud completa.
          dentroDeTransaccion: async (tx, id) => {
            const [done] = await tx.execute<import('mysql2/promise').ResultSetHeader>(
              `UPDATE ${t('tms_links')} SET solicitud_id=?, linked_at=UTC_TIMESTAMP(6) WHERE ${where} AND order_id=? AND claim_token=? AND solicitud_id IS NULL`, [id, ...orderKey, token]);
            if (done.affectedRows !== 1) throw new Error('El vínculo no pudo completarse de forma atómica.');
          },
        });
      if (!created.ok) return { state: 'REJECTED_BY_TMS', detail: created.mensaje };
      return { state: 'LINKED', solicitudId: created.solicitud.id };
    }
    // Compatibilidad: solicitud encontrada por token (vínculo pendiente de API-12). Se completa el vínculo, condicionado al token y a que siga pendiente.
    const [upd] = await conn.execute<import('mysql2/promise').ResultSetHeader>(
      `UPDATE ${t('tms_links')} SET solicitud_id=?, linked_at=UTC_TIMESTAMP(6) WHERE ${where} AND order_id=? AND claim_token=? AND solicitud_id IS NULL`, [solicitudId, ...orderKey, token]);
    if (upd.affectedRows !== 1) throw new Error('El vínculo no pudo completarse (estado inesperado).');
    return { state: 'LINKED', solicitudId };
  }

  /** Serializa por orden con GET_LOCK. Un fallo al liberar el bloqueo NUNCA oculta el error original ni cambia el resultado: se destruye la conexión (el servidor libera el bloqueo al cerrarla)
   *  y, si el trabajo terminó bien, el resultado lleva `warning: 'LOCK_RELEASE_FAILED'`. */
  // API-18D: la espera por un hueco es EN MEMORIA y ocurre ANTES de tomar conexión alguna (ver link-slots.ts: `link` retiene una conexión y pide otra).
  function link(scope: Scope, externalOrderId: string): Promise<LinkResult> { return slots.run(() => linkConLock(scope, externalOrderId)); }
  async function linkConLock(scope: Scope, externalOrderId: string): Promise<LinkResult> {
    const conn = await pool.getConnection();
    const lockName = `ps12:${hex(JSON.stringify([scope.environment, scope.tenantId, scope.clientId, scope.integrationId, externalOrderId])).slice(0, 48)}`;
    let locked = false; let releaseFailed = false; let outcome: LinkResult | undefined;
    try {
      const [[lk]] = await conn.query<RowDataPacket[]>('SELECT GET_LOCK(?, 10) AS ok', [lockName]);
      if (Number(lk.ok) !== 1) return { state: 'LOCK_TIMEOUT' };
      locked = true;
      outcome = await linkLocked(conn, scope, externalOrderId);
    } finally {
      if (locked) {
        try { const [[rel]] = await conn.query<RowDataPacket[]>('SELECT RELEASE_LOCK(?) AS ok', [lockName]); if (Number(rel.ok) !== 1) releaseFailed = true; }
        catch { releaseFailed = true; }
      }
      if (releaseFailed) conn.destroy(); else conn.release();
    }
    return releaseFailed ? { ...outcome!, warning: 'LOCK_RELEASE_FAILED' } : outcome!;
  }

  /** Estado real para el GET. Nunca afirma entrega: `confirmsDelivery` es siempre false (Cerrado/Descargado no prueban entrega aceptada). */
  async function status(scope: Scope, externalOrderId: string, view: OrderView): Promise<Record<string, unknown>> {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT l.empresa_id, l.solicitud_id, l.cancellation_requested_at, l.cancellation_resolution, s.estado AS sol_estado, s.plan_id AS plan_id, p.estado AS plan_estado
         FROM ${t('tms_links')} l
         JOIN \`${schema}\`.ps_api01_orders o ON o.environment=l.environment AND o.tenant_id=l.tenant_id AND o.client_id=l.client_id AND o.integration_id=l.integration_id AND o.id=l.order_id
         LEFT JOIN tms_solicitudes_cliente s ON s.empresa_id=l.empresa_id AND s.id=l.solicitud_id
         LEFT JOIN tms_planes_viaje p ON p.empresa_id=s.empresa_id AND p.id=s.plan_id
        WHERE l.environment=? AND l.tenant_id=? AND l.client_id=? AND l.integration_id=? AND o.external_order_id=?`, [...ns(scope), Buffer.from(externalOrderId)]);
    const cancellationAsked = view.provisionalStatus === 'CANCELLATION_REQUESTED' || view.provisionalStatus === 'CANCELLED';
    if (!rows.length || rows[0].solicitud_id == null) {   // sin vínculo, o reclamo pendiente que aún no se completó: NO se simula una solicitud
      // API-24: una orden que el TMS RECHAZÓ (BLOQUEADA) o cuyos reintentos se AGOTARON necesita revisión humana: se informa REVIEW_REQUIRED con un código, en vez de aparentar «RECIBIDA» indefinidamente.
      // Una cancelación pedida tiene prioridad (la orden ya no se vinculará). Solo se exponen códigos acotados, nunca el mensaje del TMS.
      const [jobs] = await pool.execute<RowDataPacket[]>(`SELECT j.status, j.last_outcome FROM \`${schema}\`.ps_api13_link_jobs j JOIN \`${schema}\`.ps_api01_orders o ON o.environment=j.environment AND o.tenant_id=j.tenant_id AND o.client_id=j.client_id AND o.integration_id=j.integration_id AND o.id=j.order_id WHERE j.environment=? AND j.tenant_id=? AND j.client_id=? AND j.integration_id=? AND o.external_order_id=?`, [...ns(scope), Buffer.from(externalOrderId)]);
      const jobStatus = jobs.length === 1 ? String(jobs[0].status) : null;
      if (!cancellationAsked && (jobStatus === 'BLOCKED' || jobStatus === 'EXHAUSTED')) {
        const outcome = typeof jobs[0].last_outcome === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/.test(jobs[0].last_outcome) ? jobs[0].last_outcome : 'UNSPECIFIED';
        return { labProposal: true, proposedStatus: 'REVIEW_REQUIRED', confirmsDelivery: false, tms: { linked: false, linkIssue: { status: jobStatus, code: outcome } } };
      }
      return { labProposal: true, proposedStatus: 'RECEIVED', confirmsDelivery: false, tms: { linked: false },
        ...(cancellationAsked ? { cancellation: { requested: true, automatic: false, assessment: 'REQUESTED_NOT_LINKED' } } : {}) };
    }
    const r = rows[0];
    const projection = projectExternalStatus(String(r.sol_estado ?? ''), r.plan_estado == null ? null : String(r.plan_estado));
    // API-25: evidencia de entrega INTERNA (confirmaciones del piloto por parada). Solo informativa: `confirmsDelivery` sigue siendo false y nada se publica mientras D13 esté pendiente.
    // Consultas acotadas por la empresa del vínculo y por el plan de ESA solicitud; si la tabla de confirmaciones aún no existe en este entorno, se informa «UNAVAILABLE» (nunca «sin entregas»).
    let deliveryEvidence: Record<string, unknown> | undefined;
    if (r.plan_estado != null && r.plan_id != null) {
      try {
        const [stops] = await pool.execute<RowDataPacket[]>('SELECT pp.id, pp.tipo FROM tms_plan_paradas pp JOIN tms_planes_viaje p ON p.id=pp.plan_id WHERE p.empresa_id=? AND p.id=?', [r.empresa_id, r.plan_id]);
        const [confs] = await pool.execute<RowDataPacket[]>('SELECT parada_id, resultado, revision, evidencia_id FROM tms_parada_confirmaciones WHERE empresa_id=? AND plan_id=?', [r.empresa_id, r.plan_id]);
        deliveryEvidence = { ...assessDeliveryEvidence(stops.map((x) => ({ id: Number(x.id), type: String(x.tipo) })),
          confs.map((x) => ({ stopId: Number(x.parada_id), result: String(x.resultado), revision: String(x.revision), hasEvidence: Number(x.evidencia_id) > 0 }))) };
      } catch (error) {
        if ((error as { code?: string })?.code !== 'ER_NO_SUCH_TABLE') throw error;
        deliveryEvidence = { ...deliveryEvidenceUnavailable() };
      }
    }
    return {
      labProposal: true, proposedStatus: projection.status, confirmsDelivery: false,
      tms: { linked: true, requestState: r.sol_estado == null ? null : String(r.sol_estado), scheduled: r.plan_estado != null, ...(deliveryEvidence ? { deliveryEvidence } : {}) },
      ...(cancellationAsked ? { cancellation: { requested: true, automatic: false, assessment: assessCancellation(String(r.sol_estado ?? ''), r.plan_estado == null ? null : String(r.plan_estado)).verdict,
        // Resultado de la revisión de Operaciones: PENDING hasta que una persona la resuelva (quién y cuándo NO se exponen a PriceSmart).
        resolution: r.cancellation_resolution === 'EXECUTED' || r.cancellation_resolution === 'NOT_EXECUTED' ? String(r.cancellation_resolution) : 'PENDING' } } : {}),
    };
  }

  /** Solicitud de cancelación: SOLO deja constancia (vínculo + auditoría). No cancela solicitudes, planes ni viajes: lo decide Operaciones. */
  async function noteCancellation(scope: Scope, externalOrderId: string): Promise<void> {
    const join = `${t('tms_links')} l JOIN \`${schema}\`.ps_api01_orders o ON o.environment=l.environment AND o.tenant_id=l.tenant_id AND o.client_id=l.client_id AND o.integration_id=l.integration_id AND o.id=l.order_id`;
    const [rows] = await pool.execute<RowDataPacket[]>(`SELECT l.empresa_id, l.solicitud_id, l.order_id FROM ${join} WHERE l.environment=? AND l.tenant_id=? AND l.client_id=? AND l.integration_id=? AND o.external_order_id=? AND l.solicitud_id IS NOT NULL`, [...ns(scope), Buffer.from(externalOrderId)]);
    if (!rows.length) return;
    // API-23 (corrección tras auditoría): la constancia en el vínculo y su auditoría se confirman en UNA MISMA transacción.
    //  · Si la auditoría falla, TODO se revierte (el vínculo vuelve a «sin constancia») y la excepción llega al consumidor, que reintenta: nunca queda una constancia sin auditoría ni se marca DONE.
    //  · Idempotente y seguro con consumidores concurrentes: la lectura con bloqueo (FOR UPDATE) serializa la fila del vínculo; solo quien la encuentra sin constancia la fija y audita; los demás esperan a que confirme y no hacen nada.
    //  · Se usa `registrarAuditoriaTx` (propaga el error); `registrarAuditoria` lo ocultaría. Aislamiento: la lectura y el UPDATE siguen acotados por entorno, empresa, cliente e integración.
    // Contención entre consumidores: InnoDB puede abortar al perdedor con ER_CHECKREAD (instantánea de aislamiento de MariaDB 11.8) o con un deadlock; ninguno ha escrito nada (se revierte). Se reintenta en una transacción NUEVA,
    // que ya ve la constancia confirmada y no hace nada. Cualquier otro error (p. ej. la auditoría) se propaga al consumidor sin reintento local.
    for (let attempt = 1; ; attempt++) {
      const conn = await pool.getConnection(); let active = false; let broken = false; let committing = false;
      try {
        await conn.beginTransaction(); active = true;
        // Lectura con bloqueo de la fila del vínculo y UPDATE por clave (sin JOIN: el UPDATE con JOIN fallaba con ER_CHECKREAD bajo concurrencia). El reintento de abajo cubre la contención restante.
        const key = [...ns(scope), rows[0].order_id];
        const [locked] = await conn.execute<RowDataPacket[]>(`SELECT cancellation_requested_at FROM ${t('tms_links')} WHERE ${where} AND order_id=? FOR UPDATE`, key);
        const first = locked.length === 1 && locked[0].cancellation_requested_at == null;
        if (first) await conn.execute(`UPDATE ${t('tms_links')} SET cancellation_requested_at = UTC_TIMESTAMP(6) WHERE ${where} AND order_id=?`, key);
        if (first) {
          await auditTx(conn, { empresaId: Number(rows[0].empresa_id), usuario: 'integracion:pricesmart-laboratorio', accion: 'pricesmart_cancelacion_solicitada', modulo: 'tms',
            detalle: `PriceSmart solicitó cancelar el pedido ${externalOrderId} (solicitud TMS #${rows[0].solicitud_id}). Sin acción automática: requiere decisión de Operaciones.` });
        }
        committing = true; await conn.commit(); committing = false; active = false;
        return;
      } catch (error) {
        if (active) { try { await conn.rollback(); } catch { broken = true; } }
        // API-18D: un COMMIT de resultado INCIERTO jamás se reintenta (pudo haberse confirmado): el error llega al llamador.
        if (committing) throw error;
        const code = (error as { code?: string })?.code;
        if (attempt < 5 && (code === 'ER_CHECKREAD' || code === 'ER_LOCK_DEADLOCK' || code === 'ER_LOCK_WAIT_TIMEOUT')) continue;
        throw error;
      } finally { if (broken) conn.destroy(); else conn.release(); }
    }
  }
  return { link, status, noteCancellation };
}
