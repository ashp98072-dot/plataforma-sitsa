// B10 P0 — Pool REAL de mysql2 con límites diminutos (2 conexiones, cola de 3) saturado a propósito en una base desechable:
// la saturación se convierte en 503 con Retry-After, otros errores no, las escrituras con clave no duplican al reintentar y la cola se recupera.
import mysql from "mysql2/promise";
import { NextResponse } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { conf, habilitado } from "@/lib/contabilidad/consolidacion/base-consolidada";
import { instrumentarPoolSaturacion, protegerSaturacion } from "./saturacion-http";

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

  // Handler de prueba: escribe con clave de idempotencia (INSERT IGNORE) tras una espera dentro de la conexión.
  const registrar = protegerSaturacion(async (clave: string) => {
    const c = await pool.getConnection();
    try { await c.query("SELECT SLEEP(0.15)"); const [r] = await c.query<mysql.ResultSetHeader>("INSERT IGNORE INTO cobros (clave) VALUES (?)", [clave]); return NextResponse.json({ nuevo: r.affectedRows === 1 }, { status: r.affectedRows === 1 ? 201 : 200 }); }
    finally { c.release(); }
  });
  const otroError = protegerSaturacion(async () => { await pool.query("SELECT * FROM tabla_que_no_existe"); return NextResponse.json({}); });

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
    await expect(otroError()).rejects.toThrow(/tabla_que_no_existe/);
  });
  it("tras la tormenta el pool se recupera: una petición normal responde 201", async () => { expect((await registrar("despues")).status).toBe(201); });
});
