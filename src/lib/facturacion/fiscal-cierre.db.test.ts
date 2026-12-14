import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket, type ResultSetHeader } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  return { getPool: () => m.pool, query: async (sql: string, params: unknown[]) => (await (conexionFiscalActual() ?? m.pool!).query(sql, params))[0] };
});
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: async () => {} }));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: async () => {} }));
import { crearFactura, actualizarFacturaBorrador, emitirFactura, anularFactura } from "./facturas";
import { asignarEntidadFiscalViaje } from "@/lib/tms/atribucion-fiscal-viaje";

const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_PORT || process.env.REP_DB_SOCKET);
type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<{ db: string; token: string }>;
  eliminarEntorno(e: { db: string; token: string }): Promise<void>;
  instalarModelo(db: string): void; instalarTarifas(db: string): void; instalarEconomia(db: string): void; instalarExportaciones(db: string): void;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string };
  fixtures(c: Pool, modo: string): Record<string, (...args: number[]) => Promise<number>>;
};

describe.skipIf(!habilitado)("Facturación fiscal: escritores reales en MariaDB desechable", { timeout: 120_000 }, () => {
  let ent: Entorno, amb: { db: string; token: string }, pool: Pool;
  let empresa: number, usuario: number, cliente: number, clienteTms: number, entidad: number, otra: number;
  const actor = () => ({ empresaId: empresa, usuarioId: usuario, usuario: "fixture" });
  let fx: Record<string, (...args: number[]) => Promise<number>>;
  const crearViaje = async (entidadId = entidad) => {
    const id = await fx.plan(empresa, clienteTms);
    await pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=?, tarifa_comercial=100, tarifa_moneda_historico='GTQ', ruta_codigo_historico='RUTA-LAB' WHERE id=?", [entidadId, id]);
    return id;
  };
  const datos = (ids: number[], entidadId = entidad) => ({
    clienteId: cliente, entidadId, condicionPago: "CREDITO" as const,
    planes: ids.map(planId => ({ planId, precioIncluyeIva: true })),
    lineas: [{ planIds: ids, cantidad: 1, descripcion: "Servicio sintético", precioUnitario: 100, clasificacion: "SERVICIO" as const, precioIncluyeIva: true }],
  });
  beforeAll(async () => {
    ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno;
    amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/fiscal-fact" });
    ent.instalarModelo(amb.db); ent.instalarTarifas(amb.db); ent.instalarEconomia(amb.db); ent.instalarExportaciones(amb.db);
    const cfg = ent.configuracion();
    for (const nombre of ["fiscal-fuente-preparada", "fiscal-permisos-b1", "fiscal-version-asignacion", "fiscal-estado-reportes", "tms-atribucion-fiscal"]) {
      const archivo = `sql/migrate-2026-12-${nombre}.sql`;
      const args = ["--no-defaults", ...(process.env.REP_LAB_SIN_TLS === "SI" ? ["--skip-ssl"] : []), ...(cfg.socketPath ? ["-S", cfg.socketPath] : ["-h", cfg.host, "-P", String(cfg.port)]), `-u${cfg.user}`, ...(cfg.password ? [`-p${cfg.password}`] : []), amb.db];
      const r = spawnSync(process.env.REP_MARIADB_CLI || "mariadb", args, { input: readFileSync(archivo), encoding: "utf8" });
      if (r.status !== 0) throw new Error(`${archivo}: ${r.stderr}`);
    }
    pool = mysql.createPool({ host: cfg.host, port: cfg.port, socketPath: cfg.socketPath, user: cfg.user, password: cfg.password, database: amb.db, connectionLimit: 10 });
    m.pool = pool; fx = ent.fixtures(pool, "real");
    empresa = await fx.empresa(); usuario = await fx.usuario(); clienteTms = await fx.clienteTms(empresa); cliente = await fx.clienteComercial(empresa, clienteTms);
    entidad = await fx.entidad(empresa); otra = await fx.entidad(empresa);
    await pool.query("INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES (?,?)", [usuario, empresa]);
    await pool.query("UPDATE usuarios SET activo=1 WHERE id=?", [usuario]);
    for (const id of [entidad, otra]) {
      await pool.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (?,?,?,1,?,1,1,1)", [empresa, id, usuario, usuario]);
      await pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (?,?,?,1)", [empresa, clienteTms, id]);
    }
    await pool.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (?,'HABILITADO',1,?)", [empresa, usuario]);
  }, 180_000);
  afterAll(async () => { await pool?.end(); if (amb) await ent.eliminarEntorno(amb); }, 120_000);

  it("crea y modifica un borrador y bloquea su reclasificación", async () => {
    const a = await crearViaje(), b = await crearViaje();
    const creado = await crearFactura(actor(), datos([a]));
    expect(creado.ok, JSON.stringify(creado)).toBe(true);
    if (!creado.ok) return;
    const editado = await actualizarFacturaBorrador(actor(), creado.facturaId, datos([a, b]));
    expect(editado.ok, JSON.stringify(editado)).toBe(true);
    const [v] = await pool.query<RowDataPacket[]>("SELECT plan_id FROM fact_factura_viajes WHERE factura_id=? ORDER BY plan_id", [creado.facturaId]);
    expect(v.map(x => Number(x.plan_id))).toEqual([a, b]);
    await expect(asignarEntidadFiscalViaje({ ...actor(), planId: a, entidadId: otra, motivo: "Prueba sintética" })).rejects.toMatchObject({ status: 409 });
    expect((await anularFactura(actor(), creado.facturaId, "Prueba sintética")).ok).toBe(true);
  });
  it("serializa dos intentos de facturar el mismo viaje", async () => {
    const id = await crearViaje();
    const resultados = await Promise.all([crearFactura(actor(), datos([id])), crearFactura(actor(), datos([id]))]);
    expect(resultados.filter(r => r.ok)).toHaveLength(1);
    const [v] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM fact_factura_viajes WHERE plan_id=?", [id]);
    expect(Number(v[0].n)).toBe(1);
  });
  it("emite el borrador conservando su ámbito y vínculo", async () => {
    const id = await crearViaje(), creada = await crearFactura(actor(), datos([id]));
    expect(creada.ok, JSON.stringify(creada)).toBe(true);
    if (!creada.ok) return;
    const resultado = await emitirFactura(actor(), creada.facturaId, { numeroFactura: `LAB-${id}`, fechaEmision: "2026-12-14" });
    expect(resultado.ok, JSON.stringify(resultado)).toBe(true);
    const [r] = await pool.query<RowDataPacket[]>("SELECT f.estado_admin, f.entidad_id, v.plan_id FROM fact_facturas f JOIN fact_factura_viajes v ON v.factura_id=f.id WHERE f.id=?", [creada.facturaId]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ estado_admin: "Emitida", entidad_id: entidad, plan_id: id });
  });
  it("serializa la creación frente a una reclasificación concurrente", async () => {
    const id = await crearViaje();
    const [factura, reclasificacion] = await Promise.allSettled([
      crearFactura(actor(), datos([id])),
      asignarEntidadFiscalViaje({ ...actor(), planId: id, entidadId: otra, motivo: "Carrera sintética" }),
    ]);
    const [estado] = await pool.query<RowDataPacket[]>(`SELECT p.entidad_fiscal_id, f.entidad_id factura_entidad
      FROM tms_planes_viaje p LEFT JOIN fact_factura_viajes v ON v.plan_id=p.id LEFT JOIN fact_facturas f ON f.id=v.factura_id WHERE p.id=?`, [id]);
    expect(estado).toHaveLength(1);
    if (estado[0].factura_entidad != null) expect(Number(estado[0].factura_entidad)).toBe(Number(estado[0].entidad_fiscal_id));
    expect(factura.status === "fulfilled" && factura.value.ok || reclasificacion.status === "fulfilled").toBe(true);
  });
  it("rechaza entidad incompatible y autorización revocada sin escribir", async () => {
    const id = await crearViaje(otra);
    expect((await crearFactura(actor(), datos([id]))).ok).toBe(false);
    await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [empresa, otra, usuario]);
    try { expect((await crearFactura(actor(), datos([id], otra))).ok).toBe(false); }
    finally { await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [empresa, otra, usuario]); }
    const [v] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM fact_factura_viajes WHERE plan_id=?", [id]);
    expect(Number(v[0].n)).toBe(0);
  });
  it("revierte la sustitución de viajes si falla la escritura de auditoría", async () => {
    const a = await crearViaje(), b = await crearViaje();
    const creada = await crearFactura(actor(), datos([a]));
    expect(creada.ok, JSON.stringify(creada)).toBe(true);
    if (!creada.ok) return;
    await pool.query("CREATE TRIGGER fiscal_test_audit_failure BEFORE INSERT ON auditoria FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fallo sintético de auditoría'");
    try { await expect(actualizarFacturaBorrador(actor(), creada.facturaId, datos([b]))).rejects.toThrow(); }
    finally { await pool.query("DROP TRIGGER fiscal_test_audit_failure"); }
    const [v] = await pool.query<RowDataPacket[]>("SELECT plan_id FROM fact_factura_viajes WHERE factura_id=?", [creada.facturaId]);
    expect(v.map(x => Number(x.plan_id))).toEqual([a]);
  });
  it("rechaza un reporte económico de otra entidad", async () => {
    const id = await crearViaje();
    const plantilla = await fx.plantilla(empresa, clienteTms);
    await fx.plantillaEntidad(empresa, plantilla, otra);
    const [cab] = await pool.query<ResultSetHeader>(`INSERT INTO rep_reportes
      (empresa_id,cliente_tms_id,plantilla_id,entidad_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por)
      VALUES (?,?,?,?,'2026-12-01','2026-12-15','fixture-incompatible',?,?)`, [empresa, clienteTms, plantilla, otra, "a".repeat(64), usuario]);
    await pool.query(`INSERT INTO rep_reporte_lineas
      (empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,creado_por)
      VALUES (?,?,?,?,?,'FIXTURE','2026-12-07','Cerrado',NOW(),?)`, [empresa, cab.insertId, clienteTms, plantilla, id, usuario]);
    const resultado = await crearFactura(actor(), datos([id]));
    expect(resultado).toMatchObject({ ok: false, status: 409 });
    const [v] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM fact_factura_viajes WHERE plan_id=?", [id]);
    expect(Number(v[0].n)).toBe(0);
  });
});
