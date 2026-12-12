import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { beforeAll, afterAll, expect, it, vi } from "vitest";

// Handler y MariaDB reales; identidad y acceso del actor se simulan.
vi.mock("@/lib/tenant", () => ({ requireTenantFlotaAny: vi.fn(async () => ({
  error: null, empresa: { id: 1 }, session: { username: "prueba_candado_sintetica" },
})), requireTenantFlota: vi.fn() }));
vi.mock("@/lib/flota/schema", () => ({ asegurarSchemaFlota: vi.fn(), asegurarSchemaFlotaLectura: vi.fn() }));
vi.mock("@/lib/flota/acceso", () => ({ obtenerVehiculoAccesible: vi.fn(async (_empresa: number, id: number) => ({
  id, placa: "PRUEBA-SINTETICA", empresa_id: 1, odometro_funcional: 1, en_taller: 0,
})) }));

const enabled = process.platform === "win32" && process.env.MIL06_LAB_LOCAL === "si";
let root: mysql.Connection;
let vehicle = 0;
let key = "";
let post: typeof import("./route").POST;
let pool: ReturnType<typeof import("@/lib/db").getPool>;

beforeAll(async () => {
  if (!enabled) return;
  const dir = "D:/Desarrollo/Novalvion/Milenium-Laboratorio";
  const password = /^password=([a-f0-9]{64})$/m.exec(readFileSync(`${dir}/cliente-sintetico.ini`, "utf8"))?.[1];
  expect(password).toBeTruthy();
  root = await mysql.createConnection({ host: "127.0.0.1", port: 3407, user: "root", password, database: "mil06_sintetico" });
  const [[identity]] = await root.query<mysql.RowDataPacket[]>("SELECT DATABASE() db,VERSION() version,@@datadir dir,@@bind_address binding,@@port port");
  expect(identity.db).toBe("mil06_sintetico");
  expect(identity.version).toMatch(/^11\.8\.9-MariaDB/);
  expect(String(identity.dir).replaceAll("\\", "/").replace(/\/$/, "").toLowerCase()).toBe(`${dir}/datos-sinteticos`.toLowerCase());
  expect(identity.binding).toBe("127.0.0.1"); expect(Number(identity.port)).toBe(3407);
  const [[lock]] = await root.query<mysql.RowDataPacket[]>("SELECT GET_LOCK('mil06_flota_prueba_07a3b20',0) l");
  expect(Number(lock.l)).toBe(1);
  try {
    const [tables] = await root.query<mysql.RowDataPacket[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='flota_servicios'");
    if (!tables.length) {
      const schema = readFileSync("sql/schema.sql", "utf8");
      const ddl = schema.match(/CREATE TABLE IF NOT EXISTS flota_servicios\s*\([\s\S]*?\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;/)?.[0];
      if (!ddl) throw Error("No se encontró la definición oficial de flota_servicios.");
      await root.query(ddl);
      await root.query(`ALTER TABLE flota_servicios ADD COLUMN repuestos TEXT NULL,
        ADD COLUMN observaciones TEXT NULL, ADD COLUMN fecha_entrada_taller DATE NULL,
        ADD COLUMN fecha_salida_taller DATE NULL, ADD COLUMN creado_at DATETIME NULL,
        ADD COLUMN idempotency_key VARCHAR(64) NULL`);
    }
    const [cols] = await root.query<mysql.RowDataPacket[]>("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='flota_servicios'");
    for (const name of ["creado_at","idempotency_key","repuestos","observaciones","fecha_entrada_taller","fecha_salida_taller"])
      expect(cols.some(c => c.COLUMN_NAME === name)).toBe(true);
  } finally {
    const [[released]] = await root.query<mysql.RowDataPacket[]>("SELECT RELEASE_LOCK('mil06_flota_prueba_07a3b20') l");
    expect(Number(released.l)).toBe(1);
  }
  const suffix = randomBytes(8).toString("hex");
  const [insert] = await root.execute<mysql.ResultSetHeader>("INSERT INTO flota_vehiculos(empresa_id,placa,descripcion) VALUES(1,?,?)", [`LAB-CANDADO-${suffix}`, "Vehículo sintético independiente de prueba"]);
  vehicle = Number(insert.insertId); key = `lab_07a3b20_${suffix}`;
  Object.assign(process.env, { DB_HOST:"127.0.0.1", DB_PORT:"3407", DB_USER:"root", DB_PASSWORD:password, DB_NAME:"mil06_sintetico" });
  post = (await import("./route")).POST;
  pool = (await import("@/lib/db")).getPool();
}, 30000);

afterAll(async () => { if (pool) await pool.end(); if (root) await root.end(); });

it.skipIf(!enabled)("serializa solicitudes reales y permite reintento sin duplicar ante bloqueo", async () => {
  const ctx = { params: Promise.resolve({ slug:"qa" }) };
  const payload = { vehiculoId:vehicle, tipo:"compra", fechaServicio:"2026-01-03", costo:100, descripcion:key, idempotencyKey:key };
  const request = () => post(new Request("http://localhost/api", { method:"POST", headers:{ "content-type":"application/json" }, body:JSON.stringify(payload) }), ctx);
  const [a,b] = await Promise.all([request(), request()]);
  expect(a.status).toBe(200); expect(b.status).toBe(200);
  const first = await a.json(), second = await b.json();
  expect(first.id).toBe(second.id);
  const [rows] = await root.execute<mysql.RowDataPacket[]>("SELECT id FROM flota_servicios WHERE empresa_id=1 AND vehiculo_id=? AND idempotency_key=?", [vehicle,key]);
  expect(rows).toHaveLength(1);
  const [[held]] = await root.query<mysql.RowDataPacket[]>("SELECT GET_LOCK(?,0) l", [`flota_compra_1_${vehicle}`]);
  expect(Number(held.l)).toBe(1);
  try { expect((await request()).status).toBe(503); }
  finally { await root.query("SELECT RELEASE_LOCK(?)", [`flota_compra_1_${vehicle}`]); }
  const retry = await request(); expect(retry.status).toBe(200);
  expect(await retry.json()).toMatchObject({ id:first.id, duplicado:true });
  const [after] = await root.execute<mysql.RowDataPacket[]>("SELECT id FROM flota_servicios WHERE empresa_id=1 AND vehiculo_id=? AND idempotency_key=?", [vehicle,key]);
  expect(after).toHaveLength(1);
  console.log(JSON.stringify({ vehicle, compra:first.id, key, solicitudes:2, filas:after.length, espera:"503", reintento:"duplicado" }));
}, 30000);
