import { readFileSync, writeFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket, type ResultSetHeader } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";

/**
 * MIL-CONSOL-17 P0-A — Preparación CONTABLE del laboratorio REP-SEM integrado (solo configuración sintética con los escritores reales; ningún efecto financiero).
 * Se ejecuta DESPUÉS de instalar-integrado y del recorrido F6 (reporte APROBADO) y ANTES de capturas-f8. Usa el MISMO perfil y las MISMAS credenciales restringidas de la aplicación:
 * exigirLab NO se simula (en CI pasa de verdad con el perfil rep-sem-integrado-ci).
 *   REP_INT_PREPARAR=/tmp/rep-lab/laboratorio-f2.json npx vitest run src/lib/contabilidad/consolidacion/preparar-rep-sem-integrado.db.test.ts
 */
const archivoLab = process.env.REP_INT_PREPARAR ?? "";
const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  const cual = () => conexionFiscalActual() ?? state.pool!;
  return { getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await cual().query(s, p))[0], execute: async (s: string, p: never[] = []) => (await cual().execute(s, p as never))[0] };
});
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";
import { definirReglaTx } from "@/lib/contabilidad/motor";
import { crearCuentaBancaria } from "@/lib/tesoreria/cuentas";
import { guardarPolitica } from "@/lib/tesoreria/politica";
import { ORIGENES_INGRESO } from "@/lib/tesoreria/ingresos-origenes";

describe.skipIf(!archivoLab)("preparación contable del laboratorio REP-SEM integrado", () => {
  it("siembra ejercicio, cuentas, roles, clasificación, reglas, emisor MOCK, banco, política y permisos", async () => {
    const lab = JSON.parse(readFileSync(archivoLab, "utf8")) as { env: Record<string, string>; entidades: { a: number; b: number }; empresas: { e1: string } };
    Object.assign(process.env, lab.env);
    // HOSTINGER-03: con el perfil de homologación el proceso de PRUEBA (no la aplicación) activa el latch en memoria; la guarda `exigirPerfilHomologacion` sigue comprobando en CADA uso la identidad real
    // (hom_sintetico/hom_app, MariaDB 11.8.9), la marca persistida de procedencia sintética y la del motor de laboratorio. No cambia nada de la aplicación ni de sus guardas.
    if (lab.env.MIL_LAB_PERFIL === "homologacion-servidor") (await import("@/lib/homologacion/estado")).activarHomologacion();
    state.pool = mysql.createPool({ host: lab.env.DB_HOST, port: Number(lab.env.DB_PORT), user: lab.env.DB_USER, password: lab.env.DB_PASSWORD, database: lab.env.DB_NAME, connectionLimit: 8, dateStrings: true, ...(process.env.REP_LAB_SIN_TLS === "SI" ? { ssl: undefined } : {}) });
    const p = state.pool as Pool;
    const q = async (s: string, a: unknown[] = []) => (await p.query<RowDataPacket[]>(s, a))[0];
    const emp = Number((await q("SELECT id FROM empresas WHERE slug=?", [lab.empresas.e1]))[0].id), A = lab.entidades.a, B = lab.entidades.b;
    const admin = Number((await q("SELECT id FROM usuarios WHERE username='lab.admin'"))[0].id), aprob = Number((await q("SELECT id FROM usuarios WHERE username='lab.aprobador'"))[0].id);
    const ambA = { empresaId: emp, entidadId: A }, ca = { entidadId: A, usuarioId: admin, admin: false };
    const cliTms = Number((await q("SELECT cliente_tms_id c FROM rep_reportes ORDER BY id LIMIT 1"))[0].c);
    expect(String((await q("SELECT estado FROM rep_reportes ORDER BY id LIMIT 1"))[0].estado)).toBe("APROBADO");

    // B1 REAL: autoridades y asignaciones (admin gestiona y aprueba en A y B; aprobador solo aprueba en A)
    await p.query("INSERT IGNORE INTO usuario_empresa(usuario_id,empresa_id) VALUES (?,?),(?,?)", [admin, emp, aprob, emp]);
    await p.query("INSERT IGNORE INTO cont_fiscal_autoridades(empresa_id,usuario_id,activa) VALUES (?,?,1),(?,?,1)", [emp, admin, emp, aprob]);
    for (const [ent, u, ges] of [[A, admin, 1], [B, admin, 1], [A, aprob, 0]] as const) await p.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (?,?,?,1,?,1,?,1) ON DUPLICATE KEY UPDATE vigente=1,puede_consultar=1,puede_gestionar=VALUES(puede_gestionar),puede_aprobar=1", [emp, ent, u, admin, ges]);
    await p.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (?,?,?,1) ON DUPLICATE KEY UPDATE vigente=1", [emp, cliTms, A]);
    await p.query("INSERT IGNORE INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (?,'HABILITADO',1,?)", [emp, admin]);
    await p.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=? WHERE id IN (SELECT plan_id FROM rep_reporte_lineas WHERE vigente=1)", [A]);

    // Ejercicio/período/control de libro de la entidad A y B
    for (const ent of [A, B]) {
      const [e] = await p.query<ResultSetHeader>("INSERT INTO cont_ejercicios (empresa_id, entidad_id, codigo, fecha_inicio, fecha_fin, estado, creado_por) VALUES (?,?,'EJ2026','2026-01-01','2026-12-31','CONFIGURADO',?)", [emp, ent, admin]);
      await p.query("INSERT INTO cont_periodos (empresa_id,entidad_id,ejercicio_id,codigo,orden,fecha_inicio,fecha_fin,estado,creado_por) VALUES (?,?,?,'2026-12',12,'2026-12-01','2026-12-31','ABIERTO',?)", [emp, ent, e.insertId, admin]);
      await p.query("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (?,?,'ACTIVO',NOW())", [emp, ent]);
    }
    // Cuentas, roles y clasificación (SINTÉTICOS)
    const cta = async (codigo: string, nombre: string, tipo: string) => Number((await p.query<ResultSetHeader>("INSERT INTO cont_cuentas(empresa_id,entidad_id,codigo,nombre,tipo) VALUES (?,?,?,?,?)", [emp, A, codigo, nombre, tipo]))[0].insertId);
    const K = { banco: await cta("1101", "Banco (sintética)", "Activo"), transito: await cta("1105", "Banco en tránsito (sintética)", "Activo"), cxc: await cta("1201", "Clientes", "Activo"), ventas: await cta("4101", "Ventas de servicios", "Ingreso"), ventasB: await cta("4102", "Ventas de bienes", "Ingreso"), iva: await cta("2201", "IVA por pagar", "Pasivo") };
    for (const [rol, id] of [["CLIENTES", K.cxc], ["VENTAS_SERVICIOS", K.ventas], ["VENTAS_BIENES", K.ventasB], ["IVA_POR_PAGAR", K.iva], ["BANCOS", K.banco], ["TRANSITO_BANCARIO", K.transito]] as const) await p.query("INSERT INTO cont_cuentas_rol(empresa_id,entidad_id,rol,cuenta_id) VALUES (?,?,?,?)", [emp, A, rol, id]);
    await guardarClasificacion(emp, "prep", ca, [{ cuentaId: K.cxc, grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: K.banco, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: K.transito, grupo: "ACTIVO", seccion: "Corriente" },
      { cuentaId: K.ventas, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.ventasB, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.iva, grupo: "PASIVO", seccion: "Corriente", flujoCategoria: "OPERACION" }]);
    // Regla del cobro CxC (sintética, solo laboratorio) con el escritor real
    const c = await p.getConnection();
    try { await c.beginTransaction(); await definirReglaTx(c, emp, ca, { tipo: ORIGENES_INGRESO.CXC_COBRO.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: ORIGENES_INGRESO.CXC_COBRO.regla as never }); await c.commit(); } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
    // Emisor FEL simulado (MOCK)
    const [em] = await p.execute<ResultSetHeader>("INSERT INTO fel_emisores (empresa_id, entidad_id, modo) VALUES (?,?,'TEST')", [emp, A]);
    await p.execute("INSERT INTO fel_emisor_ambientes (empresa_id, emisor_id, ambiente, proveedor, nit_emisor, nombre_fiscal) VALUES (?,?, 'TEST','MOCK','NIT-PRUEBA-EMISOR','Emisor de prueba')", [emp, em.insertId]);
    // Permisos de módulo del usuario sintético y módulos de la empresa
    for (const m of ["cxc_cuentas", "cxc_cobros", "cxc_anular_cobro", "facturacion", "contabilidad", "contabilidad_diario", "contabilidad_mayor", "contabilidad_balance", "tes_bancos", "tes_conciliacion", "tes_autorizar", "tes_politica", "facturacion_confirmar_banco", "facturacion_ver_confirmaciones_bancarias"])
      await p.query("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT ?, NULL, ?, 1, 1, 1, 0 WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=? AND empresa_id IS NULL AND modulo=?)", [admin, m, admin, m]);
    // Aprobador independiente de la política de crédito (no es quien la solicita): solo módulos de cartera
    for (const m of ["cxc_cuentas", "cxc_cobros"])
      await p.query("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT ?, NULL, ?, 1, 1, 1, 0 WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=? AND empresa_id IS NULL AND modulo=?)", [aprob, m, aprob, m]);
    // Tesorería: cuenta bancaria y política de contabilización de laboratorio
    const banco = (await crearCuentaBancaria(ambA, { id: admin }, { cuentaContableId: K.banco, banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    await guardarPolitica(ambA, { id: admin }, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
    writeFileSync("/tmp/rep-lab/integrado-insumos.json", JSON.stringify({ empresaId: emp, entidadA: A, entidadB: B, admin, aprobador: aprob, clienteTms: cliTms, bancoId: banco, cuentas: K }, null, 1));
    await p.end();
  }, 240000);
});
