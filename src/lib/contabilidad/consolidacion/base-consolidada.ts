// MIL-CONSOL-01 E/F — Base de pruebas CONSOLIDADA: instala los esquemas de AMBAS líneas (FK activas) en una base DESECHABLE y siembra solo FIXTURES
// (empresas, usuarios, entidades, cuentas, periodos, B1, proveedores/clientes, requerimientos). Toda operación acreditada usa escritores REALES.
import { randomBytes } from "node:crypto";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { instalarConsolidado } from "../../../../scripts/ci/integracion/instalador-consolidado.mjs";
import { SQL_BASE_ACEPTACION, sqlPermisosPlano } from "../../../../scripts/hostinger/semilla-aceptacion.mjs";

export const habilitado = process.env.CONS_E2E === "SI" && Boolean(process.env.CONS_DB_SOCKET || process.env.CONS_DB_PORT);
export const A = { empresaId: 1, entidadId: 10 }, B = { empresaId: 1, entidadId: 11 }, OTRA = { empresaId: 2, entidadId: 20 };
export const CA = { entidadId: 10, usuarioId: 91, admin: false }, CB = { entidadId: 11, usuarioId: 91, admin: false }, CO = { entidadId: 20, usuarioId: 98, admin: false };
export const conf = () => (process.env.CONS_DB_SOCKET ? { socketPath: process.env.CONS_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.CONS_DB_PORT) });
/** Con `CONS_DB_NOMBRE=mil_ci_sintetico` (solo GitHub Actions) usa la base y el usuario del perfil de CI real; si no, una base desechable nueva. */
export const nuevoNombreBase = () => process.env.CONS_DB_NOMBRE ?? `mil04_lab_${randomBytes(16).toString("hex")}`;
const usuarioApp = () => process.env.CONS_DB_USUARIO ?? "root";
/** Perfil «homologacion-servidor» (MIL-ACEL-HOSTINGER-02): credenciales de administración propias del instalador de homologación (nunca las de otro perfil). */
const credAdmin = (db: string) => (db === "hom_sintetico" && process.env.HOM_INSTALADOR === "si" ? { user: process.env.HOM_ADMIN_USER || "root", password: process.env.HOM_ADMIN_PASSWORD ?? "" } : { user: "root", password: "" });

export type Base = { db: string; pool: Pool; admin: mysql.Connection; informe: Record<string, unknown>; q: (s: string, p?: unknown[]) => Promise<RowDataPacket[]>; cerrar: () => Promise<void> };

export async function montarBase(db: string): Promise<Base> {
  const informe = await instalarConsolidado({ conf: conf(), db, crearBase: !process.env.CONS_DB_NOMBRE, conservar: true, verificar: false, repetir: false, exigir1189: process.env.CONS_EXIGIR_11_8_9 === "SI" });
  if ((informe as { resumen?: { falla: number } }).resumen?.falla) throw new Error(`Instalación consolidada con fallas: ${JSON.stringify((informe as { archivos: { estado?: string }[] }).archivos.filter((a: { estado?: string }) => a.estado !== "OK"))}`);
  const admin = await mysql.createConnection({ ...conf(), ...credAdmin(db), multipleStatements: true });
  const pool = mysql.createPool({ ...conf(), user: usuarioApp(), password: process.env.CONS_DB_PASSWORD ?? "", database: db, multipleStatements: true, connectionLimit: 30, dateStrings: true });
  const q = async (s: string, p: unknown[] = []) => (await pool.query<RowDataPacket[]>(s, p))[0];
  // Fixtures: fuente ÚNICA compartida con el cargador de homologación (scripts/hostinger/semilla-aceptacion.mjs); lo que se prueba aquí es lo que se carga en el servidor.
  for (const sql of SQL_BASE_ACEPTACION) await pool.query(sql);
  await pool.query(sqlPermisosPlano());
  if (process.env.CONS_DB_NOMBRE && db !== "hom_sintetico") await admin.query(`USE \`${db}\`; CREATE TABLE IF NOT EXISTS cont_lab_desechable (id INT PRIMARY KEY, token VARCHAR(40) NOT NULL) ENGINE=InnoDB; INSERT INTO cont_lab_desechable VALUES (1,'ci-desechable-v1') ON DUPLICATE KEY UPDATE token=VALUES(token)`);   // marca del perfil de CI (la misma que siembran las pruebas de CxP)
  const cerrar = async () => { await pool.end(); if (process.env.CONS_CONSERVAR === "SI") { await admin.end(); return; } if (!/^mil04_lab_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); };
  return { db, pool, admin, informe, q, cerrar };
}
