import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  const cual = () => conexionFiscalActual() ?? m.pool!;
  return {
    getPool: () => m.pool,
    query: async (sql: string, params: unknown[] = []) => (await cual().query(sql, params))[0],
    execute: async (sql: string, params: unknown[] = []) => (await cual().execute(sql, params as never))[0],
  };
});
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: async () => {} }));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: async () => {} }));
import { crearFactura, emitirFactura, anularFactura } from "./facturas";
import { solicitarAnulacionFactura, completarAnulacionConfirmada } from "./anulacion-fiscal-solicitada";
import { instalarDependenciasFiscales } from "./fixture-fiscal-db";
import { contabilizarFacturaTx, reversarFacturaTx } from "./contabilizacion";
import { guardarCondicion, acreditarVencimiento, rectificarVencimiento, acreditarVencimientoEnEmisionTx } from "@/lib/contabilidad/cxc/condiciones";
import { crearServicioFel } from "@/lib/fel/servicio";
import { MockFelProvider } from "@/lib/fel/providers/mock";
import { guardarClasificacion, consultarEstado } from "@/lib/contabilidad/estados/estados";
import { libroMayor, balanceComprobacion } from "@/lib/contabilidad/reportes/reportes";

/**
 * MIL-ACEL-15 — 10 pruebas de aceptación de MIL-ACEL-13-03 con el escritor REAL de Facturación y el puerto de CxC (Codex). Base del arnés MIL-ACEL-06 §3: Servicio → viaje facturable → borrador → emisión → certificación SIMULADA (proveedor mock, sin red)
 * → evento económico → partida → Libro Mayor → estados financieros → anulación/reverso. Una sola contabilización por factura.
 * Datos y reglas SINTÉTICOS de laboratorio: no certifica ante la SAT ni homologa con Milenium; las reglas definitivas son de Contabilidad.
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/facturacion/emision-vencimiento.db.test.ts   (CI: REP_DB_PORT)
 */
const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_PORT || process.env.REP_DB_SOCKET);
type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<{ db: string; token: string }>;
  eliminarEntorno(e: { db: string; token: string }): Promise<void>;
  instalarModelo(db: string): void; instalarTarifas(db: string): void; instalarEconomia(db: string): void; instalarExportaciones(db: string): void;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string };
  fixtures(c: Pool, modo: string): Record<string, (...args: number[]) => Promise<number>>;
};
const LAB_SQL = ["lab-2026-12-motor-contable-migrate.sql", "lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql"];

describe.skipIf(!habilitado)("Facturación ↔ CxC: acreditación del vencimiento en la emisión (MIL-ACEL-15, laboratorio)", { timeout: 180_000 }, () => {
  let ent: Entorno, amb: { db: string; token: string }, pool: Pool;
  let empresa: number, usuario: number, otroUsuario: number, cliente: number, clienteTms: number, entidad: number;
  let fx: Record<string, (...args: number[]) => Promise<number>>;
  let historica = 0, otraEmpresa = 0, clienteOtra = 0;
  const multi = async (sql: string) => { const cfg = ent.configuracion(); const c = await mysql.createConnection({ host: cfg.host, port: cfg.port, socketPath: cfg.socketPath, user: cfg.user, password: cfg.password, database: amb.db, multipleStatements: true }); try { await c.query(sql); } finally { await c.end(); } };
  const K = { cxc: 0, ventasSrv: 0, ventasBien: 0, iva: 0 };
  const actor = () => ({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" });
  const q = async (s: string, p: unknown[] = []) => (await pool.query<RowDataPacket[]>(s, p))[0];
  const conteo = async (t: string, w = "1=1", p: unknown[] = []) => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`, p))[0].n);
  async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
    const c = await pool.getConnection();
    try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
  }
  const mock = new MockFelProvider({ certificar: "CERTIFICA" });
  const fel = () => crearServicioFel({ proveedores: n => (n === mock.nombre ? mock : null) });
  const R = { desde: "2026-12-01", hasta: "2026-12-31" };
  let n = 0;
  const crearViaje = async () => {
    const id = await fx.plan(empresa, clienteTms);
    await pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=?, tarifa_comercial=1000, tarifa_moneda_historico='GTQ', ruta_codigo_historico='RUTA-LAB' WHERE id=?", [entidad, id]);
    return id;
  };
  /** Borrador: Servicio, IVA AGREGADO (1000 + 120 = 1120). */
  const facturaBorrador = async (fecha: string) => {
    const v = await crearViaje();
    const c = await crearFactura(actor(), { clienteId: cliente, entidadId: entidad, condicionPago: "CREDITO", fechaEmision: fecha, planes: [{ planId: v, precioIncluyeIva: false }],
      lineas: [{ planIds: [v], cantidad: 1, descripcion: "Servicio sintético", precioUnitario: 1000, clasificacion: "SERVICIO", precioIncluyeIva: false }] });
    expect(c.ok, JSON.stringify(c)).toBe(true);
    if (!c.ok) throw new Error("sin factura");
    return { facturaId: c.facturaId, viajeId: v };
  };
  const emitir = async (facturaId: number) => {
    const e = await emitirFactura(actor(), facturaId, { numeroFactura: `F-${++n}` });
    expect(e.ok, JSON.stringify(e)).toBe(true);
  };
  /** El FEL certifica el BORRADOR (proveedor simulado) y después se emite: el hito contable es Emitida + certificada. */
  const certificar = async (facturaId: number, servicio: ReturnType<typeof fel> = fel()) => {
    const r = await servicio.solicitarCertificacion({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" }, { facturaId, claveSolicitud: `clave-${facturaId}-${Math.random().toString(16).slice(2)}`.padEnd(24, "0") });
    expect(JSON.stringify(r)).toMatch(/CERTIFICADO/);
  };
  const facturaEmitida = async (fecha = "2026-12-10", certificada = true, servicio: ReturnType<typeof fel> = fel()) => {
    const f = await facturaBorrador(fecha);
    if (certificada) await certificar(f.facturaId, servicio);
    await emitir(f.facturaId);
    return f;
  };
  const contabilizar = (facturaId: number, a = actor()) => tx(c => contabilizarFacturaTx(c, a, facturaId));

  beforeAll(async () => {
    ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno;
    amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/fiscal-fact" });
    ent.instalarModelo(amb.db); ent.instalarTarifas(amb.db); ent.instalarEconomia(amb.db); ent.instalarExportaciones(amb.db);
    const cfg = ent.configuracion();
    const cli = (archivo: string) => {
      const args = ["--no-defaults", ...(process.env.REP_LAB_SIN_TLS === "SI" ? ["--skip-ssl"] : []), ...(cfg.socketPath ? ["-S", cfg.socketPath] : ["-h", cfg.host, "-P", String(cfg.port)]), `-u${cfg.user}`, ...(cfg.password ? [`-p${cfg.password}`] : []), amb.db];
      const r = spawnSync(process.env.REP_MARIADB_CLI || "mariadb", args, { input: readFileSync(archivo), encoding: "utf8" });
      if (r.status !== 0) throw new Error(`${archivo}: ${r.stderr}`);
    };
    await instalarDependenciasFiscales(async a => cli(a), { reportes: true, atribucionViaje: true });
    // Los SQL de laboratorio llevan disparadores con cuerpo: se envían por el controlador (sentencias múltiples), como en las demás pruebas del motor.
    const lab = await mysql.createConnection({ host: cfg.host, port: cfg.port, socketPath: cfg.socketPath, user: cfg.user, password: cfg.password, database: amb.db, multipleStatements: true });
    try {
      // Control de períodos: tablas mínimas SINTÉTICAS (el control real de períodos se acredita en cierre-periodos.db.test.ts); libro NO ACTIVADO.
      await lab.query(`CREATE TABLE IF NOT EXISTS cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;
        CREATE TABLE IF NOT EXISTS cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(10) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;`);
      for (const f of LAB_SQL) await lab.query(readFileSync(`sql/${f}`, "utf8"));
    } finally { await lab.end(); }
    pool = mysql.createPool({ host: cfg.host, port: cfg.port, socketPath: cfg.socketPath, user: cfg.user, password: cfg.password, database: amb.db, connectionLimit: 10, dateStrings: true });
    m.pool = pool; fx = ent.fixtures(pool, "real");
    empresa = await fx.empresa(); usuario = await fx.usuario(); otroUsuario = await fx.usuario();
    clienteTms = await fx.clienteTms(empresa); cliente = await fx.clienteComercial(empresa, clienteTms); entidad = await fx.entidad(empresa);
    await pool.query("UPDATE clientes SET nit='NIT-PRUEBA-CLI', razon_social='Cliente Prueba, S.A.', direccion='Zona 1' WHERE id=?", [cliente]);
    for (const u of [usuario, otroUsuario]) { await pool.query("INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES (?,?)", [u, empresa]); await pool.query("UPDATE usuarios SET activo=1 WHERE id=?", [u]); }
    await pool.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (?,?,?,1,?,1,1,1)", [empresa, entidad, usuario, usuario]);
    await pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (?,?,?,1)", [empresa, clienteTms, entidad]);
    await pool.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (?,'HABILITADO',1,?)", [empresa, usuario]);
    // catálogo sintético y roles (reglas/cuentas definitivas: Contabilidad)
    const cta = async (codigo: string, nombre: string, tipo: string) => Number((await pool.query<mysql.ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (?,?,?,?,?)", [empresa, entidad, codigo, nombre, tipo]))[0].insertId);
    K.cxc = await cta("1201", "Clientes", "Activo"); K.ventasSrv = await cta("4101", "Ventas de servicios", "Ingreso"); K.ventasBien = await cta("4102", "Ventas de bienes", "Ingreso"); K.iva = await cta("2201", "IVA por pagar", "Pasivo");
    const ncta = await cta("1101", "Banco", "Activo");
    for (const [rol, id] of [["CLIENTES", K.cxc], ["VENTAS_SERVICIOS", K.ventasSrv], ["VENTAS_BIENES", K.ventasBien], ["IVA_POR_PAGAR", K.iva]] as const) {
      await pool.query("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (?,?,?,?)", [empresa, entidad, rol, id]);
    }
    await guardarClasificacion(empresa, "t", { entidadId: entidad, usuarioId: usuario, admin: false }, [
      { cuentaId: K.cxc, grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: ncta, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true },
      { cuentaId: K.ventasSrv, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.ventasBien, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" },
      { cuentaId: K.iva, grupo: "PASIVO", seccion: "Corriente", flujoCategoria: "OPERACION" },
    ]);
    // emisor FEL simulado (ambiente TEST, proveedor mock; sin credenciales ni red)
    const [e] = await pool.execute<mysql.ResultSetHeader>("INSERT INTO fel_emisores (empresa_id, entidad_id, modo) VALUES (?, ?, 'TEST')", [empresa, entidad]);
    await pool.execute("INSERT INTO fel_emisor_ambientes (empresa_id, emisor_id, ambiente, proveedor, nit_emisor, nombre_fiscal) VALUES (?, ?, 'TEST', 'MOCK', 'NIT-PRUEBA-EMISOR', 'Emisor de prueba')", [empresa, e.insertId]);
    // Factura HISTÓRICA: se emite ANTES de instalar las tablas de CxC (sin ellas la emisión sigue funcionando y no acredita nada).
    const hist = await facturaBorrador("2026-12-02"); await emitir(hist.facturaId); historica = hist.facturaId;
    for (const f of ["mil-cxc-condiciones-lab.sql", "mil-cxc-condiciones-idempotencia-lab.sql", "mil-cxc-emision-vencimiento-lab.sql"]) await multi(readFileSync(`sql/${f}`, "utf8"));
    otraEmpresa = await fx.empresa(); const tmsO = await fx.clienteTms(otraEmpresa); clienteOtra = await fx.clienteComercial(otraEmpresa, tmsO);
  }, 240_000);
  afterAll(async () => { await pool?.end(); if (amb) await ent.eliminarEntorno(amb); }, 120_000);

  const amb15 = () => ({ entidadId: entidad, usuarioId: usuario, admin: false });
  let cc = 0;
  const cond = (tipo: "CONTADO" | "CREDITO", dias?: number) => guardarCondicion(empresa, amb15(), { clienteId: cliente, tipo, dias, procedencia: "Condición de prueba", clave: `cond-${++cc}-`.padEnd(20, "x") });
  const filaEmision = async (f: number) => (await q("SELECT condicion_id, condicion_tipo, condicion_dias, DATE_FORMAT(fecha_vencimiento,'%Y-%m-%d') venc, vencimiento_id FROM cxc_emision_vencimiento_lab WHERE factura_id=?", [f]));
  const nVenc = (f: number) => conteo("cxc_vencimiento_lab", "factura_id=?", [f]);
  const deadlocks = async () => Number((await q("SHOW GLOBAL STATUS LIKE 'Innodb_deadlocks'"))[0]?.Value ?? 0);
  const estadoFactura = async (f: number) => String((await q("SELECT estado_admin e FROM fact_facturas WHERE id=?", [f]))[0].e);
  const huellaHist = async (f: number) => JSON.stringify([await q("SELECT id,estado_admin,numero_factura,DATE_FORMAT(fecha_emision,'%Y-%m-%d') fe,monto_total,cliente_id FROM fact_facturas WHERE id=?", [f]), await q("SELECT * FROM cxc_vencimiento_lab WHERE factura_id=?", [f]), await q("SELECT * FROM cxc_emision_vencimiento_lab WHERE factura_id=?", [f])]);
  let hist0 = "";

  it("antes de instalar CxC: la factura histórica se emitió sin acreditación (sin tablas no hay nada que acreditar) y su estado queda registrado", async () => {
    expect(await estadoFactura(historica)).toBe("Emitida");
    hist0 = await huellaHist(historica);
  });

  it("2a. SIN condición: la factura se emite igual (comportamiento de laboratorio pendiente de aprobación), queda «sin condición acreditada» y sin vencimiento; el reintento no aplica una condición creada después", async () => {
    const f = await facturaBorrador("2026-12-10"); await emitir(f.facturaId);
    expect(await filaEmision(f.facturaId)).toMatchObject([{ condicion_id: null, venc: null }]);
    expect(await nVenc(f.facturaId)).toBe(0);
    await cond("CREDITO", 30);
    const r = await tx(c => acreditarVencimientoEnEmisionTx(c, { empresaId: empresa, entidadId: entidad, usuarioId: usuario }, { facturaId: f.facturaId, clienteId: cliente, fechaEmision: "2026-12-10" }));
    expect(r).toEqual({ acreditado: false, motivo: "SIN_CONDICION" });
    expect(await nVenc(f.facturaId)).toBe(0);
  });

  it("1 y 2b. UNA acreditación por factura: crédito suma exactamente los días registrados, contado vence el día de emisión; 8 emisiones concurrentes del mismo borrador → una emisión y un vencimiento", async () => {
    const f = await facturaBorrador("2026-12-10");
    const rs = await Promise.all(Array.from({ length: 8 }, () => emitirFactura(actor(), f.facturaId, { numeroFactura: "F-CONC-1" })));
    expect(rs.filter(r => r.ok)).toHaveLength(1);
    expect(await filaEmision(f.facturaId)).toMatchObject([{ condicion_tipo: "CREDITO", condicion_dias: 30, venc: "2027-01-09" }]);
    expect(await nVenc(f.facturaId)).toBe(1);
    await cond("CONTADO");
    const g = await facturaBorrador("2026-12-12"); await emitir(g.facturaId);
    expect(await filaEmision(g.facturaId)).toMatchObject([{ condicion_tipo: "CONTADO", condicion_dias: null, venc: "2026-12-12" }]);
  });

  it("3. condición cambiada: la factura conserva la instantánea vigente al emitir; ni el cambio posterior ni la rectificación la alteran (la rectificación añade una versión)", async () => {
    await cond("CREDITO", 15);
    const f = await facturaBorrador("2026-12-10"); await emitir(f.facturaId);
    const antes = JSON.stringify(await filaEmision(f.facturaId));
    expect(JSON.parse(antes)[0]).toMatchObject({ condicion_dias: 15, venc: "2026-12-25" });
    await cond("CREDITO", 90);
    await rectificarVencimiento(empresa, amb15(), { facturaId: f.facturaId, fechaVencimiento: "2027-01-31", procedencia: "Rectificación acordada", clave: `rect-${++cc}-`.padEnd(20, "x") });
    expect(JSON.stringify(await filaEmision(f.facturaId))).toBe(antes);
    expect(await nVenc(f.facturaId)).toBe(2);
    await expect(acreditarVencimiento(empresa, amb15(), { facturaId: f.facturaId, fechaVencimiento: "2027-02-28", procedencia: "Segunda acreditación sin revisión", clave: `man-${++cc}-`.padEnd(20, "x") })).rejects.toMatchObject({ status: 409 });
  });

  it("4. revocación fiscal B1: la emisión no se confirma, la factura sigue en Borrador, sin vencimiento ni evento", async () => {
    const f = await facturaBorrador("2026-12-10");
    await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE usuario_id=? AND entidad_id=?", [usuario, entidad]);
    try { const r = await emitirFactura(actor(), f.facturaId, { numeroFactura: `F-${++n}` }); expect(r.ok).toBe(false); }
    finally { await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE usuario_id=? AND entidad_id=?", [usuario, entidad]); }
    expect(await estadoFactura(f.facturaId)).toBe("Borrador");
    expect(await filaEmision(f.facturaId)).toEqual([]); expect(await nVenc(f.facturaId)).toBe(0);
  });

  it("5. contabilización fallida: emisión + vencimiento + partida se deshacen JUNTOS; al reintentar se acredita una sola vez", async () => {
    const f = await facturaBorrador("2026-12-10"); await certificar(f.facturaId);
    await pool.query("UPDATE cont_cuentas_rol SET activa=0 WHERE rol='CLIENTES' AND empresa_id=? AND entidad_id=?", [empresa, entidad]);
    const antes = { ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), em: await conteo("cxc_emision_vencimiento_lab"), v: await conteo("cxc_vencimiento_lab") };
    try { const r = await emitirFactura(actor(), f.facturaId, { numeroFactura: `F-${++n}` }); expect(r.ok, JSON.stringify(r)).toBe(false); }
    finally { await pool.query("UPDATE cont_cuentas_rol SET activa=1 WHERE rol='CLIENTES' AND empresa_id=? AND entidad_id=?", [empresa, entidad]); }
    expect(await estadoFactura(f.facturaId)).toBe("Borrador");
    expect({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), em: await conteo("cxc_emision_vencimiento_lab"), v: await conteo("cxc_vencimiento_lab") }).toEqual(antes);
    await emitir(f.facturaId);
    expect(await filaEmision(f.facturaId)).toHaveLength(1); expect(await nVenc(f.facturaId)).toBe(1);
    expect(await conteo("cont_eventos")).toBe(antes.ev + 1); expect(await conteo("cont_asientos")).toBe(antes.as + 1);   // un evento y un asiento, una sola vez
  });

  it("6. idempotencia del puerto tras éxito: repetir devuelve la misma acreditación sin segunda fila; datos distintos son un conflicto tipificado", async () => {
    const f = await facturaBorrador("2026-12-11"); await emitir(f.facturaId);
    const e = { facturaId: f.facturaId, clienteId: cliente, fechaEmision: "2026-12-11" }, a = { empresaId: empresa, entidadId: entidad, usuarioId: usuario };
    const r1 = await tx(c => acreditarVencimientoEnEmisionTx(c, a, e)), r2 = await tx(c => acreditarVencimientoEnEmisionTx(c, a, e));
    expect(r1).toMatchObject({ acreditado: true, reutilizado: true }); expect(r2).toEqual(r1);
    expect(await filaEmision(f.facturaId)).toHaveLength(1); expect(await nVenc(f.facturaId)).toBe(1);
    await expect(tx(c => acreditarVencimientoEnEmisionTx(c, a, { ...e, fechaEmision: "2026-12-30" }))).rejects.toMatchObject({ status: 409 });   // DEFECTO DOCUMENTADO (Codex): datos inconsistentes salen como AccesoContable 409 sin código tipificado del puerto
    await expect(tx(c => acreditarVencimientoEnEmisionTx(c, a, { ...e, fechaEmision: "30/12/2026" }))).rejects.toMatchObject({ codigo: "FECHA_INVALIDA" });
  });

  it("7. aislamiento: un cliente de otra empresa o una entidad ajena se rechazan sin efectos", async () => {
    const f = await facturaBorrador("2026-12-11"); await emitir(f.facturaId);
    const antes = { em: await conteo("cxc_emision_vencimiento_lab"), v: await conteo("cxc_vencimiento_lab"), c: await conteo("cxc_condicion_lab") };
    await expect(guardarCondicion(empresa, amb15(), { clienteId: clienteOtra, tipo: "CONTADO", procedencia: "Cliente ajeno", clave: "ajeno-0000000000001" })).rejects.toMatchObject({ status: 404 });
    await expect(tx(c => acreditarVencimientoEnEmisionTx(c, { empresaId: empresa, entidadId: entidad, usuarioId: usuario }, { facturaId: f.facturaId, clienteId: clienteOtra, fechaEmision: "2026-12-11" }))).rejects.toBeTruthy();
    await expect(tx(c => acreditarVencimientoEnEmisionTx(c, { empresaId: empresa, entidadId: entidad + 999, usuarioId: usuario }, { facturaId: f.facturaId, clienteId: cliente, fechaEmision: "2026-12-11" }))).rejects.toBeTruthy();
    expect({ em: await conteo("cxc_emision_vencimiento_lab"), v: await conteo("cxc_vencimiento_lab"), c: await conteo("cxc_condicion_lab") }).toEqual(antes);
  });

  it("9a. carrera emisión ⇄ acreditación manual de la misma factura: sin interbloqueo, a lo sumo un vencimiento automático y la factura queda Emitida", async () => {
    const d0 = await deadlocks();
    for (let k = 0; k < 4; k++) {
      const f = await facturaBorrador("2026-12-13");
      const [em, man] = await Promise.all([emitirFactura(actor(), f.facturaId, { numeroFactura: `F-${++n}` }), acreditarVencimiento(empresa, amb15(), { facturaId: f.facturaId, fechaVencimiento: "2027-01-15", procedencia: "Manual concurrente", clave: `carrera-${++cc}-`.padEnd(24, "x") }).then(() => "ok", (e: { status?: number }) => `rechazo ${e.status}`)]);
      expect(em.ok, JSON.stringify(em)).toBe(true);
      expect(["ok", "rechazo 404", "rechazo 409"]).toContain(man);
      expect(await estadoFactura(f.facturaId)).toBe("Emitida");
      expect(await nVenc(f.facturaId)).toBe(1);
      expect(await filaEmision(f.facturaId)).toHaveLength(1);
    }
    expect(await deadlocks()).toBe(d0);
  });

  it("9b. carrera emisión ⇄ cambio de condición: la instantánea es coherente (días y vencimiento de la MISMA versión) y no hay interbloqueo", async () => {
    const d0 = await deadlocks();
    for (let k = 0; k < 4; k++) {
      const f = await facturaBorrador("2026-12-14");
      const [em] = await Promise.all([emitirFactura(actor(), f.facturaId, { numeroFactura: `F-${++n}` }), cond("CREDITO", 20 + k)]);
      expect(em.ok, JSON.stringify(em)).toBe(true);
      const [fe] = await filaEmision(f.facturaId);
      const dias = Number(fe.condicion_dias), esperado = new Date(Date.UTC(2026, 11, 14 + dias)).toISOString().slice(0, 10);
      expect(fe.venc).toBe(esperado);
      expect(await nVenc(f.facturaId)).toBe(1);
    }
    expect(await deadlocks()).toBe(d0);
  });

  it("8. facturas históricas intactas tras todas las operaciones anteriores (comparación antes/después)", async () => {
    expect(await huellaHist(historica)).toBe(hist0);
    expect(await conteo("cxc_emision_vencimiento_lab", "factura_id=?", [historica])).toBe(0);
  });

  it("10. Facturación no modifica ningún archivo de CxC: el directorio coincide con el SHA autorizado de Codex", () => {
    const sha = "11271f1e761b28f2192ccdecf57b79dc0dbe5666";
    const existe = spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`]);
    if (existe.status !== 0) return;   // checkout superficial sin ese SHA: la comprobación se hace en local
    const d = spawnSync("git", ["diff", "--name-only", sha, "--", "src/lib/contabilidad/cxc/condiciones.ts", "src/lib/contabilidad/cxc/condiciones.db.test.ts", "src/lib/contabilidad/cxc/estado-cuenta-lab.ts", "sql/mil-cxc-emision-vencimiento-lab.sql"], { encoding: "utf8" });
    expect(d.stdout.trim()).toBe("");
  });
});
