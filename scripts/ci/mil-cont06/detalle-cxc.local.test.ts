import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { expect, it, vi } from "vitest";

// Una sola conexión permite que la aplicación vea las tablas TEMPORARY de esta prueba.
// Las consultas y la transacción siguen ejecutándose en MariaDB; no se simulan resultados SQL.
const state = vi.hoisted(() => ({ connection: null as Connection | null }));
vi.mock("@/lib/db", () => ({
  query: async (sql: string, params: unknown[] = []) => (await state.connection!.query(sql, params))[0],
  getPool: () => ({ getConnection: async () => new Proxy(state.connection!, {
    get(target, key) { if (key === "release") return () => undefined; const value = Reflect.get(target, key, target); return typeof value === "function" ? value.bind(target) : value; },
  }) }),
}));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: async () => undefined }));
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: async () => undefined }));

import { listarFacturas, obtenerFactura, obtenerKpisFacturacion, resumenFacturasPorMoneda } from "@/lib/facturacion/facturas";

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
    await c.query(String(defCliente[0]["Create Table"]).replace("CREATE TABLE", "CREATE TEMPORARY TABLE"));
    await c.query("ALTER TABLE clientes ADD COLUMN tms_cliente_id INT NULL");
    await c.query("INSERT INTO clientes(id,empresa_id,nombre,tms_cliente_id) VALUES(1,1,'Cliente sintético',1)");
    const migracion = readFileSync("sql/migrate-2026-10-fact-2-borrador-snapshots-iva.sql", "utf8").replace(/^\s*--.*$/gm, "");
    const alter = migracion.match(/ALTER TABLE fact_factura_viajes[\s\S]*?;/)?.[0];
    if (!alter) throw Error("Migración FACT-2 ausente.");
    await c.query(alter);
    await c.beginTransaction();
    try {
      const [[usuario]] = await c.query<RowDataPacket[]>("SELECT id FROM usuarios ORDER BY id LIMIT 1");
      const actor = Number(usuario.id), factura = randomInt(100000000, 999999999), plan1 = randomInt(100000000, 499999999), plan2 = randomInt(500000000, 999999999);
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
      const conAnticipo = (await resumenFacturasPorMoneda(1)).find(x => x.moneda === "GTQ")!;
      expect(Number(conAnticipo.pendiente) - Number(inicial?.pendiente ?? 0)).toBe(300);
      for (const [moneda, etiqueta] of [["USD", "USD"], [null, "SIN MONEDA"]] as const) {
        const otroId = randomInt(100000000, 999999999);
        await c.execute("INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura,fecha_emision,monto_total,estado_admin,moneda,creado_en) VALUES(?,1,5,1,?,'2026-01-01',50,'Emitida',?,NOW())", [otroId, `DET-${otroId}`, moneda]);
        expect((await obtenerFactura(1, otroId))?.factura).toMatchObject({ moneda: etiqueta, totalPagado: 0, anticipoAplicado: 0, saldo: 50 });
      }
      await c.execute("UPDATE fact_anticipo_aplicacion_lab SET reversado_por=?,reversado_en=NOW(),motivo_reversion='Prueba sintética' WHERE id=?", [actor, aplicacion.insertId]);
      expect((await obtenerFactura(1, factura))?.factura).toMatchObject({ totalPagado: 300, anticipoAplicado: 0, saldo: 700 });
      expect((await listarFacturas(1, { clienteId: 1, pageSize: 100 })).items.find(x => x.id === factura)).toMatchObject({ totalPagado: 300, anticipoAplicado: 0, saldo: 700 });
      const reversado = (await resumenFacturasPorMoneda(1)).find(x => x.moneda === "GTQ")!;
      expect(Number(reversado.pendiente) - Number(inicial?.pendiente ?? 0)).toBe(700);
    } finally { await c.rollback(); }
  } finally { state.connection = null; await c.end(); }
});
