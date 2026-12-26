import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { homologacionActiva } from "@/lib/homologacion/estado";
import { getPool } from "@/lib/db";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { createHash } from "node:crypto";
import { canonico } from "../../../scripts/prototipos/mil-cont04/hechos.mjs";

type Operacion = { empresaId: number; requerimientoId: number; lineaId: number; actorId: number; version: number; clave: string; hecho: unknown };

/** Solo laboratorio: no es autorización ni debe conectarse a rutas. La conexión es siempre propia. */
export async function registrarRecepcionEnLaboratorio(op: Operacion): Promise<{ id: string; repetido: boolean }> {
  if (!(homologacionActiva() && process.env.MIL_LAB_PERFIL === "homologacion-servidor") && (process.env.MIL04_LAB !== "aislado-3407" || !/^mil04_lab_[a-f0-9]{32}$/.test(process.env.MIL04_DB ?? ""))) throw new Error("SOLO_LABORATORIO");
  for (const v of [op.empresaId, op.requerimientoId, op.lineaId, op.actorId, op.version]) if (!Number.isSafeInteger(v) || v < 1 || v > 2147483647) throw new Error("AMBITO_INVALIDO");
  if (!op || Object.keys(op).some(k => !["empresaId", "requerimientoId", "lineaId", "actorId", "version", "clave", "hecho"].includes(k)) || typeof op.clave !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(op.clave)) throw new Error("ENTRADA_INVALIDA");
  const canon = canonico(op.hecho, { empresa: op.empresaId, requerimiento: op.requerimientoId, linea: op.lineaId, actor: op.actorId, version: op.version });
  const hecho = JSON.parse(canon).hecho as { tipo: string };
  const huella = createHash("sha256").update(canon, "utf8").digest();
  const contenido = JSON.stringify(hecho);
  const conn: PoolConnection = await getPool().getConnection();
  let estado: "incierto" | "activa" | "limpia" = "incierto";
  try {
    const [[comprobacion]] = await conn.query<RowDataPacket[]>("SELECT @@in_transaction AS activa, DATABASE() AS esquema");
    if (Number(comprobacion.activa) !== 0 || comprobacion.esquema !== process.env.MIL04_DB) throw new Error("CONEXION_NO_AISLADA");
    await conn.beginTransaction(); estado = "activa";
    const [requerimientos] = await conn.execute<RowDataPacket[]>("SELECT estado,version FROM compras_requerimientos WHERE empresa_id=? AND id=? FOR UPDATE", [op.empresaId, op.requerimientoId]);
    const [lineas] = await conn.execute<RowDataPacket[]>("SELECT id FROM compras_requerimiento_lineas WHERE empresa_id=? AND requerimiento_id=? AND id=? FOR UPDATE", [op.empresaId, op.requerimientoId, op.lineaId]);
    if (requerimientos.length !== 1 || lineas.length !== 1) throw new Error("FUERA_DE_AMBITO");
    const params = [op.empresaId, op.requerimientoId, op.lineaId, op.actorId, op.clave];
    const [prev] = await conn.execute<RowDataPacket[]>("SELECT huella,CAST(evento_id AS CHAR) AS evento_id FROM mil04_idempotencia_lab WHERE empresa_id=? AND requerimiento_id=? AND linea_id=? AND actor_id=? AND clave=?", params);
    let result: { id: string; repetido: boolean };
    if (prev.length) {
      if (!Buffer.isBuffer(prev[0].huella) || !prev[0].huella.equals(huella)) throw new Error("IDEMPOTENCIA_CONFLICTO");
      result = { id: String(prev[0].evento_id), repetido: true };
    } else {
      if (requerimientos[0].estado !== "Autorizada" || Number(requerimientos[0].version) !== op.version) throw new Error("VERSION_DESACTUALIZADA");
      await conn.execute("INSERT INTO mil04_eventos_lab (empresa_id,requerimiento_id,linea_id,actor_id,version_requerimiento,tipo,contenido) VALUES (?,?,?,?,?,?,?)", [op.empresaId, op.requerimientoId, op.lineaId, op.actorId, op.version, hecho.tipo, contenido]);
      const [[fila]] = await conn.query<RowDataPacket[]>("SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id");
      const id = String(fila.id);
      await conn.execute("INSERT INTO mil04_idempotencia_lab (empresa_id,requerimiento_id,linea_id,actor_id,clave,huella,evento_id) VALUES (?,?,?,?,?,?,?)", [...params, huella, id]);
      await registrarAuditoriaTx(conn, { empresaId: op.empresaId, usuario: String(op.actorId), accion: "mil04_recepcion_lab", modulo: "compras", detalle: JSON.stringify({ eventoId: id }) });
      result = { id, repetido: false };
    }
    estado = "incierto"; // Un error de commit no demuestra si se confirmó.
    await conn.commit(); estado = "limpia";
    return result;
  } catch (error) {
    if (estado === "activa") { estado = "incierto"; await conn.rollback(); estado = "limpia"; }
    throw error;
  } finally {
    if (estado === "limpia") conn.release(); else conn.destroy();
  }
}
