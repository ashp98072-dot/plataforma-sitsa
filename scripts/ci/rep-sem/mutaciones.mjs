// REP-SEM — pruebas de MUTACIÓN del arnés (REP-H03). Para cada sabotaje deliberado (quitar una restricción o inyectar un
// error) el arnés DEBE fallar en las pruebas esperadas; si una mutación «sobrevive», el arnés no es confiable.
// Solo bases sintéticas desechables creadas por lib/entorno.mjs (cada mutación usa su propia base nueva).
// Uso: REP_ARNES_DESTRUCTIVO=SI node scripts/ci/rep-sem/mutaciones.mjs [--salida=artifacts/rep-sem]
import { mkdirSync, writeFileSync } from "node:fs";
import { crearEntorno, eliminarEntorno, instalarModelo, conectar, exigirEntornoDesechable } from "./lib/entorno.mjs";
import { ejecutarPruebas } from "./arnes.mjs";

const MUTACIONES = [
  { id: "M01", sql: "ALTER TABLE rep_reporte_lineas DROP INDEX uq_replin_plan_vigente", fallan: ["T1", "T7"], desc: "sin UNIQUE de viaje vigente" },
  { id: "M02", sql: "ALTER TABLE rep_reporte_lineas DROP FOREIGN KEY fk_replin_plan", fallan: ["T2"], desc: "sin FK compuesta línea→viaje" },
  { id: "M03", sql: "ALTER TABLE rep_linea_facturas DROP FOREIGN KEY fk_replf_factura", fallan: ["T11"], desc: "sin FK compuesta vínculo→factura (REP-H01)" },
  { id: "M04", sql: "ALTER TABLE rep_operaciones DROP FOREIGN KEY fk_repop_factura", fallan: ["T12"], desc: "sin FK compuesta operación→factura (REP-H01)" },
  { id: "M05", sql: "ALTER TABLE rep_tarifas DROP INDEX uq_reptar_sin_traslape", fallan: ["T3", "T8"], desc: "sin WITHOUT OVERLAPS" },
  { id: "M06", sql: "ALTER TABLE rep_reporte_lineas DROP CONSTRAINT ck_replin_ajuste", fallan: ["T4"], desc: "sin CHECK de ajuste" },
  { id: "M07", sql: "ALTER TABLE rep_linea_facturas DROP FOREIGN KEY fk_replf_reporte", fallan: ["T11"], desc: "sin FK vínculo→reporte/entidad" },
  { id: "M08", sql: "ALTER TABLE rep_reportes DROP FOREIGN KEY fk_reprep_entidad_admitida", fallan: ["T10"], desc: "sin FK de entidad admitida" },
  { id: "M09", sql: "ALTER TABLE rep_reportes DROP FOREIGN KEY fk_reprep_plantilla", fallan: ["T10"], desc: "plantilla sin coherencia de cliente" },
  { id: "M10", sql: "ALTER TABLE fact_factura_viajes ADD INDEX idx_mut_plan (plan_id), DROP INDEX uq_factviaje_plan", fallan: ["T13"], desc: "sin UNIQUE(plan_id) de facturación" },
  { id: "M11", sql: "ALTER TABLE rep_linea_facturas DROP FOREIGN KEY fk_replf_operacion", fallan: ["T11"], desc: "sin FK vínculo→operación" },
  { id: "M12", sql: "ALTER TABLE rep_linea_facturas DROP INDEX uq_replf_linea_vigente", fallan: ["T11"], desc: "sin UNIQUE de vínculo vigente" },
  { id: "M13", sql: "ALTER TABLE rep_reportes DROP INDEX uq_reprep_clave", fallan: ["T5"], desc: "sin idempotencia de creación" },
  { id: "M14", sql: "ALTER TABLE rep_reporte_lineas DROP FOREIGN KEY fk_replin_tarifa", fallan: ["T10"], desc: "tarifa sin coherencia de cliente" },
  { id: "M15", sql: "ALTER TABLE rep_reporte_lineas DROP FOREIGN KEY fk_replin_categoria", fallan: ["T10"], desc: "categoría sin coherencia de plantilla" },
  { id: "M16", sql: "ALTER TABLE rep_operaciones DROP INDEX uq_repop_clave", fallan: ["T5"], desc: "sin idempotencia de operaciones" },
  // Sabotajes del propio arnés (se inyectan en las sesiones concurrentes)
  { id: "H01", inyectar: "sesion-falla", fallan: ["T7"], desc: "una sesión concurrente falla con error inesperado" },
  { id: "H02", inyectar: "orden-inverso", fallan: ["T9"], desc: "bloqueo en orden inverso provoca deadlock" },
];

export async function ejecutarMutaciones({ salida = "artifacts/rep-sem", solo } = {}) {
  mkdirSync(salida, { recursive: true });
  const informe = [];
  // Línea base: sin mutar, todo debe pasar (si no, las «fallas esperadas» no significarían nada).
  const base = await crearEntorno({ modo: "stubs", salida }); instalarModelo(base.db);
  const rb = await ejecutarPruebas({ ...base, modo: "stubs" }); await eliminarEntorno(base);
  const baseMala = rb.filter((r) => !r.ok);
  informe.push({ id: "BASE", desc: "sin mutación", ok: baseMala.length === 0, detalle: baseMala.map((r) => `${r.id}: ${r.detalle ?? ""}`).join(" | ") });
  for (const m of MUTACIONES) {
    if (solo && !solo.includes(m.id)) continue;
    const e = await crearEntorno({ modo: "stubs", salida });
    try {
      instalarModelo(e.db);
      if (m.sql) {
        await exigirEntornoDesechable(e.db, e.token);
        const c = await conectar(e.db);
        try { await c.query(m.sql); }
        catch (err) { informe.push({ id: m.id, desc: m.desc, ok: false, detalle: `mutación no aplicable: ${err.message}` }); continue; }
        finally { await c.end(); }
      }
      const rs = await ejecutarPruebas({ ...e, modo: "stubs", soloIds: m.fallan, inyectar: m.inyectar });
      const sobrevivieron = rs.filter((r) => r.ok).map((r) => r.id);
      const ejecutadas = rs.map((r) => r.id);
      const faltan = m.fallan.filter((id) => !ejecutadas.includes(id));
      informe.push({ id: m.id, desc: m.desc, ok: sobrevivieron.length === 0 && faltan.length === 0, detalle: sobrevivieron.length ? `SOBREVIVIÓ en ${sobrevivieron.join(",")}` : faltan.length ? `no se ejecutó ${faltan.join(",")}` : `detectada por ${rs.map((r) => r.id).join(",")}` });
    } finally { await eliminarEntorno(e).catch(() => {}); }
  }
  return informe;
}

async function principal() {
  const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
  const salida = arg.salida || "artifacts/rep-sem";
  try {
    const informe = await ejecutarMutaciones({ salida, solo: arg.solo?.split(",") });
    for (const r of informe) console.log(`${r.ok ? "OK   " : "FALLA"} ${r.id} ${r.desc} — ${r.detalle}`);
    writeFileSync(`${salida}/mutaciones.json`, JSON.stringify(informe, null, 2));
    const malas = informe.filter((r) => !r.ok);
    console.log(`\nMutaciones: ${informe.length - malas.length} detectadas/correctas, ${malas.length} fallas del arnés`);
    process.exitCode = malas.length ? 1 : 0;
  } catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 2; }
}
if (import.meta.url === `file://${process.argv[1]}`) principal();
