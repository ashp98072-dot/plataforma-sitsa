import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import ExcelJS from "exceljs";
import { expect, it, vi } from "vitest";

// Una sola conexión permite que la aplicación vea las tablas TEMPORARY de esta prueba.
// Las consultas y la transacción siguen ejecutándose en MariaDB; no se simulan resultados SQL.
const state = vi.hoisted(() => ({ connection: null as Connection | null, actor: { id: 0, username: "" } }));
vi.mock("@/lib/db", () => ({
  query: async (sql: string, params: unknown[] = []) => (await state.connection!.query(sql, params))[0],
  getPool: () => ({ getConnection: async () => new Proxy(state.connection!, {
    get(target, key) {
      if (key === "release") return () => undefined;
      if (key === "beginTransaction" || key === "commit" || key === "rollback") return async () => undefined;
      // La instantánea del lector reutiliza la transacción externa de la fixture; no ensaya concurrencia ni aislamiento del lector.
      if (key === "query") return (sql: string, ...args: unknown[]) => /^(SET TRANSACTION ISOLATION LEVEL|START TRANSACTION WITH CONSISTENT SNAPSHOT|COMMIT$)/i.test(sql)
        ? Promise.resolve([[], []]) : target.query(sql, ...args as []);
      const value = Reflect.get(target, key, target); return typeof value === "function" ? value.bind(target) : value;
    },
  }) }),
}));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: async () => undefined }));
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: async () => undefined }));
vi.mock("@/lib/tenant", () => ({
  requireTenantProgramacionOTms: async () => ({ empresa: { id: 1 }, session: state.actor }),
  requireTenantProgramacionExportar: async () => ({ empresa: { id: 1 }, session: state.actor }),
}));

import { listarFacturas, obtenerFactura, obtenerKpisFacturacion, resumenFacturasPorMoneda } from "@/lib/facturacion/facturas";
import { listarCuentasPorCobrar } from "@/lib/facturacion/cuentas-por-cobrar";
import { listarAntiguedadCxc } from "@/lib/facturacion/antiguedad-cxc";
import { consultarFinanzasPlanes } from "@/lib/tms/finanzas-viajes";
import { seleccionarPlanesFinancieros } from "@/lib/tms/reportes-viajes";
import { GET as finanzasHttp } from "@/app/api/empresas/[slug]/tms/reportes/viajes/finanzas/route";

it("lee el detalle real con dos viajes, cobro y anticipo antes y después de reversión", async () => {
  if (process.env.MIL06_PRUEBA_ANTICIPOS !== "si" || process.platform !== "win32") throw Error("Prueba reservada al laboratorio sintético.");
  const raiz = "D:/Desarrollo/Novalvion/Milenium-Laboratorio";
  const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${raiz}/cliente-sintetico.ini`, "utf8"))?.[1];
  if (!password) throw Error("Credencial sintética no disponible.");
  const c = await mysql.createConnection({ host: "127.0.0.1", port: 3407, user: "root", password, database: "mil06_sintetico" });
  state.connection = c;
  try {
    const [[servidor]] = await c.query<RowDataPacket[]>("SELECT DATABASE() db, @@datadir dir, @@bind_address binding, @@port port, VERSION() version");
    if (servidor.db !== "mil06_sintetico" || String(servidor.dir).replaceAll("\\", "/").replace(/\/$/, "").toLowerCase() !== `${raiz}/datos-sinteticos`.toLowerCase() || servidor.binding !== "127.0.0.1" || Number(servidor.port) !== 3407 || !String(servidor.version).startsWith("11.8.9-MariaDB")) throw Error("Servidor ajeno al laboratorio.");
    // Definiciones reales de las migraciones; las FK no pueden existir en tablas temporales de MariaDB.
    const temporal = (sql: string, tabla: string) => {
      const ddl = sql.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${tabla} \\([\\s\\S]*?\\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`))?.[0];
      if (!ddl) throw Error(`Definición ausente: ${tabla}`);
      return ddl.replace("CREATE TABLE IF NOT EXISTS", "CREATE TEMPORARY TABLE")
        .replace(/^\s*CONSTRAINT\s+fk_[^\n]*\n/gm, "").replace(/,\s*\) ENGINE/, "\n) ENGINE");
    };
    await c.query(temporal(readFileSync("sql/schema.sql", "utf8"), "tms_planes_viaje"));
    await c.query(temporal(readFileSync("sql/schema.sql", "utf8"), "tms_lugares"));
    await c.query(temporal(readFileSync("sql/migrate-2026-08-fact-1-facturas-pagos.sql", "utf8"), "fact_factura_viajes"));
    const [defCliente] = await c.query<RowDataPacket[]>("SHOW CREATE TABLE clientes");
    const ddlCliente=String(defCliente[0]["Create Table"]);
    await c.query(ddlCliente.replace("CREATE TABLE", "CREATE TEMPORARY TABLE"));
    if(!/`tms_cliente_id`/i.test(ddlCliente)) await c.query("ALTER TABLE clientes ADD COLUMN tms_cliente_id INT NULL");
    await c.query("INSERT INTO clientes(id,empresa_id,nombre,tms_cliente_id) VALUES(1,1,'Cliente sintético',1)");
    const migracion = readFileSync("sql/migrate-2026-10-fact-2-borrador-snapshots-iva.sql", "utf8").replace(/^\s*--.*$/gm, "");
    const alter = migracion.match(/ALTER TABLE fact_factura_viajes[\s\S]*?;/)?.[0];
    if (!alter) throw Error("Migración FACT-2 ausente.");
    await c.query(alter);
    await c.beginTransaction();
    try {
      const [[usuario]] = await c.query<RowDataPacket[]>("SELECT id FROM usuarios ORDER BY id LIMIT 1");
      const actor = Number(usuario.id), factura = randomInt(100000000, 999999999), plan1 = randomInt(100000000, 499999999), plan2 = randomInt(500000000, 999999999);
      const usuarioFiscal = randomInt(100000000, 999999999), actorFiscal = { usuarioId: usuarioFiscal, usuario: `tms_${usuarioFiscal}` };
      state.actor = { id: usuarioFiscal, username: actorFiscal.usuario };
      await c.execute("INSERT INTO usuarios(id,username,nombre,rol_global,activo,acceso_todas_empresas) VALUES(?,?,?,'Contabilidad',1,0)", [usuarioFiscal, actorFiscal.usuario, "Fiscal sintético"]);
      await c.execute("INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,1)", [usuarioFiscal]);
      await c.execute("INSERT INTO usuario_modulo(usuario_id,empresa_id,modulo,puede_ver,puede_crear,puede_editar,puede_eliminar) VALUES(?,NULL,'cxc_cobros',1,0,0,0)", [usuarioFiscal]);
      await c.execute("INSERT INTO cont_fiscal_autorizacion_lab(empresa_id,entidad_id,usuario_id,vigente,actualizado_por) VALUES(1,5,?,1,?)", [usuarioFiscal, usuarioFiscal]);
      const inicial = (await resumenFacturasPorMoneda(1)).find(x => x.moneda === "GTQ");
      await c.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda,creado_en) VALUES(?,1,5,1,?,'2026-01-01',1000,'Emitida','GTQ',NOW())", [factura, `DET-${factura}`]);
      for (const id of [plan1, plan2]) {
        await c.execute("INSERT INTO tms_planes_viaje(id,empresa_id,codigo,fecha_plan) VALUES(?,1,?,'2026-01-01')", [id, `DET-${id}`]);
        await c.execute("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES(?,?,500)", [factura, id]);
      }
      for (const [moneda, tarifa] of [["GTQ", "12.34"], [null, "5.67"], ["USD", "9.99"]] as const) {
        const viaje = randomInt(100000000, 999999999);
        await c.execute("INSERT INTO tms_planes_viaje(id,empresa_id,codigo,cliente_id,fecha_plan,estado,tarifa_comercial,tarifa_moneda_historico,ruta_codigo_historico) VALUES(?,1,?,1,'2026-01-01','Cerrado',?,?,'RUTA')", [viaje, `PEND-${viaje}`, tarifa, moneda]);
      }
      const kpis = await obtenerKpisFacturacion(1);
      expect(kpis.viajesPendientes).toBe(2);
      expect(kpis.viajesPendientesPorMoneda).toEqual([{ moneda: "GTQ", viajes: 1, importe: "12.34" }, { moneda: "SIN MONEDA", viajes: 1, importe: "5.67" }]);
      const [cobro] = await c.execute<ResultSetHeader>("INSERT INTO fact_cobros(empresa_id,entidad_id,cliente_id,fecha_cobro,monto_total,clave_idempotencia,huella,creado_por) VALUES(1,5,1,'2026-01-03',300,?,?,?)", [randomUUID(), "a".repeat(64), actor]);
      await c.execute("INSERT INTO fact_cobro_aplicaciones(empresa_id,entidad_id,cobro_id,factura_id,monto) VALUES(1,5,?,?,300)", [cobro.insertId, factura]);
      const [anticipo] = await c.execute<ResultSetHeader>("INSERT INTO fact_anticipo_lab(empresa_id,entidad_id,cliente_id,fecha,monto,referencia,clave,huella,creado_por,moneda) VALUES(1,5,1,'2026-01-02',400,?,?,?,?, 'GTQ')", [randomUUID(), randomUUID(), "b".repeat(64), actor]);
      const [aplicacion] = await c.execute<ResultSetHeader>("INSERT INTO fact_anticipo_aplicacion_lab(empresa_id,entidad_id,cliente_id,anticipo_id,factura_id,fecha,monto,moneda,clave,huella,creado_por) VALUES(1,5,1,?,?,'2026-01-03',400,'GTQ',?,?,?)", [anticipo.insertId, factura, randomUUID(), "c".repeat(64), actor]);
      const detalle = await obtenerFactura(1, factura);
      expect(detalle?.factura).toMatchObject({ moneda: "GTQ", montoTotal: 1000, totalPagado: 300, anticipoAplicado: 400, saldo: 300 });
      expect(detalle?.viajes).toHaveLength(2);
      expect(detalle?.pagos).toHaveLength(1);
      expect(await obtenerFactura(2, factura)).toBeNull();
      expect((await listarFacturas(1, { clienteId: 1, pageSize: 100 })).items.find(x => x.id === factura)).toMatchObject({ totalPagado: 300, anticipoAplicado: 400, saldo: 300 });
      expect((await listarCuentasPorCobrar(1, { vista: "historial", entidad: 5, numeroFactura: `DET-${factura}` })).filas.find(x => x.facturaId === factura)).toMatchObject({ totalPagado: "300.00", anticipoAplicado: "400.00", saldoInformativo: "300.00" });
      expect((await listarAntiguedadCxc(1, { clienteId: 1, entidad: 5, pageSize: 100 }, "2026-02-01")).filas.find(x => x.facturaId === factura)).toMatchObject({ montoCobrado: "300.00", anticipoAplicado: "400.00", saldoPendiente: "300.00" });
      const finanzasViajes = () => consultarFinanzasPlanes(1, [plan1, plan2], 5, actorFiscal);
      expect(await finanzasViajes()).toEqual([{ moneda: "GTQ", facturas: 1, total: "1000.00", cobrado: "300.00", anticipado: "400.00", pendiente: "300.00" }]);
      const porFiltro = (filtro: Parameters<typeof seleccionarPlanesFinancieros>[2]) => consultarFinanzasPlanes(1, [], 5, actorFiscal, conn => seleccionarPlanesFinancieros(conn, 1, filtro));
      expect(await porFiltro({ id: plan1 })).toEqual(await finanzasViajes());
      expect(await porFiltro({ id: plan2 })).toEqual(await finanzasViajes());
      expect(await porFiltro({})).toEqual(await finanzasViajes());
      expect(await porFiltro({ estadoCobro: "Pago parcial" })).toEqual(await finanzasViajes());
      const ctx = { params: Promise.resolve({ slug: "sintetica" }) };
      const api = (query: string) => finanzasHttp(new Request(`http://localhost/x?entidad=5&${query}`), ctx);
      const respuesta = await api(`planId=${plan1}&page=2`);
      expect(respuesta.status).toBe(200);
      expect((await respuesta.json()).totales).toEqual(await finanzasViajes());
      const excel = await api("formato=xlsx");
      expect(excel.status).toBe(200);
      const libro = new ExcelJS.Workbook(); await libro.xlsx.load(await excel.arrayBuffer() as never);
      const filaExcel = libro.getWorksheet("Finanzas viajes")!.getRow(2);
      expect([1, 2, 3, 4, 5, 6].map(i => filaExcel.getCell(i).value)).toEqual(["GTQ", 1, 1000, 300, 400, 300]);
      expect(filaExcel.getCell(3).numFmt).toBe("#,##0.00;[Red]-#,##0.00");
      const pdf = await api("formato=pdf");
      expect(pdf.status).toBe(200);
      expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
      expect((await finanzasHttp(new Request("http://localhost/x?entidad=7"), ctx)).status).toBe(403);
      await expect(consultarFinanzasPlanes(2, [plan1, plan2], 5, actorFiscal)).rejects.toThrow("Permiso de CxC no vigente");
      await expect(consultarFinanzasPlanes(1, [plan1, plan2], 7, actorFiscal)).rejects.toThrow("Sin autorización fiscal");
      await expect(consultarFinanzasPlanes(1, [plan1, plan2])).rejects.toThrow("Se requiere actor y entidad");
      await expect(consultarFinanzasPlanes(1, [], 7, actorFiscal)).rejects.toThrow("Sin autorización fiscal");
      expect(await consultarFinanzasPlanes(1, [], 5, actorFiscal)).toEqual([]);
      await c.execute("UPDATE cont_fiscal_autorizacion_lab SET vigente=0 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?", [usuarioFiscal]);
      await expect(finanzasViajes()).rejects.toThrow("Sin autorización fiscal");
      expect((await api("" )).status).toBe(403);
      expect((await api("formato=xlsx")).status).toBe(403);
      await c.execute("UPDATE cont_fiscal_autorizacion_lab SET vigente=1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=?", [usuarioFiscal]);
      await c.execute("UPDATE usuario_modulo SET puede_ver=0 WHERE usuario_id=? AND modulo='cxc_cobros'", [usuarioFiscal]);
      await expect(finanzasViajes()).rejects.toThrow("Permiso de CxC no vigente");
      await c.execute("UPDATE usuario_modulo SET puede_ver=1 WHERE usuario_id=? AND modulo='cxc_cobros'", [usuarioFiscal]);
      const planesLote = [plan1, ...Array.from({length: 500}, (_, i) => i + 1), plan2];
      expect(await consultarFinanzasPlanes(1, planesLote, 5, actorFiscal)).toEqual(await finanzasViajes());
      const conAnticipo = (await resumenFacturasPorMoneda(1)).find(x => x.moneda === "GTQ")!;
      expect(Number(conAnticipo.pendiente) - Number(inicial?.pendiente ?? 0)).toBe(300);
      const planesOtrasMonedas: number[] = [];
      for (const [moneda, etiqueta] of [["USD", "USD"], [null, "SIN MONEDA"]] as const) {
        const otroId = randomInt(100000000, 999999999);
        const viajeId = randomInt(100000000, 999999999);
        await c.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda,creado_en) VALUES(?,1,5,1,?,'2026-01-01',50,'Emitida',?,NOW())", [otroId, `DET-${otroId}`, moneda]);
        await c.execute("INSERT INTO tms_planes_viaje(id,empresa_id,codigo,fecha_plan) VALUES(?,1,?,'2026-01-01')", [viajeId, `OTRO-${viajeId}`]);
        await c.execute("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES(?,?,50)", [otroId, viajeId]);
        planesOtrasMonedas.push(viajeId);
        expect((await obtenerFactura(1, otroId))?.factura).toMatchObject({ moneda: etiqueta, totalPagado: 0, anticipoAplicado: 0, saldo: 50 });
      }
      expect(await consultarFinanzasPlanes(1, [plan1, plan2, ...planesOtrasMonedas], 5, actorFiscal)).toEqual([
        { moneda: "GTQ", facturas: 1, total: "1000.00", cobrado: "300.00", anticipado: "400.00", pendiente: "300.00" },
        { moneda: "SIN MONEDA", facturas: 1, total: "50.00", cobrado: "0.00", anticipado: "0.00", pendiente: "50.00" },
        { moneda: "USD", facturas: 1, total: "50.00", cobrado: "0.00", anticipado: "0.00", pendiente: "50.00" },
      ]);
      expect((await (await api("")).json()).totales.map((f: { moneda: string }) => f.moneda)).toEqual(["GTQ", "SIN MONEDA", "USD"]);
      await c.execute("UPDATE fact_anticipo_aplicacion_lab SET reversado_por=?,reversado_en=NOW(),motivo_reversion='Prueba sintética' WHERE id=?", [actor, aplicacion.insertId]);
      expect((await obtenerFactura(1, factura))?.factura).toMatchObject({ totalPagado: 300, anticipoAplicado: 0, saldo: 700 });
      expect((await listarFacturas(1, { clienteId: 1, pageSize: 100 })).items.find(x => x.id === factura)).toMatchObject({ totalPagado: 300, anticipoAplicado: 0, saldo: 700 });
      expect((await listarCuentasPorCobrar(1, { vista: "historial", entidad: 5, numeroFactura: `DET-${factura}` })).filas.find(x => x.facturaId === factura)).toMatchObject({ totalPagado: "300.00", anticipoAplicado: "0.00", saldoInformativo: "700.00" });
      expect((await listarAntiguedadCxc(1, { clienteId: 1, entidad: 5, pageSize: 100 }, "2026-02-01")).filas.find(x => x.facturaId === factura)).toMatchObject({ montoCobrado: "300.00", anticipoAplicado: "0.00", saldoPendiente: "700.00" });
      expect(await finanzasViajes()).toEqual([{ moneda: "GTQ", facturas: 1, total: "1000.00", cobrado: "300.00", anticipado: "0.00", pendiente: "700.00" }]);
      expect((await porFiltro({ id: plan1 }))[0].pendiente).toBe("700.00");
      expect((await (await api(`planId=${plan1}`)).json()).totales[0].pendiente).toBe("700.00");
      const excelReversado = await api("formato=xlsx");
      const libroReversado = new ExcelJS.Workbook(); await libroReversado.xlsx.load(await excelReversado.arrayBuffer() as never);
      expect(libroReversado.getWorksheet("Finanzas viajes")!.getRow(2).getCell(6).value).toBe(700);
      const reversado = (await resumenFacturasPorMoneda(1)).find(x => x.moneda === "GTQ")!;
      expect(Number(reversado.pendiente) - Number(inicial?.pendiente ?? 0)).toBe(700);
    } finally { await c.rollback(); }
  } finally { state.connection = null; await c.end(); }
});
