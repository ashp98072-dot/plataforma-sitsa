// REP-SEM — compatibilidad con el servidor y guardas del entorno (F1 / REP-H03). Solo bases sintéticas desechables.
// Uso: REP_ARNES_DESTRUCTIVO=SI [REP_VERSION_ESPERADA=11.8.9] node scripts/ci/rep-sem/compat.mjs --modo=stubs|real [--salida=artifacts/rep-sem]
// Salida: 0 todo correcto · 1 hay comprobaciones fallidas · 2 error de preparación.
import { mkdirSync, writeFileSync } from "node:fs";
import {
  crearEntorno, eliminarEntorno, instalarModelo, instalarModeloSeguro, huellasReferencia, huellaTabla, conectar,
  exigirEntornoDesechable, ErrorGuarda, ErrorEsquemaIncompatible,
} from "./lib/entorno.mjs";

const resultados = [];
const comprobar = async (id, nombre, fn) => {
  try { const detalle = await fn(); resultados.push({ id, nombre, ok: true, detalle: detalle ?? "" }); }
  catch (e) { resultados.push({ id, nombre, ok: false, detalle: String(e.message).slice(0, 400) }); }
};
const exigir = (cond, msg) => { if (!cond) throw new Error(msg); };
const rechazaConGuarda = async (fn) => { try { await fn(); } catch (e) { if (e instanceof ErrorGuarda) return e.message; throw e; } throw new Error("la guarda NO rechazó la operación"); };

async function sonda(db) {
  const c = await conectar(db);
  try {
    const v = async (n) => { try { const [[r]] = await c.query(`SELECT @@GLOBAL.${n} v`); return String(r.v); } catch { return "(no existe)"; } };
    const [[ver]] = await c.query("SELECT VERSION() v, @@version_comment vc");
    const [[fk]] = await c.query("SELECT @@foreign_key_checks v");
    const [[ses0]] = await c.query("SELECT @@sql_mode m");
    let iso = "(desconocido)";
    for (const n of ["transaction_isolation", "tx_isolation"]) { try { const [[r]] = await c.query(`SELECT @@${n} v`); iso = String(r.v); break; } catch { /* variable inexistente en esta versión */ } }
    const ses = { m: ses0.m, i: iso };
    return {
      version: ver.v, version_comment: ver.vc, sql_mode: ses.m, aislamiento_por_defecto: ses.i, foreign_key_checks: Number(fk.v),
      innodb_strict_mode: await v("innodb_strict_mode"), innodb_snapshot_isolation: await v("innodb_snapshot_isolation"),
      innodb_lock_wait_timeout: await v("innodb_lock_wait_timeout"), lower_case_table_names: await v("lower_case_table_names"),
    };
  } finally { await c.end(); }
}

async function principal() {
  const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
  const modo = arg.modo || "stubs"; const salida = arg.salida || "artifacts/rep-sem";
  mkdirSync(salida, { recursive: true });
  let e;
  try {
    e = await crearEntorno({ modo, salida });
    // C1 — sonda del servidor
    let info;
    await comprobar("C1", "Versión exacta y variables del servidor", async () => {
      info = await sonda(e.db);
      writeFileSync(`${salida}/sonda-servidor-${modo}.json`, JSON.stringify(info, null, 2));
      if (process.env.REP_VERSION_ESPERADA) exigir(info.version.startsWith(process.env.REP_VERSION_ESPERADA), `versión ${info.version}, se esperaba ${process.env.REP_VERSION_ESPERADA}`);
      exigir(info.foreign_key_checks === 1, "FOREIGN_KEY_CHECKS debe estar activo");
      exigir(/STRICT_TRANS_TABLES|STRICT_ALL_TABLES/.test(info.sql_mode), `sql_mode sin modo estricto: ${info.sql_mode}`);
      return `${info.version} · sql_mode=${info.sql_mode} · strict=${info.innodb_strict_mode} · snapshot_isolation=${info.innodb_snapshot_isolation} · aislamiento=${info.aislamiento_por_defecto}`;
    });
    // C2 — instalación del modelo y repetición idempotente (estructura idéntica)
    const referencia = await huellasReferencia({ salida });
    await comprobar("C2", "Instalación y ejecución repetida del instalador", async () => {
      instalarModelo(e.db);
      const c = await conectar(e.db);
      try {
        const antes = {}; for (const n of Object.keys(referencia)) antes[n] = await huellaTabla(c, e.db, n);
        instalarModelo(e.db); instalarModelo(e.db);
        for (const n of Object.keys(referencia)) exigir((await huellaTabla(c, e.db, n)) === antes[n], `la estructura de ${n} cambió al repetir el instalador`);
        const [[r]] = await c.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=? AND table_name LIKE 'rep\\_%' AND table_name<>'rep_arnes_identidad'", [e.db]);
        exigir(Number(r.n) === Object.keys(referencia).length, `tablas rep_* = ${r.n}, esperadas ${Object.keys(referencia).length}`);
        return `${r.n} tablas, estructura estable tras 3 ejecuciones`;
      } finally { await c.end(); }
    });
    // C3 — objetos críticos creados (columnas generadas, período, restricciones)
    await comprobar("C3", "Índices, columnas generadas, período, CHECK y FKs compuestas creados", async () => {
      const c = await conectar(e.db);
      try {
        const q = async (sql) => (await c.query(sql, [e.db]))[0];
        const gen = await q("SELECT table_name t, column_name n FROM information_schema.columns WHERE table_schema=? AND generation_expression IS NOT NULL AND table_name LIKE 'rep\\_%'");
        exigir(gen.length === 2, `columnas generadas ${gen.length}, esperadas 2 (plan_vigente_id, linea_vigente_id)`);
        const fks = await q("SELECT COUNT(*) n FROM information_schema.referential_constraints WHERE constraint_schema=? AND table_name LIKE 'rep\\_%'");
        const chk = await q("SELECT COUNT(*) n FROM information_schema.check_constraints WHERE constraint_schema=? AND table_name LIKE 'rep\\_%'");
        const per = await q("SELECT COUNT(*) n FROM information_schema.key_period_usage WHERE table_schema=?").catch(() => [{ n: -1 }]);
        exigir(Number(fks[0].n) >= 30, `FKs ${fks[0].n}`); exigir(Number(chk[0].n) >= 15, `CHECK ${chk[0].n}`);
        return `generadas=${gen.length} · FKs=${fks[0].n} · CHECK=${chk[0].n} · period_usage=${per[0].n}`;
      } finally { await c.end(); }
    });
    // C4 — esquema preexistente incompatible: se detecta y NO se modifica nada
    await comprobar("C4", "Detección de esquema preexistente incompatible (sin modificar nada)", async () => {
      const x = await crearEntorno({ modo, salida });
      try {
        const c = await conectar(x.db);
        try {
          await c.query("CREATE TABLE rep_reportes (id INT PRIMARY KEY, columna_ajena VARCHAR(10))");
          const antes = await huellaTabla(c, x.db, "rep_reportes");
          let ok = false;
          try { await instalarModeloSeguro(x.db, referencia); } catch (err) { ok = err instanceof ErrorEsquemaIncompatible && err.tablas.includes("rep_reportes"); if (!ok) throw err; }
          exigir(ok, "el instalador seguro NO detectó la tabla incompatible");
          exigir((await huellaTabla(c, x.db, "rep_reportes")) === antes, "la tabla preexistente fue modificada");
          const [[r]] = await c.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=? AND table_name LIKE 'rep\\_%' AND table_name<>'rep_arnes_identidad'", [x.db]);
          exigir(Number(r.n) === 1, `se crearon tablas nuevas pese a la incompatibilidad (${r.n})`);
          return "abortó con ErrorEsquemaIncompatible, 1 tabla (la preexistente) intacta";
        } finally { await c.end(); }
      } finally { await eliminarEntorno(x); }
    });
    // C5 — guardas de identidad
    const x = await crearEntorno({ modo: "stubs", salida });
    const guardas = [
      ["G1", "token incorrecto", () => exigirEntornoDesechable(x.db, "0".repeat(32))],
      ["G2", "nombre de base no permitido", () => exigirEntornoDesechable("rep_test", x.token)],
      ["G3", "nombre con prefijo correcto pero no hexadecimal", () => exigirEntornoDesechable("rep_sem_arnes_zzzzzzzzzzzz", x.token)],
      ["G4", "sin REP_ARNES_DESTRUCTIVO", async () => { const p = process.env.REP_ARNES_DESTRUCTIVO; delete process.env.REP_ARNES_DESTRUCTIVO; try { await exigirEntornoDesechable(x.db, x.token); } finally { process.env.REP_ARNES_DESTRUCTIVO = p; } }],
      ["G5", "token ausente", () => exigirEntornoDesechable(x.db, "")],
    ];
    for (const [id, nombre, fn] of guardas) await comprobar(id, `Guarda rechaza: ${nombre}`, async () => rechazaConGuarda(fn));
    await comprobar("G6", "Guarda rechaza marcador vencido", async () => {
      const c = await conectar(x.db); try { await c.query("UPDATE rep_arnes_identidad SET creado_en = NOW() - INTERVAL 7 HOUR"); } finally { await c.end(); }
      return rechazaConGuarda(() => exigirEntornoDesechable(x.db, x.token));
    });
    await comprobar("G7", "Guarda rechaza servidor con marcador de otro host", async () => {
      const c = await conectar(x.db); try { await c.query("UPDATE rep_arnes_identidad SET creado_en = NOW(), hostname = 'otro-servidor'"); } finally { await c.end(); }
      return rechazaConGuarda(() => exigirEntornoDesechable(x.db, x.token));
    });
    await comprobar("G8", "Guarda rechaza base sin marcador", async () => {
      const c = await conectar(undefined);
      const nombre = `rep_sem_arnes_${"a1b2c3d4e5f6"}`;
      try { await c.query(`CREATE DATABASE \`${nombre}\``); return await rechazaConGuarda(() => exigirEntornoDesechable(nombre, x.token)); }
      finally { await c.query(`DROP DATABASE IF EXISTS \`${nombre}\``).catch(() => {}); await c.end(); }
    });
    await comprobar("G9", "Guarda rechaza si el servidor contiene bases ajenas al arnés", async () => {
      const c = await conectar(undefined);
      const ajena = "produccion_simulada_no_tocar";
      try {
        const c2 = await conectar(x.db); try { await c2.query("UPDATE rep_arnes_identidad SET creado_en = NOW(), hostname = @@hostname"); } finally { await c2.end(); }
        await c.query(`CREATE DATABASE \`${ajena}\``);
        return await rechazaConGuarda(() => exigirEntornoDesechable(x.db, x.token));
      } finally { await c.query(`DROP DATABASE IF EXISTS \`${ajena}\``).catch(() => {}); await c.end(); }
    });
    // Restaurar el marcador solo para poder limpiar la base de la sección de guardas
    { const c = await conectar(x.db); try { await c.query("UPDATE rep_arnes_identidad SET creado_en = NOW(), hostname = @@hostname"); } finally { await c.end(); } }
    await eliminarEntorno(x);
  } catch (err) {
    console.error(`ERROR de preparación: ${err.message}`); process.exitCode = 2;
  } finally { if (e) await eliminarEntorno(e).catch(() => {}); }
  for (const r of resultados) console.log(`${r.ok ? "OK   " : "FALLA"} ${r.id} ${r.nombre}${r.detalle ? ` — ${r.detalle}` : ""}`);
  writeFileSync(`${salida}/compat-${modo}.json`, JSON.stringify(resultados, null, 2));
  const malas = resultados.filter((r) => !r.ok);
  console.log(`\nCompatibilidad (${modo}): ${resultados.length - malas.length} OK, ${malas.length} fallas`);
  if (!process.exitCode) process.exitCode = malas.length ? 1 : 0;
}
principal();
