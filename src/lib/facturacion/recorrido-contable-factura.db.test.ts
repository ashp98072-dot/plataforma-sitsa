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
import { crearServicioFel } from "@/lib/fel/servicio";
import { MockFelProvider } from "@/lib/fel/providers/mock";
import { guardarClasificacion, consultarEstado } from "@/lib/contabilidad/estados/estados";
import { libroMayor, balanceComprobacion } from "@/lib/contabilidad/reportes/reportes";

/**
 * MIL-ACEL-06 §3 — recorrido: Servicio → viaje facturable → borrador → emisión → certificación SIMULADA (proveedor mock, sin red)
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

describe.skipIf(!habilitado)("Facturación → motor contable → Mayor → estados (laboratorio, proveedor simulado)", { timeout: 180_000 }, () => {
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
  }, 240_000);
  afterAll(async () => { await pool?.end(); if (amb) await ent.eliminarEntorno(amb); }, 120_000);

  it("1-3. viaje facturable → borrador → emisión: la emisión sin certificación NO contabiliza", async () => {
    const f = await facturaEmitida("2026-12-10", false);
    const r = await contabilizar(f.facturaId);
    expect(r).toMatchObject({ estado: "BLOQUEADA", codigo: "FACTURA_NO_CERTIFICADA" });
    expect(await conteo("cont_eventos", "factura_id=?", [f.facturaId])).toBe(0);
    expect(await conteo("cont_asientos", "numero=?", [`FE-${f.facturaId}`])).toBe(0);
  });

  it("4-6. certificación simulada → evento económico → partida Dr Clientes 1120 / Cr Ventas 1000 / Cr IVA 120", async () => {
    const f = await facturaEmitida("2026-12-11");
    // MIL-ACEL-07 §1: la partida se registró EN LA TRANSACCIÓN DE LA EMISIÓN (sin invocar el adaptador aparte).
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [f.facturaId])).toBe(1);
    expect(await conteo("cont_asientos", "numero=?", [`FE-${f.facturaId}`])).toBe(1);
    const r = await contabilizar(f.facturaId);
    expect(r).toMatchObject({ estado: "CONTABILIZADA", reutilizado: true });
    if (r.estado !== "CONTABILIZADA") return;
    const det = await q("SELECT cuenta_id, CAST(debe AS CHAR) debe, CAST(haber AS CHAR) haber FROM cont_asiento_detalle WHERE asiento_id=? ORDER BY cuenta_id", [r.asientoId]);
    const por = (id: number) => det.find(d => Number(d.cuenta_id) === id);
    expect([por(K.cxc)?.debe, por(K.ventasSrv)?.haber, por(K.iva)?.haber]).toEqual(["1120.00", "1000.00", "120.00"]);
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [f.facturaId])).toBe(1);
    // exactamente una vez: reintento, re-certificación y 5 llamadas concurrentes devuelven el MISMO evento
    const otra = await contabilizar(f.facturaId);
    expect(otra).toMatchObject({ estado: "CONTABILIZADA", reutilizado: true, eventoId: r.eventoId, asientoId: r.asientoId });
    const rondas = await Promise.all(Array.from({ length: 5 }, () => contabilizar(f.facturaId).catch(e => e as Error)));
    for (const x of rondas) expect(x, String(x)).toMatchObject({ estado: "CONTABILIZADA", eventoId: r.eventoId });
    expect(await conteo("cont_asientos", "numero=?", [`FE-${f.facturaId}`])).toBe(1);
  });

  it("7. Libro Mayor, balance y estados reflejan la venta una sola vez", async () => {
    const mayor = await libroMayor(empresa, entidad, K.cxc, R);
    expect(mayor.saldoInicial).toBe("0.00");
    const bal = await balanceComprobacion(empresa, entidad, R);
    expect(JSON.stringify(bal)).toContain("1120.00");
    const er = (await consultarEstado(empresa, entidad, { tipo: "ESTADO_RESULTADOS", ...R })).resultado as unknown as { resultado: string };
    expect(er.resultado).toBe("1000.00");   // una sola factura contabilizada (la primera quedó sin certificar)
    const bg = (await consultarEstado(empresa, entidad, { tipo: "BALANCE_GENERAL", ...R })).resultado as unknown as Record<string, string>;
    expect(JSON.stringify(bg)).toContain("1120.00");
  });

  it("8. rollback y bloqueos: sin cuenta de rol la EMISIÓN se deshace completa; sin autorización fiscal no se escribe; sin marca de laboratorio la emisión no contabiliza y la contabilización tardía es la única", async () => {
    const f = await facturaBorrador("2026-12-12"); await certificar(f.facturaId);
    // rol IVA sin cuenta: la emisión NO queda a medias (sigue Borrador, cero eventos/asientos)
    await pool.query("UPDATE cont_cuentas_rol SET activa=0 WHERE empresa_id=? AND entidad_id=? AND rol='IVA_POR_PAGAR'", [empresa, entidad]);
    const mal = await emitirFactura(actor(), f.facturaId, { numeroFactura: `F-${++n}` });
    expect(mal.ok).toBe(false); if (!mal.ok) expect(mal.error).toMatch(/partida contable/i);
    expect(String((await q("SELECT estado_admin e FROM fact_facturas WHERE id=?", [f.facturaId]))[0].e)).toBe("Borrador");
    expect(await conteo("cont_eventos", "factura_id=?", [f.facturaId])).toBe(0);
    await pool.query("UPDATE cont_cuentas_rol SET activa=1 WHERE empresa_id=? AND entidad_id=? AND rol='IVA_POR_PAGAR'", [empresa, entidad]);
    await emitir(f.facturaId);
    expect(await conteo("cont_eventos", "factura_id=?", [f.facturaId])).toBe(1);
    // sin autorización fiscal del actor: el adaptador rechaza y no escribe nada más
    const e = await contabilizar(f.facturaId, { empresaId: empresa, usuarioId: otroUsuario, usuario: "sin-permiso" }).then(() => null, x => x as Error & { codigo?: string });
    expect(e, "debía rechazar").not.toBeNull();
    expect(String(e!.codigo ?? e!.message)).toMatch(/SIN_AUTORIZACION_FISCAL|autorización fiscal/i);
    expect(await conteo("cont_eventos", "factura_id=?", [f.facturaId])).toBe(1);
    // sin marca de laboratorio: la emisión continúa SIN contabilizar y el adaptador se niega; con la marca restaurada se contabiliza una sola vez
    const g = await facturaBorrador("2026-12-12"); await certificar(g.facturaId);
    await pool.query("DELETE FROM cont_motor_laboratorio");
    await emitir(g.facturaId);
    expect(await conteo("cont_eventos", "factura_id=?", [g.facturaId])).toBe(0);
    expect(await contabilizar(g.facturaId)).toMatchObject({ estado: "BLOQUEADA", codigo: "SOLO_LABORATORIO" });
    await pool.query("INSERT IGNORE INTO cont_motor_laboratorio (id) VALUES (1)");
    expect(await contabilizar(g.facturaId)).toMatchObject({ estado: "CONTABILIZADA", reutilizado: false });
    expect(await contabilizar(g.facturaId)).toMatchObject({ estado: "CONTABILIZADA", reutilizado: true });
  });

  it("9. factura de otra empresa/entidad o inexistente no se contabiliza", async () => {
    expect(await contabilizar(2147483000)).toMatchObject({ estado: "BLOQUEADA", codigo: "FACTURA_INEXISTENTE" });
    const f = await facturaEmitida("2026-12-13", false);
    const ajeno = await contabilizar(f.facturaId, { empresaId: empresa + 9999, usuarioId: usuario, usuario: "x" });
    expect(ajeno).toMatchObject({ estado: "BLOQUEADA", codigo: "FACTURA_INEXISTENTE" });
  });

  it("10. factura certificada: la anulación directa se rechaza; solicitud → anulación fiscal simulada → anulación local + UN reverso vinculado en la misma transacción; reintentos idempotentes", async () => {
    const f = await facturaEmitida("2026-12-14");
    const alta = await contabilizar(f.facturaId);
    expect(alta).toMatchObject({ estado: "CONTABILIZADA", reutilizado: true });
    const antes = (await consultarEstado(empresa, entidad, { tipo: "ESTADO_RESULTADOS", ...R })).resultado as unknown as { resultado: string };
    expect(await tx(c => reversarFacturaTx(c, actor(), f.facturaId, { fecha: "2026-12-15", motivo: "prueba" }))).toMatchObject({ estado: "BLOQUEADA", codigo: "FACTURA_NO_ANULADA" });
    // un cambio de estado interno NO anula una factura certificada
    const directa = await anularFactura(actor(), f.facturaId, "Anulación directa");
    expect(directa.ok).toBe(false); if (!directa.ok) expect(directa.error).toMatch(/ANULACION_FISCAL_REQUERIDA/);
    expect(String((await q("SELECT estado_admin e FROM fact_facturas WHERE id=?", [f.facturaId]))[0].e)).toBe("Emitida");
    expect(await conteo("cont_eventos", "tipo_evento='REVERSO'", [])).toBe(0);
    const r = await solicitarAnulacionFactura(actor(), f.facturaId, "Anulación de laboratorio", fel());
    expect(r, JSON.stringify(r)).toMatchObject({ estado: "COMPLETADA", contabilizacion: { estado: "REVERTIDA" }, reanudada: false });
    expect(String((await q("SELECT estado_admin e FROM fact_facturas WHERE id=?", [f.facturaId]))[0].e)).toBe("Anulada");
    expect(await conteo("cont_eventos", "tipo_evento='REVERSO' AND reverso_de_id=?", [(alta as { eventoId: number }).eventoId])).toBe(1);
    // reintentos: ya completada, sin segundo reverso
    expect(await solicitarAnulacionFactura(actor(), f.facturaId, "Anulación de laboratorio", fel())).toMatchObject({ estado: "COMPLETADA" });
    expect(await completarAnulacionConfirmada(actor(), f.facturaId, "Anulación de laboratorio")).toMatchObject({ estado: "COMPLETADA" });
    expect(await tx(c => reversarFacturaTx(c, actor(), f.facturaId, { fecha: "2026-12-15", motivo: "x" }))).toMatchObject({ estado: "CONTABILIZADA", reutilizado: true });
    expect(await conteo("cont_eventos", "tipo_evento='REVERSO' AND reverso_de_id=?", [(alta as { eventoId: number }).eventoId])).toBe(1);
    const despues = (await consultarEstado(empresa, entidad, { tipo: "ESTADO_RESULTADOS", ...R })).resultado as unknown as { resultado: string };
    expect(Number(despues.resultado)).toBe(Number(antes.resultado) - 1000);
  });

  it("11. confirmación fiscal incierta: queda PENDIENTE (Emitida, FEL CERTIFICADO, sin reverso); reintentos no reenvían; al confirmarse por la vía FEL se completa UNA vez", async () => {
    const incierto = new MockFelProvider({ certificar: "CERTIFICA", anular: "INCIERTO" });
    const felInc = () => crearServicioFel({ proveedores: nombre => (nombre === incierto.nombre ? incierto : null) });
    const f = await facturaEmitida("2026-12-16", true, felInc());
    const alta = await contabilizar(f.facturaId);
    const p1 = await solicitarAnulacionFactura(actor(), f.facturaId, "Anulación con respuesta incierta", felInc());
    expect(p1, JSON.stringify(p1)).toMatchObject({ estado: "PENDIENTE_CONFIRMACION" });
    const p2 = await solicitarAnulacionFactura(actor(), f.facturaId, "Anulación con respuesta incierta", felInc());
    expect(p2).toMatchObject({ estado: "PENDIENTE_CONFIRMACION" });
    expect(await completarAnulacionConfirmada(actor(), f.facturaId, "Anulación con respuesta incierta")).toMatchObject({ estado: "PENDIENTE_CONFIRMACION" });
    expect(String((await q("SELECT estado_admin e FROM fact_facturas WHERE id=?", [f.facturaId]))[0].e)).toBe("Emitida");
    expect(String((await q("SELECT estado e FROM fel_documentos WHERE factura_id=?", [f.facturaId]))[0].e)).toBe("CERTIFICADO");
    expect(await conteo("cont_eventos", "tipo_evento='REVERSO' AND reverso_de_id=?", [(alta as { eventoId: number }).eventoId])).toBe(0);
    // la anulación directa sigue prohibida mientras la certificación esté vigente
    const directa = await anularFactura(actor(), f.facturaId, "Intento directo");
    expect(directa.ok).toBe(false);
    // la confirmación llega por la vía FEL (conciliación externa simulada): el documento figura ANULADO
    await pool.query("UPDATE fel_documentos SET estado='ANULADO', anulado_en=NOW(), anulado_por=?, motivo_anulacion='Confirmada (simulada)' WHERE factura_id=?", [usuario, f.facturaId]);
    const fin = await completarAnulacionConfirmada(actor(), f.facturaId, "Anulación con respuesta incierta");
    expect(fin, JSON.stringify(fin)).toMatchObject({ estado: "COMPLETADA", contabilizacion: { estado: "REVERTIDA" } });
    expect(await completarAnulacionConfirmada(actor(), f.facturaId, "Anulación con respuesta incierta")).toMatchObject({ estado: "COMPLETADA" });
    expect(await conteo("cont_eventos", "tipo_evento='REVERSO' AND reverso_de_id=?", [(alta as { eventoId: number }).eventoId])).toBe(1);
  });

  it("12. concurrencia: emisión y contabilización manual a la vez (sin interbloqueo) dejan UN evento y UN asiento", async () => {
    const f = await facturaBorrador("2026-12-17"); await certificar(f.facturaId);
    const res = await Promise.all([
      emitirFactura(actor(), f.facturaId, { numeroFactura: `F-${++n}` }),
      contabilizar(f.facturaId).catch(e => e as Error),
      contabilizar(f.facturaId).catch(e => e as Error),
    ]);
    expect((res[0] as { ok: boolean }).ok, JSON.stringify(res[0])).toBe(true);
    expect(await conteo("cont_eventos", "factura_id=? AND tipo_evento='FACTURA_EMITIDA'", [f.facturaId])).toBe(1);
    expect(await conteo("cont_asientos", "numero=?", [`FE-${f.facturaId}`])).toBe(1);
    for (const x of res.slice(1)) expect(["CONTABILIZADA", "BLOQUEADA"].includes((x as { estado?: string }).estado ?? "") || x instanceof Error).toBe(true);
  });

  it("13. revocación de permisos: sin autorización fiscal vigente NO se llama al certificador (la anulación fiscal es irreversible) ni se anula ni se revierte; al restituirla, el mismo flujo completa", async () => {
    const f = await facturaEmitida("2026-12-18");
    await contabilizar(f.facturaId);
    const llamadas = () => mock.llamadas.anular;
    const base = llamadas();
    // usuario sin asignación fiscal
    expect(await solicitarAnulacionFactura({ ...actor(), usuarioId: otroUsuario }, f.facturaId, "Intento sin autorización", fel())).toMatchObject({ estado: "RECHAZADA", status: 403 });
    // autorización revocada a mitad de camino
    await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [empresa, entidad, usuario]);
    try {
      expect(await solicitarAnulacionFactura(actor(), f.facturaId, "Intento con permiso revocado", fel())).toMatchObject({ estado: "RECHAZADA", status: 403 });
      expect((await anularFactura(actor(), f.facturaId, "Directa con permiso revocado")).ok).toBe(false);
    } finally {
      await pool.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=? AND entidad_id=? AND usuario_id=?", [empresa, entidad, usuario]);
    }
    expect(llamadas()).toBe(base);
    expect(String((await q("SELECT estado_admin e FROM fact_facturas WHERE id=?", [f.facturaId]))[0].e)).toBe("Emitida");
    expect(await conteo("cont_eventos", "tipo_evento='REVERSO' AND factura_id=?", [f.facturaId])).toBe(0);
    expect(await solicitarAnulacionFactura(actor(), f.facturaId, "Anulación autorizada", fel())).toMatchObject({ estado: "COMPLETADA", contabilizacion: { estado: "REVERTIDA" } });
    expect(llamadas()).toBe(base + 1);
  });
});
