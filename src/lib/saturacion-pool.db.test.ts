// B10 P0 — Pool REAL de mysql2 con límites diminutos (2 conexiones, cola de 3) saturado a propósito en una base desechable:
// la saturación se convierte en 503 con Retry-After, otros errores no, las escrituras con clave no duplican al reintentar y la cola se recupera.
import mysql from "mysql2/promise";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { conf, habilitado } from "@/lib/contabilidad/consolidacion/base-consolidada";
import { instalarProteccionSaturacionHttp, instrumentarPoolSaturacion } from "./saturacion-http";

const d = habilitado ? describe : describe.skip;
d("B10 P0: saturación real del pool → 503", () => {
  const db = `cons_${Math.random().toString(16).slice(2, 10)}${Date.now().toString(16)}`.slice(0, 21);
  let admin: mysql.Connection, pool: mysql.Pool;
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "" });
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`);
    pool = instrumentarPoolSaturacion(mysql.createPool({ ...conf(), user: "root", password: "", database: db, connectionLimit: 2, queueLimit: 3, waitForConnections: true }));
    await pool.query("CREATE TABLE cobros (id INT AUTO_INCREMENT PRIMARY KEY, clave VARCHAR(40) NOT NULL, UNIQUE KEY uq (clave)) ENGINE=InnoDB");
  });
  afterAll(async () => { await pool?.end(); if (/^cons_[a-f0-9]+$/.test(db)) await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); });

  // Servidor HTTP real con el hook central; las «rutas» se comportan como Next: un error sin capturar responde 500 vacío.
  let srv: http.Server, base = "";
  const json = (res: http.ServerResponse, s: number, o: object) => { res.statusCode = s; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
  beforeAll(async () => {
    instalarProteccionSaturacionHttp();
    srv = http.createServer(async (req, res) => {
      const u = new URL(req.url!, "http://x");
      try {
        if (u.pathname === "/api/registrar") {
          const clave = u.searchParams.get("clave")!;
          const c = await pool.getConnection();
          try { await c.query("SELECT SLEEP(0.15)"); const [r] = await c.query<mysql.ResultSetHeader>("INSERT IGNORE INTO cobros (clave) VALUES (?)", [clave]); return json(res, r.affectedRows === 1 ? 201 : 200, { nuevo: r.affectedRows === 1 }); }
          finally { c.release(); }
        }
        if (u.pathname === "/api/error-sql") { await pool.query("SELECT * FROM tabla_que_no_existe"); return json(res, 200, {}); }
        if (u.pathname === "/api/denegado") {            // sin saturación en curso: una denegación legítima sigue siéndolo
          return json(res, 403, { error: "Sin permiso" });
        }
        json(res, 404, {});
      } catch { json(res, 500, { error: "Internal" }); }
    });
    await new Promise<void>(r => srv.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>(r => srv.close(() => r())));
  const registrar = (clave: string) => fetch(`${base}/api/registrar?clave=${encodeURIComponent(clave)}`);
  it("20 peticiones simultáneas contra 2 conexiones + cola de 3: solo 201/200/503 (jamás 500); los 503 llevan Retry-After y SERVIDOR_SATURADO", async () => {
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => registrar(`k-${i}`)));
    const est = rs.map(r => r.status), c = (s: number) => est.filter(x => x === s).length;
    expect(est.every(s => [200, 201, 503].includes(s)), est.join(",")).toBe(true);
    expect(c(500)).toBe(0); expect(c(503)).toBeGreaterThan(0); expect(c(201)).toBeGreaterThan(0);
    for (const r of rs.filter(r => r.status === 503)) { expect(Number.isInteger(Number(r.headers.get("Retry-After")))).toBe(true); expect((await r.json()).codigo).toBe("SERVIDOR_SATURADO"); }
    // las que dieron 503 NO escribieron; las confirmadas están exactamente en la base
    const [filas] = await pool.query<mysql.RowDataPacket[]>("SELECT clave FROM cobros ORDER BY id");
    expect(filas.length).toBe(c(201));
  });
  it("reintentar con la MISMA clave hasta confirmar: sin duplicados y todas terminan escritas una sola vez", async () => {
    const claves = Array.from({ length: 12 }, (_, i) => `r-${i}`); const intentos: Record<string, number> = {};
    await Promise.all(claves.map(async k => { for (let n = 0; n < 12; n++) { intentos[k] = n + 1; const r = await registrar(k); if (r.status !== 503) return; await new Promise(res => setTimeout(res, 120 * (n + 1))); } }));
    const [filas] = await pool.query<mysql.RowDataPacket[]>("SELECT clave, COUNT(*) n FROM cobros WHERE clave LIKE 'r-%' GROUP BY clave");
    expect(filas.length).toBe(claves.length); expect(filas.every(f => Number(f.n) === 1)).toBe(true);
    expect(Math.max(...Object.values(intentos))).toBeGreaterThan(1);                          // hubo saturación real y se recuperó
    for (const k of claves) expect((await registrar(k)).status).toBe(200);                   // un reintento tardío con la misma clave: «ya existía», no duplica
  });
  it("un error de SQL que NO es saturación sigue propagándose (no se disfraza de 503)", async () => {
    const r = await fetch(`${base}/api/error-sql`); expect(r.status).toBe(500);                                  // error de SQL ajeno: 500 propio, NO 503
    expect((await fetch(`${base}/api/denegado`)).status).toBe(403);
  });
  it("tras la tormenta el pool se recupera: una petición normal responde 201", async () => { expect((await registrar("despues")).status).toBe(201); });
});
