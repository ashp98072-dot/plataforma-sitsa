import { join } from "node:path";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consultarViajes, buscarClientesPorNombre, derivarFacturacion, type PoolLectura, type ResultadoConsulta } from "./viajes-consulta";
import { validarFiltrosViajes, type FiltrosViajes } from "./validacion";
import { derivarEstadoFacturacion } from "@/lib/tms/reportes-viajes";

/**
 * REP-SEM-04 (F2) contra MariaDB DESECHABLE y SINTÉTICA (esquema real de main + modelo rep_*). Se omite sin entorno de laboratorio:
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/viajes-consulta.db.test.ts --no-file-parallelism
 *   (o REP_DB_HOST/REP_DB_PORT/REP_DB_USER en CI con el servicio mariadb:11.8.9). La base la crea y elimina lib/entorno.mjs con todas sus guardas.
 */
const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_SOCKET || process.env.REP_DB_PORT);

type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<{ db: string; token: string; modo: string }>;
  eliminarEntorno(e: { db: string; token: string }): Promise<void>;
  instalarModelo(db: string): unknown;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string };
  fixtures(c: unknown, modo: string): Record<string, (...a: never[]) => Promise<number>> & { reporte: (o: object) => Promise<number>; linea: (o: object) => Promise<number> };
};

let ent: Entorno;
let amb: { db: string; token: string; modo: string };
let pool: Pool;
let admin: Pool;
const ids: Record<string, number> = {};
const sql = async (q: string, p: unknown[] = []) => (await admin.query<RowDataPacket[]>(q, p))[0];
const ins = async (q: string, p: unknown[] = []) => Number((await admin.query(q, p) as unknown as [{ insertId: number }])[0].insertId);

const F: FiltrosViajes = { clienteId: 0, fechaDesde: "2026-12-07", fechaHasta: "2026-12-13", estado: null, reporte: "todos", facturacion: "todos", q: "", page: 1, pageSize: 25 };
const consultar = (over: Partial<FiltrosViajes> = {}, empresa = ids.E1, poolUsado: PoolLectura = pool) => consultarViajes(poolUsado, empresa, { ...F, clienteId: ids.A, ...over });
const ok = (r: ResultadoConsulta) => { if (r.estado !== "OK") throw new Error(`esperaba OK, llegó ${r.estado}`); return r; };
const porCodigo = (r: ResultadoConsulta, codigo: string) => { const v = ok(r).viajes.find((x) => x.codigo === codigo); if (!v) throw new Error(`falta ${codigo}`); return v; };

describe.skipIf(!habilitado)("F2 — recuperación de viajes (MariaDB sintética)", () => {
  beforeAll(async () => {
    ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno;
    amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" });
    ent.instalarModelo(amb.db);
    const cfg = ent.configuracion();
    const conf = { socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: amb.db, connectionLimit: 1, queueLimit: 50 };
    pool = mysql.createPool(conf);            // pool de UNA conexión: demuestra que no hay adquisiciones anidadas y que la sesión vuelve limpia
    admin = mysql.createPool({ ...conf, connectionLimit: 3 });

    const fx = ent.fixtures(admin, "real");
    ids.E1 = await fx.empresa(); ids.E2 = await fx.empresa();
    ids.A = await ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [ids.E1, "Alfa Distribuidora"]);
    ids.B = await ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [ids.E1, "Beta Logística"]);
    ids.C = await ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [ids.E2, "Gamma Ajena"]);
    await ins("INSERT INTO clientes(empresa_id,nombre,tms_cliente_id,codigo) VALUES (?,?,?,?)", [ids.E1, "Alfa Distribuidora", ids.A, "ALF-01"]);
    ids.U1 = await ins("INSERT INTO tms_unidades(empresa_id,placa) VALUES (?,?)", [ids.E1, "P-111AAA"]);
    ids.U2 = await ins("INSERT INTO tms_unidades(empresa_id,placa) VALUES (?,?)", [ids.E2, "P-999ZZZ"]);
    ids.PIL = await ins("INSERT INTO tms_personal(empresa_id,nombre,tipo) VALUES (?,?,'Piloto')", [ids.E1, "Pedro Piloto"]);
    ids.AUX1 = await ins("INSERT INTO tms_personal(empresa_id,nombre,tipo) VALUES (?,?,'Auxiliar')", [ids.E1, "Ana Auxiliar"]);
    ids.AUX2 = await ins("INSERT INTO tms_personal(empresa_id,nombre,tipo) VALUES (?,?,'Auxiliar')", [ids.E1, "Beto Auxiliar"]);
    ids.PEX = await ins("INSERT INTO tms_personal(empresa_id,nombre,tipo) VALUES (?,?,'Piloto')", [ids.E1, "Paco Extra"]);

    const plan = async (codigo: string, estado: string, fecha: string, extra: Record<string, unknown> = {}, empresa = ids.E1, cliente = ids.A) => {
      const cols = { empresa_id: empresa, codigo, cliente_id: cliente, estado, fecha_plan: fecha, tarifa_comercial: 1234.5, costo_operativo_referencia: 99, ...extra };
      return ins(`INSERT INTO tms_planes_viaje(${Object.keys(cols).join(",")}) VALUES (${Object.keys(cols).map(() => "?").join(",")})`, Object.values(cols));
    };
    const vehiculo = await ins("INSERT INTO flota_vehiculos(empresa_id,placa) VALUES (?,?)", [ids.E1, "FV-1"]).catch(() => 1);
    const flota = (planId: number, ks: number | null, kl: number | null, estado = "cerrado") =>
      ins("INSERT INTO flota_viajes(empresa_id,vehiculo_id,piloto_nombre,hora_salida,km_salida,km_llegada,estado,plan_id) VALUES (?,?,?,'2026-12-08 06:00:00',?,?,?,?)", [ids.E1, vehiculo, "Pedro Piloto", ks, kl, estado, planId]);

    ids.V1 = await plan("V-KM", "Cerrado", "2026-12-07", { unidad_id: ids.U1, piloto_id: ids.PIL, ruta_codigo_historico: "R-01", lugar_descarga_historico: "Xela", vehiculo_solicitado_nombre: "Camión 10 t", tipo_traslado: "Nacional" });
    await ins("INSERT INTO tms_plan_auxiliares(plan_id,personal_id,orden) VALUES (?,?,1),(?,?,2)", [ids.V1, ids.AUX1, ids.V1, ids.AUX2]);
    await ins("INSERT INTO tms_plan_pilotos_adicionales(empresa_id,plan_id,personal_id) VALUES (?,?,?)", [ids.E1, ids.V1, ids.PEX]);
    await ins("INSERT INTO tms_plan_paradas(plan_id,orden,lugar_nombre,tipo) VALUES (?,2,'Bodega Xela','Descarga'),(?,1,'Planta Guatemala','Carga')", [ids.V1, ids.V1]);
    await flota(ids.V1, 100, 250);
    ids.V2 = await plan("V-CERO", "Cerrado", "2026-12-08", { unidad_id: ids.U1, piloto_id: ids.PIL });
    await flota(ids.V2, 500, 500);
    ids.V3 = await plan("V-SINKM", "Cerrado", "2026-12-08");
    ids.V4 = await plan("V-INCOMP", "Programado", "2026-12-09");
    await flota(ids.V4, 700, null, "abierto");
    ids.V5 = await plan("V-CANCEL", "Cancelado", "2026-12-09");
    ids.V6 = await plan("V-REP", "Cerrado", "2026-12-10");
    ids.V7 = await plan("V-FACT", "Cerrado", "2026-12-10");
    ids.V8 = await plan("V-BORR", "Cerrado", "2026-12-11");
    ids.V9 = await plan("V-EXT", "Cerrado", "2026-12-11", { unidad_externa_placa: "EXT-555", piloto_externo_nombre: "Externo Pérez", auxiliares_externos: "Ayudante Externo" });
    ids.V10 = await plan("V-INCONS", "Cerrado", "2026-12-12");
    await flota(ids.V10, 900, 800);
    ids.V11 = await plan("V-FUERA", "Cerrado", "2026-12-20");
    ids.VB = await plan("V-OTROCLI", "Cerrado", "2026-12-08", {}, ids.E1, ids.B);
    ids.VC = await plan("V-E2", "Cerrado", "2026-12-08", { unidad_externa_placa: "E2-ONLY" }, ids.E2, ids.C);
    // Fila incoherente: plan de E2 que apunta al cliente de E1 (si el esquema lo permite). Nunca debe verse bajo E1.
    ids.VX = await plan("V-CRUZADO", "Cerrado", "2026-12-08", {}, ids.E2, ids.A).catch(() => 0);
    // Plan de E1 que referencia la unidad de E2 (si el esquema lo permite): la placa ajena no debe mostrarse.
    ids.VU = await plan("V-UNIDAJENA", "Cerrado", "2026-12-09", { unidad_id: ids.U2 }).catch(() => 0);

    const usuario = await fx.usuario();
    const entidad = await fx.entidad(ids.E1 as never);
    const cc = await ins("SELECT id FROM clientes WHERE tms_cliente_id=?", [ids.A]).catch(async () => 0) || Number((await sql("SELECT id FROM clientes WHERE tms_cliente_id=?", [ids.A]))[0].id);
    const facE = await fx.factura(ids.E1 as never, entidad as never, cc as never, usuario as never);
    const facB = await fx.factura(ids.E1 as never, entidad as never, cc as never, usuario as never);
    await sql("UPDATE fact_facturas SET estado_admin='Emitida' WHERE id=?", [facE]);
    await ins("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,1234.5),(?,?,1234.5)", [facE, ids.V7, facB, ids.V8]);
    const plantilla = await fx.plantilla(ids.E1 as never, ids.A as never);
    const reporte = await fx.reporte({ empresa: ids.E1, cliente: ids.A, plantilla, usuario });
    ids.REP = reporte;
    await fx.linea({ empresa: ids.E1, reporte, cliente: ids.A, plantilla, plan: ids.V6, usuario });
  }, 180_000);

  afterAll(async () => {
    await pool?.end(); await admin?.end();
    if (amb) await ent.eliminarEntorno(amb);
  }, 60_000);

  it("recupera viajes del cliente en el rango, excluye cancelados, otros clientes, otras empresas y fechas fuera de rango", async () => {
    const r = ok(await consultar());
    const codigos = r.viajes.map((v) => v.codigo);
    expect(codigos).toEqual(expect.arrayContaining(["V-KM", "V-CERO", "V-SINKM", "V-INCOMP", "V-REP", "V-FACT", "V-BORR", "V-EXT", "V-INCONS"]));
    for (const ajeno of ["V-CANCEL", "V-FUERA", "V-OTROCLI", "V-E2", "V-CRUZADO"]) expect(codigos).not.toContain(ajeno);
    expect(r.total).toBe(r.viajes.length);
    expect(r.cliente).toEqual({ id: ids.A, nombre: "Alfa Distribuidora" });
  });

  it("muestra placa, piloto, auxiliares, piloto extra, vehículo solicitado, ruta y paradas ordenadas", async () => {
    const v = porCodigo(await consultar(), "V-KM");
    expect(v).toMatchObject({ estado: "Cerrado", cerrado: true, rutaCodigo: "R-01", destino: "Xela", vehiculoSolicitado: "Camión 10 t", tipoTraslado: "Nacional", pilotoExtra: "Paco Extra" });
    expect(v.placa).toEqual({ valor: "P-111AAA", origen: "PROPIA" });
    expect(v.piloto).toEqual({ nombre: "Pedro Piloto", origen: "PROPIO" });
    expect(v.auxiliares).toEqual(["Ana Auxiliar", "Beto Auxiliar"]);
    expect(v.paradas.map((p) => p.lugar)).toEqual(["Planta Guatemala", "Bodega Xela"]);
  });

  it("datos externos y faltantes: se muestran como son, sin inventar", async () => {
    const r = await consultar();
    const ext = porCodigo(r, "V-EXT");
    expect(ext.placa).toEqual({ valor: "EXT-555", origen: "EXTERNA" });
    expect(ext.piloto).toEqual({ nombre: "Externo Pérez", origen: "EXTERNO" });
    expect(ext.auxiliaresExternos).toBe("Ayudante Externo");
    const vacio = porCodigo(r, "V-SINKM");
    expect(vacio).toMatchObject({ placa: null, piloto: null, vehiculoSolicitado: null, rutaCodigo: null, destino: null, pilotoExtra: null, auxiliares: [], paradas: [] });
  });

  it("kilómetros: 150 registrados, 0 real, sin registro, incompleto e inconsistente son cosas distintas", async () => {
    const r = await consultar();
    expect(porCodigo(r, "V-KM").km).toEqual({ estado: "REGISTRADO", salida: 100, llegada: 250, recorridos: 150 });
    expect(porCodigo(r, "V-CERO").km).toEqual({ estado: "REGISTRADO", salida: 500, llegada: 500, recorridos: 0 });
    expect(porCodigo(r, "V-SINKM").km).toEqual({ estado: "SIN_REGISTRO", salida: null, llegada: null, recorridos: null });
    expect(porCodigo(r, "V-INCOMP").km).toEqual({ estado: "INCOMPLETO", salida: 700, llegada: null, recorridos: null });
    expect(porCodigo(r, "V-INCONS").km).toEqual({ estado: "INCONSISTENTE", salida: 900, llegada: 800, recorridos: null });
  });

  it("viajes no cerrados son visibles para borradores pero NO facturables", async () => {
    const v = porCodigo(await consultar(), "V-INCOMP");
    expect(v).toMatchObject({ cerrado: false, seleccionable: true, facturable: false, facturacion: "No aplica" });
    expect(v.motivosBloqueo.join(" ")).toMatch(/no está cerrado/i);
  });

  it("ya reportado: EN_REPORTE y no seleccionable; el resto, SIN_REPORTE", async () => {
    const r = await consultar();
    const rep = porCodigo(r, "V-REP");
    expect(rep.reporte).toEqual({ estado: "EN_REPORTE", reporteId: ids.REP, estadoReporte: "BORRADOR", numero: null });
    expect(rep).toMatchObject({ seleccionable: false, facturable: false });
    expect(porCodigo(r, "V-KM").reporte.estado).toBe("SIN_REPORTE");
    expect(ok(r).fuentes.reportes).toBe("DISPONIBLE");
  });

  it("facturado y en borrador de factura: estados derivados y no seleccionables", async () => {
    const r = await consultar();
    expect(porCodigo(r, "V-FACT")).toMatchObject({ facturacion: "Facturado", seleccionable: false, facturable: false });
    expect(porCodigo(r, "V-BORR")).toMatchObject({ facturacion: "En borrador de factura", seleccionable: false });
    expect(porCodigo(r, "V-KM")).toMatchObject({ facturacion: "Pendiente de facturación", seleccionable: true, facturable: true });
  });

  it("la derivación de facturación es idéntica a la de reportes-viajes (paridad)", () => {
    for (const est of ["Programado", "Cerrado", "En ruta"]) for (const f of [null, "Borrador", "Emitida"] as const) expect(derivarFacturacion(est, f)).toBe(derivarEstadoFacturacion(est, f));
  });

  it("filtros: estado, reporte, facturación y búsqueda", async () => {
    expect((ok(await consultar({ estado: "Programado" })).viajes.map((v) => v.codigo))).toEqual(["V-INCOMP"]);
    expect((ok(await consultar({ reporte: "en_reporte" })).viajes.map((v) => v.codigo))).toEqual(["V-REP"]);
    expect(ok(await consultar({ reporte: "sin_reporte" })).viajes.map((v) => v.codigo)).not.toContain("V-REP");
    expect(ok(await consultar({ facturacion: "facturado" })).viajes.map((v) => v.codigo)).toEqual(["V-FACT"]);
    expect(ok(await consultar({ facturacion: "borrador" })).viajes.map((v) => v.codigo)).toEqual(["V-BORR"]);
    expect(ok(await consultar({ facturacion: "sin_facturar" })).viajes.map((v) => v.codigo)).not.toEqual(expect.arrayContaining(["V-FACT"]));
    expect(ok(await consultar({ q: "EXT-555" })).viajes.map((v) => v.codigo)).toEqual(["V-EXT"]);
    expect(ok(await consultar({ q: "xela" })).viajes.map((v) => v.codigo)).toEqual(["V-KM"]);
    expect(ok(await consultar({ q: "Pedro" })).viajes.map((v) => v.codigo).sort()).toEqual(["V-CERO", "V-KM"]);
  });

  it("la búsqueda trata % y _ como texto literal (no comodines)", async () => {
    expect(ok(await consultar({ q: "%" })).total).toBe(0);
    expect(ok(await consultar({ q: "V_KM" })).total).toBe(0);
  });

  it("paginación en servidor: páginas completas, sin repetir ni omitir, total estable, página fuera de rango vacía", async () => {
    const todos = ok(await consultar({ pageSize: 100 }));
    const total = todos.total;
    expect(total).toBeGreaterThanOrEqual(9);
    const vistos: string[] = [];
    let p = 1;
    for (;;) {
      const r = ok(await consultar({ pageSize: 4, page: p }));
      expect(r.total).toBe(total);
      expect(r.viajes.length).toBeLessThanOrEqual(4);
      expect(r.totalPaginas).toBe(Math.ceil(total / 4));
      vistos.push(...r.viajes.map((v) => v.codigo));
      if (p >= r.totalPaginas) break;
      p++;
    }
    expect(vistos).toEqual(todos.viajes.map((v) => v.codigo));
    expect(new Set(vistos).size).toBe(vistos.length);
    const fuera = ok(await consultar({ pageSize: 4, page: 50 }));
    expect(fuera.viajes).toEqual([]);
    expect(fuera.total).toBe(total);
  });

  it("aislamiento: cliente de otra empresa o inexistente ⇒ mismo resultado, sin conteos", async () => {
    expect(await consultar({ clienteId: ids.C }, ids.E1)).toEqual({ estado: "CLIENTE_NO_ENCONTRADO" });
    expect(await consultar({ clienteId: 99999999 }, ids.E1)).toEqual({ estado: "CLIENTE_NO_ENCONTRADO" });
    expect(await consultar({ clienteId: ids.A }, ids.E2)).toEqual({ estado: "CLIENTE_NO_ENCONTRADO" });
  });

  it("aislamiento: la empresa 2 solo ve lo suyo y la búsqueda no revela placas de otra empresa", async () => {
    const e2 = ok(await consultar({ clienteId: ids.C }, ids.E2));
    expect(e2.viajes.map((v) => v.codigo)).toEqual(["V-E2"]);
    expect(ok(await consultar({ q: "E2-ONLY" })).total).toBe(0);
    expect(ok(await consultar({ q: "P-999ZZZ" })).total).toBe(0);
  });

  it("una unidad de otra empresa referenciada por un viaje no muestra su placa", async () => {
    if (!ids.VU) return; // el esquema impide la referencia cruzada: aún mejor
    expect(porCodigo(await consultar(), "V-UNIDAJENA").placa).toBeNull();
  });

  it("campos de salida EXPLÍCITOS (ANT-39/ANT-40): sin tarifas, montos, costos ni datos de factura", async () => {
    const r = ok(await consultar());
    const permitidas = ["id", "codigo", "fecha", "estado", "cerrado", "tipoTraslado", "rutaCodigo", "destino", "vehiculoSolicitado", "placa", "piloto", "pilotoExtra", "auxiliares", "auxiliaresExternos", "paradas", "km", "facturacion", "reporte", "seleccionable", "facturable", "motivosBloqueo"].sort();
    for (const v of r.viajes) expect(Object.keys(v).sort()).toEqual(permitidas);
    const texto = JSON.stringify(r);
    expect(texto).not.toMatch(/tarifa|monto|costo|precio|1234|numero_factura|numeroFactura|total_factura|nit/i);
  });

  it("buscarClientesPorNombre: por nombre o código, solo de la empresa, sin NIT/teléfono", async () => {
    expect(await buscarClientesPorNombre(pool, ids.E1, "alfa")).toEqual([{ id: ids.A, nombre: "Alfa Distribuidora", codigo: "ALF-01" }]);
    expect((await buscarClientesPorNombre(pool, ids.E1, "ALF-01")).map((c) => c.id)).toEqual([ids.A]);
    expect(await buscarClientesPorNombre(pool, ids.E1, "Gamma")).toEqual([]);
    expect((await buscarClientesPorNombre(pool, ids.E1, "")).map((c) => c.nombre)).toEqual(["Alfa Distribuidora", "Beta Logística"]);
    expect(await buscarClientesPorNombre(pool, ids.E1, "%")).toEqual([]);
  });

  it("SOLO LECTURA: ninguna escritura, una sola conexión por consulta, sentencias constantes (sin N+1) y la sesión vuelve limpia al pool", async () => {
    const medir = async (over: Partial<FiltrosViajes>) => {
      const enviadas: string[] = [];
      let adquisiciones = 0;
      const espia: PoolLectura = {
        getConnection: async () => {
          adquisiciones++;
          const c = (await pool.getConnection()) as PoolConnection;
          const original = c.query.bind(c) as (...a: unknown[]) => unknown;
          (c as unknown as { query: (...a: unknown[]) => unknown }).query = (...a: unknown[]) => { enviadas.push(String(typeof a[0] === "string" ? a[0] : (a[0] as { sql?: string })?.sql ?? "")); return original(...a); };
          return c;
        },
      } as never;
      const r = ok(await consultar(over, ids.E1, espia));
      return { enviadas, adquisiciones, filas: r.viajes.length };
    };
    const chico = await medir({ pageSize: 1 });
    const grande = await medir({ pageSize: 100 });
    expect(grande.filas).toBeGreaterThan(chico.filas);
    expect(chico.adquisiciones).toBe(1);
    expect(grande.adquisiciones).toBe(1);
    // El número de sentencias NO depende de cuántos viajes se devuelven (sin N+1) y tiene un tope fijo.
    expect(grande.enviadas.length).toBe(chico.enviadas.length);
    expect(grande.enviadas.length).toBeLessThanOrEqual(20);
    const consultasDatos = grande.enviadas.filter((q) => /^\s*SELECT/i.test(q)).length;
    expect(consultasDatos).toBeLessThanOrEqual(11);   // tope fijo: 9 + 2 del sondeo exacto del esquema de borradores (columnas e índices); no crece con los viajes
    expect(grande.enviadas.filter((q) => /^\s*(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE|TRUNCATE|GRANT)\b/i.test(q))).toEqual([]);
    // Pool de UNA conexión: si la sesión hubiera quedado en READ ONLY o con límites, se vería aquí.
    const [filas] = await pool.query<RowDataPacket[]>("SELECT @@SESSION.tx_read_only AS ro");
    expect(Number(filas[0].ro)).toBe(0);
  });

  it("SOLO LECTURA: DENTRO de consultarViajes y buscarClientesPorNombre la sesión está en READ ONLY y se restablece", async () => {
    const observar = async (ejecutar: (p: PoolLectura) => Promise<unknown>) => {
      const lecturas: number[] = [];
      const espia: PoolLectura = {
        getConnection: async () => {
          const c = (await pool.getConnection()) as PoolConnection;
          const original = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
          (c as unknown as { query: (...a: unknown[]) => unknown }).query = async (...a: unknown[]) => {
            const texto = String(typeof a[0] === "string" ? a[0] : "");
            if (/^\s*SELECT/i.test(texto) && !/tx_read_only/i.test(texto)) {
              const r = (await original("SELECT @@SESSION.tx_read_only AS ro")) as [RowDataPacket[]];
              lecturas.push(Number(r[0][0].ro));
            }
            return original(...a);
          };
          return c;
        },
      } as never;
      await ejecutar(espia);
      return lecturas;
    };
    const a = await observar((p) => consultar({}, ids.E1, p));
    const b = await observar((p) => buscarClientesPorNombre(p, ids.E1, "alfa"));
    expect(a.length).toBeGreaterThan(3);
    expect(a.every((x) => x === 1)).toBe(true);
    expect(b.length).toBeGreaterThanOrEqual(1);
    expect(b.every((x) => x === 1)).toBe(true);
    const [fin] = await pool.query<RowDataPacket[]>("SELECT @@SESSION.tx_read_only AS ro");
    expect(Number(fin[0].ro)).toBe(0);
  });

  it("SOLO LECTURA: el servidor rechaza escrituras en la sesión de F2 (1792) y no cambia ninguna tabla operativa", async () => {
    const tablas = ["tms_planes_viaje", "tms_plan_paradas", "tms_plan_auxiliares", "tms_clientes", "tms_unidades", "tms_personal", "flota_viajes", "fact_facturas", "fact_factura_viajes", "rep_reportes", "rep_reporte_lineas"];
    const huella = async () => { const h: Record<string, string> = {}; for (const t of tablas) h[t] = String((await sql(`CHECKSUM TABLE ${t}`))[0].Checksum); return h; };
    const antes = await huella();
    ok(await consultar()); ok(await consultar({ pageSize: 3, page: 2 })); await buscarClientesPorNombre(pool, ids.E1, "a");
    expect(await huella()).toEqual(antes);
    const { aplicarLimitesSesion } = await import("@/lib/db-limites");
    const c = await pool.getConnection();
    try {
      await aplicarLimitesSesion(c, 5_000, { soloLectura: true });
      await expect(c.query("UPDATE tms_planes_viaje SET estado='Cerrado' WHERE id = ?", [ids.V4])).rejects.toMatchObject({ errno: 1792 });
      await expect(c.query("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?, 'x')", [ids.E1])).rejects.toMatchObject({ errno: 1792 });
    } finally { c.destroy(); }
  });

  it("validación de servidor: los filtros inválidos ni siquiera llegan a la consulta", () => {
    expect(validarFiltrosViajes(new URLSearchParams("clienteId=1&fechaDesde=2026-12-13&fechaHasta=2026-12-07")).ok).toBe(false);
  });
});
