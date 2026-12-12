import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket, type ResultSetHeader } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => m.pool }));
import { asignarEntidadFiscalViaje } from "./atribucion-fiscal-viaje";
import { conTransaccionFiscal } from "@/lib/contabilidad/fiscal-transaccion";
import { registrarEstadoReportesFiscalTx } from "@/lib/contabilidad/estado-reportes-fiscal";

const archivo = process.env.MIL_FISCAL_TX_LAB;
type Entorno = { db: string; token: string; empresa: number; usuario: number; cliente: number; entidad: number; plan: number };
let e: Entorno;
describe.skipIf(!archivo)("atribución fiscal en esquema real MariaDB desechable", { timeout: 30000 }, () => {
  beforeAll(async () => {
    e = JSON.parse(readFileSync(archivo!, "utf8")) as Entorno;
    if (!/^rep_sem_arnes_[a-f0-9]{12}$/.test(e.db) || !/^[a-f0-9]{32}$/.test(e.token)) throw new Error("Identidad de laboratorio inválida");
    m.pool = mysql.createPool({ host: "127.0.0.1", port: 3407, user: "root", password: "", database: e.db, connectionLimit: 2 });
    const [rows] = await m.pool.query<RowDataPacket[]>("SELECT VERSION() version, @@datadir datadir, token FROM rep_arnes_identidad");
    if (!String(rows[0]?.version).startsWith("11.8.9-") || !String(rows[0]?.datadir).includes("mil-fiscal-tx01-mariadb") || rows[0]?.token !== e.token) throw new Error("Servidor o base no autorizados");
    for (const sql of readFileSync("sql/migrate-2026-12-fiscal-estado-reportes.sql", "utf8").split(";").map(x => x.trim()).filter(Boolean)) await m.pool.query(sql);
    await m.pool.query("INSERT INTO cont_fiscal_autoridades(empresa_id,usuario_id,activa) VALUES(?,?,1) ON DUPLICATE KEY UPDATE activa=1", [e.empresa, e.usuario]);
    const c = await m.pool.getConnection();
    try { await c.beginTransaction(); await registrarEstadoReportesFiscalTx(c, { empresaId: e.empresa, actorId: e.usuario, estado: "HABILITADO", versionEsperada: 0, motivo: "Laboratorio sintético" }); await c.commit(); }
    catch (error) { await c.rollback(); throw error; } finally { c.release(); }
  });
  afterAll(async () => { await m.pool?.end(); });
  it("asigna un viaje sin clasificar y escribe historial", async () => {
    await asignarEntidadFiscalViaje({ empresaId: e.empresa, usuarioId: e.usuario, planId: e.plan, entidadId: e.entidad, motivo: "Clasificación sintética" });
    const [r] = await m.pool!.query<RowDataPacket[]>("SELECT p.entidad_fiscal_id, h.entidad_anterior_id, h.entidad_nueva_id FROM tms_planes_viaje p JOIN tms_viaje_atribucion_fiscal_historial h ON h.plan_id=p.id AND h.empresa_id=p.empresa_id WHERE p.empresa_id=? AND p.id=?", [e.empresa, e.plan]);
    expect(r).toHaveLength(1); expect(r[0]).toMatchObject({ entidad_fiscal_id: e.entidad, entidad_anterior_id: null, entidad_nueva_id: e.entidad });
  });
  it("serializa la transición y permite operar deshabilitado sin reportes ni vínculos", async () => {
    let entrar!: () => void, continuar!: () => void;
    const dentro = new Promise<void>(resolve => { entrar = resolve; });
    const puerta = new Promise<void>(resolve => { continuar = resolve; });
    const activa = conTransaccionFiscal({ empresaId: e.empresa, usuarioId: e.usuario, accion: "gestion", viajes: [e.plan], cabeceras: [] }, async () => { entrar(); await puerta; });
    await dentro;
    let terminado = false;
    const transicion = (async () => { const c = await m.pool!.getConnection(); try { await c.beginTransaction(); await registrarEstadoReportesFiscalTx(c, { empresaId: e.empresa, actorId: e.usuario, estado: "DESHABILITADO", versionEsperada: 1, motivo: "Cambio sintético" }); await c.commit(); terminado = true; } catch (error) { await c.rollback(); throw error; } finally { c.release(); } })();
    try {
      await new Promise(resolve => setTimeout(resolve, 200)); expect(terminado).toBe(false);
      continuar(); await activa; await transicion;
      const [nueva] = await m.pool!.query<ResultSetHeader>("INSERT INTO cont_entidades(empresa_id,codigo,nombre) VALUES (?, 'TXALT', 'Alternativa sintética')", [e.empresa]);
      const alternativa = Number(nueva.insertId);
      await m.pool!.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES(?,?,?,1,?,1,1,1)", [e.empresa, alternativa, e.usuario, e.usuario]);
      await m.pool!.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES(?,?,?,1)", [e.empresa, e.cliente, alternativa]);
      await asignarEntidadFiscalViaje({ empresaId: e.empresa, usuarioId: e.usuario, planId: e.plan, entidadId: alternativa, motivo: "Operación sintética" });
      const [estado] = await m.pool!.query<RowDataPacket[]>("SELECT entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id=? AND id=?", [e.empresa, e.plan]);
      expect(Number(estado[0].entidad_fiscal_id)).toBe(alternativa);
      await asignarEntidadFiscalViaje({ empresaId: e.empresa, usuarioId: e.usuario, planId: e.plan, entidadId: e.entidad, motivo: "Restauración sintética" });
    } finally {
      continuar(); await activa.catch(() => undefined); await transicion.catch(() => undefined);
      const c = await m.pool!.getConnection(); try { await c.beginTransaction(); await registrarEstadoReportesFiscalTx(c, { empresaId: e.empresa, actorId: e.usuario, estado: "HABILITADO", versionEsperada: 2, motivo: "Restaurar laboratorio" }); await c.commit(); } finally { c.release(); }
    }
  });
  it("revierte la escritura y devuelve la conexión al pool", async () => {
    await expect(conTransaccionFiscal({ empresaId: e.empresa, usuarioId: e.usuario, accion: "gestion", viajes: [e.plan], cabeceras: [] }, async ({ conexion }) => {
      await conexion.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=NULL WHERE empresa_id=? AND id=?", [e.empresa, e.plan]); throw new Error("rollback sintético");
    })).rejects.toThrow("rollback sintético");
    const c = await m.pool!.getConnection(); try { const [r] = await c.query<RowDataPacket[]>("SELECT entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id=? AND id=?", [e.empresa, e.plan]); expect(Number(r[0].entidad_fiscal_id)).toBe(e.entidad); } finally { c.release(); }
  });
  it("rechaza reclasificación con línea vigente del esquema real de Reportes", async () => {
    const [ent] = await m.pool!.query<ResultSetHeader>("INSERT INTO cont_entidades(empresa_id,codigo,nombre) VALUES (?, 'TX02', 'Entidad sintética')", [e.empresa]);
    const destino = Number(ent.insertId);
    await m.pool!.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES(?,?,?,1,?,1,1,1)", [e.empresa, destino, e.usuario, e.usuario]);
    await m.pool!.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES(?,?,?,1)", [e.empresa, e.cliente, destino]);
    const [pl] = await m.pool!.query<ResultSetHeader>("INSERT INTO rep_plantillas(empresa_id,cliente_tms_id,codigo,nombre,columnas_json) VALUES(?,?, 'TX', 'Plantilla sintética', ?)", [e.empresa, e.cliente, '["fecha"]']);
    await m.pool!.query("INSERT INTO rep_plantilla_entidades(empresa_id,plantilla_id,entidad_id) VALUES(?,?,?)", [e.empresa, pl.insertId, e.entidad]);
    const [rep] = await m.pool!.query<ResultSetHeader>("INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,entidad_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES(?,?,?,?,'2026-12-01','2026-12-15','clave_sintetica_tx','0123456789012345678901234567890123456789012345678901234567890123',?)", [e.empresa, e.cliente, pl.insertId, e.entidad, e.usuario]);
    await m.pool!.query("INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,creado_por) VALUES(?,?,?,?,?,'TX','2026-12-07','Cerrado',NOW(),?)", [e.empresa, rep.insertId, e.cliente, pl.insertId, e.plan, e.usuario]);
    await expect(asignarEntidadFiscalViaje({ empresaId: e.empresa, usuarioId: e.usuario, planId: e.plan, entidadId: destino, motivo: "Reclasificación sintética" })).rejects.toMatchObject({ status: 409 });
    const [p] = await m.pool!.query<RowDataPacket[]>("SELECT entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id=? AND id=?", [e.empresa, e.plan]);
    expect(Number(p[0].entidad_fiscal_id)).toBe(e.entidad);
  });
  it("rechaza estado deshabilitado si existen reportes, aun con una declaración inconsistente", async () => {
    await m.pool!.query("UPDATE cont_fiscal_estado_reportes SET estado='DESHABILITADO' WHERE empresa_id=?", [e.empresa]);
    try {
      await expect(asignarEntidadFiscalViaje({ empresaId: e.empresa, usuarioId: e.usuario, planId: e.plan, entidadId: e.entidad, motivo: "Estado inconsistente" })).rejects.toMatchObject({ codigo: "CONFLICTO" });
    } finally { await m.pool!.query("UPDATE cont_fiscal_estado_reportes SET estado='HABILITADO' WHERE empresa_id=?", [e.empresa]); }
  });
  it("revocación impide la siguiente operación", async () => {
    await m.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [e.empresa, e.entidad, e.usuario]);
    try { await expect(asignarEntidadFiscalViaje({ empresaId: e.empresa, usuarioId: e.usuario, planId: e.plan, entidadId: e.entidad, motivo: "Intento sintético" })).rejects.toMatchObject({ codigo: "NO_AUTORIZADO" }); }
    finally { await m.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [e.empresa, e.entidad, e.usuario]); }
  });
  it("la revocación espera a la transacción activa y se aplica a la siguiente", async () => {
    let entrar!: () => void, continuar!: () => void;
    const dentro = new Promise<void>(resolve => { entrar = resolve; });
    const puerta = new Promise<void>(resolve => { continuar = resolve; });
    const activa = conTransaccionFiscal({ empresaId: e.empresa, usuarioId: e.usuario, accion: "gestion", viajes: [e.plan], cabeceras: [] }, async () => { entrar(); await puerta; });
    await dentro;
    let revocada = false;
    const revocar = m.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [e.empresa, e.entidad, e.usuario]).then(() => { revocada = true; });
    try {
      await new Promise(resolve => setTimeout(resolve, 200)); expect(revocada).toBe(false);
      continuar(); await activa; await revocar;
      await expect(asignarEntidadFiscalViaje({ empresaId: e.empresa, usuarioId: e.usuario, planId: e.plan, entidadId: e.entidad, motivo: "Prueba revocación" })).rejects.toMatchObject({ codigo: "NO_AUTORIZADO" });
    } finally {
      continuar(); await activa.catch(() => undefined); await revocar.catch(() => undefined);
      await m.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [e.empresa, e.entidad, e.usuario]);
    }
  });
});
