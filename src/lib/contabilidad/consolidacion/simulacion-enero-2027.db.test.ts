// NOVALVION B06 P2 — SIMULACIÓN INTEGRAL de enero de 2027 (volumen operativo de un mes) y PRUEBAS DE RENDIMIENTO documentadas del seguimiento operativo
// (Seguimiento por cliente, excepciones paginadas, Centro de control, bandeja de viajes sin clasificación fiscal). Datos SINTÉTICOS en una base consolidada desechable.
// Se ejecuta con CONS_E2E=SI CONS_DB_PORT=<puerto>; escala del bloque de rendimiento: SIM_ESCALA (por defecto 30000 viajes). Escribe artifacts/rendimiento-enero-2027.json si SIM_SALIDA está definido.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { habilitado, montarBase, nuevoNombreBase, type Base } from "./base-consolidada";
import { centroControl } from "@/lib/reportes-semanales/centro-control";
import { seguimientoClientes, serviciosSeguimiento, viajesSinClasificacionFiscal, type ActorSeg } from "@/lib/reportes-semanales/seguimiento";

const d = habilitado ? describe : describe.skip;
const ESCALA = Math.max(1000, Number(process.env.SIM_ESCALA ?? 30000));
const PERIODO = { desde: "2027-01-01", hasta: "2027-01-31", corte: "2027-01-31" };
const mediciones: { operacion: string; filas: number; ms: number; presupuestoMs: number }[] = [];

d("simulación integral de enero 2027 y rendimiento (MariaDB real)", () => {
  let b: Base;
  const actor: ActorSeg = { usuarioId: 91, empresaId: 1, entidadIds: [10], entidadMontosIds: [10] };
  const actorOtra: ActorSeg = { usuarioId: 98, empresaId: 2, entidadIds: [20], entidadMontosIds: [] };
  const clientes: number[] = [];
  const esperado = { clasificados: 0, cerrados: 0, cancelados: 0, pendientes: 0, sinClasificar: 0, otraEmpresa: 0 };

  async function sembrar(n: number, prefijo: string, empresa: number, conEntidad: boolean) {
    for (let desde = 0; desde < n; desde += 1000) {
      const filas: unknown[][] = [];
      for (let i = desde; i < Math.min(n, desde + 1000); i++) {
        const dia = 1 + (i % 31), cli = clientes[i % clientes.length];
        const estado = i % 10 === 0 ? "Cancelado" : i % 3 === 0 ? "Cerrado" : "Programado";
        const clasificado = conEntidad && i % 7 !== 0;
        filas.push([empresa, `${prefijo}-${i}`, `2027-01-${String(dia).padStart(2, "0")}`, cli, estado, clasificado ? 10 : null]);
        if (empresa === 1) {
          if (clasificado) { esperado.clasificados++; if (estado === "Cancelado") esperado.cancelados++; else if (estado === "Cerrado") esperado.cerrados++; else esperado.pendientes++; }
          else if (estado !== "Cancelado") esperado.sinClasificar++;
        }
      }
      await b.pool.query("INSERT INTO tms_planes_viaje (empresa_id, codigo, fecha_plan, cliente_id, estado, entidad_fiscal_id) VALUES ?", [filas]);
    }
  }
  const medir = async <T>(operacion: string, filas: number, presupuestoMs: number, fn: () => Promise<T>): Promise<T> => {
    const t0 = performance.now(); const r = await fn(); const ms = Math.round(performance.now() - t0);
    mediciones.push({ operacion, filas, ms, presupuestoMs }); expect(ms, `${operacion}: ${ms} ms > presupuesto ${presupuestoMs} ms`).toBeLessThan(presupuestoMs); return r;
  };

  beforeAll(async () => {
    b = await montarBase(nuevoNombreBase());
    for (let i = 1; i <= 8; i++) {
      const id = Number((await b.pool.query("INSERT INTO tms_clientes (empresa_id, nombre) VALUES (1, ?)", [`Cliente simulación ${i}`]) as unknown as [{ insertId: number }])[0].insertId);
      clientes.push(id); await b.pool.query("INSERT INTO tms_cliente_entidad_fiscal (empresa_id, cliente_id, entidad_id, vigente) VALUES (1, ?, 10, 1)", [id]);
    }
  }, 240000);
  afterAll(async () => {
    if (process.env.SIM_SALIDA) { mkdirSync(path.dirname(process.env.SIM_SALIDA), { recursive: true }); writeFileSync(process.env.SIM_SALIDA, JSON.stringify({ escala: ESCALA, periodo: PERIODO, mediciones }, null, 2)); }
    await b?.cerrar();
  });

  it("MES REAL: 930 viajes de enero 2027 (30 por día) — los totales de las cuatro vistas cuadran entre sí y con la base", async () => {
    await sembrar(930, "SIM", 1, true);
    // viajes de OTRA empresa en el mismo período: nunca deben verse
    const [cli2] = (await b.pool.query("INSERT INTO tms_clientes (empresa_id, nombre) VALUES (2, 'Cliente empresa 2')")) as unknown as [{ insertId: number }];
    await b.pool.query("INSERT INTO tms_planes_viaje (empresa_id, codigo, fecha_plan, cliente_id, estado, entidad_fiscal_id) VALUES (2, 'SIM2-1', '2027-01-05', ?, 'Cerrado', 20), (2, 'SIM2-2', '2027-01-06', ?, 'Programado', NULL)", [cli2.insertId, cli2.insertId]);
    const cl = await seguimientoClientes(b.pool, actor, { ...PERIODO, pageSize: 100 }); expect(cl.ok).toBe(true);
    if (!cl.ok) return;
    expect(cl.totales.viajes.planificados).toBe(esperado.clasificados);
    expect(cl.totales.viajes.cancelados).toBe(esperado.cancelados);
    expect(cl.totales.viajes.ejecutados).toBe(esperado.cerrados);
    expect(cl.totales.viajes.pendientesEjecucion).toBe(esperado.pendientes);
    expect(cl.totales.viajes.sinEntidadFiscal).toBe(esperado.sinClasificar);
    expect(cl.filas.length).toBe(clientes.length);
    const sin = await viajesSinClasificacionFiscal(b.pool, actor, { ...PERIODO, pageSize: 100 }); expect(sin.ok && sin.total).toBe(esperado.sinClasificar);
    const exc = await serviciosSeguimiento(b.pool, actor, { ...PERIODO, pageSize: 100 }, { soloExcepciones: true }); expect(exc.ok).toBe(true);
    if (exc.ok) expect(exc.total).toBe(esperado.cerrados + esperado.sinClasificar);   // sin reportes: «ejecutado sin reportar» + «pendiente de clasificación fiscal»
    const cc = await centroControl(b.pool, actor, { ...PERIODO }); expect(cc.ok).toBe(true);
    if (cc.ok) expect(cc.indicadores.find((i) => i.clave === "VIAJES_SIN_CLASIFICACION_FISCAL")?.cantidad).toBe(esperado.sinClasificar);
    // aislamiento: la otra empresa solo ve lo suyo (nada de lo de la empresa 1) y la empresa 1 no ve los viajes de la 2
    const o = await seguimientoClientes(b.pool, actorOtra, { ...PERIODO }); expect(o.ok).toBe(true);
    if (o.ok) expect(o.filas.every((f) => !clientes.includes(f.clienteId))).toBe(true);
    const sinO = await viajesSinClasificacionFiscal(b.pool, actorOtra, { ...PERIODO }); expect(sinO.ok && sinO.servicios.every((s) => !s.codigo.startsWith("SIM-"))).toBe(true);
    expect(cl.filas.every((f) => clientes.includes(f.clienteId))).toBe(true);
  }, 240000);

  it("paginación completa de las excepciones: sin duplicados, sin faltantes, orden estable", async () => {
    const total = esperado.cerrados + esperado.sinClasificar; const ids = new Set<number>(); let pagina = 1, vistos = 0;
    for (;;) {
      const r = await serviciosSeguimiento(b.pool, actor, { ...PERIODO, page: pagina, pageSize: 100 }, { soloExcepciones: true }); expect(r.ok).toBe(true);
      if (!r.ok || r.servicios.length === 0) break;
      for (const s of r.servicios) { expect(ids.has(s.planId), `duplicado ${s.codigo}`).toBe(false); ids.add(s.planId); vistos++; }
      if (pagina >= r.totalPaginas) break; pagina++;
    }
    expect(vistos).toBe(total); expect(ids.size).toBe(total);
  }, 120000);

  it(`RENDIMIENTO a escala (${ESCALA} viajes del mes): tiempos de las vistas dentro de presupuesto`, async () => {
    await sembrar(ESCALA, "ESC", 1, true);
    const filas = ESCALA + 930;
    await medir("seguimientoClientes (todas las filas)", filas, 20000, () => seguimientoClientes(b.pool, actor, { ...PERIODO, pageSize: 100 }));
    await medir("serviciosSeguimiento página 1 (excepciones)", filas, 10000, () => serviciosSeguimiento(b.pool, actor, { ...PERIODO, pageSize: 100 }, { soloExcepciones: true }));
    await medir("serviciosSeguimiento página intermedia (excepciones)", filas, 10000, () => serviciosSeguimiento(b.pool, actor, { ...PERIODO, page: 50, pageSize: 100 }, { soloExcepciones: true }));
    await medir("viajesSinClasificacionFiscal página 1", filas, 10000, () => viajesSinClasificacionFiscal(b.pool, actor, { ...PERIODO, pageSize: 100 }));
    await medir("centroControl", filas, 20000, () => centroControl(b.pool, actor, { ...PERIODO }));
    // los totales siguen cuadrando a escala
    const cl = await seguimientoClientes(b.pool, actor, { ...PERIODO, pageSize: 100 }); expect(cl.ok).toBe(true);
    if (cl.ok) { expect(cl.totales.viajes.planificados).toBe(esperado.clasificados); expect(cl.totales.viajes.sinEntidadFiscal).toBe(esperado.sinClasificar); }
  }, 600000);
});
