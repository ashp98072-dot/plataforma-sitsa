// MIL-CONSOL-01 E/F — Base de pruebas CONSOLIDADA: instala los esquemas de AMBAS líneas (FK activas) en una base DESECHABLE y siembra solo FIXTURES
// (empresas, usuarios, entidades, cuentas, periodos, B1, proveedores/clientes, requerimientos). Toda operación acreditada usa escritores REALES.
import { randomBytes } from "node:crypto";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { instalarConsolidado } from "../../../../scripts/ci/integracion/instalador-consolidado.mjs";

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
  await pool.query(`
    INSERT INTO empresas (id, codigo, nombre, slug, activa, modulos_json) VALUES (1,'QA','Empresa sintética A','qa',1,'["contabilidad","facturacion","compras"]'),(2,'QB','Empresa sintética B','qb',1,'["contabilidad","facturacion","compras"]');
    INSERT INTO usuarios (id, username, nombre, password_hash, salt, rol_global) VALUES (91,'u91','Contador A','x','x','Contabilidad'),(92,'u92','Autorizador A','x','x','Contabilidad'),(93,'u93','Sin B1','x','x','Contabilidad'),(94,'u94','Aprobador','x','x','Contabilidad'),(98,'u98','Contador B','x','x','Contabilidad');
    INSERT INTO usuario_empresa (empresa_id, usuario_id) VALUES (1,91),(1,92),(1,93),(1,94),(2,98);
    INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (10,1,'A','Entidad A',1),(11,1,'B','Entidad B',1),(20,2,'X','Otra empresa',1);
    INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES
      (1,10,'1101','Banco A (sintética)','Activo'),(1,10,'1105','Banco en tránsito A (sintética)','Activo'),(1,10,'2101','Proveedores A (sintética)','Pasivo'),(1,10,'5101','Gastos (sintética)','Gasto'),(1,10,'2301','Recepciones por facturar (sintética)','Pasivo'),
      (1,11,'1101','Banco B','Activo'),(1,11,'1105','Tránsito B','Activo'),(1,11,'2101','Proveedores B','Pasivo'),
      (2,20,'1101','Banco X','Activo'),(2,20,'1105','Tránsito X','Activo'),(2,20,'2101','Proveedores X','Pasivo'),(2,20,'5101','Gastos X','Gasto'),(2,20,'2301','Recepciones por facturar X','Pasivo');
    INSERT INTO cont_ejercicios (id, empresa_id, entidad_id, codigo, fecha_inicio, fecha_fin, estado, creado_por) VALUES (1,1,10,'EJ2026','2026-01-01','2026-12-31','CONFIGURADO',91),(2,1,11,'EJ2026','2026-01-01','2026-12-31','CONFIGURADO',91),(3,2,20,'EJ2026','2026-01-01','2026-12-31','CONFIGURADO',98);
    INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (1,10,1,'2026-11',11,'2026-11-01','2026-11-30','CERRADO',91),(1,10,1,'2026-12',12,'2026-12-01','2026-12-31','ABIERTO',91),(1,11,2,'2026-12',12,'2026-12-01','2026-12-31','ABIERTO',91),(2,20,3,'2026-12',12,'2026-12-01','2026-12-31','ABIERTO',98);
    INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,10,'ACTIVO',NOW()),(1,11,'ACTIVO',NOW()),(2,20,'ACTIVO',NOW());
    INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,98,1,92,1,1,1),(1,10,92,1,92,1,0,1),(1,10,94,1,92,1,1,1);
    INSERT INTO compras_proveedores (id, empresa_id, nombre_comercial, activo) VALUES (5,1,'Proveedor 5',1),(6,2,'Proveedor B',1);
    INSERT INTO cxp_proveedor_fiscal (empresa_id, entidad_id, proveedor_id, regimen_fiscal, sujeto_isr, activo, creado_por, actualizado_por) VALUES (1,10,5,'GENERAL',0,1,91,91),(2,20,6,'GENERAL',0,1,98,98);`);
  const mod = (u: number, m: string, v = 1, c = 0, e = 0) => `(${u},NULL,'${m}',${v},${c},${e},0)`;
  const filas: string[] = [];
  for (const u of [91, 92, 94, 98]) for (const m of ["contabilidad", "contabilidad_diario", "contabilidad_mayor", "contabilidad_balance", "tes_bancos", "tes_chequeras", "tes_numeros", "tes_politica", "tes_bitacora", "tes_cheques", "tes_conciliacion", "tes_desembolsos", "cxp_facturas", "cxp_pagos", "cxp_reversar_pago"]) filas.push(mod(u, m, 1, 0, u === 92 && !["tes_desembolsos", "cxp_pagos"].includes(m) ? 0 : 1));
  filas.push(mod(92, "tes_autorizar", 1, 0, 1), mod(91, "tes_autorizar", 1, 0, 1));
  await pool.query(`INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) VALUES ${filas.join(",")}`);
  if (process.env.CONS_DB_NOMBRE && db !== "hom_sintetico") await admin.query(`USE \`${db}\`; CREATE TABLE IF NOT EXISTS cont_lab_desechable (id INT PRIMARY KEY, token VARCHAR(40) NOT NULL) ENGINE=InnoDB; INSERT INTO cont_lab_desechable VALUES (1,'ci-desechable-v1') ON DUPLICATE KEY UPDATE token=VALUES(token)`);   // marca del perfil de CI (la misma que siembran las pruebas de CxP)
  const cerrar = async () => { await pool.end(); if (process.env.CONS_CONSERVAR === "SI") { await admin.end(); return; } if (!/^mil04_lab_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); };
  return { db, pool, admin, informe, q, cerrar };
}
