import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import Decimal from "decimal.js";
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
import { crearFactura, emitirFactura, anularFactura, registrarPago } from "./facturas";
import { solicitarAnulacionFactura } from "./anulacion-fiscal-solicitada";
import { instalarDependenciasFiscales } from "./fixture-fiscal-db";
import { regularizarContabilizacionFactura } from "./contabilizacion";
import { conciliacionCarteraContable } from "@/lib/contabilidad/cxc/conciliacion-cartera-contable-lab";
import { clasificarFacturasLote, validarFacturaLiquidable, PERFIL_RESTRINGIDO_CXC_LEGADO } from "@/lib/contabilidad/cxc/estado-contable-factura-lab";
import { recuperarFacturaPendienteLab } from "./recuperacion-certificacion-lab";
import { crearServicioFel } from "@/lib/fel/servicio";
import { MockFelProvider } from "@/lib/fel/providers/mock";
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";

/**
 * MIL-CONSOL-20 P0-A — facturas PENDIENTES de certificación vs cartera CONTABILIZADA (escritores reales, proveedor simulado, sin red). Base: MIL-ACEL-06 §3 — recorrido: Servicio → viaje facturable → borrador → emisión → certificación SIMULADA (proveedor mock, sin red)
 * → evento económico → partida → Libro Mayor → estados financieros → anulación/reverso. Una sola contabilización por factura.
 * Datos y reglas SINTÉTICOS de laboratorio: no certifica ante la SAT ni homologa con Milenium; las reglas definitivas son de Contabilidad.
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/facturacion/recorrido-contable-factura.db.test.ts   (CI: REP_DB_PORT)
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

describe.skipIf(!habilitado)("MIL-CONSOL-20 P0-A: pendientes de certificación, regularización explícita y conciliación Cartera–Mayor (laboratorio)", { timeout: 180_000 }, () => {
  let ent: Entorno, amb: { db: string; token: string }, pool: Pool;
  let empresa: number, usuario: number, otroUsuario: number, cliente: number, clienteTms: number, entidad: number;
  let fx: Record<string, (...args: number[]) => Promise<number>>;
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
  const amb2 = () => ({ entidadId: entidad, usuarioId: usuario, admin: false });
  const conc = () => conciliacionCarteraContable(empresa, amb2());
  const clase = async (id: number) => (await clasificarFacturasLote(async (sql, p) => (await pool.query<RowDataPacket[]>(sql, p as never))[0], empresa, [id])).get(id);
  const mayor = async () => Number((await q("SELECT COALESCE(SUM(debe-haber),0) s FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND cuenta_id=?", [empresa, entidad, K.cxc]))[0].s);

  beforeAll(async () => {
    process.env.MIL_CXC_EXIGIR_CONTABILIZADA_LAB = "si";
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
  }, 240_000);
  afterAll(async () => { delete process.env.MIL_CXC_EXIGIR_CONTABILIZADA_LAB; await pool?.end(); if (amb) await ent.eliminarEntorno(amb); }, 120_000);

  const PEND = ["PENDIENTE_CERTIFICACION", "CERTIFICACION_RECHAZADA", "CERTIFICADA_SIN_ASIENTO"];
  const filaClase = (r: Awaited<ReturnType<typeof conc>>, k: string) => r.porClase.find(x => x.clase === k)!;
  const eventos = (id: number) => conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [id]);
  const pagar = (id: number, monto = 100) => registrarPago(actor(), id, { fechaPago: "2026-12-20", monto, referencia: `p-${id}-${Math.random().toString(16).slice(2, 8)}`, medioPago: "TRANSFERENCIA", observaciones: null });
  let eventoOk = 0;
  /** Certificada y emitida SIN asiento: la marca de laboratorio no estaba cuando se emitió (única vía real a este estado: la certificación exige Borrador). */
  const certificadaSinAsiento = async (fecha: string) => {
    const f = await facturaBorrador(fecha); await certificar(f.facturaId);
    await pool.query("DELETE FROM cont_motor_laboratorio");
    try { await emitir(f.facturaId); } finally { await pool.query("INSERT IGNORE INTO cont_motor_laboratorio (id) VALUES (1)"); }
    return f;
  };

  it("1. factura emitida SIN certificar: es exposición comercial pendiente, NO cartera contabilizada; el Mayor no cambia y la conciliación cuadra", async () => {
    const m0 = await mayor(), c0 = await conc();
    const f = await facturaEmitida("2026-12-10", false);
    expect(await clase(f.facturaId)).toBe("PENDIENTE_CERTIFICACION");
    expect(await eventos(f.facturaId)).toBe(0);
    const c1 = await conc();
    expect(await mayor()).toBe(m0);
    expect(c1.carteraContabilizada).toBe(c0.carteraContabilizada);
    expect(new Decimal(c1.exposicionComercialPendiente).minus(c0.exposicionComercialPendiente).toFixed(2)).toBe("1120.00");
    expect(filaClase(c1, "PENDIENTE_CERTIFICACION").documentos).toBe(filaClase(c0, "PENDIENTE_CERTIFICACION").documentos + 1);
    expect(c1.estado).toBe("CONCILIADO"); expect(c1.residuoNoExplicado).toBe("0.00");
  });

  it("2. un cobro sobre un documento no elegible se rechaza sin escribir nada (pendiente, certificada sin asiento); sobre una contabilizada se acepta", async () => {
    const p = await facturaEmitida("2026-12-10", false);
    const antes = { pagos: await conteo("fact_pagos", "factura_id=?", [p.facturaId]), ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") };
    const r = await pagar(p.facturaId);
    expect(r.ok).toBe(false); if (!r.ok) { expect(r.status).toBe(409); expect(r.error).toMatch(/pendiente de certificaci/i); }
    expect({ pagos: await conteo("fact_pagos", "factura_id=?", [p.facturaId]), ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") }).toEqual(antes);
    // una factura ya emitida NO puede certificarse después (la certificación exige Borrador): sin certificar queda así hasta anularse
    const tarde = await fel().solicitarCertificacion({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" }, { facturaId: p.facturaId, claveSolicitud: `t-${p.facturaId}`.padEnd(24, "0") });
    expect(JSON.stringify(tarde)).toMatch(/FACTURA_NO_BORRADOR/);
    expect(await clase(p.facturaId)).toBe("PENDIENTE_CERTIFICACION");
    // certificada pero emitida sin la marca de laboratorio: diferencia pendiente de regularizar, tampoco admite cobros
    const sa = await certificadaSinAsiento("2026-12-10");
    expect(await clase(sa.facturaId)).toBe("CERTIFICADA_SIN_ASIENTO");
    const r2 = await pagar(sa.facturaId);
    expect(r2.ok).toBe(false); if (!r2.ok) expect(r2.error).toMatch(/regularice/i);
    expect(await conteo("fact_pagos", "factura_id=?", [sa.facturaId])).toBe(0);
    // una contabilizada sí
    const g = await facturaEmitida("2026-12-11");
    expect(await clase(g.facturaId)).toBe("CONTABILIZADA");
    expect((await pagar(g.facturaId)).ok).toBe(true);
    expect(await conteo("fact_pagos", "factura_id=?", [g.facturaId])).toBe(1);
  });

  it("3. regularización EXPLÍCITA: certificada tras emitirse → UN evento/asiento; reintentos y 5 llamadas concurrentes devuelven el mismo; certificación duplicada = un solo documento; después admite cobros; conciliación exacta", async () => {
    const f = await facturaBorrador("2026-12-12");
    const cert1 = await fel().solicitarCertificacion({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" }, { facturaId: f.facturaId, claveSolicitud: `k1-${f.facturaId}`.padEnd(24, "0") });
    const cert2 = await fel().solicitarCertificacion({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" }, { facturaId: f.facturaId, claveSolicitud: `k2-${f.facturaId}`.padEnd(24, "0") });
    expect(JSON.stringify(cert1)).toMatch(/CERTIFICADO/); expect(JSON.stringify(cert2)).toMatch(/CERTIFICADO/);
    expect(await conteo("fel_documentos", "factura_id=? AND estado='CERTIFICADO'", [f.facturaId])).toBe(1);   // certificación duplicada: una sola identidad fiscal
    await pool.query("DELETE FROM cont_motor_laboratorio");
    try { await emitir(f.facturaId); } finally { await pool.query("INSERT IGNORE INTO cont_motor_laboratorio (id) VALUES (1)"); }
    expect(await clase(f.facturaId)).toBe("CERTIFICADA_SIN_ASIENTO");
    const c0 = await conc(), m0 = await mayor();
    expect(Number(filaClase(c0, "CERTIFICADA_SIN_ASIENTO").saldo)).toBeGreaterThanOrEqual(1120);
    const rondas = await Promise.all(Array.from({ length: 5 }, () => regularizarContabilizacionFactura(actor(), f.facturaId).catch(e => e as Error)));
    for (const x of rondas) expect(x, String(x)).toMatchObject({ estado: "CONTABILIZADA" });
    expect(rondas.filter(x => !(x as { reutilizado: boolean }).reutilizado).length).toBe(1);   // exactamente una contabilización nueva
    expect(await eventos(f.facturaId)).toBe(1); expect(await conteo("cont_asientos", "numero=?", [`FE-${f.facturaId}`])).toBe(1);
    expect(await mayor() - m0).toBe(1120);
    expect(await regularizarContabilizacionFactura(actor(), f.facturaId)).toMatchObject({ estado: "CONTABILIZADA", reutilizado: true });
    expect(await clase(f.facturaId)).toBe("CONTABILIZADA");
    const c1 = await conc();
    expect(new Decimal(c1.carteraContabilizada).minus(c0.carteraContabilizada).toFixed(2)).toBe("1120.00");
    expect(new Decimal(c0.exposicionComercialPendiente).minus(c1.exposicionComercialPendiente).toFixed(2)).toBe("1120.00");
    expect(c1.residuoNoExplicado).toBe("0.00");   // la única diferencia con el Mayor son los pagos simples legados ya clasificados
    expect(new Decimal(c1.diferencia!).plus(c1.pagosLegadosSinAsiento).toFixed(2)).toBe("0.00");
    expect((await pagar(f.facturaId, 120)).ok).toBe(true);
    eventoOk = f.facturaId;
  });

  it("4. certificación RECHAZADA y reintento: queda visible como rechazada, no contabiliza; el reintento certifica con un documento nuevo; sin certificación la regularización se bloquea sin escribir", async () => {
    const rechaza = new MockFelProvider({ certificar: "RECHAZA" });
    const felR = () => crearServicioFel({ proveedores: nombre => (nombre === rechaza.nombre ? rechaza : null) });
    const f = await facturaBorrador("2026-12-13"), g = await facturaBorrador("2026-12-13");
    const r = await felR().solicitarCertificacion({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" }, { facturaId: f.facturaId, claveSolicitud: `r-${f.facturaId}`.padEnd(24, "0") });
    expect(JSON.stringify(r)).toMatch(/RECHAZ/i);
    // rechazada y reintentada ANTES de emitir: un documento nuevo certifica y la emisión contabiliza una sola vez
    await certificar(g.facturaId);
    await felR().solicitarCertificacion({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" }, { facturaId: g.facturaId, claveSolicitud: `r2-${g.facturaId}`.padEnd(24, "0") });
    await emitir(g.facturaId);
    expect(await clase(g.facturaId)).toBe("CONTABILIZADA");
    // rechazada y emitida sin certificar: queda visible como rechazada (no hay vía de certificación posterior: decisión pendiente)
    await emitir(f.facturaId);
    expect(await clase(f.facturaId)).toBe("CERTIFICACION_RECHAZADA");
    expect(await eventos(f.facturaId)).toBe(0);
    expect(await regularizarContabilizacionFactura(actor(), f.facturaId)).toMatchObject({ estado: "BLOQUEADA", codigo: "FACTURA_NO_CERTIFICADA" });
    expect((await pagar(f.facturaId)).ok).toBe(false);
    expect(await eventos(f.facturaId)).toBe(0);
    const tarde = await fel().solicitarCertificacion({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" }, { facturaId: f.facturaId, claveSolicitud: `r3-${f.facturaId}`.padEnd(24, "0") });
    expect(JSON.stringify(tarde)).toMatch(/FACTURA_NO_BORRADOR/);
    expect(await clase(f.facturaId)).toBe("CERTIFICACION_RECHAZADA");
  });

  it("5. anulación ANTES de certificar (sin asiento, sin reverso) y DESPUÉS (un reverso vinculado); ninguna entra en la cartera contabilizada", async () => {
    const pend = await facturaEmitida("2026-12-14", false);
    const a = await anularFactura(actor(), pend.facturaId, "Anulación antes de certificar");
    expect(a.ok, JSON.stringify(a)).toBe(true);
    expect(await clase(pend.facturaId)).toBe("ANULADA_SIN_ASIENTO");
    expect(await eventos(pend.facturaId)).toBe(0);
    const cert = await facturaEmitida("2026-12-14");
    expect(await clase(cert.facturaId)).toBe("CONTABILIZADA");
    const c0 = await conc();
    const r = await solicitarAnulacionFactura(actor(), cert.facturaId, "Anulación después de certificar", fel());
    expect(r, JSON.stringify(r)).toMatchObject({ estado: "COMPLETADA", contabilizacion: { estado: "REVERTIDA" } });
    expect(await clase(cert.facturaId)).toBe("ANULADA_REVERTIDA");
    const c1 = await conc();
    expect(new Decimal(c0.carteraContabilizada).minus(c1.carteraContabilizada).toFixed(2)).toBe("1120.00");
    expect(c1.residuoNoExplicado).toBe("0.00");
  });

  it("6. revocación B1 y rollback: sin autorización vigente no se regulariza; con un rol de IVA sin cuenta no queda nada a medias; restituido, se contabiliza una sola vez", async () => {
    const f = await certificadaSinAsiento("2026-12-15");
    await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [empresa, entidad, usuario]);
    try {
      const e = await regularizarContabilizacionFactura(actor(), f.facturaId).then(() => null, x => x as Error & { codigo?: string });
      expect(e, "debía rechazar").not.toBeNull(); expect(String(e!.codigo ?? e!.message)).toMatch(/SIN_AUTORIZACION_FISCAL|autorización fiscal/i);
    } finally { await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [empresa, entidad, usuario]); }
    expect(await eventos(f.facturaId)).toBe(0);
    await pool.query("UPDATE cont_cuentas_rol SET activa=0 WHERE empresa_id=? AND entidad_id=? AND rol='IVA_POR_PAGAR'", [empresa, entidad]);
    try {
      const r = await regularizarContabilizacionFactura(actor(), f.facturaId);
      expect(r.estado).toBe("BLOQUEADA");
    } finally { await pool.query("UPDATE cont_cuentas_rol SET activa=1 WHERE empresa_id=? AND entidad_id=? AND rol='IVA_POR_PAGAR'", [empresa, entidad]); }
    expect(await eventos(f.facturaId)).toBe(0); expect(await conteo("cont_asientos", "numero=?", [`FE-${f.facturaId}`])).toBe(0);
    expect(await clase(f.facturaId)).toBe("CERTIFICADA_SIN_ASIENTO");
    expect(await regularizarContabilizacionFactura(actor(), f.facturaId)).toMatchObject({ estado: "CONTABILIZADA", reutilizado: false });
    expect(await eventos(f.facturaId)).toBe(1);
  });

  it("7. concurrencia: cobro y regularización simultáneos nunca dejan un cobro sobre un documento sin asiento; y el aislamiento por empresa/entidad se mantiene", async () => {
    const f = await certificadaSinAsiento("2026-12-16");
    const res = await Promise.all([pagar(f.facturaId, 50), regularizarContabilizacionFactura(actor(), f.facturaId).catch(e => e as Error), pagar(f.facturaId, 60)]);
    expect(await eventos(f.facturaId)).toBe(1);
    const pagos = await conteo("fact_pagos", "factura_id=?", [f.facturaId]);
    const aceptados = res.filter((x): x is { ok: true } => (x as { ok?: boolean }).ok === true).length;
    expect(pagos).toBe(aceptados);   // cada cobro aceptado se hizo cuando el documento ya estaba contabilizado
    for (const x of res) if ((x as { ok?: boolean }).ok === false) expect((x as { status: number }).status).toBe(409);
    // aislamiento: otra empresa no ve ni regulariza; otra entidad sin asignación no concilia
    expect(await regularizarContabilizacionFactura({ empresaId: empresa + 9999, usuarioId: usuario, usuario: "x" }, f.facturaId)).toMatchObject({ estado: "BLOQUEADA", codigo: "FACTURA_INEXISTENTE" });
    const otraEntidad = await fx.entidad(empresa);
    await expect(conciliacionCarteraContable(empresa, { entidadId: otraEntidad, usuarioId: usuario, admin: false })).rejects.toBeTruthy();
    expect(eventoOk).toBeGreaterThan(0);
  });

  it("8. cierre: conciliación exacta con todas las clases presentes; la exposición pendiente es una dimensión aparte y el Mayor solo contiene lo contabilizado", async () => {
    const c = await conc();
    expect(c.estado).toBe("DIFERENCIA_EXPLICADA"); expect(c.residuoNoExplicado).toBe("0.00"); expect(c.notasSinAsiento).toBe("0.00");
    expect(Number(c.pagosLegadosSinAsiento)).toBeGreaterThan(0);   // los pagos simples legados bajan la cartera sin asiento: clasificados, no residuo
    expect(c.liquidadoSobreNoContabilizadas).toBe("0.00");
    expect(c.mayorClientes).toBe(new Decimal(await mayor()).toFixed(2));
    for (const k of PEND) expect(c.porClase.some(x => x.clase === k)).toBe(true);
    const pendiente = PEND.reduce((t, k) => t.plus(filaClase(c, k).saldo), new Decimal(0));
    expect(c.exposicionComercialPendiente).toBe(pendiente.toFixed(2));
    expect(Number(c.exposicionComercialPendiente)).toBeGreaterThan(0);
  });

  it("9. perfil APAGADO (comportamiento heredado): el cobro sobre un documento pendiente se acepta pero NO es silencioso — la clase sigue siendo pendiente y la conciliación expone el residuo", async () => {
    const f = await facturaEmitida("2026-12-17", false);
    process.env.MIL_CXC_EXIGIR_CONTABILIZADA_LAB = "no";
    try {
      const r = await pagar(f.facturaId, 200);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    } finally { process.env.MIL_CXC_EXIGIR_CONTABILIZADA_LAB = "si"; }
    expect(await clase(f.facturaId)).toBe("PENDIENTE_CERTIFICACION");
    const c = await conc();
    expect(c.liquidadoSobreNoContabilizadas).toBe("200.00");   // visible: un cobro sobre un documento sin asiento
    expect(c.carteraContabilizada).toBe(new Decimal(c.carteraContabilizada).toFixed(2));
  });

  // ───────────── MIL-ACEL-CIERRE-01 P0-A: recuperación controlada (certificador SIMULADO) y guarda fail-closed ─────────────
  const felCon = (m: MockFelProvider) => crearServicioFel({ proveedores: nm => (nm === m.nombre ? m : null) });
  const clv = (t: string) => `rec-${t}-${Math.random().toString(16).slice(2)}`.padEnd(28, "0");
  const recuperar = (id: number, m: MockFelProvider, clave: string, a = actor()) => recuperarFacturaPendienteLab(a, id, felCon(m) as never, clave);
  const nFacturas = () => conteo("fact_facturas", "empresa_id=?", [empresa]);
  const docsFel = (id: number) => q("SELECT estado FROM fel_documentos WHERE empresa_id=? AND factura_id=? AND tipo_documento='FACTURA'", [empresa, id]);

  it("10. recuperación: una factura Emitida sin certificar se certifica (simulado) y se contabiliza UNA vez; conserva número e importe; sin facturas ni correlativos nuevos; repetir es idempotente", async () => {
    const f = await facturaEmitida("2026-12-18", false);
    const m = new MockFelProvider({ certificar: "CERTIFICA" });
    const antes = { fact: await nFacturas(), mayor: await mayor(), num: (await q("SELECT numero_factura n FROM fact_facturas WHERE id=?", [f.facturaId]))[0].n };
    expect(await clase(f.facturaId)).toBe("PENDIENTE_CERTIFICACION");
    const k = clv("ok");
    expect(await recuperar(f.facturaId, m, k)).toMatchObject({ estado: "RECUPERADA", documentoEstado: "CERTIFICADO" });
    expect(await clase(f.facturaId)).toBe("CONTABILIZADA");
    expect(await nFacturas()).toBe(antes.fact);
    expect((await q("SELECT numero_factura n FROM fact_facturas WHERE id=?", [f.facturaId]))[0].n).toBe(antes.num);
    expect(await docsFel(f.facturaId)).toEqual([{ estado: "CERTIFICADO" }]);
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [f.facturaId])).toBe(1);
    expect(+(await mayor() - antes.mayor).toFixed(2)).toBe(1120);
    expect(await recuperar(f.facturaId, m, k)).toMatchObject({ estado: "YA_CONTABILIZADA" });
    expect(m.certificacionesEfectivas).toBe(1);
    expect((await conc()).residuoNoExplicado).toBe("0.00");
  });

  it("11. incertidumbre: «certificó pero perdí la respuesta» → PENDIENTE_CONFIRMACION; la siguiente llamada CONSULTA antes de reenviar; una sola certificación efectiva y un solo asiento", async () => {
    const f = await facturaEmitida("2026-12-18", false);
    const m = new MockFelProvider({ certificar: "PROCESA_Y_PIERDE_RESPUESTA" });
    const k = clv("inc");
    const r1 = await recuperar(f.facturaId, m, k);
    expect(r1.estado, JSON.stringify(r1)).toBe("PENDIENTE_CONFIRMACION");
    expect(await clase(f.facturaId)).toBe("PENDIENTE_CERTIFICACION");
    expect(m.certificacionesEfectivas).toBe(1);
    // el servicio reconcilia contra el certificador (consulta) y no reenvía a ciegas
    const svc = felCon(m); const doc = (await q("SELECT id FROM fel_documentos WHERE empresa_id=? AND factura_id=?", [empresa, f.facturaId]))[0].id;
    await svc.reconciliarDocumento({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" }, Number(doc));
    expect(m.llamadas.consultar).toBeGreaterThanOrEqual(1);
    const r2 = await recuperar(f.facturaId, m, k);
    expect(r2, JSON.stringify(r2)).toMatchObject({ estado: "RECUPERADA" });
    expect(m.certificacionesEfectivas).toBe(1);   // jamás doble certificación
    expect(await docsFel(f.facturaId)).toEqual([{ estado: "CERTIFICADO" }]);
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [f.facturaId])).toBe(1);
  });

  it("12. fallo temporal (reintentable con la MISMA clave) vs rechazo definitivo (no se recupera, sin documento nuevo)", async () => {
    const f = await facturaEmitida("2026-12-18", false);
    const m = new MockFelProvider({ certificar: "ERROR_CONFIG" });
    const k = clv("tmp");
    const t1 = await recuperar(f.facturaId, m, k);
    expect(["FALLO_TEMPORAL", "PENDIENTE_CONFIRMACION"]).toContain(t1.estado);
    expect(await clase(f.facturaId)).toBe("PENDIENTE_CERTIFICACION");
    m.programar({ certificar: "CERTIFICA", consultar: "SEGUN_ESTADO_REMOTO" });
    const t2 = await recuperar(f.facturaId, m, k);
    expect(["RECUPERADA", "PENDIENTE_CONFIRMACION"]).toContain(t2.estado);
    if (t2.estado !== "RECUPERADA") { const d = (await q("SELECT id FROM fel_documentos WHERE empresa_id=? AND factura_id=?", [empresa, f.facturaId]))[0].id; await felCon(m).reconciliarDocumento({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" }, Number(d)); expect(await recuperar(f.facturaId, m, k)).toMatchObject({ estado: "RECUPERADA" }); }
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [f.facturaId])).toBe(1);
    // rechazo definitivo
    const g = await facturaEmitida("2026-12-18", false);
    const rm = new MockFelProvider({ certificar: "RECHAZA" });
    expect((await recuperar(g.facturaId, rm, clv("rej"))).estado).toBe("RECHAZO_DEFINITIVO");
    const docs = (await docsFel(g.facturaId)).length;
    expect((await recuperar(g.facturaId, new MockFelProvider({ certificar: "CERTIFICA" }), clv("rej2"))).estado).toBe("RECHAZO_DEFINITIVO");
    expect((await docsFel(g.facturaId)).length).toBe(docs);   // ningún documento nuevo
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [g.facturaId])).toBe(0);
  });

  it("13. concurrencia (5 llamadas), revocación B1 sin pérdida y aislamiento por empresa", async () => {
    const f = await facturaEmitida("2026-12-19", false);
    const m = new MockFelProvider({ certificar: "CERTIFICA" });
    const k = clv("con");
    const rs = await Promise.allSettled(Array.from({ length: 5 }, () => recuperar(f.facturaId, m, k)));
    for (const r of rs) if (r.status === "rejected") expect(String((r.reason as Error).message)).not.toMatch(/Deadlock|Record has changed/);
    expect(await clase(f.facturaId)).toBe("CONTABILIZADA");
    expect(m.certificacionesEfectivas).toBe(1);
    expect(await docsFel(f.facturaId)).toEqual([{ estado: "CERTIFICADO" }]);
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [f.facturaId])).toBe(1);
    // B1 revocada: el escritor contable rechaza; la certificación NO se pierde (CERTIFICADA_SIN_ASIENTO) y al restituir B1 se completa una sola vez
    const g = await facturaEmitida("2026-12-19", false);
    const m2 = new MockFelProvider({ certificar: "CERTIFICA" });
    await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [empresa, entidad, usuario]);
    try {
      const r = await recuperar(g.facturaId, m2, clv("b1")).catch(e => ({ estado: "RECHAZADA", e }));
      expect(r.estado).not.toBe("RECUPERADA");
    } finally { await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [empresa, entidad, usuario]); }
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [g.facturaId])).toBe(0);
    expect(await recuperar(g.facturaId, m2, clv("b1b"))).toMatchObject({ estado: "RECUPERADA" });
    expect(m2.certificacionesEfectivas).toBeLessThanOrEqual(1);
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [g.facturaId])).toBe(1);
    // otra empresa no recupera
    expect(await recuperar(f.facturaId, m, clv("ot"), { empresaId: empresa + 9999, usuarioId: usuario, usuario: "x" })).toMatchObject({ estado: "BLOQUEADA" });
  });

  it("14. guarda FAIL-CLOSED: bajo el perfil estricto una instalación sin FEL/motor RECHAZA (ESQUEMA_CONTABLE_INCOMPLETO); solo el perfil restringido nombrado la admite", async () => {
    const f = await facturaEmitida("2026-12-19", true);
    const c = await pool.getConnection();
    try {
      await c.query("RENAME TABLE fel_documentos TO fel_documentos_oculta");
      try {
        expect(await validarFacturaLiquidable(c, empresa, entidad, f.facturaId)).toMatchObject({ ok: false, codigo: "ESQUEMA_CONTABLE_INCOMPLETO" });
        process.env.MIL_CXC_PERFIL_RESTRINGIDO_LAB = "cualquier-otro";   // un nombre distinto NO es excepción
        expect(await validarFacturaLiquidable(c, empresa, entidad, f.facturaId)).toMatchObject({ ok: false, codigo: "ESQUEMA_CONTABLE_INCOMPLETO" });
        process.env.MIL_CXC_PERFIL_RESTRINGIDO_LAB = PERFIL_RESTRINGIDO_CXC_LEGADO;
        expect(await validarFacturaLiquidable(c, empresa, entidad, f.facturaId)).toEqual({ ok: true });
      } finally { delete process.env.MIL_CXC_PERFIL_RESTRINGIDO_LAB; await c.query("RENAME TABLE fel_documentos_oculta TO fel_documentos"); }
    } finally { c.release(); }
  });

  it("12. CIERRE-03 P0-A: la recuperación desde Contabilidad/Operaciones exige B1 de gestión en la entidad de la factura, no cruza entidades ni empresas, sin servicio responde NO_DISPONIBLE, y certifica y contabiliza UNA vez (idempotente por clave)", async () => {
    const { recuperarCertificacionLab, consultarRecuperacionLab } = await import("@/lib/contabilidad/operaciones/recuperacion-lab");
    const { registrarServicioRecuperacionCertificacion } = await import("./servicio-recuperacion-certificacion");
    const ambito = { entidadId: entidad, usuarioId: usuario, admin: false }, sinB1 = { entidadId: entidad, usuarioId: otroUsuario, admin: false };
    const f = await facturaEmitida("2026-12-19", false), k = clv("op").slice(0, 30), antesMayor = await mayor();
    registrarServicioRecuperacionCertificacion(null);
    await expect(recuperarCertificacionLab(empresa, ambito, { facturaId: f.facturaId, clave: k })).rejects.toMatchObject({ codigo: "NO_DISPONIBLE" });
    expect(await consultarRecuperacionLab(empresa, ambito, f.facturaId)).toMatchObject({ disponible: false });
    registrarServicioRecuperacionCertificacion(felCon(new MockFelProvider({ certificar: "CERTIFICA" })) as never);
    try {
      expect(await consultarRecuperacionLab(empresa, ambito, f.facturaId)).toMatchObject({ disponible: true, clase: "PENDIENTE_CERTIFICACION" });
      await expect(recuperarCertificacionLab(empresa, sinB1, { facturaId: f.facturaId, clave: k })).rejects.toBeTruthy();                       // sin B1 de gestión
      await expect(consultarRecuperacionLab(empresa, sinB1, f.facturaId)).rejects.toBeTruthy();
      const otraEntidad = await fx.entidad(empresa);
      await expect(recuperarCertificacionLab(empresa, { entidadId: otraEntidad, usuarioId: usuario, admin: false }, { facturaId: f.facturaId, clave: k })).rejects.toBeTruthy();   // otra entidad
      await expect(recuperarCertificacionLab(empresa + 999, ambito, { facturaId: f.facturaId, clave: k })).rejects.toBeTruthy();                // otra empresa
      await expect(recuperarCertificacionLab(empresa, ambito, { facturaId: f.facturaId })).rejects.toMatchObject({ codigo: "CLAVE_INVALIDA" });
      expect(await clase(f.facturaId)).toBe("PENDIENTE_CERTIFICACION");                                                                          // los rechazos no escribieron nada
      expect(await recuperarCertificacionLab(empresa, ambito, { facturaId: f.facturaId, clave: k })).toMatchObject({ estado: "RECUPERADA", documentoEstado: "CERTIFICADO" });
      expect(await clase(f.facturaId)).toBe("CONTABILIZADA");
      expect(await recuperarCertificacionLab(empresa, ambito, { facturaId: f.facturaId, clave: k })).toMatchObject({ estado: "YA_CONTABILIZADA" });
      expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [f.facturaId])).toBe(1);
      expect(+(await mayor() - antesMayor).toFixed(2)).toBe(1120);
      expect((await conc()).residuoNoExplicado).toBe("0.00");
      // concurrencia: dos recuperaciones simultáneas de otra factura pendiente (misma clave) → un solo evento y un solo asiento
      const g = await facturaEmitida("2026-12-19", false), kg = clv("cc").slice(0, 30), eventos0 = await conteo("cont_eventos", "tipo_evento='FACTURA_EMITIDA'");
      const rs = await Promise.allSettled([recuperarCertificacionLab(empresa, ambito, { facturaId: g.facturaId, clave: kg }), recuperarCertificacionLab(empresa, ambito, { facturaId: g.facturaId, clave: kg })]);
      expect(rs.filter(x => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
      expect(await conteo("cont_eventos", "tipo_evento='FACTURA_EMITIDA'")).toBe(eventos0 + 1); expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [g.facturaId])).toBe(1);
      expect((await conc()).residuoNoExplicado).toBe("0.00");
    } finally { registrarServicioRecuperacionCertificacion(null); }
  });
});
