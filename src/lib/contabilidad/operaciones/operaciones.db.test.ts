import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { contabilizarOperacion, reversarOperacion, habilitarOperacion, sembrarReglasSinteticas, configurarRol, listarDocumentos, catalogoPublico } from "./operaciones";
import { contabilizarObligacionCxp } from "@/lib/contabilidad/cxp/obligacion";
import { trazabilidadCompra } from "./compras";
import { crearActivo, darDeBajaActivo, definirReglaDepreciacion, mejorarActivo } from "../activos-presupuestos/activos";
import { aprobarReglaLaboratorio, depreciarPeriodo, contabilizarBaja, conciliarActivos } from "../activos-presupuestos/contabilidad-activos";
import { crearPresupuesto, definirLineasPresupuesto, avanzarPresupuesto, ejecucionPorDimension, comparativoPorEntidad, csvDimension } from "../activos-presupuestos/presupuestos";
import { contabilizarTx } from "@/lib/contabilidad/motor";
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";
import { conciliacionInventario } from "@/lib/contabilidad/cierre-acreditable-lab";
import { confirmarRecepcion } from "@/lib/canecas/confirmar";
import { registrarSalidaFifo, reversarSalidaFifo } from "@/lib/canecas/salidas-fifo";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `op_conta_${randomUUID().replaceAll("-", "")}`;
const A = { empresaId: 1, entidadId: 10 }, B = { empresaId: 1, entidadId: 11 }, OTRA = { empresaId: 2, entidadId: 20 };
const CA = { entidadId: 10, usuarioId: 91, admin: false }, CB = { entidadId: 11, usuarioId: 91, admin: false }, CO = { entidadId: 20, usuarioId: 91, admin: false };
const U = { id: 91 }, U2 = { id: 92 };
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await state.pool!.getConnection();
  try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
const rechaza = async (p: Promise<unknown>, re: RegExp | string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); const m = String((e as { codigo?: string }).codigo ?? "") + " " + String((e as Error).message ?? ""); expect(m).toMatch(re); };
const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
const estado = async () => ({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), des: JSON.stringify(await q("SELECT id,estado,version FROM tes_desembolsos ORDER BY id")), num: JSON.stringify(await q("SELECT id,estado FROM tes_cheque_numeros ORDER BY id")), vs: Number((await q("SELECT voucher_siguiente v FROM tes_politica_entidad WHERE entidad_id=10"))[0]?.v ?? 0) });

describe.skipIf(!habilitado)("Operaciones → Contabilidad / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    const version = String((await admin.query<RowDataPacket[]>("SELECT VERSION() v"))[0][0].v);
    if (process.env.TES_EXIGIR_11_8_9 === "SI") expect(version).toContain("11.8.9");
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 40, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas (id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES (1),(2);
      CREATE TABLE usuarios (id INT PRIMARY KEY, username VARCHAR(50) NULL, activo TINYINT NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO usuarios (id, username) VALUES (91,'u91'),(92,'u92'),(93,'u93');
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,91),(1,92),(1,93),(2,91);
      CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ["cont_entidades", "cont_cuentas", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp", "cont_cuentas_rol", "cont_eventos"]) await state.pool.query(tabla(t));
    await state.pool.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (10,1,'A','Entidad A',1),(11,1,'B','Entidad B',1),(20,2,'X','Otra empresa',1);
      INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES
        (1,10,'1101','Banco A (sintética)','Activo'),(1,10,'1105','Banco en tránsito A (sintética)','Activo'),(1,10,'2101','Proveedores A (sintética)','Pasivo'),
        (1,11,'1101','Banco B','Activo'),(1,11,'1105','Tránsito B','Activo'),(1,11,'2101','Proveedores B','Pasivo'),
        (2,20,'1101','Banco X','Activo'),(2,20,'1105','Tránsito X','Activo'),(2,20,'2101','Proveedores X','Pasivo');
      CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;
      CREATE TABLE cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(10) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;
      INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,10,'2026-11-01','2026-11-30','CERRADO'),(1,10,'2026-12-01','2026-12-31','ABIERTO');
      INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,10,'ACTIVO',NOW());`);
    await state.pool.query(`CREATE TABLE cont_cuentas_bancarias (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, banco VARCHAR(120) NOT NULL, alias VARCHAR(120) NOT NULL,
      referencia VARCHAR(60) NULL DEFAULT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ', activa TINYINT(1) NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cont_cuenta_bancaria (empresa_id, entidad_id, cuenta_id), UNIQUE KEY uq_cont_cb_ambito (empresa_id, entidad_id, id),
      CONSTRAINT fk_cont_cb_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
      CONSTRAINT fk_cont_cb_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT) ENGINE=InnoDB;`);
    for (const f of ["lab-2026-12-motor-contable-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("CREATE TABLE centros_costo (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, nombre VARCHAR(150) NOT NULL, activo TINYINT(1) NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO centros_costo (empresa_id,codigo,nombre) VALUES (1,'RH-1','Operaciones RRHH'),(2,'RH-X','Otra empresa')");
    for (const f of ["lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql", "migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-centros-costo-migrate.sql", "lab-2026-12-monedas-migrate.sql", "lab-2026-12-activos-presupuestos-migrate.sql", "lab-2026-12-operaciones-migrate.sql", "mil-roles-cierre05-lab.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^op_conta_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let nAs = 0;
  /** Partida SINTÉTICA registrada con sus líneas; devuelve los ids de las líneas. */
  const partida = async (e: typeof A, fecha: string, lineas: { cuenta: string; debe?: string; haber?: string }[]) => {
    const [r] = await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, glosa, estado) VALUES (?,?,?,?,?, 'Registrado')", [e.empresaId, e.entidadId, fecha, `CC-${++nAs}`, "sintética"]);
    const ids: number[] = [];
    for (const l of lineas) ids.push(Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asiento_detalle (empresa_id, entidad_id, asiento_id, cuenta_id, debe, haber) VALUES (?,?,?,?,?,?)", [e.empresaId, e.entidadId, r.insertId, await cc(e, l.cuenta), l.debe ?? "0.00", l.haber ?? "0.00"]))[0].insertId));
    return { asientoId: Number(r.insertId), ids };
  };
  const C94 = { entidadId: 10, usuarioId: 94, admin: false }, C92 = { entidadId: 10, usuarioId: 92, admin: false };
  const fondo = async (estado: string, total: string, ent: number | null, liq: string | null, cod = `F-${Math.random().toString(36).slice(2, 8)}`) => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, estado, total, liquidado_en) VALUES (1,?,?,?,?,?)", [cod, ent, estado, total, liq]))[0].insertId);
  const saldoCuenta = async (e: typeof A, codigo: string) => { const r = await q("SELECT COALESCE(SUM(d.debe),0) d, COALESCE(SUM(d.haber),0) h FROM cont_asiento_detalle d WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=?", [e.empresaId, e.entidadId, await cc(e, codigo)]); return { debe: Number(r[0].d), haber: Number(r[0].h) }; };
  const huella = async () => ({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), det: await conteo("cont_asiento_detalle"), at: await conteo("cont_op_atribuciones"), cc: await conteo("cont_cc_asignaciones") });
  // CIERRE-06 P1-A: escritores REALES del módulo de canecas (compra → recepción → capa de costo → movimiento → salida FIFO → reverso)
  let claveN = 0; const uuid = () => `00000000-0000-4000-8000-${String(++claveN).padStart(12, "0")}`;
  const compraCan = async (cant: number, precio: number | null, gastos: number | null, moneda: string | null, producto = 1, empresa = 1) => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO canecas_compras (empresa_id,proveedor_id,referencia,producto_id,cantidad,creado_por,clave_operacion,precio_unitario_centavos,gastos_centavos,moneda) VALUES (?,?,?,?,?,91,?,?,?,?)", [empresa, empresa === 1 ? 1 : 2, `CAN-${claveN + 1}`, producto, cant, uuid(), precio, gastos, moneda]))[0].insertId);
  const recepcionCan = async (compraId: number, cant: number, empresa = 1, confirmar = true) => { const id = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO canecas_recepciones (empresa_id,compra_id,ubicacion_id,recibido_por_empleado_id,clave_operacion,cantidad,creado_por) VALUES (?,?,?,?,?,?,91)", [empresa, compraId, empresa === 1 ? 1 : 2, empresa === 1 ? 1 : 2, uuid(), cant]))[0].insertId); if (confirmar) await confirmarRecepcion(state.pool!, empresa, id, 91); return id; };
  const salidaCan = (cant: number, producto = 1) => registrarSalidaFifo(state.pool!, 1, 91, { productoId: producto, ubicacionId: 1, cantidad: cant, documento: `FAC-${claveN + 1}`, claveOperacion: uuid() });
  const capasCan = async (producto: number) => (await q("SELECT id, cantidad_disponible d, CAST(costo_unitario_centavos AS CHAR) cu FROM canecas_capas_costo WHERE empresa_id=1 AND producto_id=? ORDER BY creado_en, id", [producto])).map(x => ({ id: Number(x.id), d: Number(x.d), cu: BigInt(String(x.cu)) }));
  const valorCapas = async (producto: number) => (await capasCan(producto)).reduce((t, x) => t + BigInt(x.d) * x.cu, BigInt(0));   // centavos
  const aQ = (c: bigint) => `${c / BigInt(100)}.${String(c % BigInt(100)).padStart(2, "0")}`;
  const hoy = async () => String((await q("SELECT CURDATE() f"))[0].f);
  const asegurarPeriodoActual = async () => { const f = await hoy(); if (!(await q("SELECT id FROM cont_periodos WHERE empresa_id=1 AND entidad_id=10 AND ? BETWEEN fecha_inicio AND fecha_fin", [f])).length) await state.pool!.query("INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,10,DATE_FORMAT(?,'%Y-%m-01'),LAST_DAY(?),'ABIERTO')", [f, f]); };

  it("preparación: cuentas, roles sintéticos, reglas SINTÉTICAS, centros y tablas fuente (stand-ins mínimos)", async () => {
    // CIERRE-06 P1-A (Q04): estructuras REALES del módulo de canecas (migraciones del repositorio) en la base desechable; ningún sustituto.
    const schema = readFileSync("sql/schema.sql", "utf8"); const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    for (const t of ["empleados", "compras_proveedores"]) await state.pool!.query(tabla(t));
    await state.pool!.query(readFileSync("sql/migrate-2026-11-canecas-fase1.sql", "utf8"));
    const instalarConTriggers = async (archivo: string) => { const [ddl, trig] = readFileSync(archivo, "utf8").replace(/^--.*$/gm, "").split("DELIMITER //"); for (const st of ddl.split(";").map(x => x.trim()).filter(Boolean)) await state.pool!.query(st); for (const t of trig.split("//").map(x => x.trim()).filter(x => x.startsWith("CREATE TRIGGER"))) await state.pool!.query(t); };
    await instalarConTriggers("sql/migrate-2026-11-canecas-costos-wip.sql");
    await instalarConTriggers("sql/migrate-2026-11-canecas-salidas-fifo-wip.sql");
    await state.pool!.query(`INSERT INTO canecas_productos (id,empresa_id,codigo,nombre,presentacion,capacidad,unidad_capacidad,unidad_inventario) VALUES (1,1,'CAN-A','Caneca A (sintética)','Caneca',5,'galones','caneca'),(3,1,'CAN-B','Caneca B (sintética)','Caneca',5,'galones','caneca'),(2,2,'CAN-X','Caneca otra empresa','Caneca',5,'galones','caneca');
      INSERT INTO canecas_ubicaciones (id,empresa_id,nombre) VALUES (1,1,'Bodega'),(2,2,'Bodega X');
      INSERT INTO empleados (id,empresa_id,codigo,nombre) VALUES (1,1,'E1','Ana'),(2,2,'E2','Beto'); INSERT INTO compras_proveedores (id,empresa_id,nombre_comercial,nombre_normalizado) VALUES (1,1,'Prov','PROV'),(2,2,'ProvX','PROVX');`);
    await state.pool!.query(`INSERT INTO usuarios (id, username) VALUES (94,'u94'); INSERT INTO usuario_empresa VALUES (1,94);
      INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,94,1,92,1,1,0);
      INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'5101','Gastos operativos','Gasto'),(1,10,'2201','Obligaciones operativas','Pasivo'),(1,10,'2301','Recepciones por facturar','Pasivo'),(1,10,'1401','Inventario canecas','Activo'),
        (1,10,'5201','Gasto depreciación','Gasto'),(1,10,'1501','Activos fijos','Activo'),(1,10,'1502','Depreciación acumulada','Activo'),(1,10,'5301','Pérdida por baja','Gasto'),(1,10,'4101','Ventas','Ingreso'),(1,10,'5401','Costo de ventas canecas (sintética)','Gasto'),
        (1,11,'5101','Gastos B','Gasto'),(1,11,'2201','Obligaciones B','Pasivo');
      CREATE TABLE tms_solicitudes_fondo (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(40) NOT NULL, entidad_requirente_id INT NULL, estado VARCHAR(30) NOT NULL, total DECIMAL(12,2) NOT NULL, liquidado_en DATETIME NULL, UNIQUE KEY uq (empresa_id, codigo)) ENGINE=InnoDB;
      CREATE TABLE tms_viaticos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, plan_id INT NOT NULL, estado VARCHAR(30) NOT NULL, monto_asignado DECIMAL(12,2) NOT NULL, liquidado_en DATETIME NULL) ENGINE=InnoDB;
      CREATE TABLE tms_viatico_requerimientos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(40) NOT NULL, estado VARCHAR(20) NOT NULL, total DECIMAL(14,2) NOT NULL, liquidado_en DATETIME NULL) ENGINE=InnoDB;
      CREATE TABLE compras_requerimientos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(40) NOT NULL, fecha_requerimiento DATE NOT NULL, entidad_requirente_id INT NULL, estado VARCHAR(20) NOT NULL, autorizado_en DATETIME NULL) ENGINE=InnoDB;
      CREATE TABLE compras_requerimiento_lineas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, proveedor_id INT NOT NULL, serie_factura VARCHAR(100) NULL, numero_factura VARCHAR(100) NULL, total DECIMAL(12,2) NOT NULL) ENGINE=InnoDB;
      CREATE TABLE mil04_eventos_lab (id BIGINT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, linea_id INT NOT NULL, tipo VARCHAR(30) NOT NULL, registrado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)) ENGINE=InnoDB;
      CREATE TABLE cxp_facturas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, serie VARCHAR(40) NOT NULL DEFAULT '', numero VARCHAR(60) NOT NULL DEFAULT '', serie_norm VARCHAR(100) NOT NULL, numero_norm VARCHAR(100) NOT NULL, fecha_documento DATE NOT NULL DEFAULT '2026-12-07', estado_admin VARCHAR(20) NOT NULL DEFAULT 'REGISTRADA', iva_monto DECIMAL(14,2) NOT NULL DEFAULT 0, isr_monto DECIMAL(14,2) NOT NULL DEFAULT 0, total_neto_pagar DECIMAL(14,2) AS (total_documento - isr_monto) STORED, total_documento DECIMAL(14,2) NOT NULL) ENGINE=InnoDB;
      CREATE TABLE cxp_factura_moneda_lab (empresa_id INT NOT NULL, entidad_id INT NOT NULL, factura_id INT NOT NULL, moneda CHAR(3) NOT NULL, PRIMARY KEY (empresa_id, entidad_id, factura_id)) ENGINE=InnoDB;
      CREATE TABLE cxp_pagos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'REGISTRADO') ENGINE=InnoDB;
      CREATE TABLE cxp_pago_aplicaciones (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, pago_id INT NOT NULL, factura_id INT NOT NULL, monto DECIMAL(14,2) NOT NULL) ENGINE=InnoDB;
      CREATE TABLE tes_desembolsos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(12) NOT NULL, cxp_pago_id INT NULL) ENGINE=InnoDB;
      INSERT INTO cont_centros_costo (empresa_id, entidad_id, codigo, nombre, nivel, activo, creado_por) VALUES (1,10,'OP-1','Operaciones',1,1,91),(1,10,'OP-2','Administración',1,1,91),(1,10,'OP-X','Inactivo',1,0,91),(1,11,'B-1','Centro de B',1,1,91);`);
    await guardarClasificacion(1, "t", CA, await Promise.all([["5101", "GASTO"], ["5201", "GASTO"], ["5301", "GASTO"], ["4101", "INGRESO"], ["5401", "GASTO"], ["2201", "PASIVO"], ["2301", "PASIVO"], ["2101", "PASIVO"], ["1401", "ACTIVO"], ["1501", "ACTIVO"], ["1502", "ACTIVO"], ["1101", "ACTIVO"]].map(async ([k, g]) => ({ cuentaId: await cc(A, k), grupo: g, seccion: "Operación" }))));
    for (const [rol, cod] of [["GASTOS_OPERATIVOS", "5101"], ["OBLIGACIONES_OPERATIVAS", "2201"], ["RECEPCIONES_POR_FACTURAR", "2301"], ["INVENTARIO_CANECAS", "1401"], ["COSTO_VENTAS_CANECAS", "5401"], ["GASTO_DEPRECIACION", "5201"], ["DEPRECIACION_ACUMULADA", "1502"], ["ACTIVOS_FIJOS", "1501"], ["RESULTADO_BAJA_ACTIVOS", "5301"], ["PROVEEDORES", "2101"]]) await configurarRol(1, CA, rol, await cc(A, cod));
    expect((await sembrarReglasSinteticas(1, CA)).creadas.length).toBe(15);
    expect((await sembrarReglasSinteticas(1, CA)).creadas.length).toBe(0);   // repetible
    expect(Number((await q("SELECT COUNT(*) n FROM cont_reglas WHERE estado='APROBADA'"))[0].n)).toBe(0);   // nunca crea reglas aprobadas
  });

  it("clasificación: solo los hechos económicos tienen adaptador; solicitudes, reservas y movimientos no se contabilizan", async () => {
    const cat = catalogoPublico(), con = cat.filter(x => x.tipoEvento).map(x => x.id).sort();
    expect(con).toEqual(["ACTIVO_BAJA", "ACTIVO_DEPRECIACION", "CANECA_RECEPCION", "CANECA_VENTA", "COMPRA_RECEPCION", "FONDO_LIQUIDADO", "VIATICO_LIQUIDADO", "VIATICO_REQ_LIQUIDADO"]);
    for (const id of ["COMPRA_SOLICITUD", "COMPRA_AUTORIZADA", "FONDO_SOLICITUD", "FONDO_AUTORIZADO", "VIATICO_RESERVA", "VIATICO_ENTREGADO", "GASTO_OPERATIVO", "COMBUSTIBLE_VALE", "CANECA_MOVIMIENTO", "LIQUIDACION_VIAJE", "ACTIVO_REGISTRO"]) expect(cat.find(x => x.id === id)!.tipoEvento).toBeNull();
    expect(cat.filter(x => x.clase === "OBLIGACION_CXP").map(x => x.id).sort()).toEqual(["COMBUSTIBLE_FACTURA", "COMPRA_DOCUMENTO"]);   // su escritor es cxp/obligacion.ts, no el catálogo de adaptadores
    const antes = await huella();
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_GASTO_OPERATIVO", origenId: 1 }), /TIPO_NO_SOPORTADO/);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "CXP_OBLIGACION", origenId: 1 }), /TIPO_NO_SOPORTADO/);   // la obligación se contabiliza solo desde CxP (contabilizarObligacionCxp)
    expect(await huella()).toEqual(antes);
  });

  it("habilitación por entidad: nada se contabiliza hasta que Contabilidad (B1 aprobación) lo habilita", async () => {
    const f = await fondo("Liquidada", "100.00", 10, "2026-12-10 10:00:00");
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f }), /OPERACION_NO_HABILITADA/);
    await rechaza(habilitarOperacion(1, C94, "OP_FONDO_LIQUIDADO", true), /SIN_AUTORIZACION_FISCAL/);   // 94 gestiona pero no aprueba
    await rechaza(habilitarOperacion(1, C92, "OP_FONDO_LIQUIDADO", true), /SIN_AUTORIZACION_FISCAL/);
    for (const t of ["OP_FONDO_LIQUIDADO", "OP_VIATICO_LIQUIDADO", "OP_VIATICO_REQ_LIQUIDADO", "OP_CANECA_RECEPCION", "OP_COMPRA_RECEPCION", "OP_ACTIVO_DEPRECIACION", "OP_ACTIVO_BAJA", "OP_ACTIVO_BAJA_DEPRECIADA", "OP_ACTIVO_BAJA_SIN_DEP", "CXP_OBLIGACION", "CXP_OBLIGACION_DIRECTA"]) await habilitarOperacion(1, CA, t, true);
    expect(await conteo("cont_op_habilitadas", "habilitada=1")).toBe(11);
    expect((await listarDocumentos(1, CA, "OP_FONDO_LIQUIDADO")).habilitada).toBe(true);
  });

  let fLiq: number, evFondo: number;
  it("solicitud de fondos: solo la LIQUIDADA es hecho económico; un asiento por hecho, importe del servidor, idempotente", async () => {
    for (const est of ["Pendiente", "Autorizada", "Rechazada"]) await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: await fondo(est, "50.00", 10, null) }), /NO_ES_HECHO_ECONOMICO/);
    fLiq = await fondo("Liquidada", "1234.50", 10, "2026-12-10 10:00:00");
    const antes = await huella();
    const r = await contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: fLiq });
    evFondo = r.eventoId;
    expect(r.reutilizado).toBe(false);
    expect(await huella()).toEqual({ ...antes, ev: antes.ev + 1, as: antes.as + 1, det: antes.det + 2, at: antes.at + 1 });
    const d = await q("SELECT cu.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas cu ON cu.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY d.id", [r.asientoId]);
    expect(d.map(x => `${x.codigo}:${x.debe}:${x.haber}`)).toEqual(["5101:1234.50:0.00", "2201:0.00:1234.50"]);
    const otra = await contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: fLiq });
    expect(otra).toMatchObject({ reutilizado: true, eventoId: r.eventoId, asientoId: r.asientoId });
    expect(await huella()).toEqual({ ...antes, ev: antes.ev + 1, as: antes.as + 1, det: antes.det + 2, at: antes.at + 1 });
    await state.pool!.query("UPDATE tms_solicitudes_fondo SET total='1234.60' WHERE id=?", [fLiq]);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: fLiq }), /EVENTO_DISTINTO/);   // el hecho cambió tras contabilizar: no se re-escribe
    await state.pool!.query("UPDATE tms_solicitudes_fondo SET total='1234.50' WHERE id=?", [fLiq]);
    const lista = (await listarDocumentos(1, CA, "OP_FONDO_LIQUIDADO")).documentos.find(x => x.id === fLiq)!;
    expect(lista).toMatchObject({ situacion: "CONTABILIZADO", eventoId: r.eventoId });
  });

  it("aislamiento: entidad de la fuente, atribución única, entidad no registrada, empresa", async () => {
    const fB = await fondo("Liquidada", "10.00", 11, "2026-12-10 09:00:00");
    const antes = await huella();
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: fB }), /ENTIDAD_DISTINTA/);
    const sinEnt = await fondo("Liquidada", "20.00", null, "2026-12-10 09:00:00");
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: sinEnt }), /ENTIDAD_NO_ATRIBUIDA/);
    expect(await huella()).toEqual(antes);
    const ok = await contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: sinEnt, confirmarEntidad: true });
    expect(ok.reutilizado).toBe(false);
    await habilitarOperacion(1, CB, "OP_FONDO_LIQUIDADO", true);
    await rechaza(contabilizarOperacion(1, CB, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: sinEnt, confirmarEntidad: true }), /YA_ATRIBUIDA_OTRA_ENTIDAD/);   // un hecho no se contabiliza en dos entidades
    await rechaza(reversarOperacion(1, CB, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: sinEnt, fecha: "2026-12-12", motivo: "intento" }), /OPERACION_NO_CONTABILIZADA/);
    expect((await listarDocumentos(1, CB, "OP_FONDO_LIQUIDADO")).documentos.find(x => x.id === sinEnt)!).toMatchObject({ situacion: "OTRA_ENTIDAD", eventoId: null });   // sin revelar el evento
    await rechaza(contabilizarOperacion(1, C92, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: fB }), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(contabilizarOperacion(2, CO, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: fB }), /DOCUMENTO_NO_ENCONTRADO/);   // documento de la empresa 1 no existe en la empresa 2
    await rechaza(listarDocumentos(1, C92, "OP_FONDO_LIQUIDADO"), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(contabilizarOperacion(1, C92, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: await fondo("Pendiente", "5.00", 10, null) }), /SIN_AUTORIZACION_FISCAL/);   // sin autorización no se revela ni el estado del documento
    await rechaza(contabilizarOperacion(1, C92, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: 987654 }), /SIN_AUTORIZACION_FISCAL/);
  });

  it("viáticos y canecas: estados, redondeo no definido, costo no definido, moneda, importes exactos", async () => {
    const v = async (estado: string, monto: string, liq: string | null) => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO tms_viaticos (empresa_id, plan_id, estado, monto_asignado, liquidado_en) VALUES (1,77,?,?,?)", [estado, monto, liq]))[0].insertId);
    for (const est of ["PROGRAMADO", "AUTORIZADO", "ENTREGADO"]) await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_VIATICO_LIQUIDADO", origenId: await v(est, "75.00", null), confirmarEntidad: true }), /NO_ES_HECHO_ECONOMICO/);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_VIATICO_LIQUIDADO", origenId: await v("LIQUIDADO", "0.00", "2026-12-11 08:00:00"), confirmarEntidad: true }), /IMPORTE_INVALIDO/);
    const viat = await v("LIQUIDADO", "75.25", "2026-12-11 08:00:00");
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_VIATICO_LIQUIDADO", origenId: viat }), /ENTIDAD_NO_ATRIBUIDA/);
    expect((await contabilizarOperacion(1, CA, { tipoEvento: "OP_VIATICO_LIQUIDADO", origenId: viat, confirmarEntidad: true })).reutilizado).toBe(false);
    const rq = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO tms_viatico_requerimientos (empresa_id, codigo, estado, total, liquidado_en) VALUES (1,'VR-1','LIQUIDADO',300.00,'2026-12-12 08:00:00')"))[0].insertId);
    expect((await contabilizarOperacion(1, CA, { tipoEvento: "OP_VIATICO_REQ_LIQUIDADO", origenId: rq, confirmarEntidad: true })).reutilizado).toBe(false);
    // canecas (estructuras reales): recepción sin confirmar / sin costo / otra moneda / costo exacto con gastos repartidos
    await asegurarPeriodoActual(); await habilitarOperacion(1, CA, "OP_CANECA_RECEPCION", true);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: await recepcionCan(await compraCan(2, 10000, 0, "GTQ"), 2, 1, false), confirmarEntidad: true }), /NO_ES_HECHO_ECONOMICO/);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: await recepcionCan(await compraCan(3, null, null, null), 3), confirmarEntidad: true }), /COSTO_NO_DEFINIDO/);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: await recepcionCan(await compraCan(3, 12500, 0, "USD"), 3), confirmarEntidad: true }), /MONEDA_NO_SOPORTADA/);
    const ok = await recepcionCan(await compraCan(5, 12500, 2, "GTQ"), 5);
    const r = await contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: ok, confirmarEntidad: true });
    expect(Number((await q("SELECT debe FROM cont_asiento_detalle WHERE asiento_id=? AND debe>0", [r.asientoId]))[0].debe)).toBe(625.02);   // 5×125.00 + 2 centavos de gastos repartidos por las capas reales
    await state.pool!.query("INSERT INTO tms_viaticos (empresa_id, plan_id, estado, monto_asignado, liquidado_en) VALUES (1,78,'LIQUIDADO',100.005,'2026-12-11 08:00:00')").catch(() => null);
  });

  it("Q04 (MIL-ACEL-CIERRE-06): costo de venta de canecas sobre las estructuras REALES — compra → recepciones parciales → capas → salida FIFO → costo → Mayor → reverso; saldo negativo, concurrencia, aislamiento y conciliación inventario–Mayor", async () => {
    await asegurarPeriodoActual(); await habilitarOperacion(1, CA, "OP_CANECA_RECEPCION", true); await habilitarOperacion(1, CA, "OP_CANECA_VENTA_COSTO", true);
    const inv0 = await saldoCuenta(A, "1401"), cv0 = await saldoCuenta(A, "5401"), neto = (x: { debe: number; haber: number }) => Math.round((x.debe - x.haber) * 100);
    const invDelta = async () => neto(await saldoCuenta(A, "1401")) - neto(inv0);
    // 1. compra de 6 (precio 125.00, gastos 3 centavos) en dos recepciones parciales y compra de 4 a 130.00
    const c1 = await compraCan(6, 12500, 3, "GTQ", 3), rA = await recepcionCan(c1, 2), rB = await recepcionCan(c1, 4), c2 = await compraCan(4, 13000, 0, "GTQ", 3), rC = await recepcionCan(c2, 4);
    expect(await valorCapas(3)).toBe(BigInt(75003 + 52000));   // el costo total de las capas es exactamente el de las compras
    await rechaza(contabilizarOperacion(1, CB, { tipoEvento: "OP_CANECA_RECEPCION", origenId: rA, confirmarEntidad: true }), /./);   // otra entidad: sin atribución
    const [e1, e1b] = await Promise.all([contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: rA, confirmarEntidad: true }), contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: rA, confirmarEntidad: true })]);
    expect(e1.asientoId).toBe(e1b.asientoId);
    for (const rid of [rB, rC]) await contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: rid, confirmarEntidad: true });
    expect(await invDelta()).toBe(Number(await valorCapas(3)));   // inventario (Mayor) = capas
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: 98765432, confirmarEntidad: true }), /DOCUMENTO_NO_ENCONTRADO/);
    const rX = await recepcionCan(await compraCan(1, 100, 0, "GTQ", 2, 2), 1, 2);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: rX, confirmarEntidad: true }), /DOCUMENTO_NO_ENCONTRADO/);   // recepción de otra empresa
    // 2. salida parcial que cruza capas: costo exacto = Σ capas consumidas (cálculo independiente sobre las capas previas)
    const antes = await capasCan(3); let pend = 5, esperado1 = BigInt(0); for (const cp of antes) { const t = Math.min(pend, cp.d); esperado1 += cp.cu * BigInt(t); pend -= t; if (!pend) break; }   // FIFO calculado de forma independiente sobre las capas previas
    const s1 = await salidaCan(5, 3); expect(s1).toMatchObject({ costoCentavos: String(esperado1), moneda: "GTQ", yaRegistrada: false });
    expect((await capasCan(3)).map(x => x.d)).toEqual([0, 0, 1, 4]);   // agotamiento de capas en orden FIFO
    const h0 = await huella(); const cv1 = await saldoCuenta(A, "5401");
    const [a, b2] = await Promise.all([contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_VENTA_COSTO", origenId: Number(s1.id), confirmarEntidad: true }), contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_VENTA_COSTO", origenId: Number(s1.id), confirmarEntidad: true })]);
    expect(a.asientoId).toBe(b2.asientoId); expect([a, b2].filter(x => x.reutilizado)).toHaveLength(1); void h0;
    const det = await q("SELECT c.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY d.debe DESC", [a.asientoId]);
    expect(det.map(x => `${x.codigo}:${x.debe}:${x.haber}`)).toEqual([`5401:${aQ(esperado1)}:0.00`, `1401:0.00:${aQ(esperado1)}`]);   // Dr costo de ventas / Cr inventario
    expect(Math.round(((await saldoCuenta(A, "5401")).debe - cv1.debe) * 100)).toBe(Number(esperado1));
    expect(await invDelta()).toBe(Number(await valorCapas(3)));   // conciliación inventario–Mayor tras la salida
    expect(await conteo("cont_eventos", "tipo_evento='OP_CANECA_VENTA_COSTO'")).toBe(1);
    // 3. saldo negativo imposible, sin escrituras parciales; concurrencia sobre el saldo restante (5 uds)
    const fis0 = Number((await q("SELECT fisico FROM canecas_saldos WHERE empresa_id=1 AND producto_id=3 AND ubicacion_id=1"))[0].fisico); expect(fis0).toBe(5);
    await expect(salidaCan(6, 3)).rejects.toThrow("SALDO_INSUFICIENTE");
    expect(Number((await q("SELECT fisico FROM canecas_saldos WHERE empresa_id=1 AND producto_id=3 AND ubicacion_id=1"))[0].fisico)).toBe(5); expect((await capasCan(3)).map(x => x.d)).toEqual([0, 0, 1, 4]);
    const par = await Promise.allSettled([salidaCan(3, 3), salidaCan(3, 3)]);
    expect(par.filter(x => x.status === "fulfilled")).toHaveLength(1);   // 5 uds no alcanzan para dos salidas de 3
    const s2 = (par.find(x => x.status === "fulfilled") as PromiseFulfilledResult<{ id: string; costoCentavos: string }>).value;
    await contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_VENTA_COSTO", origenId: Number(s2.id), confirmarEntidad: true });
    expect(await invDelta()).toBe(Number(await valorCapas(3)));
    // 4. reverso: el módulo reintegra capas y movimiento; hasta reversar el asiento la conciliación MUESTRA la diferencia (no se oculta ni se ajusta); luego queda exacta
    expect(await reversarSalidaFifo(state.pool!, 1, 91, s2.id, "Devolución sintética")).toEqual({ yaReversada: false });
    expect(Number(await valorCapas(3)) - (await invDelta())).toBe(Number(s2.costoCentavos));
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_VENTA_COSTO", origenId: Number(s2.id), confirmarEntidad: true }), /NO_ES_HECHO_ECONOMICO|YA_|CONTABILIZ/i);
    const rev = await reversarOperacion(1, CA, { tipoEvento: "OP_CANECA_VENTA_COSTO", origenId: Number(s2.id), fecha: await hoy(), motivo: "Reverso de la salida (sintético)" });
    expect(rev.reutilizado ?? false).toBe(false);
    expect(await invDelta()).toBe(Number(await valorCapas(3)));
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "OP_CANECA_VENTA_COSTO", origenId: Number(s2.id), fecha: await hoy(), motivo: "Reverso de la salida (sintético)" }), /ya fue reversado/i);   // un solo reverso por hecho
    expect(await conteo("cont_eventos", `origen_tipo='CANECA_SALIDA' AND origen_id=${Number(s2.id)}`)).toBe(2);   // hecho + su único reverso
    const neto2 = await q("SELECT ROUND(SUM(d.debe)-SUM(d.haber),2) n FROM cont_asiento_detalle d JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE e.origen_tipo='CANECA_SALIDA' AND e.origen_id=?", [Number(s2.id)]); expect(Number(neto2[0].n)).toBe(0);
    // 5. integridad del registro real: la salida y sus capas son inmutables
    await expect(state.pool!.query("UPDATE canecas_salidas_fifo SET costo_centavos=1 WHERE id=?", [s1.id])).rejects.toThrow(/CANECAS_SALIDA_INMUTABLE/);
    await expect(state.pool!.query("DELETE FROM canecas_salidas_fifo_capas WHERE salida_id=?", [s1.id])).rejects.toThrow(/CANECAS_DETALLE_SALIDA_NO_ELIMINABLE/);
    // 6. costo no definido en la capa: el módulo rechaza la salida (COSTO_PENDIENTE) y no hay costo estimado
    const sinCosto = await recepcionCan(await compraCan(2, null, null, null, 1), 2); void sinCosto;
    await expect(salidaCan(1, 1)).rejects.toThrow(/COSTO_PENDIENTE|CAPAS_NO_CONCILIADAS|MONEDA_INCOMPATIBLE/);
  });

  it("CIERRE-09 P0-A: la conciliación de inventario usa agregaciones completas — >100 recepciones y salida FIFO, costo acreditado de las capas, vigentes/revertidas, corte, aislamiento y Q0 de residuo", async () => {
    await asegurarPeriodoActual(); const f = await hoy(); const RG = { desde: "2000-01-01", hasta: "2099-12-31" };
    const base = await conciliacionInventario(1, CA, RG), n0 = Number(base.evidencia.documentosRecepcion), r0 = Math.round(Number(base.evidencia.recepcionesContabilizadas) * 100), cs0 = Math.round(Number(base.evidencia.costoContabilizado) * 100);
    const inv0 = Math.round(Number(base.evidencia.mayorInventario) * 100);
    // 101 recepciones REALES de 1 unidad a Q100.01 (compra → recepción confirmada → capa de costo → contabilización)
    const ids: number[] = [];
    for (let i = 0; i < 101; i++) { const id = await recepcionCan(await compraCan(1, 10001, 0, "GTQ", 1), 1); ids.push(id); await contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: id, confirmarEntidad: true }); }
    // el lector de pantalla está acotado a 100 y NO trae el importe de las recepciones: no es base de conciliación
    const pantalla = await listarDocumentos(1, CA, "OP_CANECA_RECEPCION"); expect(pantalla.documentos.length).toBeLessThanOrEqual(100); expect(pantalla.documentos.every(x => x.monto === null)).toBe(true);
    const a = await conciliacionInventario(1, CA, RG);
    expect(Number(a.evidencia.documentosRecepcion)).toBe(n0 + 101);   // más de 100 documentos: todos cuentan
    expect(Math.round(Number(a.evidencia.recepcionesContabilizadas) * 100) - r0).toBe(101 * 10001);   // exactitud en centavos desde el costo de las capas
    expect(Math.round(Number(a.evidencia.mayorInventario) * 100) - inv0).toBe(101 * 10001); expect(a.estado).toBe(base.estado);
    // una recepción revertida deja de contar (vigentes vs revertidos) y el Mayor baja lo mismo
    await reversarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: ids[0], fecha: f, motivo: "CIERRE-09 revierte una recepción" });
    const b = await conciliacionInventario(1, CA, RG);
    expect(Number(b.evidencia.documentosRecepcion)).toBe(n0 + 100); expect(Math.round(Number(b.evidencia.recepcionesContabilizadas) * 100) - r0).toBe(100 * 10001);
    expect(Math.round(Number(b.evidencia.mayorInventario) * 100) - inv0).toBe(100 * 10001); expect(b.estado).toBe(base.estado);
    // >100 salidas FIFO con costo acreditado (101 × 1 unidad del lote de 101 a Q100.01): el costo sale de canecas_salidas_fifo, no de la pantalla
    await state.pool!.query("INSERT INTO canecas_productos (id,empresa_id,codigo,nombre,presentacion,capacidad,unidad_capacidad,unidad_inventario) VALUES (4,1,'CAN-C','Caneca C (sintética CIERRE-09)','Caneca',5,'galones','caneca')");
    const rLote = await recepcionCan(await compraCan(101, 10001, 0, "GTQ", 4), 101); await contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_RECEPCION", origenId: rLote, confirmarEntidad: true });
    for (let i = 0; i < 101; i++) { const sl = await salidaCan(1, 4); await contabilizarOperacion(1, CA, { tipoEvento: "OP_CANECA_VENTA_COSTO", origenId: Number(sl.id), confirmarEntidad: true }); }
    const c2 = await conciliacionInventario(1, CA, RG);
    expect(Number(c2.evidencia.documentosSalida)).toBe(Number(base.evidencia.documentosSalida) + 101);
    expect(Math.round(Number(c2.evidencia.costoContabilizado) * 100) - cs0).toBe(101 * 10001); expect(c2.estado).toBe(base.estado);
    expect(Math.round(Number(c2.evidencia.mayorCosto) * 100) - Math.round(Number(base.evidencia.mayorCosto) * 100)).toBe(101 * 10001);
    // fecha de corte: antes de hoy no hay nada de lo posteado hoy (un movimiento posterior no altera la conciliación histórica)
    const pasado = await conciliacionInventario(1, CA, { desde: "2000-01-01", hasta: "2020-01-01" });
    expect(pasado.evidencia.documentosRecepcion).toBe(0); expect(pasado.evidencia.mayorInventario).toBe("0.00"); expect(pasado.estado).toBe("CONCILIADO");   // roles configurados y nada a la fecha: conciliado con evidencia en cero
    // aislamiento: otra empresa/entidad no ve estos documentos
    const otra = await conciliacionInventario(1, { ...CA, entidadId: 11 } as typeof CA, RG).catch(() => null);
    if (otra) expect(Number(otra.evidencia.documentosRecepcion)).toBeLessThan(n0 + 100);
  }, 120000);

  it("rollback integral: período cerrado, centro inválido o inactivo no dejan evento, asiento, atribución ni asignación", async () => {
    const cerrado = await fondo("Liquidada", "40.00", 10, "2026-11-15 10:00:00");
    const abierto = await fondo("Liquidada", "41.00", 10, "2026-12-15 10:00:00");
    const antes = await huella();
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: cerrado }), /PERIODO|cerrado/i);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: abierto, centroId: await centroId("OP-X") }), /CENTRO_INACTIVO/);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: abierto, centroId: await centroIdB() }), /CENTRO_NO_ENCONTRADO/);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: abierto, centroId: 999999 }), /CENTRO_NO_ENCONTRADO/);
    expect(await huella()).toEqual(antes);
    expect((await listarDocumentos(1, CA, "OP_FONDO_LIQUIDADO")).documentos.find(x => x.id === abierto)!.situacion).toBe("PENDIENTE");
  });
  const centroId = async (c: string) => Number((await q("SELECT id FROM cont_centros_costo WHERE empresa_id=1 AND entidad_id=10 AND codigo=?", [c]))[0].id);
  const centroIdB = async () => Number((await q("SELECT id FROM cont_centros_costo WHERE empresa_id=1 AND entidad_id=11 AND codigo='B-1'"))[0].id);

  it("centro de costo y reverso: el gasto se asigna al centro; el reverso copia la asignación y neutraliza el centro", async () => {
    const f = await fondo("Liquidada", "500.00", 10, "2026-12-16 10:00:00"), oc = await centroId("OP-1");
    const r = await contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f, centroId: oc });
    expect(r.centroId).toBe(oc);
    const as = await q("SELECT a.centro_id, a.monto, cu.codigo FROM cont_cc_asignaciones a JOIN cont_asiento_detalle d ON d.id=a.detalle_id JOIN cont_cuentas cu ON cu.id=d.cuenta_id WHERE d.asiento_id=?", [r.asientoId]);
    expect(as.map(x => `${x.codigo}:${x.monto}`)).toEqual(["5101:500.00"]);   // solo la línea de resultados; la del pasivo no se asigna
    const e = await ejecucionCentros();
    expect(e.get(oc)).toBe(500);
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f, fecha: "2026-12-15", motivo: "anulación" }), /FECHA_INVALIDA|anterior/i);   // reverso anterior al hecho
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f, fecha: "2026-12-17", motivo: "x" }), /MOTIVO_REQUERIDO/);
    const antes = await huella();
    const rv = await reversarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f, fecha: "2026-12-17", motivo: "Liquidación anulada" });
    expect(rv.reutilizado).toBe(false);
    expect(await huella()).toMatchObject({ ev: antes.ev + 1, as: antes.as + 1, det: antes.det + 2, cc: antes.cc + 1 });
    const d = await q("SELECT cu.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas cu ON cu.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY d.id", [rv.reversoAsientoId]);
    expect(d.map(x => `${x.codigo}:${x.debe}:${x.haber}`)).toEqual(["5101:0.00:500.00", "2201:500.00:0.00"]);
    expect((await ejecucionCentros()).get(oc) ?? 0).toBe(0);   // neto por centro = 0
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f, fecha: "2026-12-18", motivo: "otra vez" }), /OPERACION_REVERSADA/);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f }), /OPERACION_REVERSADA/);   // un hecho reversado no se recontabiliza solo
    expect((await listarDocumentos(1, CA, "OP_FONDO_LIQUIDADO")).documentos.find(x => x.id === f)!.situacion).toBe("REVERSADO");
    const cierre = await fondo("Liquidada", "60.00", 10, "2026-12-16 10:00:00");
    await contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: cierre });
    const prev = await huella();
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: cierre, fecha: "2026-11-20", motivo: "período cerrado" }), /FECHA_INVALIDA|anterior|PERIODO|cerrado/i);
    expect(await huella()).toEqual(prev);
  });
  const ejecucionCentros = async () => { const r = await q("SELECT a.centro_id, SUM(a.monto * CASE WHEN d.debe>0 THEN 1 ELSE -1 END) n FROM cont_cc_asignaciones a JOIN cont_asiento_detalle d ON d.id=a.detalle_id WHERE a.entidad_id=10 GROUP BY a.centro_id"); return new Map(r.map(x => [Number(x.centro_id), Number(x.n)])); };

  it("concurrencia: reintentos paralelos del mismo hecho producen un solo evento; contabilizar y reversar en paralelo no se interbloquean", async () => {
    const f = await fondo("Liquidada", "77.70", 10, "2026-12-18 10:00:00"), otros = await Promise.all([1, 2, 3].map(i => fondo("Liquidada", `${10 + i}.00`, 10, "2026-12-18 10:00:00")));
    const antes = await huella();
    const rs = await Promise.allSettled([...Array.from({ length: 8 }, () => contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f })), ...otros.map(o => contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: o }))]);
    const fallos = rs.filter(r => r.status === "rejected").map(r => String((r as PromiseRejectedResult).reason?.codigo ?? (r as PromiseRejectedResult).reason));
    expect(fallos, fallos.join(",")).toEqual([]);
    const ids = new Set(rs.slice(0, 8).map(r => (r as PromiseFulfilledResult<{ eventoId: number }>).value.eventoId));
    expect(ids.size).toBe(1);
    expect(rs.slice(0, 8).filter(r => !(r as PromiseFulfilledResult<{ reutilizado: boolean }>).value.reutilizado).length).toBe(1);
    expect(await huella()).toMatchObject({ ev: antes.ev + 4, as: antes.as + 4, at: antes.at + 4 });
    const mezcla = await Promise.allSettled([reversarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f, fecha: "2026-12-19", motivo: "carrera" }), reversarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f, fecha: "2026-12-19", motivo: "carrera" }), contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f })]);
    expect(mezcla.filter(r => r.status === "fulfilled" && "reversoEventoId" in r.value).length).toBe(1);
    for (const r of mezcla) if (r.status === "rejected") expect(String((r.reason as { codigo?: string }).codigo)).toMatch(/OPERACION_REVERSADA/);
    expect(await conteo("cont_eventos", "reverso_de_id IS NOT NULL AND id IN (SELECT id FROM cont_eventos WHERE reverso_de_id IN (SELECT evento_id FROM cont_op_atribuciones WHERE origen_id=" + f + "))")).toBe(1);
  });

  it("compras: solicitud → autorizada → recepción → documento → obligación CxP (Codex, emulada) → Tesorería, sin duplicar el gasto", async () => {
    const req = async (estado: string, ent: number | null) => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimientos (empresa_id, codigo, fecha_requerimiento, entidad_requirente_id, estado, autorizado_en) VALUES (1,?,'2026-12-01',?,?,?)", [`R-${Math.random().toString(36).slice(2, 7)}`, ent, estado, estado === "Autorizada" ? "2026-12-02 08:00:00" : null]))[0].insertId);
    const lin = async (r: number, total: string, num: string | null) => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimiento_lineas (empresa_id, requerimiento_id, proveedor_id, serie_factura, numero_factura, total) VALUES (1,?,5,'A',?,?)", [r, num, total]))[0].insertId);
    const rec = (r: number, l: number, tipo: string) => state.pool!.query("INSERT INTO mil04_eventos_lab (empresa_id, requerimiento_id, linea_id, tipo, registrado_en) VALUES (1,?,?,?,'2026-12-05 09:00:00')", [r, l, tipo]);
    const rP = await req("Pendiente", 10), lP = await lin(rP, "100.00", null);
    let t = await trazabilidadCompra(1, CA, lP);
    expect(t.etapas.map(e => e.estado)).toEqual(["COMPLETA", "PENDIENTE", "PENDIENTE", "PENDIENTE", "PENDIENTE", "PENDIENTE", "PENDIENTE"]);
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: lP }), /NO_ES_HECHO_ECONOMICO/);   // no autorizada
    const rA = await req("Autorizada", 10), lA = await lin(rA, "1120.00", "9001");
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: lA }), /SIN_RECEPCION/);   // Autorizada no implica recepción
    await rec(rA, lA, "SERVICIO_PERIODO");
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: lA }), /NO_ES_HECHO_ECONOMICO/);   // servicios sin política
    await rec(rA, lA, "BIEN_RECHAZADO");
    await rechaza(contabilizarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: lA }), /NO_ES_HECHO_ECONOMICO/);
    await rec(rA, lA, "BIEN_ACEPTADO");
    const rc = await contabilizarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: lA });   // la compra trae entidad requirente = 10: no hace falta confirmarla
    expect(rc.reutilizado).toBe(false);
    t = await trazabilidadCompra(1, CA, lA);
    expect(t.etapas.map(e => `${e.etapa}:${e.estado}`)).toEqual(["Solicitud de compra:COMPLETA", "Compra autorizada:COMPLETA", "Recepción:COMPLETA", "Contabilización de la recepción:COMPLETA", "Documento del proveedor:PENDIENTE", "Obligación CxP contabilizada:PENDIENTE", "Tesorería:PENDIENTE"]);
    // CxP: factura registrada y obligación contabilizada por el escritor REAL (sin emulación)
    const fac = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cxp_facturas (empresa_id, entidad_id, proveedor_id, serie, numero, serie_norm, numero_norm, total_documento) VALUES (1,10,5,'A','9001','A','9001',1120.00)"))[0].insertId);
    t = await trazabilidadCompra(1, CA, lA);
    expect(t.etapas[4].estado).toBe("COMPLETA");
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: fac }), /MONEDA_DESCONOCIDA/);
    await state.pool!.query("INSERT INTO cxp_factura_moneda_lab VALUES (1,10,?,'GTQ')", [fac]);
    const ob = await contabilizarObligacionCxp(1, CA, { facturaId: fac });
    expect(ob.reutilizado).toBe(false);
    t = await trazabilidadCompra(1, CA, lA);
    expect(t.etapas[5].estado).toBe("COMPLETA");
    const pago = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cxp_pagos (empresa_id, entidad_id) VALUES (1,10)"))[0].insertId);
    await state.pool!.query("INSERT INTO cxp_pago_aplicaciones (empresa_id, entidad_id, pago_id, factura_id, monto) VALUES (1,10,?,?,1120.00); INSERT INTO tes_desembolsos (empresa_id, entidad_id, estado, cxp_pago_id) VALUES (1,10,'LIQUIDADO',?)", [pago, fac, pago]);
    t = await trazabilidadCompra(1, CA, lA);
    expect(t.completas).toBe(7);
    // el gasto se reconoce UNA vez: la obligación cancela «recepciones por facturar» y no vuelve a cargar gasto
    const rcpt = await saldoCuenta(A, "2301"), prov = await saldoCuenta(A, "2101");
    expect(rcpt.haber).toBeGreaterThanOrEqual(1120); expect(rcpt.debe).toBeGreaterThanOrEqual(1120);
    expect(prov.haber).toBe(1120);
    const gastoPorLinea = await q("SELECT COUNT(*) n FROM cont_asiento_detalle d JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE e.origen_tipo IN ('COMPRA_LINEA','CXP_FACTURA') AND d.cuenta_id=?", [await cc(A, "5101")]);
    expect(Number(gastoPorLinea[0].n)).toBe(1);   // un solo cargo a gasto en toda la cadena
    // aislamiento: línea de otra entidad y usuario sin autorización
    const rB = await req("Autorizada", 11), lB = await lin(rB, "10.00", null);
    await rechaza(trazabilidadCompra(1, CA, lB), /DOCUMENTO_NO_ENCONTRADO/);
    await rechaza(trazabilidadCompra(1, CA, 999999), /DOCUMENTO_NO_ENCONTRADO/);
    await rechaza(trazabilidadCompra(1, C92, lA), /SIN_AUTORIZACION_FISCAL/);
  });

  // ───────────── Activos fijos: contabilización y conciliación ─────────────
  const af: Record<string, number> = {};
  it("activos: registro con costo, reglas configurables sin aprobar no contabilizan, aprobación solo para laboratorio (B1 aprobación)", async () => {
    await state.pool!.query("INSERT INTO cont_monedas (empresa_id, entidad_id, codigo, nombre, decimales, activa, creado_por) VALUES (1,10,'GTQ','Quetzal',2,1,91)");
    const alta = async (codigo: string, categoria: string, f: string, costo: string) => (await crearActivo(1, 91, CA, { codigo, descripcion: codigo, categoria, ubicacion: "Bodega", fechaAdquisicion: f, costo, moneda: "GTQ" })).id;
    af.a1 = await alta("AF-1", "Vehículos", "2026-01-15", "12000.00"); af.a2 = await alta("AF-2", "Cómputo", "2026-02-10", "3600.00"); af.a3 = await alta("AF-3", "Mobiliario", "2026-03-01", "500.00");
    await definirReglaDepreciacion(1, 91, CA, { categoria: "Vehículos", metodo: "LINEA_RECTA", vidaMeses: 60, inicioEn: "MES_ADQUISICION" });
    await definirReglaDepreciacion(1, 91, CA, { categoria: "Cómputo", metodo: "LINEA_RECTA", vidaMeses: 36, inicioEn: "MES_SIGUIENTE" });
    await definirReglaDepreciacion(1, 91, CA, { categoria: "Mobiliario", metodo: "LINEA_RECTA", vidaMeses: 120, inicioEn: "MES_ADQUISICION" });
    const antes = await huella();
    await rechaza(depreciarPeriodo(1, CA, { periodo: "2026-12" }), /SIN_DEPRECIACION_EN_PERIODO/);   // reglas sin aprobar para laboratorio
    await rechaza(aprobarReglaLaboratorio(1, C94, "Vehículos"), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(aprobarReglaLaboratorio(1, CA, "Inexistente"), /REGLA_NO_ENCONTRADA/);
    for (const k of ["Vehículos", "Cómputo", "Mobiliario"]) expect((await aprobarReglaLaboratorio(1, CA, k)).aprobadaParaLaboratorio).toBe(true);
    expect(await huella()).toEqual(antes);
    expect(await conteo("cont_reglas", "estado='APROBADA'")).toBe(0);   // la aprobación de laboratorio NO crea reglas contables aprobadas
    await definirReglaDepreciacion(1, 91, CA, { categoria: "Mobiliario", metodo: "LINEA_RECTA", vidaMeses: 120, inicioEn: "MES_ADQUISICION" });
    expect(await conteo("cont_af_reglas", "aprobada=1 AND categoria='Mobiliario'")).toBe(0);   // editar la regla retira la aprobación
    await aprobarReglaLaboratorio(1, CA, "Mobiliario");
    // las compras de los activos las contabiliza CxP/Tesorería; aquí un asiento sintético equivalente y el saldo de depreciación de ene–nov (sin corrida: el período está cerrado)
    await partida(A, "2026-03-01", [{ cuenta: "1501", debe: "16100.00" }, { cuenta: "2101", haber: "16100.00" }]);
    await partida(A, "2026-11-30", [{ cuenta: "5201", debe: "3137.50" }, { cuenta: "1502", haber: "3137.50" }]);
  });

  it("activos: la baja contable retira costo y depreciación (pérdida exacta) y la corrida mensual ya no deprecia lo dado de baja", async () => {
    await rechaza(contabilizarBaja(1, CA, { activoId: af.a3 }), /NO_ES_HECHO_ECONOMICO/);   // todavía activo
    await darDeBajaActivo(1, 91, CA, af.a3, { fecha: "2026-12-20", motivo: "Obsoleto" });
    const r = await contabilizarBaja(1, CA, { activoId: af.a3 });
    expect(r.tipoEvento).toBe("OP_ACTIVO_BAJA");
    const d = await q("SELECT cu.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas cu ON cu.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY cu.codigo", [r.asientoId]);
    expect(d.map(x => `${x.codigo}:${x.debe}:${x.haber}`)).toEqual(["1502:37.50:0.00", "1501:0.00:500.00", "5301:462.50:0.00"].sort());   // acumulada hasta nov = 37.50; pérdida = 500 − 37.50
    expect((await contabilizarBaja(1, CA, { activoId: af.a3 })).reutilizado).toBe(true);
    await rechaza(contabilizarBaja(1, C92, { activoId: af.a3 }), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(contabilizarBaja(1, CB, { activoId: af.a3 }), /ACTIVO_NO_ENCONTRADO/);   // otra entidad
  });

  it("activos: depreciación mensual exacta, idempotente, con revisión tras reverso, período cerrado y conciliación con el Mayor", async () => {
    const antes = await huella();
    await rechaza(depreciarPeriodo(1, CA, { periodo: "2026-11" }), /PERIODO|cerrado/i);
    await rechaza(depreciarPeriodo(1, CA, { periodo: "2026-13" }), /PERIODO_INVALIDO/);
    await rechaza(depreciarPeriodo(1, C92, { periodo: "2026-12" }), /SIN_AUTORIZACION_FISCAL/);
    expect(await huella()).toEqual(antes);
    const c0 = await conciliarActivos(1, CA, "2026-12-31");
    expect(c0.conciliado).toBe(false);
    expect(c0.depreciacionAcumulada).toMatchObject({ registro: "3400.00", mayor: "3100.00", diferencia: "-300.00" });   // falta la corrida de diciembre
    expect(c0.costo).toMatchObject({ registro: "15600.00", mayor: "15600.00", diferencia: "0.00" });
    const r = await depreciarPeriodo(1, CA, { periodo: "2026-12" });
    expect(r).toMatchObject({ monto: "300.00", revision: 1, reutilizado: false, activosIncluidos: 2 });   // 200.00 + 100.00; AF-3 (baja) no deprecia
    const again = await depreciarPeriodo(1, CA, { periodo: "2026-12" });
    expect(again).toMatchObject({ reutilizado: true, eventoId: r.eventoId });
    expect((await conciliarActivos(1, CA, "2026-12-31")).conciliado).toBe(true);
    const par = await Promise.allSettled(Array.from({ length: 5 }, () => depreciarPeriodo(1, CA, { periodo: "2026-12" })));
    expect(par.every(x => x.status === "fulfilled" && x.value.eventoId === r.eventoId)).toBe(true);
    await reversarOperacion(1, CA, { tipoEvento: "OP_ACTIVO_DEPRECIACION", origenId: 202612 * 100 + 1, fecha: "2026-12-31", motivo: "Corrección de vida útil" });
    expect((await conciliarActivos(1, CA, "2026-12-31")).conciliado).toBe(false);
    const oc = await centroId("OP-2");
    const r2 = await depreciarPeriodo(1, CA, { periodo: "2026-12", centroId: oc });
    expect(r2).toMatchObject({ revision: 2, reutilizado: false, monto: "300.00", centroId: oc });
    expect((await ejecucionCentros()).get(oc)).toBe(300);
    expect((await conciliarActivos(1, CA, "2026-12-31")).conciliado).toBe(true);
  });

  it("activos: variantes de baja (totalmente depreciado y sin depreciar) usan su regla y cuadran", async () => {
    await definirReglaDepreciacion(1, 91, CA, { categoria: "Corta", metodo: "LINEA_RECTA", vidaMeses: 1, inicioEn: "MES_ADQUISICION" });
    await aprobarReglaLaboratorio(1, CA, "Corta");
    const a5 = (await crearActivo(1, 91, CA, { codigo: "AF-5", descripcion: "x", categoria: "Corta", ubicacion: "B", fechaAdquisicion: "2026-10-01", costo: "100.00", moneda: "GTQ" })).id;
    const a4 = (await crearActivo(1, 91, CA, { codigo: "AF-4", descripcion: "x", categoria: "Cómputo", ubicacion: "B", fechaAdquisicion: "2026-12-05", costo: "360.00", moneda: "GTQ" })).id;
    await partida(A, "2026-12-01", [{ cuenta: "1501", debe: "460.00" }, { cuenta: "2101", haber: "460.00" }]);   // compra de AF-4 y AF-5 (CxP/Tesorería las contabilizan)
    await darDeBajaActivo(1, 91, CA, a5, { fecha: "2026-12-10", motivo: "Fin de vida" }); await darDeBajaActivo(1, 91, CA, a4, { fecha: "2026-12-20", motivo: "Error de alta" });
    const r5 = await contabilizarBaja(1, CA, { activoId: a5 }), r4 = await contabilizarBaja(1, CA, { activoId: a4 });
    expect([r5.tipoEvento, r4.tipoEvento]).toEqual(["OP_ACTIVO_BAJA_DEPRECIADA", "OP_ACTIVO_BAJA_SIN_DEP"]);
    for (const [r, esperado] of [[r5, ["1502:100.00:0.00", "1501:0.00:100.00"]], [r4, ["5301:360.00:0.00", "1501:0.00:360.00"]]] as const) {
      const d = await q("SELECT cu.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas cu ON cu.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY d.id", [r.asientoId]);
      expect(d.map(x => `${x.codigo}:${x.debe}:${x.haber}`).sort()).toEqual([...esperado].sort());
    }
    const sin = (await crearActivo(1, 91, CA, { codigo: "AF-6", descripcion: "x", categoria: "SinRegla", ubicacion: "B", fechaAdquisicion: "2026-12-05", costo: "50.00", moneda: "GTQ" })).id;
    await darDeBajaActivo(1, 91, CA, sin, { fecha: "2026-12-21", motivo: "Prueba" });
    await rechaza(contabilizarBaja(1, CA, { activoId: sin }), /REGLA_NO_APROBADA/);   // sin regla no se inventa la depreciación
    await mejorarActivo(1, 91, CA, af.a1, { monto: "0.01", fecha: "2026-12-22", descripcion: "x" });   // una mejora cambia el costo del registro: la conciliación lo muestra
    expect((await conciliarActivos(1, CA, "2026-12-31")).costo.diferencia).toBe("-0.01");
  });

  // ───────────── Presupuestos: cuenta / período / centro / entidad, variaciones ─────────────
  it("presupuestos: comparativo por cuenta, período y centro contra un oráculo SQL independiente; variaciones y excedentes informativos", async () => {
    const g = await cc(A, "5101"), i = await cc(A, "4101"), d = await cc(A, "5201"), oc = await centroId("OP-1"), oc2 = await centroId("OP-2");
    const p = (await crearPresupuesto(1, 91, CA, { codigo: "PRES-OP", nombre: "Presupuesto operativo", ejercicio: 2026, control: "ADVERTENCIA" })).id;
    await rechaza(definirLineasPresupuesto(1, CA, p, [{ cuentaId: g, mes: 12, centroId: await centroIdB(), monto: "1.00" }]), /CENTRO_NO_ENCONTRADO/);
    await rechaza(definirLineasPresupuesto(1, CA, p, [{ cuentaId: g, mes: 12, centroId: await centroId("OP-X"), monto: "1.00" }]), /CENTRO_INACTIVO/);
    await definirLineasPresupuesto(1, CA, p, [{ cuentaId: g, mes: 12, centroId: oc, monto: "400.00" }, { cuentaId: g, mes: 12, monto: "100.00" }, { cuentaId: i, mes: 12, monto: "1000.00" }, { cuentaId: d, mes: 12, centroId: oc2, monto: "250.00" }]);
    await avanzarPresupuesto(1, CA, p, "VIGENTE");
    await partida(A, "2026-12-20", [{ cuenta: "1101", debe: "1200.00" }, { cuenta: "4101", haber: "1200.00" }]);
    const oraculo = async (cuenta: number) => { const r = await q("SELECT COALESCE(SUM(d.debe-d.haber),0) n FROM cont_asientos a JOIN cont_asiento_detalle d ON d.asiento_id=a.id LEFT JOIN cont_cierres ci ON (ci.asiento_cierre_id=a.id OR ci.asiento_reverso_id=a.id) WHERE a.entidad_id=10 AND a.estado='Registrado' AND ci.id IS NULL AND YEAR(a.fecha)=2026 AND d.cuenta_id=?", [cuenta]); return Number(r[0].n); };
    const porCuenta = await ejecucionPorDimension(1, CA, p, { por: "cuenta" });
    const num = (s: string) => Math.round(Number(s) * 100);
    const fila = (r: typeof porCuenta, cod: string) => r.filas.find(f => f.etiqueta.startsWith(cod))!;
    expect(num(fila(porCuenta, "5101").registrado)).toBe(Math.round(await oraculo(g) * 100));
    expect(num(fila(porCuenta, "5201").registrado)).toBe(Math.round(await oraculo(d) * 100));
    expect(num(fila(porCuenta, "4101").registrado)).toBe(Math.round(-(await oraculo(i)) * 100));   // ingreso = haber − debe
    expect(fila(porCuenta, "4101")).toMatchObject({ presupuestado: "1000.00", registrado: "1200.00", variacion: "200.00", variacionPct: "20.00", desfavorable: false });
    expect(fila(porCuenta, "5101")).toMatchObject({ presupuestado: "500.00", desfavorable: true });   // el excedente solo se informa
    const porCentro = await ejecucionPorDimension(1, CA, p, { por: "centro" }), porMes = await ejecucionPorDimension(1, CA, p, { por: "periodo" });
    expect(porMes.filas.map(f => f.etiqueta)).toEqual(["Noviembre", "Diciembre"]);   // noviembre: solo registrado, sin presupuesto
    const suma = (r: typeof porCuenta, k: "presupuestado" | "registrado") => r.filas.reduce((s, f) => s + num(f[k]), 0);
    for (const k of ["presupuestado", "registrado"] as const) { expect(suma(porCentro, k)).toBe(suma(porCuenta, k)); expect(suma(porMes, k)).toBe(suma(porCuenta, k)); expect(num(porCuenta.totales[k])).toBe(suma(porCuenta, k)); }
    expect(porCentro.filas.map(f => f.etiqueta).sort()).toEqual(["OP-1 Operaciones", "OP-2 Administración", "Sin centro"].sort());
    expect(num(porCentro.filas.find(f => f.etiqueta.startsWith("OP-2"))!.registrado)).toBe(30000);   // depreciación de dic asignada al centro (revisión 2; el reverso neutralizó la 1)
    const soloOp1 = await ejecucionPorDimension(1, CA, p, { por: "cuenta", centroId: oc });
    expect(soloOp1.filas.map(f => f.etiqueta.slice(0, 4))).toEqual(["5101"]);
    expect(soloOp1.filas[0].presupuestado).toBe("400.00");
    expect((await ejecucionPorDimension(1, CA, p, { por: "cuenta", cuentaId: i })).filas.length).toBe(1);
    expect((await ejecucionPorDimension(1, CA, p, { por: "periodo", mesDesde: 1, mesHasta: 10 })).filas.length).toBe(0);
    await rechaza(ejecucionPorDimension(1, CA, p, { por: "otra" }), /CAMPO_INVALIDO/);
    await rechaza(ejecucionPorDimension(1, CA, p, { por: "cuenta", mesDesde: 5, mesHasta: 2 }), /CAMPO_INVALIDO/);
    await rechaza(ejecucionPorDimension(1, CB, p, { por: "cuenta" }), /PRESUPUESTO_NO_ENCONTRADO/);   // otra entidad
    await rechaza(ejecucionPorDimension(1, C92, p, { por: "cuenta" }), /SIN_AUTORIZACION_FISCAL/);
    expect(csvDimension(porCuenta)).toMatch(/^# Comparativo informativo/);
    // informativo: superar el presupuesto no bloquea ninguna operación
    const f = await fondo("Liquidada", "9000.00", 10, "2026-12-22 10:00:00");
    expect((await contabilizarOperacion(1, CA, { tipoEvento: "OP_FONDO_LIQUIDADO", origenId: f })).reutilizado).toBe(false);
    expect((await ejecucionPorDimension(1, CA, p, { por: "cuenta" })).filas.find(x => x.etiqueta.startsWith("5101"))!.desfavorable).toBe(true);
  });

  it("presupuestos: comparativo por entidad fiscal solo con las entidades autorizadas; consistente con el de cada entidad", async () => {
    await guardarClasificacion(1, "t", CB, [{ cuentaId: await cc(B, "5101"), grupo: "GASTO", seccion: "Operación" }]);
    const pB = (await crearPresupuesto(1, 91, CB, { codigo: "PRES-OP", nombre: "Presupuesto B", ejercicio: 2026 })).id;
    await definirLineasPresupuesto(1, CB, pB, [{ cuentaId: await cc(B, "5101"), mes: 12, monto: "70.00" }]);
    const ent = await comparativoPorEntidad(1, 91, { codigo: "pres-op" });
    expect(ent.filas.map(x => x.entidadId)).toEqual([10, 11]);
    expect(ent.entidadesSinAcceso).toBe(0);
    const pA = (await q("SELECT id FROM cont_pres_presupuestos WHERE entidad_id=10 AND codigo='PRES-OP'"))[0].id;
    const a = await ejecucionPorDimension(1, CA, Number(pA), { por: "cuenta" });
    expect(ent.filas[0]).toMatchObject({ presupuestado: a.totales.presupuestado, registrado: a.totales.registrado });
    expect(ent.filas[1]).toMatchObject({ presupuestado: "70.00", registrado: "0.00", variacion: "-70.00", variacionPct: "-100.00" });
    const suma = ent.filas.reduce((s, x) => s + Math.round(Number(x.presupuestado) * 100), 0);
    expect(Math.round(Number(ent.totales.presupuestado) * 100)).toBe(suma);
    const sin = await comparativoPorEntidad(1, 93, { codigo: "PRES-OP" });
    expect(sin.filas).toEqual([]); expect(sin.entidadesSinAcceso).toBe(2);   // no se nombran las entidades sin acceso
    await rechaza(comparativoPorEntidad(1, 91, { codigo: "x y" }), /CAMPO_INVALIDO/);
  });

  // ───────────── Obligación CxP: escritor REAL (MIL-ACEL-11) ─────────────
  const reqX = async () => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimientos (empresa_id, codigo, fecha_requerimiento, entidad_requirente_id, estado, autorizado_en) VALUES (1,?,'2026-12-01',10,'Autorizada','2026-12-02 08:00:00')", [`RX-${Math.random().toString(36).slice(2, 8)}`]))[0].insertId);
  const linX = async (r: number, total: string, num: string, prov = 5) => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimiento_lineas (empresa_id, requerimiento_id, proveedor_id, serie_factura, numero_factura, total) VALUES (1,?,?,'B',?,?)", [r, prov, num, total]))[0].insertId);
  const recibida = async (total: string, num: string, contabilizar = true) => { const r = await reqX(), l = await linX(r, total, num); await state.pool!.query("INSERT INTO mil04_eventos_lab (empresa_id, requerimiento_id, linea_id, tipo, registrado_en) VALUES (1,?,?,'BIEN_ACEPTADO','2026-12-05 09:00:00')", [r, l]); if (contabilizar) await contabilizarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: l }); return l; };
  const facX = async (num: string, total: string, o: { moneda?: string | null; isr?: string; estado?: string; fecha?: string; prov?: number } = {}) => { const id = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cxp_facturas (empresa_id, entidad_id, proveedor_id, serie, numero, serie_norm, numero_norm, fecha_documento, estado_admin, isr_monto, total_documento) VALUES (1,10,?,'B',?,'B',?,?,?,?,?)", [o.prov ?? 5, num, num, o.fecha ?? "2026-12-07", o.estado ?? "REGISTRADA", o.isr ?? "0", total]))[0].insertId); if (o.moneda !== null) await state.pool!.query("INSERT INTO cxp_factura_moneda_lab VALUES (1,10,?,?)", [id, o.moneda ?? "GTQ"]); return id; };

  it("obligación CxP: sin política aprobada se BLOQUEA (diferencias, varias líneas, retención, moneda, anulada, recepción ausente) y no deja efectos", async () => {
    const l1 = await recibida("500.00", "7001"), f1 = await facX("7001", "560.00");
    const antes = await huella();
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: f1 }), /DIFERENCIA_RECEPCION_FACTURA/);   // IVA / descuento / parcial
    await recibida("100.00", "7002", false);
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: await facX("7002", "100.00") }), /RECEPCION_NO_CONTABILIZADA/);
    const rA = await reqX(); await linX(rA, "50.00", "7003"); await linX(rA, "50.00", "7003");
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: await facX("7003", "100.00") }), /MULTIPLES_LINEAS/);
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: await facX("7004", "100.00", { isr: "5.00" }), sinRecepcion: true }), /OPERACION_NO_HABILITADA/);
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: await facX("7005", "100.00", { moneda: "USD" }) }), /MONEDA_NO_SOPORTADA/);
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: await facX("7006", "100.00", { moneda: null }) }), /MONEDA_DESCONOCIDA/);
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: await facX("7007", "100.00", { estado: "ANULADA" }) }), /FACTURA_ANULADA/);
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: await facX("7008", "100.00") }), /SIN_RECEPCION_CONFIRMACION/);
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: await facX("7009", "100.00", { fecha: "2026-11-10" }), sinRecepcion: true }), /PERIODO|cerrado/i);   // período cerrado: rollback
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: 987654 }), /DOCUMENTO_NO_ENCONTRADO/);
    expect(await huella()).toEqual(antes);
    await state.pool!.query("UPDATE cxp_facturas SET total_documento=500.00 WHERE id=?", [f1]);
    const ok = await contabilizarObligacionCxp(1, CA, { facturaId: f1 });
    expect(ok.reutilizado).toBe(false);
    const d = await q("SELECT cu.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas cu ON cu.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY d.id", [ok.asientoId]);
    expect(d.map(x => `${x.codigo}:${x.debe}:${x.haber}`)).toEqual(["2301:500.00:0.00", "2101:0.00:500.00"]);
    expect((await contabilizarObligacionCxp(1, CA, { facturaId: f1 })).eventoId).toBe(ok.eventoId);
    expect((await q("SELECT COUNT(*) n FROM cont_eventos WHERE tipo_evento='CXP_OBLIGACION' AND origen_id=?", [f1]))[0].n).toBe(1);
    void l1;
  });

  it("obligación CxP: ruta directa con confirmación, aislamiento, autorización y 8 reintentos concurrentes → un solo evento", async () => {
    const fd = await facX("7100", "250.00");
    const d = await contabilizarObligacionCxp(1, CA, { facturaId: fd, sinRecepcion: true });
    const as = await q("SELECT cu.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas cu ON cu.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY d.id", [d.asientoId]);
    expect(as.map(x => `${x.codigo}:${x.debe}:${x.haber}`)).toEqual(["5101:250.00:0.00", "2101:0.00:250.00"]);
    await rechaza(contabilizarObligacionCxp(1, CB, { facturaId: fd, sinRecepcion: true }), /DOCUMENTO_NO_ENCONTRADO/);   // otra entidad
    await rechaza(contabilizarObligacionCxp(1, C92, { facturaId: fd }), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(contabilizarObligacionCxp(1, C92, { facturaId: 987654 }), /SIN_AUTORIZACION_FISCAL/);   // no revela si existe
    const nuevo = await facX("7101", "75.00"), antes = await huella();
    const rs = await Promise.allSettled(Array.from({ length: 8 }, () => contabilizarObligacionCxp(1, CA, { facturaId: nuevo, sinRecepcion: true })));
    expect(rs.filter(r => r.status === "rejected").map(r => String((r as PromiseRejectedResult).reason?.codigo))).toEqual([]);
    expect(new Set(rs.map(r => (r as PromiseFulfilledResult<{ eventoId: number }>).value.eventoId)).size).toBe(1);
    expect(await huella()).toMatchObject({ ev: antes.ev + 1, as: antes.as + 1, at: antes.at + 1 });
    // la misma factura no se contabiliza con otra regla (aunque aparezca una recepción después)
    const rr = await reqX(); await linX(rr, "75.00", "7101");
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: nuevo }), /RECEPCION_NO_CONTABILIZADA|OBLIGACION_OTRA_REGLA/);
  });

  it("obligación CxP: reversos consistentes (con pagos aplicados, recepción facturada, orden de reversos y disponibilidad restaurada)", async () => {
    const l = await recibida("300.00", "7200"), f = await facX("7200", "300.00");
    const ob = await contabilizarObligacionCxp(1, CA, { facturaId: f });
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: l, fecha: "2026-12-20", motivo: "intento" }), /RECEPCION_FACTURADA/);
    const pago = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cxp_pagos (empresa_id, entidad_id) VALUES (1,10)"))[0].insertId);
    await state.pool!.query("INSERT INTO cxp_pago_aplicaciones (empresa_id, entidad_id, pago_id, factura_id, monto) VALUES (1,10,?,?,300.00)", [pago, f]);
    const antes = await huella();
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "CXP_OBLIGACION", origenId: f, fecha: "2026-12-20", motivo: "con pago" }), /FACTURA_CON_APLICACIONES/);
    await rechaza(reversarOperacion(1, C94, { tipoEvento: "CXP_OBLIGACION", origenId: f, fecha: "2026-12-20", motivo: "x" }), /FACTURA_CON_APLICACIONES|SIN_AUTORIZACION/);
    expect(await huella()).toEqual(antes);
    await state.pool!.query("UPDATE cxp_pagos SET estado='REVERSADO' WHERE id=?", [pago]);
    const rv = await reversarOperacion(1, CA, { tipoEvento: "CXP_OBLIGACION", origenId: f, fecha: "2026-12-20", motivo: "Corrección de factura" });
    expect(rv.reutilizado).toBe(false);
    const d = await q("SELECT cu.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas cu ON cu.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY d.id", [rv.reversoAsientoId]);
    expect(d.map(x => `${x.codigo}:${x.debe}:${x.haber}`)).toEqual(["2301:0.00:300.00", "2101:300.00:0.00"]);
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: f }), /OPERACION_REVERSADA/);
    const rr = await reversarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: l, fecha: "2026-12-21", motivo: "Recepción anulada" });   // ahora sí: la obligación ya no está vigente
    expect(rr.reutilizado).toBe(false);
    const asientoRec = Number((await q("SELECT e.asiento_id n FROM cont_op_atribuciones a JOIN cont_eventos e ON e.id=a.evento_id WHERE a.tipo_evento='OP_COMPRA_RECEPCION' AND a.origen_id=?", [l]))[0].n);
    const neto = async (cuenta: string) => Number((await q("SELECT COALESCE(SUM(debe-haber),0) n FROM cont_asiento_detalle WHERE cuenta_id=? AND asiento_id IN (?,?,?,?)", [await cc(A, cuenta), asientoRec, rr.reversoAsientoId, ob.asientoId, rv.reversoAsientoId]))[0].n);
    expect([await neto("5101"), await neto("2301"), await neto("2101")]).toEqual([0, 0, 0]);   // toda la cadena (recepción, obligación y reversos) queda en cero
  });
});
