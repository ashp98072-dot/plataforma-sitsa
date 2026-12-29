// NOVALVION B08 P2 — ARNÉS DE CONCURRENCIA DE ESCRITORES (servicios REALES, sin HTTP ni navegador) sobre el esquema consolidado desechable.
// FEL SIMULADO (MockFelProvider), CxC, CxP, Tesorería y Contabilidad con claves foráneas ACTIVAS y datos SINTÉTICOS coherentes.
// Mide por operación: p50/p95/p99, errores por código y operaciones por segundo; y verifica invariantes: sin duplicados, sin sobreaplicación, asientos cuadrados,
// subauxiliares = Mayor y sin efectos en otra empresa. NO es prueba de HTTP ni de navegador (esas son las de Playwright y las rutas).
// CONC_ESCALA (por defecto 12) = documentos por escenario; CONC_SALIDA=<ruta.json> escribe las mediciones. CONS_E2E=SI CONS_DB_PORT=<puerto>.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { A, CA, CB, CO, habilitado, montarBase, nuevoNombreBase, type Base } from "./base-consolidada";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/contabilidad/reportes/estados-lab", async importOriginal => { const o = await importOriginal<typeof import("@/lib/contabilidad/reportes/estados-lab")>(); return { ...o, exigirLab: process.env.CONS_GUARDA_REAL === "SI" ? o.exigirLab : async () => {} }; });
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  const cual = () => conexionFiscalActual() ?? state.pool!;
  return { getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await cual().query(s, p))[0], execute: async (s: string, p: never[] = []) => (await cual().execute(s, p as never))[0] };
});
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: async () => {} }));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: async () => {} }));

import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";
import { registrarFactura } from "@/lib/contabilidad/cxp/facturas";
import { registrarMonedaFacturaCxpLab } from "@/lib/contabilidad/cxp/anticipos-lab";
import { contabilizarObligacionCxp } from "@/lib/contabilidad/cxp/obligacion";
import { pagarFacturasConDesembolsoCxp } from "@/lib/contabilidad/cxp/pago-tesoreria";
import { crearCuentaBancaria } from "@/lib/tesoreria/cuentas";
import { crearChequera } from "@/lib/tesoreria/chequeras";
import { anularDesembolso, autorizarDesembolso, crearDesembolso, emitirTransferencia, solicitarDesembolso, type Desembolso } from "@/lib/tesoreria/desembolsos";
import { conciliarManual, importarExtracto, listarLineas } from "@/lib/tesoreria/conciliacion";
import { generarReporteCxp } from "@/lib/contabilidad/cxp/reportes-cxp";
import { guardarPolitica } from "@/lib/tesoreria/politica";
import { TIPO_EMITIDO, TIPO_LIQUIDADO } from "@/lib/tesoreria/contabilizacion";
import { definirReglaTx } from "@/lib/contabilidad/motor";
import { configurarRol, habilitarOperacion, sembrarReglasSinteticas } from "@/lib/contabilidad/operaciones/operaciones";
import { crearFactura, emitirFactura } from "@/lib/facturacion/facturas";
import { registrarCobro } from "@/lib/facturacion/cobros";
import { crearServicioFel } from "@/lib/fel/servicio";
import { MockFelProvider } from "@/lib/fel/providers/mock";
import { ORIGENES_INGRESO } from "@/lib/tesoreria/ingresos-origenes";
import { fixtures } from "../../../../scripts/ci/rep-sem/lib/entorno.mjs";

const d = habilitado ? describe : describe.skip;
const N = Math.max(4, Number(process.env.CONC_ESCALA ?? 12));
const U = { id: 91 }, U2 = { id: 92 }, actor = { id: 91, username: "u91" };
const actorCobro = { empresaId: 1, usuarioId: 91, usuario: "u91" };
type Med = { escenario: string; operacion: string; n: number; ok: number; errores: Record<string, number>; p50: number; p95: number; p99: number; opsPorSegundo: number };
const mediciones: Med[] = [];
const pct = (v: number[], p: number) => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 10) / 10; };
const cod = (e: unknown) => String((e as { codigo?: string; code?: string }).codigo ?? (e as { code?: string }).code ?? (e as Error).message ?? "ERROR").slice(0, 60);

d("concurrencia real de escritores (FEL simulado + CxC + CxP + Tesorería + Contabilidad)", () => {
  let b: Base, banco = 0, nClave = 0, nFac = 0, cliente = 0, clienteTms = 0;
  const K: Record<string, number> = {};
  const q = (s: string, p: unknown[] = []) => b.q(s, p);
  const clave = (p: string) => `${p}-${String(++nClave).padStart(6, "0")}-${randomUUID().slice(0, 8)}`;
  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
  const saldo = async (codigo: string) => Math.round(Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d WHERE d.empresa_id=1 AND d.entidad_id=10 AND d.cuenta_id=?", [await cc(A, codigo)]))[0].s) * 100) / 100;
  const mock = new MockFelProvider({ certificar: "CERTIFICA" });
  const fel = () => crearServicioFel({ proveedores: n => (n === mock.nombre ? mock : null) });

  /** Ejecuta `tareas` TODAS A LA VEZ, mide la latencia de cada una y registra p50/p95/p99, errores y ops/s del escenario. */
  async function correr<T>(escenario: string, operacion: string, tareas: (() => Promise<T>)[]): Promise<PromiseSettledResult<T>[]> {
    const lat: number[] = [], t0 = performance.now();
    const rs = await Promise.allSettled(tareas.map(async f => { const t = performance.now(); try { return await f(); } finally { lat.push(performance.now() - t); } }));
    const seg = (performance.now() - t0) / 1000, errores: Record<string, number> = {};
    for (const r of rs) if (r.status === "rejected") errores[cod(r.reason)] = (errores[cod(r.reason)] ?? 0) + 1;
    const ok = rs.filter(r => r.status === "fulfilled").length;
    mediciones.push({ escenario, operacion, n: tareas.length, ok, errores, p50: pct(lat, 50), p95: pct(lat, 95), p99: pct(lat, 99), opsPorSegundo: Math.round((tareas.length / Math.max(seg, 0.001)) * 10) / 10 });
    return rs;
  }
  /** Borrador REAL + certificación simulada REAL, sin emitir. */
  const certificada = async (fecha: string, precio = 1000) => {
    const fx = fixtures(b.pool, "real"); const plan = await fx.plan(1, clienteTms);
    await b.pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=10, tarifa_comercial=?, tarifa_moneda_historico='GTQ', ruta_codigo_historico='RUTA-LAB' WHERE id=?", [precio, plan]);
    const c = await crearFactura(actorCobro, { clienteId: cliente, entidadId: 10, condicionPago: "CREDITO", fechaEmision: fecha, planes: [{ planId: plan, precioIncluyeIva: false }],
      lineas: [{ planIds: [plan], cantidad: 1, descripcion: "Servicio sintético", precioUnitario: precio, clasificacion: "SERVICIO", precioIncluyeIva: false }] });
    if (!c.ok) throw new Error("sin factura: " + JSON.stringify(c));
    await fel().solicitarCertificacion(actorCobro, { facturaId: c.facturaId, claveSolicitud: `clave-${c.facturaId}-${Math.random().toString(16).slice(2)}`.padEnd(24, "0") });
    return c.facturaId;
  };
  const emitidoEmitir = (id: number) => emitirFactura(actorCobro, id, { numeroFactura: `F-CONC-${id}` });
  /** Desembolso a proveedor ya EMITIDO (secuencial: la preparación no es el objeto de la medición). */
  const desembolsoEmitido = async (monto: string): Promise<Desembolso> => {
    let x: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto, fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Pago concurrente", claveIdempotencia: clave("des") });
    x = await solicitarDesembolso(A, U, x.id, { version: x.version }); x = await autorizarDesembolso(A, U2, x.id, { version: x.version });
    return emitirTransferencia(A, U, x.id, { version: x.version, referenciaPago: `TRF-${++nFac}-${randomUUID().slice(0, 6)}` });
  };
  const facturaCxp = async (num: string, base: string, iva: string) => {
    const f = await registrarFactura(1, 10, actor, { proveedorId: 5, serie: "K", numero: num, fechaDocumento: "2026-12-07", fechaVencimiento: "2026-12-30", baseNeto: base, ivaMonto: iva });
    await registrarMonedaFacturaCxpLab(1, 10, actor, f.factura.id, "GTQ"); await contabilizarObligacionCxp(1, CA, { facturaId: f.factura.id, sinRecepcion: true });
    return f.factura.id;
  };

  beforeAll(async () => {
    process.env.MIL_CXC_NOTAS_EXIGIR_ASIENTO = "no"; process.env.MIL_CXC_EXIGIR_CONTABILIZADA_LAB = "si";
    const db = nuevoNombreBase();
    process.env.MIL04_LAB = "aislado-3407"; process.env.MIL04_DB = db; process.env.MIL06_ESTADOS_LAB = "si"; process.env.MIL07_CXP_ANTICIPOS_LAB = "si";
    b = await montarBase(db); state.pool = b.pool;
    const cta = async (codigo: string, nombre: string, tipo: string) => Number((await b.pool.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (1,10,?,?,?)", [codigo, nombre, tipo]))[0].insertId);
    // lado proveedor (mismos roles y reglas SINTÉTICAS que el recorrido consolidado)
    await guardarClasificacion(1, "t", CA, [{ cuentaId: await cc(A, "5101"), grupo: "GASTO", seccion: "Operación" }, { cuentaId: await cc(A, "2101"), grupo: "PASIVO", seccion: "Operación" }, { cuentaId: await cc(A, "2301"), grupo: "PASIVO", seccion: "Operación" }]);
    await configurarRol(1, CA, "GASTOS_OPERATIVOS", await cc(A, "5101")); await configurarRol(1, CA, "PROVEEDORES", await cc(A, "2101")); await configurarRol(1, CA, "RECEPCIONES_POR_FACTURAR", await cc(A, "2301")); await configurarRol(1, CA, "BANCOS", await cc(A, "1101"));
    await b.pool.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'TRANSITO_BANCARIO')", [await cc(A, "1105")]);
    await sembrarReglasSinteticas(1, CA); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION", "OP_COMPRA_RECEPCION"]) await habilitarOperacion(1, CA, t, true);
    { const c = await b.pool.getConnection(); try { await c.beginTransaction();
      await definirReglaTx(c, 1, CA, { tipo: TIPO_EMITIDO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] });
      await definirReglaTx(c, 1, CA, { tipo: TIPO_LIQUIDADO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "TRANSITO_BANCARIO", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] });
      await definirReglaTx(c, 1, CA, { tipo: ORIGENES_INGRESO.CXC_COBRO.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: ORIGENES_INGRESO.CXC_COBRO.regla as never });
      await c.commit(); } finally { c.release(); } }
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    await crearChequera(A, U, { cuentaBancariaId: banco, numeroInicial: 9001, numeroFinal: 9040 });
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
    // lado cliente
    const fx = fixtures(b.pool, "real");
    clienteTms = await fx.clienteTms(1); cliente = await fx.clienteComercial(1, clienteTms);
    await b.pool.query("UPDATE clientes SET nit='NIT-PRUEBA-CLI', razon_social='Cliente Prueba, S.A.', direccion='Zona 1' WHERE id=?", [cliente]);
    await b.pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (1,?,10,1)", [clienteTms]);
    await b.pool.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (1,'HABILITADO',1,91)");
    K.cxc = await cta("1201", "Clientes", "Activo"); K.ventas = await cta("4101", "Ventas de servicios", "Ingreso"); K.ventasB = await cta("4102", "Ventas de bienes", "Ingreso"); K.iva = await cta("2201", "IVA por pagar", "Pasivo");
    for (const [rol, id] of [["CLIENTES", K.cxc], ["VENTAS_SERVICIOS", K.ventas], ["VENTAS_BIENES", K.ventasB], ["IVA_POR_PAGAR", K.iva]] as const) await b.pool.query("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (1,10,?,?)", [rol, id]);
    await guardarClasificacion(1, "t", CA, [{ cuentaId: K.cxc, grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: await cc(A, "1101"), grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true },
      { cuentaId: K.ventas, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.ventasB, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.iva, grupo: "PASIVO", seccion: "Corriente", flujoCategoria: "OPERACION" }]);
    const [e] = await b.pool.execute<ResultSetHeader>("INSERT INTO fel_emisores (empresa_id, entidad_id, modo) VALUES (1, 10, 'TEST')");
    await b.pool.execute("INSERT INTO fel_emisor_ambientes (empresa_id, emisor_id, ambiente, proveedor, nit_emisor, nombre_fiscal) VALUES (1, ?, 'TEST', 'MOCK', 'NIT-PRUEBA-EMISOR', 'Emisor de prueba')", [e.insertId]);
    for (const m of ["cxc_cobros", "cxc_anular_cobro"]) await b.pool.query("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) VALUES (91,NULL,?,1,1,1,0)", [m]);
  }, 300000);
  afterAll(async () => {
    if (process.env.CONC_SALIDA) { mkdirSync(path.dirname(process.env.CONC_SALIDA), { recursive: true }); writeFileSync(process.env.CONC_SALIDA, JSON.stringify({ escala: N, nivel: "servicios (sin HTTP ni navegador)", mediciones }, null, 2)); }
    await b?.cerrar();
  });

  const cuadra = async () => { const r = (await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle WHERE empresa_id=1"))[0]; expect(Number(r.d)).toBeCloseTo(Number(r.h), 2); };
  const asientosDescuadrados = async () => Number((await q("SELECT COUNT(*) n FROM (SELECT asiento_id FROM cont_asiento_detalle GROUP BY asiento_id HAVING ROUND(SUM(debe)-SUM(haber),2)<>0) x"))[0].n);

  it("E1 emisión concurrente de facturas: cada una se emite UNA vez aunque se reintente a la vez; un asiento por factura; números únicos", async () => {
    const ids: number[] = []; for (let i = 0; i < N; i++) ids.push(await certificada("2026-12-10"));
    const rs = await correr("E1", "emitirFactura (2 intentos simultáneos por factura)", ids.flatMap(id => [() => emitidoEmitir(id), () => emitidoEmitir(id)]));
    expect(rs.filter(r => r.status === "rejected" && /deadlock/i.test(String((r as PromiseRejectedResult).reason))).length).toBe(0);
    expect(await conteo("fact_facturas", `id IN (${ids.join(",")}) AND estado_admin='Emitida'`)).toBe(N);
    expect(await conteo("fact_facturas", `id IN (${ids.join(",")}) AND numero_factura IS NOT NULL`)).toBe(N);
    expect(Number((await q(`SELECT COUNT(DISTINCT numero_factura) n FROM fact_facturas WHERE id IN (${ids.join(",")})`))[0].n)).toBe(N);
    expect(await saldo("1201")).toBe(N * 1120);
    expect(await asientosDescuadrados()).toBe(0); await cuadra();
    K.emitidas = ids.length; (K as Record<string, unknown>).ids = ids as never;
  }, 300000);

  it("E2 cobros concurrentes: un cobro por clave aunque se reintente a la vez; sin sobreaplicación; Clientes = emitido − cobrado", async () => {
    const ids = (K as unknown as { ids: number[] }).ids;
    const claves = ids.map(id => `conc-cobro-${id}-${randomUUID().slice(0, 8)}`.padEnd(24, "0"));
    const cobrar = (i: number) => registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-12", referencia: `DEP-CONC-${ids[i]}`, claveIdempotencia: claves[i], cuentaBancariaId: banco, aplicaciones: [{ facturaId: ids[i], monto: "1120.00" }] });
    await correr("E2", "registrarCobro (2 intentos simultáneos por clave)", ids.flatMap((_, i) => [() => cobrar(i), () => cobrar(i)]));
    expect(await conteo("fact_cobros", "estado<>'ANULADO' AND entidad_id=10")).toBe(N);
    expect(Number((await q("SELECT COALESCE(SUM(monto),0) s FROM fact_cobro_aplicaciones"))[0].s)).toBe(N * 1120);
    expect(await saldo("1201")).toBe(0);
    await cuadra();
  }, 300000);

  it("E3 carrera de sobreaplicación: 8 cobros distintos simultáneos sobre UNA factura → exactamente uno se aplica", async () => {
    const id = await certificada("2026-12-11"); expect((await emitidoEmitir(id)).ok).toBe(true);
    const rs = await correr("E3", "registrarCobro (8 claves distintas, una factura)", Array.from({ length: 8 }, (_, i) => () => registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-12", referencia: `SOBRE-${i}`, claveIdempotencia: `conc-sobre-${i}-${randomUUID().slice(0, 8)}`.padEnd(24, "0"), cuentaBancariaId: banco, aplicaciones: [{ facturaId: id, monto: "1120.00" }] })));
    expect(rs.filter(r => r.status === "fulfilled").length).toBe(1);
    expect(Number((await q("SELECT COALESCE(SUM(a.monto),0) s FROM fact_cobro_aplicaciones a JOIN fact_cobros c ON c.id=a.cobro_id WHERE a.factura_id=? AND c.estado<>'ANULADO'", [id]))[0].s)).toBe(1120);
    expect(await saldo("1201")).toBe(0);
  }, 300000);

  it("E4 CxP: obligaciones y pagos concurrentes; reintentos sin duplicar; carrera de 6 desembolsos sobre UNA factura nunca sobrepaga", async () => {
    const fids: number[] = []; for (let i = 0; i < N; i++) fids.push(await facturaCxp(`C${i}`, "892.86", "107.14"));
    expect(await saldo("2101")).toBe(-N * 1000);
    const des: Desembolso[] = []; for (let i = 0; i < N; i++) des.push(await desembolsoEmitido("1000.00"));
    const kp = fids.map(() => clave("pago"));
    const pagar = (i: number) => pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: des[i].id, aplicaciones: [{ facturaId: fids[i], monto: "1000.00" }], claveIdempotencia: kp[i] });
    await correr("E4", "pagarFacturasConDesembolsoCxp (2 intentos simultáneos por clave)", fids.flatMap((_, i) => [() => pagar(i), () => pagar(i)]));
    expect(await conteo("cxp_pagos", "estado<>'REVERSADO'")).toBe(N);
    expect(await saldo("2101")).toBe(0);   // obligación −1000 y pago emitido +1000 por factura
    // carrera: 6 desembolsos de 1000 sobre una factura de 1000
    const fx = await facturaCxp("CARRERA", "892.86", "107.14"); const seis: Desembolso[] = []; for (let i = 0; i < 6; i++) seis.push(await desembolsoEmitido("1000.00"));
    await correr("E4", "pagarFacturasConDesembolsoCxp (6 desembolsos, una factura)", seis.map(x => () => pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: x.id, aplicaciones: [{ facturaId: fx, monto: "1000.00" }], claveIdempotencia: clave("pago") })));
    expect(Number((await q("SELECT COALESCE(SUM(a.monto),0) s FROM cxp_pago_aplicaciones a JOIN cxp_pagos p ON p.id=a.pago_id WHERE a.factura_id=? AND p.estado<>'REVERSADO'", [fx]))[0].s)).toBe(1000);
    await cuadra(); expect(await asientosDescuadrados()).toBe(0);
  }, 300000);

  it("E5 Tesorería: 6 emisiones simultáneas del MISMO desembolso autorizado → una sola emisión y un solo asiento", async () => {
    let x: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "250.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Doble emisión", claveIdempotencia: clave("des") });
    x = await solicitarDesembolso(A, U, x.id, { version: x.version }); x = await autorizarDesembolso(A, U2, x.id, { version: x.version });
    const antes = await conteo("cont_eventos");
    await correr("E5", "emitirTransferencia (6 simultáneas, mismo desembolso)", Array.from({ length: 6 }, (_, i) => () => emitirTransferencia(A, U, x.id, { version: x.version, referenciaPago: `TRF-DUP-${i}` })));
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [x.id]))[0].estado).toBe("EMITIDO");
    expect(await conteo("cont_eventos") - antes).toBe(1);
  }, 300000);

  it("E6 mezcla simultánea (emisión + cobro + obligación CxP + pago) con lecturas; invariantes globales y aislamiento entre empresas", async () => {
    const nuevas: number[] = []; for (let i = 0; i < N; i++) nuevas.push(await certificada("2026-12-13"));
    const fcx: number[] = []; for (let i = 0; i < N; i++) fcx.push(await facturaCxp(`M${i}`, "446.43", "53.57"));   // 500.00
    const dsm: Desembolso[] = []; for (let i = 0; i < N; i++) dsm.push(await desembolsoEmitido("500.00"));
    const t0 = performance.now();
    const tareas: (() => Promise<unknown>)[] = [
      ...nuevas.map(id => () => emitidoEmitir(id).then(async r => { if (r.ok) await registrarCobro(actorCobro, 10, { clienteId: cliente, fechaCobro: "2026-12-14", referencia: `MIX-${id}`, claveIdempotencia: `conc-mix-${id}-${randomUUID().slice(0, 8)}`.padEnd(24, "0"), cuentaBancariaId: banco, aplicaciones: [{ facturaId: id, monto: "1120.00" }] }); return r; })),
      ...fcx.map((f, i) => () => pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: dsm[i].id, aplicaciones: [{ facturaId: f, monto: "500.00" }], claveIdempotencia: clave("pago") })),
      ...Array.from({ length: N }, () => () => q("SELECT COUNT(*) n FROM cont_asiento_detalle WHERE empresa_id=1")),
    ];
    const rs = await correr("E6", "mezcla (emitir→cobrar, pagar CxP, lecturas)", tareas);
    const seg = (performance.now() - t0) / 1000;
    expect(rs.filter(r => r.status === "rejected" && /deadlock/i.test(String((r as PromiseRejectedResult).reason))).length).toBe(0);
    expect(await conteo("fact_facturas", `id IN (${nuevas.join(",")}) AND estado_admin='Emitida'`)).toBe(nuevas.length);
    expect(await conteo("cxp_pagos", `estado<>'REVERSADO'`)).toBe(N + 1 + N);   // E4 (N + la carrera) + esta fase
    expect(await saldo("1201")).toBe(0);                                        // todo lo emitido está cobrado
    await cuadra(); expect(await asientosDescuadrados()).toBe(0);
    expect(await conteo("cont_asientos", "empresa_id=2")).toBe(0);             // ningún efecto en la otra empresa
    expect(await conteo("fact_facturas", "empresa_id=2")).toBe(0);
    expect(await conteo("cxp_pagos", "empresa_id=2")).toBe(0);
    mediciones.push({ escenario: "E6", operacion: "total de la fase mixta", n: tareas.length, ok: rs.filter(r => r.status === "fulfilled").length, errores: {}, p50: 0, p95: 0, p99: 0, opsPorSegundo: Math.round((tareas.length / Math.max(seg, 0.001)) * 10) / 10 });
  }, 300000);
  // ───────── B08 P1: integridad contable de desembolsos a proveedor SIN factura ─────────
  // Cargar a Proveedores NO es una política contable aprobada: es la clasificación SINTÉTICA del evento genérico. Estas pruebas acreditan que el efecto es TRAZABLE individualmente
  // y que la conciliación Mayor–Auxiliar lo explica como partida conciliatoria; no reclasifican nada.
  const pendientes = async () => (await generarReporteCxp(1, CA, "pagos-pendientes", {})).filas.map(f => Number(f[0]));
  const concil = async () => { const r = await generarReporteCxp(1, CA, "conciliacion", {}); const v = (k: string) => Number(r.filas.find(f => f[0].startsWith(k))![1]); return { mayor: v("Mayor"), sub: v("Subledger"), sinExplicar: v("Diferencia SIN explicar") }; };
  const pagarUno = (des: Desembolso, aps: { facturaId: number; monto: string }[], k = clave("pago")) => pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: des.id, aplicaciones: aps, claveIdempotencia: k });

  it("P1-a desembolso sin factura: aparece INDIVIDUALMENTE en «pagos pendientes de aplicación» y la conciliación Mayor–Auxiliar lo explica (sin diferencia sin explicar)", async () => {
    const antes = await concil(); expect(antes.sinExplicar).toBe(0);
    const d1 = await desembolsoEmitido("300.00"), d2 = await desembolsoEmitido("125.50");
    const pend = await pendientes(); expect(pend).toEqual(expect.arrayContaining([d1.id, d2.id]));
    expect(pend.filter(i => i === d1.id)).toHaveLength(1);                         // una sola fila por desembolso
    const c = await concil();
    expect(Math.round((antes.mayor - c.mayor) * 100) / 100).toBe(425.5);           // …exactamente por los dos desembolsos (Dr Proveedores)
    expect(c.sub).toBe(antes.sub);                                                  // el auxiliar no se mueve
    expect(c.sinExplicar).toBe(0);                                                  // partida conciliatoria explícita
    expect(await conteo("tes_desembolsos", `id IN (${d1.id},${d2.id}) AND cxp_pago_id IS NULL`)).toBe(2);   // ninguno quedó vinculado a un pago por omisión
  }, 120000);

  it("P1-b aplicación POSTERIOR y MÚLTIPLE: la suma aplicada debe igualar el desembolso (remanente sin política); al aplicar sale de pendientes y la conciliación sigue en cero", async () => {
    const f1 = await facturaCxp("POST1", "535.71", "64.29"), f2 = await facturaCxp("POST2", "357.14", "42.86");   // 600.00 y 400.00
    const d = await desembolsoEmitido("1000.00"); expect(await pendientes()).toContain(d.id);
    await expect(pagarUno(d, [{ facturaId: f1, monto: "600.00" }])).rejects.toBeTruthy();                       // parcial a una sola factura: el remanente 400 no tiene política → se rechaza
    expect(await pendientes()).toContain(d.id);
    await pagarUno(d, [{ facturaId: f1, monto: "600.00" }, { facturaId: f2, monto: "400.00" }]);
    expect(await pendientes()).not.toContain(d.id);
    expect((await concil()).sinExplicar).toBe(0);
  }, 120000);

  it("P1-c duplicados: el mismo desembolso no se aplica dos veces (otra clave → DESEMBOLSO_YA_VINCULADO; misma clave → idempotente)", async () => {
    const f = await facturaCxp("DUP1", "446.43", "53.57"), g = await facturaCxp("DUP2", "446.43", "53.57");
    const d = await desembolsoEmitido("500.00"); const k = clave("pago");
    await pagarUno(d, [{ facturaId: f, monto: "500.00" }], k);
    const n = await conteo("cxp_pagos", "estado<>'REVERSADO'");
    await expect(pagarUno(d, [{ facturaId: g, monto: "500.00" }])).rejects.toMatchObject({ codigo: "DESEMBOLSO_YA_VINCULADO" });
    await pagarUno(d, [{ facturaId: f, monto: "500.00" }], k).catch(() => null);
    expect(await conteo("cxp_pagos", "estado<>'REVERSADO'")).toBe(n);
    expect((await concil()).sinExplicar).toBe(0);
  }, 120000);

  it("P1-d conciliación bancaria de un desembolso sin factura: pasa a LIQUIDADO, sigue visible como pendiente de aplicar y la conciliación contable no se rompe", async () => {
    const antes = await concil(); const d = await desembolsoEmitido("77.00");
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: "-77.00", csv: `fecha,descripcion,referencia,monto\n2026-12-12,Pago sin factura,${d.referenciaPago ?? "TRF-X"},-77.00` });
    const ls = await listarLineas(A, ex.id); await conciliarManual(A, U, { lineaId: ls[0].id, desembolsoId: d.id });
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d.id]))[0].estado).toBe("LIQUIDADO");
    expect(await pendientes()).toContain(d.id);
    const c = await concil(); expect(c.sinExplicar).toBe(0); expect(Math.round((antes.mayor - c.mayor) * 100) / 100).toBe(77);
  }, 120000);

  it("P1-e reversión: anular un desembolso aplicado reversa el pago y su asiento; anular uno sin factura lo retira de pendientes y restaura el Mayor", async () => {
    const f = await facturaCxp("REV1", "446.43", "53.57"); const dA = await desembolsoEmitido("500.00"); await pagarUno(dA, [{ facturaId: f, monto: "500.00" }]);
    const dS = await desembolsoEmitido("90.00"); const m0 = (await concil()).mayor;
    const ver = async (id: number) => Number((await q("SELECT version FROM tes_desembolsos WHERE id=?", [id]))[0].version);
    await anularDesembolso(A, U, dS.id, { version: await ver(dS.id), motivo: "error de captura" });
    expect(await pendientes()).not.toContain(dS.id);
    expect(Math.round(((await concil()).mayor - m0) * 100) / 100).toBe(90);        // Proveedores recupera el pasivo
    await anularDesembolso(A, U, dA.id, { version: await ver(dA.id), motivo: "pago devuelto" });
    expect((await q("SELECT p.estado FROM cxp_pagos p JOIN cxp_pago_aplicaciones a ON a.pago_id=p.id WHERE a.factura_id=?", [f]))[0].estado).toBe("REVERSADO");
    expect((await concil()).sinExplicar).toBe(0); await cuadra(); expect(await asientosDescuadrados()).toBe(0);
  }, 120000);
  it("E7 lecturas con SESIONES independientes y permisos reales: u91 (entidad 10 y 11), u98 (otra empresa) y un usuario SIN B1 leen a la vez; el último se rechaza y nadie ve datos ajenos", async () => {
    const sinPermiso = { entidadId: 10, usuarioId: 93, admin: false };   // sin asignación fiscal B1 en el fixture (u94 sí la tiene)
    const tareas: (() => Promise<unknown>)[] = [];
    for (let i = 0; i < N; i++) tareas.push(() => generarReporteCxp(1, CA, "cartera", {}), () => generarReporteCxp(1, CB, "cartera", {}), () => generarReporteCxp(2, CO, "cartera", {}), () => generarReporteCxp(1, sinPermiso, "cartera", {}));
    const rs = await correr("E7", "lecturas de cartera CxP (4 sesiones: A, B, otra empresa, sin permiso)", tareas);
    const por = (k: number) => rs.filter((_, i) => i % 4 === k);
    expect(por(0).every(r => r.status === "fulfilled")).toBe(true);
    expect(por(1).every(r => r.status === "fulfilled" && (r as PromiseFulfilledResult<{ filas: unknown[] }>).value.filas.length === 0)).toBe(true);   // la entidad 11 no tiene facturas
    expect(por(2).every(r => r.status === "fulfilled" && (r as PromiseFulfilledResult<{ filas: unknown[] }>).value.filas.length === 0)).toBe(true);
    expect(por(3).every(r => r.status === "rejected")).toBe(true);
    const a0 = JSON.stringify((por(0)[0] as PromiseFulfilledResult<unknown>).value);
    for (const r of por(0)) expect(JSON.stringify((r as PromiseFulfilledResult<unknown>).value)).toBe(a0);
  }, 120000);
});
