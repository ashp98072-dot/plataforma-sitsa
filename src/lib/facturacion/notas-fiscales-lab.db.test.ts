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
import { crearFactura, emitirFactura } from "./facturas";
import { instalarDependenciasFiscales } from "./fixture-fiscal-db";
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";
import * as N from "./notas-fiscales-lab";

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

describe.skipIf(!habilitado)("Notas de crédito y débito neutrales (MIL-ACEL-18 E, laboratorio)", { timeout: 180_000 }, () => {
  let ent: Entorno, amb: { db: string; token: string }, pool: Pool;
  let empresa: number, usuario: number, otroUsuario: number, cliente: number, clienteTms: number, entidad: number;
  let fx: Record<string, (...args: number[]) => Promise<number>>;
  let otraEmpresa = 0, clienteOtra = 0;
  const multi = async (sql: string) => { const cfg = ent.configuracion(); const c = await mysql.createConnection({ host: cfg.host, port: cfg.port, socketPath: cfg.socketPath, user: cfg.user, password: cfg.password, database: amb.db, multipleStatements: true }); try { await c.query(sql); } finally { await c.end(); } };
  const actor = () => ({ empresaId: empresa, usuarioId: usuario, usuario: "contador-lab" });
  const q = async (s: string, p: unknown[] = []) => (await pool.query<RowDataPacket[]>(s, p))[0];
  const rechaza = async (p: Promise<unknown>, re: RegExp | string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); expect(String((e as { codigo?: string }).codigo ?? "") + " " + String((e as Error).message ?? "")).toMatch(re); };
  const conteo = async (t: string, w = "1=1", p: unknown[] = []) => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`, p))[0].n);
  async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
    const c = await pool.getConnection();
    try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
  }
  let emisorFel = 0, nFel = 0;
  const K = { cxc: 0, ventasSrv: 0, ventasBien: 0, iva: 0 };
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
  /** Certificación SINTÉTICA de la factura ORIGINAL: fila CERTIFICADO en fel_documentos (la guarda FEL-2A prohíbe importar el servicio FEL fuera de src/lib/fel; aquí solo se prepara el dato). */
  const certificar = async (facturaId: number) => {
    const k = ++nFel, ref = `00000000-0000-4000-8000-${String(k).padStart(12, "0")}`;
    await pool.query("INSERT INTO fel_documentos (empresa_id, factura_id, emisor_id, entidad_id, ambiente, proveedor, tipo_documento, estado, referencia_emisor, huella_dto, dto_json, autorizacion, serie, numero, fecha_certificacion, creado_por) VALUES (?,?,?,?,'TEST','MOCK','FACTURA','CERTIFICADO',?,?,'{}',?,?,?,NOW(),?)",
      [empresa, facturaId, emisorFel, entidad, ref, "a".repeat(64), `AUT-ORIG-${k}`, "FAC-LAB", String(k), usuario]);
  };
  const facturaEmitida = async (fecha = "2026-12-10", certificada = true) => {
    const f = await facturaBorrador(fecha);
    await emitir(f.facturaId);
    if (certificada) await certificar(f.facturaId);
    return f;
  };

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
      await lab.query(readFileSync("sql/lab-2026-12-notas-fiscales-migrate.sql", "utf8"));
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
    emisorFel = Number(e.insertId);
    otraEmpresa = await fx.empresa(); const tmsO = await fx.clienteTms(otraEmpresa); clienteOtra = await fx.clienteComercial(otraEmpresa, tmsO);
  }, 240_000);
  afterAll(async () => { await pool?.end(); if (amb) await ent.eliminarEntorno(amb); }, 120_000);


  let sesion = 0;
  const ab = () => ({ entidadId: entidad, usuarioId: usuario, admin: false });
  const clave = () => `nota-${++sesion}-`.padEnd(20, "x");
  const puerto = (o: Partial<N.PuertoCertificadorNota> = {}): N.PuertoCertificadorNota & { llamadas: string[] } => {
    const llamadas: string[] = [];
    return { llamadas,
      certificar: async s => { llamadas.push("certificar"); return { tipo: "CERTIFICADO", autorizacion: `AUT-${s.referenciaEmisor.slice(0, 8)}`, serie: "NC-LAB", numero: String(++sesion), fechaCertificacion: "2026-12-16T10:00:00", artefactos: { xml: "<DTE>sintetico</DTE>", pdf: new TextEncoder().encode("%PDF-1.4 sintetico") } }; },
      consultar: async () => { llamadas.push("consultar"); return { tipo: "NO_ENCONTRADO" }; },
      anular: async () => { llamadas.push("anular"); return { tipo: "ANULADO" }; }, ...o };
  };
  let fac = 0;
  beforeAll(async () => { const f = await facturaEmitida("2026-12-10"); fac = f.facturaId; }, 120_000);
  const nueva = (tipo: string, monto: string, f = fac) => N.crearNota(empresa, ab(), { facturaId: f, tipo, monto, motivo: "Motivo sintetico", claveIdempotencia: clave() });

  it("crea una nota vinculada, idempotente por clave y con conflicto si cambia el contenido", async () => {
    const k = clave();
    const a = await N.crearNota(empresa, ab(), { facturaId: fac, tipo: "NOTA_CREDITO", monto: "100", motivo: "Descuento sintetico", claveIdempotencia: k });
    const b = await N.crearNota(empresa, ab(), { facturaId: fac, tipo: "NOTA_CREDITO", monto: "100", motivo: "Descuento sintetico", claveIdempotencia: k });
    expect(b.repetida).toBe(true); expect(b.nota.id).toBe(a.nota.id); expect(a.nota.estado).toBe("BORRADOR");
    await expect(N.crearNota(empresa, ab(), { facturaId: fac, tipo: "NOTA_CREDITO", monto: "101", motivo: "Descuento sintetico", claveIdempotencia: k })).rejects.toMatchObject({ codigo: "CONFLICTO_IDEMPOTENCIA" });
    expect(await conteo("fact_notas_lab", "clave_idempotencia=?", [k])).toBe(1);
  });

  it("valida montos: la NC no excede el saldo acreditable y las rechazadas liberan saldo", async () => {
    const s = await N.saldoAcreditable(empresa, ab(), fac);
    const total = Number(s.montoFactura);
    await expect(nueva("NOTA_CREDITO", String(total + 1))).rejects.toMatchObject({ codigo: "MONTO_EXCEDE_ORIGEN" });
    await expect(nueva("NOTA_CREDITO", "0")).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    await expect(nueva("NOTA_CREDITO", "1.234")).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    const resto = new (await import("decimal.js")).default(s.acreditable).toFixed(2);
    const n = await nueva("NOTA_CREDITO", resto);
    await expect(nueva("NOTA_CREDITO", "0.01")).rejects.toMatchObject({ codigo: "MONTO_EXCEDE_ORIGEN" });
    const rech = puerto({ certificar: async () => ({ tipo: "RECHAZADO", mensaje: "rechazo sintetico" }) });
    const r = await N.solicitarCertificacion(empresa, ab(), n.nota.id, rech);
    expect(r.estado).toBe("RECHAZADA");
    expect((await N.saldoAcreditable(empresa, ab(), fac)).acreditable).toBe(s.acreditable);   // liberó el saldo
    await expect(N.solicitarCertificacion(empresa, ab(), n.nota.id, puerto())).rejects.toMatchObject({ codigo: "ESTADO_NO_PERMITE" });
  });

  it("factura sin certificar, no emitida, de otra entidad o inexistente: bloqueada sin revelar", async () => {
    const sinCert = await facturaEmitida("2026-12-11", false);
    await expect(nueva("NOTA_CREDITO", "10", sinCert.facturaId)).rejects.toMatchObject({ codigo: "ORIGEN_NO_CERTIFICADO" });
    const borr = await facturaBorrador("2026-12-12");
    await expect(nueva("NOTA_CREDITO", "10", borr.facturaId)).rejects.toMatchObject({ codigo: "FACTURA_NO_EMITIDA" });
    await expect(nueva("NOTA_CREDITO", "10", 99999999)).rejects.toMatchObject({ codigo: "FACTURA_NO_ENCONTRADA" });
  });

  it("certifica una vez: publica UN efecto, conserva XML/PDF con integridad y registra bitácora", async () => {
    const n = (await nueva("NOTA_CREDITO", "50")).nota; const p = puerto();
    const c = await N.solicitarCertificacion(empresa, ab(), n.id, p);
    expect(c.estado).toBe("CERTIFICADA"); expect(c.referenciaEmisor).toMatch(/^[0-9a-f-]{36}$/);
    const otra = await N.solicitarCertificacion(empresa, ab(), n.id, p);
    expect(otra.estado).toBe("CERTIFICADA"); expect(p.llamadas.filter(x => x === "certificar")).toHaveLength(1);
    expect((await q("SELECT efecto, estado FROM fact_notas_efectos_lab WHERE nota_id=?", [n.id])).map(r => `${r.efecto}:${r.estado}`)).toEqual(["APLICAR_NC_CXC:PENDIENTE"]);
    const xml = await N.obtenerArtefactoNota(empresa, ab(), n.id, "XML"); expect(xml.contenido.toString()).toContain("<DTE>");
    const pdf = await N.obtenerArtefactoNota(empresa, ab(), n.id, "PDF"); expect(pdf.contenido.subarray(0, 5).toString()).toBe("%PDF-");
    const h = await N.historialNota(empresa, ab(), n.id);
    expect(h.map(x => x.accion)).toEqual(["CREAR", "SOLICITAR", "CERTIFICAR"]);
    // inmutabilidad: historial, artefactos y la identidad económica no se tocan
    await expect(pool.query("UPDATE fact_notas_historial_lab SET detalle='x' WHERE nota_id=?", [n.id])).rejects.toThrow();
    await expect(pool.query("DELETE FROM fact_notas_artefactos_lab WHERE nota_id=?", [n.id])).rejects.toThrow();
    await expect(pool.query("UPDATE fact_notas_lab SET monto=1 WHERE id=?", [n.id])).rejects.toThrow();
    await expect(pool.query("DELETE FROM fact_notas_lab WHERE id=?", [n.id])).rejects.toThrow();
  });

  it("respuesta perdida: INCIERTA no reenvía; la consulta la resuelve (certificada o inexistente→reenvío con la misma referencia)", async () => {
    const n1 = (await nueva("NOTA_DEBITO", "20")).nota;
    const pierde = puerto({ certificar: async () => { throw new Error("timeout"); } });
    const r1 = await N.solicitarCertificacion(empresa, ab(), n1.id, pierde);
    expect(r1.estado).toBe("INCIERTA");
    await expect(N.solicitarCertificacion(empresa, ab(), n1.id, puerto())).rejects.toMatchObject({ codigo: "ESTADO_NO_PERMITE" });
    const aut = { tipo: "CERTIFICADO" as const, autorizacion: "AUT-RECUP-1", serie: "ND-LAB", numero: "7", fechaCertificacion: "2026-12-16T11:00:00" };
    const rec = await N.reconciliarNota(empresa, ab(), n1.id, puerto({ consultar: async ref => { expect(ref).toBe(r1.referenciaEmisor); return aut; } }));
    expect(rec.estado).toBe("CERTIFICADA"); expect(rec.autorizacion).toBe("AUT-RECUP-1");
    expect((await q("SELECT efecto FROM fact_notas_efectos_lab WHERE nota_id=?", [n1.id])).map(r => r.efecto)).toEqual(["CARGAR_ND_CXC"]);
    // inexistente confirmado → vuelve a BORRADOR y reenvía con la MISMA referencia
    const n2 = (await nueva("NOTA_DEBITO", "5")).nota;
    const r2 = await N.solicitarCertificacion(empresa, ab(), n2.id, pierde);
    const sinEnvio = await N.reconciliarNota(empresa, ab(), n2.id, puerto({ consultar: async () => ({ tipo: "NO_ENCONTRADO" }) }));
    expect(sinEnvio.estado).toBe("BORRADOR");
    let refEnviada = ""; const ok = puerto({ certificar: async s => { refEnviada = s.referenciaEmisor; return { tipo: "CERTIFICADO", autorizacion: "AUT-REENVIO-2", serie: "ND-LAB", numero: "8", fechaCertificacion: "2026-12-16T11:05:00" }; } });
    expect((await N.solicitarCertificacion(empresa, ab(), n2.id, ok)).estado).toBe("CERTIFICADA");
    expect(refEnviada).toBe(r2.referenciaEmisor);
    // sin nada que reconciliar
    await expect(N.reconciliarNota(empresa, ab(), n2.id, puerto())).rejects.toMatchObject({ codigo: "ESTADO_NO_PERMITE" });
    // INCIERTO en consulta mantiene el estado
    const n3 = (await nueva("NOTA_DEBITO", "6")).nota; await N.solicitarCertificacion(empresa, ab(), n3.id, pierde);
    expect((await N.reconciliarNota(empresa, ab(), n3.id, puerto({ consultar: async () => ({ tipo: "INCIERTO" }) }))).estado).toBe("INCIERTA");
  });

  it("anula: efecto PENDIENTE se cancela; efecto APLICADO publica su reverso; anulación incierta se reconcilia", async () => {
    const a = (await nueva("NOTA_CREDITO", "3")).nota; await N.solicitarCertificacion(empresa, ab(), a.id, puerto());
    await expect(N.anularNota(empresa, ab(), a.id, "xx", puerto())).rejects.toMatchObject({ codigo: "CAMPO_INVALIDO" });
    expect((await N.anularNota(empresa, ab(), a.id, "Error de captura", puerto())).estado).toBe("ANULADA");
    expect((await q("SELECT efecto, estado FROM fact_notas_efectos_lab WHERE nota_id=?", [a.id])).map(r => `${r.efecto}:${r.estado}`)).toEqual(["APLICAR_NC_CXC:CANCELADO"]);
    const rep = await N.anularNota(empresa, ab(), a.id, "Error de captura", puerto()); expect(rep.estado).toBe("ANULADA");   // idempotente
    await expect(pool.query("UPDATE fact_notas_lab SET estado='CERTIFICADA' WHERE id=?", [a.id])).rejects.toThrow();   // terminal

    const b = (await nueva("NOTA_CREDITO", "4")).nota; await N.solicitarCertificacion(empresa, ab(), b.id, puerto());
    const ef = (await N.efectosPendientes(empresa, ab())).find(e => e.notaId === b.id)!;
    expect((await N.confirmarEfectoCxc(empresa, ab(), ef.id, "CXC-REF-1")).repetido).toBe(false);
    expect((await N.confirmarEfectoCxc(empresa, ab(), ef.id, "CXC-REF-1")).repetido).toBe(true);
    await expect(N.confirmarEfectoCxc(empresa, ab(), ef.id, "CXC-REF-2")).rejects.toMatchObject({ codigo: "CONFLICTO_IDEMPOTENCIA" });
    const inc = puerto({ anular: async () => ({ tipo: "INCIERTO" }) });
    const x = await N.anularNota(empresa, ab(), b.id, "Anulacion sintetica", inc);
    expect(x.estado).toBe("CERTIFICADA"); expect(x.anulacionIncierta).toBe(true);
    await expect(N.anularNota(empresa, ab(), b.id, "Anulacion sintetica", puerto())).rejects.toMatchObject({ codigo: "ANULACION_INCIERTA" });
    const fin = await N.reconciliarNota(empresa, ab(), b.id, puerto({ consultar: async () => ({ tipo: "ANULADO" }) }));
    expect(fin.estado).toBe("ANULADA");
    expect((await q("SELECT efecto, estado FROM fact_notas_efectos_lab WHERE nota_id=? ORDER BY id", [b.id])).map(r => `${r.efecto}:${r.estado}`)).toEqual(["APLICAR_NC_CXC:APLICADO", "REVERTIR_NC_CXC:PENDIENTE"]);
  });

  it("aislamiento y permisos: otro usuario sin B1 y otra empresa no ven ni operan", async () => {
    const n = (await nueva("NOTA_CREDITO", "2")).nota;
    const sin = { entidadId: entidad, usuarioId: otroUsuario, admin: false };
    await expect(N.listarNotas(empresa, sin)).rejects.toMatchObject({ codigo: "SIN_AUTORIZACION_FISCAL" });
    await expect(N.crearNota(empresa, sin, { facturaId: fac, tipo: "NOTA_CREDITO", monto: "1", motivo: "Sin permiso", claveIdempotencia: clave() })).rejects.toBeTruthy();
    await expect(N.solicitarCertificacion(empresa, sin, n.id, puerto())).rejects.toBeTruthy();
    const ajena = { entidadId: entidad, usuarioId: usuario, admin: false };
    await expect(N.listarNotas(otraEmpresa, ajena)).rejects.toBeTruthy();
    await expect(N.solicitarCertificacion(otraEmpresa, ajena, n.id, puerto())).rejects.toBeTruthy();
    const lista = await N.listarNotas(empresa, ab(), { facturaId: fac, tipo: "NOTA_CREDITO" });
    expect(lista.length).toBeGreaterThan(3); expect(lista.every(x => x.facturaId === fac)).toBe(true);
    expect((await N.listarNotas(empresa, ab(), { estado: "ANULADA" })).every(x => x.estado === "ANULADA")).toBe(true);
    expect(await q("SELECT 1 FROM fact_notas_lab WHERE empresa_id=?", [otraEmpresa])).toHaveLength(0);
  });

  it("concurrencia: dos solicitudes simultáneas de la misma nota producen UN envío", async () => {
    const n = (await nueva("NOTA_DEBITO", "9")).nota; const p = puerto();
    const r = await Promise.allSettled([N.solicitarCertificacion(empresa, ab(), n.id, p), N.solicitarCertificacion(empresa, ab(), n.id, p)]);
    expect(p.llamadas.filter(x => x === "certificar")).toHaveLength(1);
    expect(r.some(x => x.status === "fulfilled")).toBe(true);
    expect(await conteo("fact_notas_efectos_lab", "nota_id=?", [n.id])).toBe(1);
  });

  it("MIL-ACEL-19 B: puerto transaccional — el efecto se confirma en la MISMA transacción que la cartera (atomicidad, idempotencia, respuesta perdida, ámbito y permisos)", async () => {
    await pool.query("CREATE TABLE IF NOT EXISTS arnes_cartera (id INT AUTO_INCREMENT PRIMARY KEY, factura_id INT NOT NULL, efecto VARCHAR(30) NOT NULL, monto DECIMAL(14,2) NOT NULL, ref VARCHAR(80) NOT NULL, UNIQUE KEY (ref)) ENGINE=InnoDB");   // ARNÉS: no es el esquema de CxC (Codex)
    const n = (await nueva("NOTA_CREDITO", "7")).nota; await N.solicitarCertificacion(empresa, ab(), n.id, puerto());
    const ef = (await N.efectosPendientes(empresa, ab())).find(e => e.notaId === n.id)!;
    const aplicar = (c: PoolConnection, ref: string, ambitoX = ab(), emp = empresa) => N.leerEfectoCxcTx(c, emp, ambitoX, ef.id).then(async e => {
      if (e.estado === "APLICADO") return N.confirmarEfectoCxcTx(c, emp, ambitoX, ef.id, ref);   // respuesta perdida: no reaplica en cartera
      await c.query("INSERT INTO arnes_cartera (factura_id, efecto, monto, ref) VALUES (?,?,?,?)", [e.facturaId, e.efecto, e.monto, ref]);
      return N.confirmarEfectoCxcTx(c, emp, ambitoX, ef.id, ref);
    });
    // atomicidad: si la cartera falla después de leer, el efecto sigue PENDIENTE
    await expect(tx(async c => { await N.leerEfectoCxcTx(c, empresa, ab(), ef.id); await c.query("INSERT INTO arnes_cartera (factura_id, efecto, monto, ref) VALUES (1,'X',1,'R-ATOM')"); throw new Error("falla de cartera"); })).rejects.toThrow("falla de cartera");
    expect((await q("SELECT estado FROM fact_notas_efectos_lab WHERE id=?", [ef.id]))[0].estado).toBe("PENDIENTE");
    expect(await conteo("arnes_cartera", "ref='R-ATOM'")).toBe(0);
    // éxito conjunto, idempotente y con conflicto de referencia
    expect((await tx(c => aplicar(c, "CXC-ATOM-1"))).repetido).toBe(false);
    expect((await tx(c => aplicar(c, "CXC-ATOM-1"))).repetido).toBe(true);
    expect(await conteo("arnes_cartera", "ref='CXC-ATOM-1'")).toBe(1);   // la cartera no se duplicó
    await rechaza(tx(c => N.confirmarEfectoCxcTx(c, empresa, ab(), ef.id, "CXC-OTRA-9")), /CONFLICTO_IDEMPOTENCIA/);
    // consulta por clave natural (recuperación sin conocer el id)
    const por = await pool.getConnection(); try { const e2 = await N.consultarEfectoDeNotaTx(por, empresa, ab(), n.id, "APLICAR_NC_CXC"); expect(e2).toMatchObject({ id: ef.id, estado: "APLICADO", referenciaCxc: "CXC-ATOM-1" }); expect(await N.consultarEfectoDeNotaTx(por, empresa, ab(), n.id, "REVERTIR_NC_CXC")).toBeNull(); } finally { por.release(); }
    // ámbito y permisos: otro usuario sin B1, otra empresa y efecto inexistente
    await rechaza(tx(c => N.leerEfectoCxcTx(c, empresa, { entidadId: entidad, usuarioId: otroUsuario, admin: false }, ef.id)), /SIN_AUTORIZACION_FISCAL|autorización/);
    await rechaza(tx(c => N.leerEfectoCxcTx(c, otraEmpresa, ab(), ef.id)), /./);
    await rechaza(tx(c => N.leerEfectoCxcTx(c, empresa, ab(), 99999999)), /EFECTO_NO_ENCONTRADO/);
  });

  it("MIL-ACEL-19 B: anulación frente a aplicación — nunca queda APLICADO y CANCELADO a la vez; la carrera tiene un solo ganador; el reverso exige nota anulada", async () => {
    const resultados: string[] = [];
    for (let i = 0; i < 6; i++) {
      const n = (await nueva("NOTA_CREDITO", "1")).nota; await N.solicitarCertificacion(empresa, ab(), n.id, puerto());
      const ef = (await N.efectosPendientes(empresa, ab())).find(e => e.notaId === n.id)!;
      const [a, b] = await Promise.allSettled([N.anularNota(empresa, ab(), n.id, "Carrera de prueba", puerto()), tx(c => N.confirmarEfectoCxcTx(c, empresa, ab(), ef.id, `CXC-RACE-${n.id}`))]);
      const efs = (await q("SELECT efecto, estado FROM fact_notas_efectos_lab WHERE nota_id=? ORDER BY id", [n.id])).map(r => `${r.efecto}:${r.estado}`);
      const nota = (await q("SELECT estado FROM fact_notas_lab WHERE id=?", [n.id]))[0].estado;
      if (a.status === "rejected") throw new Error("anulación: " + String((a.reason as Error).message) + " / " + String((a as PromiseRejectedResult).reason?.code ?? ""));
      expect(nota).toBe("ANULADA");
      let b2 = b;
      // Un interbloqueo del motor (ER_LOCK_DEADLOCK 1213) o de «Record has changed since last read» (1020, aislamiento por instantánea de MariaDB 11.6+) deja a la transacción víctima deshecha por completo: el contrato obliga al llamador a reintentar. Se reintenta y se valida el mismo invariante.
      if (b2.status === "rejected" && /Deadlock|1213|lock wait|1020|Record has changed/i.test(String((b2.reason as Error).message) + String((b2.reason as { code?: string }).code ?? ""))) {
        b2 = (await Promise.allSettled([tx(c => N.confirmarEfectoCxcTx(c, empresa, ab(), ef.id, `CXC-RACE-${n.id}`))]))[0];
      }
      const efs2 = (await q("SELECT efecto, estado FROM fact_notas_efectos_lab WHERE nota_id=? ORDER BY id", [n.id])).map(r => `${r.efecto}:${r.estado}`);
      efs.splice(0, efs.length, ...efs2);
      if (b2.status === "fulfilled") expect(efs).toEqual(["APLICAR_NC_CXC:APLICADO", "REVERTIR_NC_CXC:PENDIENTE"]);   // aplicó primero → se publica el reverso
      else { expect(String((b2.reason as { codigo?: string }).codigo ?? (b2.reason as Error).message)).toMatch(/EFECTO_CANCELADO|NOTA_NO_VIGENTE/); expect(efs).toEqual(["APLICAR_NC_CXC:CANCELADO"]); }   // anuló primero → no se aplica
      resultados.push(efs.join("|"));
    }
    expect(resultados.length).toBe(6);
    // el reverso solo se lee si la nota está anulada; aplicar tras anular se rechaza
    const n = (await nueva("NOTA_DEBITO", "2")).nota; await N.solicitarCertificacion(empresa, ab(), n.id, puerto());
    const ef = (await N.efectosPendientes(empresa, ab())).find(e => e.notaId === n.id)!;
    await N.anularNota(empresa, ab(), n.id, "Anulada antes de aplicar", puerto());
    await rechaza(tx(c => N.confirmarEfectoCxcTx(c, empresa, ab(), ef.id, "CXC-TARDE-1")), /EFECTO_CANCELADO/);
  }, 120000);
});
