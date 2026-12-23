import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";

/**
 * MIL-CONSOL-17 P0-A — Certificación FEL SIMULADA (servicio REAL + proveedor MOCK, sin red) de la factura del recorrido integrado REP-SEM. La invoca capturas-f8 entre la generación del borrador
 * y su emisión, con las credenciales restringidas del propio laboratorio. Nunca habla con INFILE.
 *   REP_INT_FEL=/tmp/rep-lab/laboratorio-f2.json REP_INT_FACTURA=<id> npx vitest run src/lib/contabilidad/consolidacion/fel-rep-sem-integrado.db.test.ts
 */
const archivoLab = process.env.REP_INT_FEL ?? "", facturaId = Number(process.env.REP_INT_FACTURA ?? 0);
const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  const cual = () => conexionFiscalActual() ?? state.pool!;
  return { getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await cual().query(s, p))[0], execute: async (s: string, p: never[] = []) => (await cual().execute(s, p as never))[0] };
});
import { crearServicioFel } from "@/lib/fel/servicio";
import { MockFelProvider } from "@/lib/fel/providers/mock";

describe.skipIf(!archivoLab || !facturaId)("certificación FEL simulada del recorrido integrado", () => {
  it("certifica la factura con el servicio real y el proveedor MOCK", async () => {
    const lab = JSON.parse(readFileSync(archivoLab, "utf8")) as { env: Record<string, string> };
    Object.assign(process.env, lab.env);
    state.pool = mysql.createPool({ host: lab.env.DB_HOST, port: Number(lab.env.DB_PORT), user: lab.env.DB_USER, password: lab.env.DB_PASSWORD, database: lab.env.DB_NAME, connectionLimit: 4, dateStrings: true });
    const q = async (s: string, a: unknown[] = []) => (await (state.pool as Pool).query<RowDataPacket[]>(s, a))[0];
    const [f] = await q("SELECT empresa_id, estado_admin FROM fact_facturas WHERE id=?", [facturaId]); const admin = Number((await q("SELECT id FROM usuarios WHERE username='lab.admin'"))[0].id);
    expect(String(f.estado_admin)).toBe("Borrador");
    const mock = new MockFelProvider({ certificar: "CERTIFICA" });
    const fel = crearServicioFel({ proveedores: n => (n === mock.nombre ? mock : null) });
    const cert = await fel.solicitarCertificacion({ empresaId: Number(f.empresa_id), usuarioId: admin, usuario: "lab.admin" }, { facturaId, claveSolicitud: `clave-${facturaId}-${Math.random().toString(16).slice(2)}`.padEnd(24, "0") });
    expect(JSON.stringify(cert)).toMatch(/CERTIFICADO/);
    expect(Number((await q("SELECT COUNT(*) n FROM fel_documentos WHERE factura_id=? AND estado='CERTIFICADO' AND proveedor='MOCK'", [facturaId]))[0].n)).toBe(1);
    await (state.pool as Pool).end();
  }, 120000);
});
