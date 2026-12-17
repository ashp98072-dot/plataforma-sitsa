import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { bloquearAmbito, type AmbitoContable } from "./ambito";
import { asientoSchema, registrarAsientoTx } from "./asientos";
import { ORIGEN_TIPO, TIPO_GENERAL, claveEventoContable, claveEventoGeneral, crearSnapshotContable, huellaContable, type TipoEvento } from "./evento-snapshot";
import { registrarAuditoriaTx } from "@/lib/auditoria";

export class EventoContableInvalido extends Error { readonly status = 409; }
type EntradaEvento = {
  facturaId: number; tipo: TipoEvento; eventoOrigenId?: number | null;
  snapshot: unknown; asiento: z.input<typeof asientoSchema>;
};
/** Infraestructura sin callers productivos. Requiere transacción externa; todo error obliga al llamador a rollback.
 * COBRO_CONFIRMADO está reservado pero bloqueado hasta PR B/D: no se aceptan referencias sin FK.
 */
export async function registrarEventoContableTx(conn: PoolConnection, empresaId: number, usuario: string, ambito: AmbitoContable, input: EntradaEvento) {
  const facturaId = z.number().int().positive().max(2147483647).parse(input.facturaId);
  if (input.tipo === "COBRO_CONFIRMADO") throw new EventoContableInvalido("Confirmaciones bancarias no implementadas en PR A.");
  const origen = input.eventoOrigenId ?? null;
  if ((input.tipo === "RETENCION_NO_EMITIDA") !== (origen !== null)) throw new EventoContableInvalido("Origen incompatible con el tipo de evento.");
  const snapshot = crearSnapshotContable(input.snapshot);
  const asiento = asientoSchema.parse(input.asiento);
  const clave = claveEventoContable(input.tipo, origen ?? facturaId);
  // Número/glosa identifican la representación, no el contenido económico del reintento.
  const huella = huellaContable({ empresaId, entidadId: ambito.entidadId, facturaId, tipo: input.tipo, origen,
    snapshot, fecha: asiento.fecha, lineas: asiento.lineas });
  await bloquearAmbito(conn, empresaId, ambito, true);
  const [previos] = await conn.query<RowDataPacket[]>(
    "SELECT id, asiento_id, huella FROM cont_eventos WHERE empresa_id = ? AND entidad_id = ? AND clave_evento = ? FOR UPDATE",
    [empresaId, ambito.entidadId, clave]);
  if (previos.length) {
    if (previos[0].huella !== huella) throw new EventoContableInvalido("La clave ya existe con contenido diferente.");
    return { eventoId: Number(previos[0].id), asientoId: Number(previos[0].asiento_id), reutilizado: true };
  }
  const [facturas] = await conn.query<RowDataPacket[]>(
    "SELECT id FROM fact_facturas WHERE empresa_id = ? AND entidad_id = ? AND id = ? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
  if (facturas.length !== 1) throw new EventoContableInvalido("Factura fuera del ámbito contable.");
  if (origen !== null) {
    const [eventos] = await conn.query<RowDataPacket[]>(
      "SELECT id FROM cont_eventos WHERE empresa_id = ? AND entidad_id = ? AND factura_id = ? AND id = ? AND tipo_evento = 'FACTURA_EMITIDA' FOR UPDATE",
      [empresaId, ambito.entidadId, facturaId, origen]);
    if (eventos.length !== 1) throw new EventoContableInvalido("Evento de venta origen no disponible en este ámbito/factura.");
  }
  const asientoId = await registrarAsientoTx(conn, empresaId, usuario, asiento, ambito, { escritorAutorizado: "MOTOR_EVENTOS" });
  const [r] = await conn.execute<ResultSetHeader>(
    `INSERT INTO cont_eventos (empresa_id, entidad_id, factura_id, tipo_evento, evento_origen_id, asiento_id,
      clave_evento, huella, fecha_contable, datos_snapshot, creado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [empresaId, ambito.entidadId, facturaId, input.tipo, origen, asientoId, clave, huella, asiento.fecha, JSON.stringify(snapshot), ambito.usuarioId]);
  await registrarAuditoriaTx(conn, { empresaId, usuario, modulo: "contabilidad", accion: "registrar_evento",
    detalle: `Evento #${r.insertId}; ${input.tipo}; factura #${facturaId}; asiento #${asientoId}.` });
  return { eventoId: Number(r.insertId), asientoId, reutilizado: false };
}

type EntradaEventoGeneral = {
  tipo: string; origen: { tipo: string; id: number }; moneda: string; reglaId?: number | null; reversoDeId?: number | null;
  snapshot: unknown; asiento: z.input<typeof asientoSchema>;
};
/** Evento económico generalizado (MIL-ACEL-04; opción B de cont_eventos). Mismo contrato que el helper de facturas: transacción EXTERNA, cualquier error obliga al rollback del llamador.
 * Atomicidad: asiento (con validación de período y cuentas), evento y auditoría se escriben en la misma transacción. Idempotente por (tipo, origen tipado) y huella del contenido económico.
 * Un REVERSO apunta al evento revertido (a lo sumo uno por evento, garantizado por UNIQUE); nunca modifica el original. Los eventos y asientos son de solo inserción (triggers en el laboratorio). */
export async function registrarEventoGeneralTx(conn: PoolConnection, empresaId: number, usuario: string, ambito: AmbitoContable, input: EntradaEventoGeneral) {
  const tipo = TIPO_GENERAL.parse(input.tipo) as string;
  const origenTipo = ORIGEN_TIPO.parse(input.origen.tipo) as string;
  const origenId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).parse(input.origen.id);
  const moneda = z.string().regex(/^[A-Z]{3}$/).parse(input.moneda);
  const reversoDe = input.reversoDeId ?? null, reglaId = input.reglaId ?? null;
  if ((tipo === "REVERSO") !== (reversoDe !== null)) throw new EventoContableInvalido("Un REVERSO debe indicar el evento que revierte, y solo él.");
  if ((tipo === "REVERSO") === (reglaId !== null)) throw new EventoContableInvalido("Un evento nuevo exige la regla aplicada; un REVERSO no.");
  const snapshot = crearSnapshotContable(input.snapshot);
  const asiento = asientoSchema.parse(input.asiento);
  const clave = tipo === "REVERSO" ? claveEventoGeneral("REVERSO", "EVENTO", reversoDe!) : claveEventoGeneral(tipo, origenTipo, origenId);
  const huella = huellaContable({ empresaId, entidadId: ambito.entidadId, tipo, origenTipo, origenId, moneda, reglaId, reversoDe, snapshot, fecha: asiento.fecha, lineas: asiento.lineas });
  await bloquearAmbito(conn, empresaId, ambito, true);
  const [previos] = await conn.query<RowDataPacket[]>(
    "SELECT id, asiento_id, huella FROM cont_eventos WHERE empresa_id = ? AND entidad_id = ? AND clave_evento = ? FOR UPDATE", [empresaId, ambito.entidadId, clave]);
  if (previos.length) {
    if (previos[0].huella !== huella) throw new EventoContableInvalido("La clave ya existe con contenido diferente.");
    return { eventoId: Number(previos[0].id), asientoId: Number(previos[0].asiento_id), reutilizado: true };
  }
  if (reglaId !== null) {
    const [reglas] = await conn.query<RowDataPacket[]>("SELECT id FROM cont_reglas WHERE empresa_id = ? AND entidad_id = ? AND id = ? AND tipo_evento = ? FOR UPDATE", [empresaId, ambito.entidadId, reglaId, tipo]);
    if (reglas.length !== 1) throw new EventoContableInvalido("Regla fuera del ámbito contable o de otro tipo de evento.");
  }
  if (reversoDe !== null) {
    const [orig] = await conn.query<RowDataPacket[]>("SELECT id, tipo_evento FROM cont_eventos WHERE empresa_id = ? AND entidad_id = ? AND id = ? FOR UPDATE", [empresaId, ambito.entidadId, reversoDe]);
    if (orig.length !== 1) throw new EventoContableInvalido("Evento a revertir fuera del ámbito contable.");
    if (orig[0].tipo_evento === "REVERSO") throw new EventoContableInvalido("Un reverso no se revierte: registra el hecho de nuevo.");
  }
  const asientoId = await registrarAsientoTx(conn, empresaId, usuario, asiento, ambito, { escritorAutorizado: "MOTOR_EVENTOS" });
  const [r] = await conn.execute<ResultSetHeader>(
    `INSERT INTO cont_eventos (empresa_id, entidad_id, factura_id, tipo_evento, evento_origen_id, origen_tipo, origen_id, reverso_de_id, moneda, regla_id, asiento_id,
      clave_evento, huella, fecha_contable, datos_snapshot, creado_por) VALUES (?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [empresaId, ambito.entidadId, tipo, origenTipo, origenId, reversoDe, moneda, reglaId, asientoId, clave, huella, asiento.fecha, JSON.stringify(snapshot), ambito.usuarioId]);
  await registrarAuditoriaTx(conn, { empresaId, usuario, modulo: "contabilidad", accion: tipo === "REVERSO" ? "registrar_reverso" : "registrar_evento",
    detalle: `Evento #${r.insertId}; ${tipo}; origen ${origenTipo}#${origenId}; asiento #${asientoId}${reversoDe ? `; revierte evento #${reversoDe}` : ""}.` });
  return { eventoId: Number(r.insertId), asientoId, reutilizado: false };
}
