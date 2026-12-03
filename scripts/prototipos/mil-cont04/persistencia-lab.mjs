import { canonico, huella, validarHecho } from './hechos.mjs';

// SOLO laboratorio sintético: no es una guarda de seguridad productiva.
export async function registrarLab(conn, ambito, clave, entrada) {
  if (process.env.MIL04_LAB !== 'aislado-3407' || !/^mil04_lab_[a-f0-9]{32}$/.test(process.env.MIL04_DB ?? '')) throw Error('SOLO_LABORATORIO');
  if (typeof clave !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(clave)) throw Error('CLAVE_INVALIDA');
  const payload = validarHecho(entrada);
  const hash = Buffer.from(huella(entrada, ambito), 'hex');
  canonico(entrada, ambito);
  await conn.beginTransaction();
  try {
    const [req] = await conn.execute('SELECT estado,version FROM compras_requerimientos WHERE empresa_id=? AND id=? FOR UPDATE', [ambito.empresa, ambito.requerimiento]);
    if (req.length !== 1) throw Error('FUERA_DE_AMBITO');
    const [lineas] = await conn.execute('SELECT id FROM compras_requerimiento_lineas WHERE empresa_id=? AND requerimiento_id=? AND id=? FOR UPDATE', [ambito.empresa, ambito.requerimiento, ambito.linea]);
    if (lineas.length !== 1) throw Error('FUERA_DE_AMBITO');
    const params = [ambito.empresa, ambito.requerimiento, ambito.linea, ambito.actor, clave];
    const [prev] = await conn.execute('SELECT huella,CAST(evento_id AS CHAR) AS evento_id FROM mil04_idempotencia_lab WHERE empresa_id=? AND requerimiento_id=? AND linea_id=? AND actor_id=? AND clave=?', params);
    if (prev.length) {
      if (!prev[0].huella.equals(hash)) throw Error('IDEMPOTENCIA_CONFLICTO');
      await conn.commit(); return { id: prev[0].evento_id, repetido: true };
    }
    if (req[0].estado !== 'Autorizada' || req[0].version !== ambito.version) throw Error('VERSION_DESACTUALIZADA');
    await conn.execute('INSERT INTO mil04_eventos_lab (empresa_id,requerimiento_id,linea_id,actor_id,version_requerimiento,tipo,contenido) VALUES (?,?,?,?,?,?,?)', [ambito.empresa, ambito.requerimiento, ambito.linea, ambito.actor, ambito.version, payload.tipo, JSON.stringify(payload)]);
    const [[{ evento_id: id }]] = await conn.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS evento_id');
    await conn.execute('INSERT INTO mil04_idempotencia_lab (empresa_id,requerimiento_id,linea_id,actor_id,clave,huella,evento_id) VALUES (?,?,?,?,?,?,?)', [...params, hash, id]);
    await conn.execute('INSERT INTO auditoria (empresa_id,usuario,accion,modulo,detalle) VALUES (?,?,?,?,?)', [ambito.empresa, String(ambito.actor), 'mil04_recepcion_lab', 'compras', JSON.stringify({ eventoId: id })]);
    await conn.commit(); return { id, repetido: false };
  } catch (e) { await conn.rollback(); throw e; }
}
