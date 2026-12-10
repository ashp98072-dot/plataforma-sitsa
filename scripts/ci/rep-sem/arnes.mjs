// REP-SEM — arnés de pruebas de base de datos (borrador). Solo bases sintéticas DESECHABLES creadas por lib/entorno.mjs.
// Uso:   REP_ARNES_DESTRUCTIVO=SI node scripts/ci/rep-sem/arnes.mjs --modo=stubs|real [--salida=artifacts/rep-sem]
// Salida: 0 todo correcto · 1 hay pruebas fallidas · 2 error de preparación o guarda de identidad · 3 plazo vencido.
//
// Criterios (REP-H03): una prueba NO pasa por ausencia de errores. Cada una declara el resultado esperado (código exacto de
// error y objeto que lo produce), las sesiones concurrentes se evalúan una por una (éxito/errno/plazo) y se comprueba el
// estado final de la base. Plazos máximos por sesión y por prueba; sin archivos temporales compartidos.
import { mkdirSync, writeFileSync } from "node:fs";
import { crearEntorno, eliminarEntorno, instalarModelo, conectar, conPlazo, esperarMs, fixtures, exigirEntornoDesechable, ErrorGuarda } from "./lib/entorno.mjs";
import { QUERIES_VERIFICACION } from "./verificaciones.mjs";

const PLAZO_SESION_MS = 20000;

// ------------------------------------------------------------------------------------------------------------------
// Utilidades de aserción
// ------------------------------------------------------------------------------------------------------------------
class Falla extends Error {}
const falla = (m) => { throw new Falla(m); };
const igual = (a, b, m) => { if (a !== b) falla(`${m}: esperado ${JSON.stringify(b)}, obtenido ${JSON.stringify(a)}`); };

/** Ejecuta `sql` y exige un error con `errno` exacto y, si se indica, uno de los objetos (restricción/índice) nombrados. */
async function errorEsperado(c, { errno, objeto }, sql, params = []) {
  try { await c.execute(sql, params); } catch (e) {
    if (e.errno !== errno) falla(`errno esperado ${errno}, obtenido ${e.errno} (${String(e.message).slice(0, 160)})`);
    const objs = objeto ? [].concat(objeto) : [];
    if (objs.length && !objs.some((o) => String(e.message).includes(o))) falla(`el error no proviene de ${objs.join("|")}: ${String(e.message).slice(0, 200)}`);
    return;
  }
  falla(`se esperaba error ${errno}${objeto ? ` (${[].concat(objeto).join("|")})` : ""} y la sentencia tuvo éxito`);
}
const exito = async (c, sql, params = []) => { const [r] = await c.execute(sql, params); return r; };
const uno = async (c, sql, params = []) => { const [r] = await c.query(sql, params); return r; };

// ------------------------------------------------------------------------------------------------------------------
// Sesiones concurrentes evaluadas individualmente
// ------------------------------------------------------------------------------------------------------------------
async function sesion(db, rol, fn, { inyectarFallo = false } = {}) {
  const t0 = Date.now(); let c;
  try {
    c = await conectar(db);
    await c.query("SET SESSION innodb_lock_wait_timeout = 10");
    await c.query("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
    return { rol, ...(await conPlazo(fn(c, { inyectarFallo }), PLAZO_SESION_MS, rol)) };
  } catch (e) {
    return { rol, ok: false, errno: e.errno ?? null, code: e.code ?? null, plazo: !!e.plazo, msg: String(e.message).slice(0, 200), ms: Date.now() - t0 };
  } finally { try { c?.destroy(); } catch { /* ya cerrada */ } }
}

/** Lanza varias sesiones a la vez (compuerta común) y devuelve sus resultados en el mismo orden. */
async function carrera(db, sesiones, opciones) {
  let abrir; const compuerta = new Promise((r) => { abrir = r; });
  const tareas = sesiones.map(([rol, fn]) => sesion(db, rol, async (c, o) => { await compuerta; return fn(c, o); }, opciones));
  setTimeout(abrir, 150);
  return Promise.all(tareas);
}
const resumen = (rs) => rs.map((r) => `${r.rol}:${r.ok ? "ok" : `err${r.errno ?? (r.plazo ? "PLAZO" : "?")}`}`).join(" ");
const soloErrno = (rs, admitidos) => {
  const malos = rs.filter((r) => !r.ok && !admitidos.includes(r.errno));
  if (malos.length) falla(`errores no admitidos: ${malos.map((r) => `${r.rol}=${r.errno ?? "?"}${r.plazo ? "(PLAZO)" : ""} ${r.msg ?? ""}`).join(" | ")}`);
};

// ------------------------------------------------------------------------------------------------------------------
// Escenario común
// ------------------------------------------------------------------------------------------------------------------
async function escenario(c, modo) {
  const F = fixtures(c, modo); const E = {};
  E.A = await F.empresa(); E.B = await F.empresa();
  E.uA = await F.usuario(); E.uB = await F.usuario();
  E.cliA1 = await F.clienteTms(E.A); E.cliA2 = await F.clienteTms(E.A); E.cliB1 = await F.clienteTms(E.B);
  E.ccA1 = await F.clienteComercial(E.A, E.cliA1); E.ccA2 = await F.clienteComercial(E.A, E.cliA2); E.ccB1 = await F.clienteComercial(E.B, E.cliB1);
  E.entA1 = await F.entidad(E.A); E.entA2 = await F.entidad(E.A); E.entA3 = await F.entidad(E.A); E.entB1 = await F.entidad(E.B);
  E.pltA1 = await F.plantilla(E.A, E.cliA1); E.pltA2 = await F.plantilla(E.A, E.cliA2); E.pltB1 = await F.plantilla(E.B, E.cliB1);
  await F.plantillaEntidad(E.A, E.pltA1, E.entA1); await F.plantillaEntidad(E.A, E.pltA1, E.entA2);
  await F.plantillaEntidad(E.A, E.pltA2, E.entA1); await F.plantillaEntidad(E.B, E.pltB1, E.entB1);
  E.catOk = await F.categoria(E.A); E.catNo = await F.categoria(E.A);
  await F.plantillaCategoria(E.A, E.pltA1, E.catOk);
  E.repA1 = await F.reporte({ empresa: E.A, cliente: E.cliA1, plantilla: E.pltA1, entidad: E.entA1, usuario: E.uA });
  E.repA2 = await F.reporte({ empresa: E.A, cliente: E.cliA1, plantilla: E.pltA1, entidad: E.entA1, usuario: E.uA });
  E.repA3 = await F.reporte({ empresa: E.A, cliente: E.cliA1, plantilla: E.pltA1, entidad: E.entA2, usuario: E.uA });
  E.repB1 = await F.reporte({ empresa: E.B, cliente: E.cliB1, plantilla: E.pltB1, entidad: E.entB1, usuario: E.uB });
  E.facA1 = await F.factura(E.A, E.entA1, E.ccA1, E.uA); E.facA2e = await F.factura(E.A, E.entA2, E.ccA1, E.uA);
  E.facB1 = await F.factura(E.B, E.entB1, E.ccB1, E.uB);
  E.F = F; return E;
}

// ------------------------------------------------------------------------------------------------------------------
// Pruebas
// ------------------------------------------------------------------------------------------------------------------
const pruebas = [];
const prueba = (id, nombre, fn) => pruebas.push({ id, nombre, fn });
const LF = "INSERT INTO rep_linea_facturas(empresa_id,entidad_id,reporte_id,linea_id,factura_id,operacion_id,monto_facturado,creado_por) VALUES (?,?,?,?,?,?,100,1)";
const OP = "INSERT INTO rep_operaciones(empresa_id,entidad_id,tipo,clave,huella,reporte_id,factura_id,usuario_id) VALUES (?,?,'FACTURAR',?,'h',?,?,1)";
const clave = () => `op-${Math.random().toString(36).slice(2)}${Date.now()}`;

// T1 — unicidad del viaje vigente conservando historial
prueba("T1", "Un viaje vigente en un solo reporte; retirar conserva el historial", async (c, E, ctx) => {
  const F = E.F, p = await F.plan(E.A, E.cliA1);
  const l1 = await F.linea({ empresa: E.A, reporte: E.repA1, cliente: E.cliA1, plantilla: E.pltA1, plan: p, usuario: E.uA });
  await errorEsperado(c, { errno: 1062, objeto: "uq_replin_plan_vigente" },
    "INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por) VALUES (?,?,?,?,?,'x','2026-12-07','Cerrado',NOW(),'TARIFA_FIJA',1,1,1)",
    [E.A, E.repA2, E.cliA1, E.pltA1, p]);
  await exito(c, "UPDATE rep_reporte_lineas SET vigente=0,retirada_motivo='cambio',retirada_por=? WHERE id=?", [E.uA, l1]);
  await F.linea({ empresa: E.A, reporte: E.repA2, cliente: E.cliA1, plantilla: E.pltA1, plan: p, usuario: E.uA });
  const [r] = await uno(c, "SELECT COUNT(*) n, SUM(vigente) v FROM rep_reporte_lineas WHERE plan_id=?", [p]);
  igual(`${r.n}/${r.v}`, "2/1", "historial (filas/vigentes)");
  await F.linea({ empresa: E.A, reporte: E.repA1, cliente: E.cliA1, plantilla: E.pltA1, plan: p, usuario: E.uA, vigente: 0 });
  igual(Number((await uno(c, "SELECT COUNT(*) n FROM rep_reporte_lineas WHERE plan_id=?", [p]))[0].n), 3, "líneas retiradas coexisten");
});

// T2 — aislamiento por empresa
prueba("T2", "Referencias entre empresas rechazadas por la base", async (c, E) => {
  const F = E.F, pB = await F.plan(E.B, E.cliB1);
  await errorEsperado(c, { errno: 1452, objeto: "fk_replin_plan" },
    "INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por) VALUES (?,?,?,?,?,'x','2026-12-07','Cerrado',NOW(),'TARIFA_FIJA',1,1,1)",
    [E.A, E.repA1, E.cliA1, E.pltA1, pB]);
  const rep = (cli, plt, ent) => errorEsperado(c, { errno: 1452, objeto: ["fk_reprep_cliente", "fk_reprep_plantilla", "fk_reprep_entidad", "fk_reprep_entidad_admitida"] },
    "INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,entidad_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES (?,?,?,?,'2026-12-07','2026-12-11',?,'h',1)", [E.A, cli, plt, ent, clave().padEnd(20, "x")]);
  await rep(E.cliB1, E.pltA1, E.entA1); // cliente de otra empresa
  await rep(E.cliA1, E.pltB1, E.entA1); // plantilla de otra empresa
  await rep(E.cliA1, E.pltA1, E.entB1); // entidad de otra empresa
});

// T3 — vigencias de tarifa
prueba("T3", "Vigencias de tarifa: contiguas, traslape, cierre y apertura", async (c, E) => {
  const T = (ruta, tam, modo, monto, d, h) => ["INSERT INTO rep_tarifas(empresa_id,cliente_tms_id,ruta_id,tamano_codigo,modo,monto,vigente_desde,vigente_hasta_excl) VALUES (?,?,?,?,?,?,?,?)", [E.A, E.cliA1, ruta, tam, modo, monto, d, h]];
  const r = 900; // determinista (fuera del rango 80000+ que usa T8)
  await exito(c, ...T(r, "5T", "FIJA", 1320, "2026-01-01", "2026-09-28"));
  await exito(c, ...T(r, "5T", "FIJA", 1425, "2026-09-28", "9999-12-31"));
  await errorEsperado(c, { errno: 1062, objeto: "uq_reptar_sin_traslape" }, ...T(r, "5T", "FIJA", 1500, "2026-12-01", "2027-01-01"));
  await exito(c, ...T(r, "10T", "FIJA", 1600, "2026-09-28", "9999-12-31")); // otro tamaño: no traslapa
  await exito(c, ...T(r, "5T", "POR_KM", 9.37, "2026-01-01", "9999-12-31")); // otro modo: no traslapa
  await errorEsperado(c, { errno: 4025, objeto: "ck_reptar_monto" }, ...T(r + 1, "5T", "FIJA", 0, "2026-01-01", "2026-02-01"));
  await errorEsperado(c, { errno: 4025, objeto: ["vigencia", "ck_reptar_periodo"] }, ...T(r + 1, "5T", "FIJA", 5, "2026-02-01", "2026-02-01"));
  const en = async (f) => (await uno(c, "SELECT monto FROM rep_tarifas WHERE empresa_id=? AND cliente_tms_id=? AND ruta_id=? AND tamano_codigo='5T' AND modo='FIJA' AND ? >= vigente_desde AND ? < vigente_hasta_excl", [E.A, E.cliA1, r, f, f]))[0]?.monto;
  igual(String(await en("2026-09-27")), "1320.0000", "tarifa al 27-sep"); igual(String(await en("2026-09-28")), "1425.0000", "tarifa al 28-sep");
  await exito(c, "UPDATE rep_tarifas SET vigente_hasta_excl='2026-12-15' WHERE empresa_id=? AND cliente_tms_id=? AND ruta_id=? AND tamano_codigo='5T' AND monto=1425", [E.A, E.cliA1, r]);
  await exito(c, ...T(r, "5T", "FIJA", 1500, "2026-12-15", "9999-12-31"));
  await errorEsperado(c, { errno: 1062, objeto: "uq_reptar_sin_traslape" }, "UPDATE rep_tarifas SET vigente_hasta_excl='9999-12-31' WHERE empresa_id=? AND cliente_tms_id=? AND ruta_id=? AND tamano_codigo='5T' AND monto=1425", [E.A, E.cliA1, r]);
});

// T4 — CHECK de coherencia
prueba("T4", "Restricciones CHECK de líneas y reportes", async (c, E) => {
  const F = E.F;
  const base = (p, { cols = "", vals = "", modo = "'TARIFA_FIJA'", mc = 100, mf = 100 } = {}) => [
    `INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,${cols ? cols + "," : ""}plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por) VALUES (?,?,?,?,?,${vals ? vals + "," : ""}'x','2026-12-07','Cerrado',NOW(),${modo},${mc},${mf},1)`,
    [E.A, E.repA1, E.cliA1, E.pltA1, p]];
  await errorEsperado(c, { errno: 4025, objeto: "ck_replin_ajuste" }, ...base(await F.plan(E.A, E.cliA1), { mc: 100, mf: 90 }));
  await errorEsperado(c, { errno: 4025, objeto: "ck_replin_retiro" }, ...base(await F.plan(E.A, E.cliA1), { cols: "vigente", vals: "0" }));
  await errorEsperado(c, { errno: 4025, objeto: "ck_replin_manual" }, ...base(await F.plan(E.A, E.cliA1), { modo: "'MANUAL_AUTORIZADO'", mc: 50, mf: 50 }));
  await errorEsperado(c, { errno: 4025, objeto: "ck_replin_montos" }, ...base(await F.plan(E.A, E.cliA1), { cols: "ajustada", vals: "1", mc: 100, mf: -1 }));
  const rep = await F.reporte({ empresa: E.A, cliente: E.cliA1, plantilla: E.pltA1, entidad: E.entA1, usuario: E.uA });
  await errorEsperado(c, { errno: 4025, objeto: "ck_reprep_aprobado" }, "UPDATE rep_reportes SET estado='APROBADO' WHERE id=?", [rep]);
  await errorEsperado(c, { errno: 4025, objeto: "ck_reprep_anulado" }, "UPDATE rep_reportes SET estado='ANULADO' WHERE id=?", [rep]);
  await errorEsperado(c, { errno: 4025, objeto: "ck_reprep_periodo" }, "INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES (?,?,?,'2026-12-11','2026-12-07',?,'h',1)", [E.A, E.cliA1, E.pltA1, clave().padEnd(20, "y")]);
});

// T5 — idempotencia
prueba("T5", "Idempotencia: claves de envío y de operación", async (c, E) => {
  const k = clave().padEnd(24, "z");
  const R = (emp, cli, plt) => ["INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES (?,?,?,'2026-12-07','2026-12-11',?,'h',1)", [emp, cli, plt, k]];
  await exito(c, ...R(E.A, E.cliA1, E.pltA1));
  await errorEsperado(c, { errno: 1062, objeto: "uq_reprep_clave" }, ...R(E.A, E.cliA1, E.pltA1));
  await exito(c, ...R(E.B, E.cliB1, E.pltB1)); // misma clave, otra empresa
  const k2 = clave(); await exito(c, OP, [E.A, E.entA1, k2, E.repA1, null]);
  await errorEsperado(c, { errno: 1062, objeto: "uq_repop_clave" }, OP, [E.A, E.entA1, k2, E.repA1, null]);
});

// T10 — coherencia (REP-H01)
prueba("T10", "Coherencia cliente/plantilla/entidad/tarifa/categoría", async (c, E) => {
  const F = E.F;
  const R = (cli, plt, ent, reemplaza) => ["INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,entidad_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por,reemplaza_reporte_id) VALUES (?,?,?,?,'2026-12-07','2026-12-11',?,'h',1,?)", [E.A, cli, plt, ent, clave().padEnd(24, "q"), reemplaza ?? null]];
  await errorEsperado(c, { errno: 1452, objeto: "fk_reprep_plantilla" }, ...R(E.cliA1, E.pltA2, E.entA1)); // plantilla de otro cliente
  await errorEsperado(c, { errno: 1452, objeto: "fk_reprep_entidad_admitida" }, ...R(E.cliA1, E.pltA1, E.entA3)); // entidad no admitida
  await errorEsperado(c, { errno: 1452, objeto: "fk_reprep_reemplaza" }, ...R(E.cliA2, E.pltA2, E.entA1, E.repA1)); // reemplaza reporte de otro cliente
  await exito(c, ...R(E.cliA1, E.pltA1, E.entA1, E.repA1)); // reemplazo legítimo
  const L = (rep, cli, plt, plan, cat, tar) => ["INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,categoria_id,tarifa_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por) VALUES (?,?,?,?,?,?,?,'x','2026-12-07','Cerrado',NOW(),'TARIFA_FIJA',1,1,1)", [E.A, rep, cli, plt, plan, cat ?? null, tar ?? null]];
  const tOtro = await F.tarifa(E.A, E.cliA2, 70001), tOk = await F.tarifa(E.A, E.cliA1, 70002);
  await errorEsperado(c, { errno: 1452, objeto: "fk_replin_reporte_cliente" }, ...L(E.repA1, E.cliA2, E.pltA1, await F.plan(E.A, E.cliA1)));
  await errorEsperado(c, { errno: 1452, objeto: "fk_replin_reporte_plantilla" }, ...L(E.repA1, E.cliA1, E.pltA2, await F.plan(E.A, E.cliA1)));
  await errorEsperado(c, { errno: 1452, objeto: "fk_replin_tarifa" }, ...L(E.repA1, E.cliA1, E.pltA1, await F.plan(E.A, E.cliA1), null, tOtro));
  await errorEsperado(c, { errno: 1452, objeto: "fk_replin_categoria" }, ...L(E.repA1, E.cliA1, E.pltA1, await F.plan(E.A, E.cliA1), E.catNo));
  await exito(c, ...L(E.repA1, E.cliA1, E.pltA1, await F.plan(E.A, E.cliA1), E.catOk, tOk)); // caso válido
});

// T11 — vínculos línea→factura (REP-H01, caso principal)
prueba("T11", "Vínculos a factura: empresa, entidad, reporte y línea coherentes", async (c, E) => {
  const F = E.F, p = await F.plan(E.A, E.cliA1), p3 = await F.plan(E.A, E.cliA1);
  const l1 = await F.linea({ empresa: E.A, reporte: E.repA1, cliente: E.cliA1, plantilla: E.pltA1, plan: p, usuario: E.uA });
  const l3 = await F.linea({ empresa: E.A, reporte: E.repA3, cliente: E.cliA1, plantilla: E.pltA1, plan: p3, usuario: E.uA });
  await errorEsperado(c, { errno: 1452, objeto: "fk_replf_factura" }, LF, [E.A, E.entA1, E.repA1, l1, E.facB1, null]);   // factura de OTRA EMPRESA
  await errorEsperado(c, { errno: 1452, objeto: "fk_replf_factura" }, LF, [E.A, E.entA1, E.repA1, l1, E.facA2e, null]);  // factura de OTRA ENTIDAD
  await errorEsperado(c, { errno: 1452, objeto: "fk_replf_reporte" }, LF, [E.A, E.entA2, E.repA1, l1, E.facA2e, null]);  // entidad ≠ la del reporte
  await errorEsperado(c, { errno: 1452, objeto: "fk_replf_linea" }, LF, [E.A, E.entA1, E.repA2, l1, E.facA1, null]);     // la línea es de otro reporte
  await errorEsperado(c, { errno: 1048 }, LF, [E.A, null, E.repA1, l1, E.facA1, null]);                                   // entidad obligatoria
  const op = await exito(c, OP, [E.A, E.entA1, clave(), E.repA1, null]);
  await errorEsperado(c, { errno: 1452, objeto: "fk_replf_operacion" }, LF, [E.A, E.entA2, E.repA3, l3, E.facA2e, op.insertId]); // operación de otra entidad
  await exito(c, LF, [E.A, E.entA1, E.repA1, l1, E.facA1, op.insertId]);                                                  // vínculo válido
  await errorEsperado(c, { errno: 1062, objeto: "uq_replf_linea_vigente" }, LF, [E.A, E.entA1, E.repA1, l1, E.facA1, null]);
  await exito(c, "UPDATE rep_linea_facturas SET vigente=0,cerrado_motivo='factura anulada',cerrado_en=NOW() WHERE linea_id=?", [l1]);
  await exito(c, LF, [E.A, E.entA1, E.repA1, l1, E.facA1, null]);                                                         // revincular tras cerrar
});

// T12 — operaciones
prueba("T12", "Operaciones: factura, entidad y reporte coherentes", async (c, E) => {
  await errorEsperado(c, { errno: 1452, objeto: "fk_repop_factura" }, OP, [E.A, E.entA1, clave(), E.repA1, E.facB1]);   // factura de otra empresa
  await errorEsperado(c, { errno: 1452, objeto: "fk_repop_factura" }, OP, [E.A, E.entA1, clave(), E.repA1, E.facA2e]);  // factura de otra entidad
  await errorEsperado(c, { errno: 1452, objeto: "fk_repop_reporte" }, OP, [E.A, E.entA2, clave(), E.repA1, null]);       // reporte de otra entidad
  await errorEsperado(c, { errno: 1452, objeto: "fk_repop_entidad" }, OP, [E.A, E.entB1, clave(), E.repA1, null]);       // entidad de otra empresa
  await exito(c, OP, [E.A, E.entA1, clave(), E.repA1, E.facA1]);
});

// T14 — límites que la base no expresa: la verificación los detecta (y el estado limpio no produce hallazgos)
prueba("T14", "Verificaciones V7/V8 detectan lo que la base no puede impedir", async (c, E) => {
  const F = E.F; const hallazgos = async (q) => (await uno(c, q)).length;
  igual(await hallazgos(QUERIES_VERIFICACION.V7), 0, "V7 en estado limpio");
  const pOtro = await F.plan(E.A, E.cliA2); // viaje de OTRO cliente de la misma empresa
  const l = await F.linea({ empresa: E.A, reporte: E.repA2, cliente: E.cliA1, plantilla: E.pltA1, plan: pOtro, usuario: E.uA }); // la base lo permite
  igual(await hallazgos(QUERIES_VERIFICACION.V7), 1, "V7 detecta viaje de otro cliente");
  await exito(c, "UPDATE rep_reporte_lineas SET vigente=0,retirada_motivo='x',retirada_por=? WHERE id=?", [E.uA, l]);
  igual(await hallazgos(QUERIES_VERIFICACION.V8), 0, "V8 en estado limpio");
  const pp = await F.plan(E.A, E.cliA1), lp = await F.linea({ empresa: E.A, reporte: E.repA1, cliente: E.cliA1, plantilla: E.pltA1, plan: pp, usuario: E.uA });
  const facOtroCliente = await F.factura(E.A, E.entA1, E.ccA2, E.uA); // factura de otro cliente comercial, misma empresa y entidad
  await exito(c, LF, [E.A, E.entA1, E.repA1, lp, facOtroCliente, null]); // la base lo permite
  igual(await hallazgos(QUERIES_VERIFICACION.V8), 1, "V8 detecta factura de otro cliente");
});

// T7 — concurrencia sobre el mismo viaje
const insertarLinea = (E, rep, plan) => ["INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por) VALUES (?,?,?,?,?,'c','2026-12-07','Cerrado',NOW(),'TARIFA_FIJA',1,1,1)", [E.A, rep, E.cliA1, E.pltA1, plan]];
prueba("T7", "Carreras por el mismo viaje: una línea vigente, errores admitidos solo 1062, sin deadlock", async (c, E, ctx) => {
  const F = E.F;
  for (let i = 0; i < 15; i++) {
    const p = await F.plan(E.A, E.cliA1);
    const ciega = (rep) => async (s, o) => {
      await s.beginTransaction();
      try {
        if (o.inyectarFallo && rep === E.repA2) await s.query("SELECT * FROM tabla_que_no_existe_rep"); // mutación del arnés
        await s.query("SELECT id FROM tms_planes_viaje WHERE empresa_id=? AND id=? FOR UPDATE", [E.A, p]);
        await s.query("DO SLEEP(0.1)");
        await s.execute(...insertarLinea(E, rep, p)); await s.commit(); return { ok: true };
      } catch (e) { await s.rollback().catch(() => {}); throw e; }
    };
    const rs = await carrera(ctx.db, [["s1", ciega(E.repA1)], ["s2", ciega(E.repA2)]], { inyectarFallo: ctx.inyectar === "sesion-falla" });
    soloErrno(rs, [1062]);
    igual(rs.filter((r) => r.ok).length, 1, `ronda ${i}: sesiones exitosas (${resumen(rs)})`);
    igual(Number((await uno(c, "SELECT COUNT(*) n FROM rep_reporte_lineas WHERE plan_id=? AND vigente=1", [p]))[0].n), 1, `ronda ${i}: líneas vigentes`);
  }
  for (let i = 0; i < 10; i++) { // sin bloqueo previo del viaje: la unicidad debe bastar
    const p = await F.plan(E.A, E.cliA1);
    const sinLock = (rep) => async (s) => { await s.beginTransaction(); try { await s.execute(...insertarLinea(E, rep, p)); await s.query("DO SLEEP(0.1)"); await s.commit(); return { ok: true }; } catch (e) { await s.rollback().catch(() => {}); throw e; } };
    const rs = await carrera(ctx.db, [["s1", sinLock(E.repA1)], ["s2", sinLock(E.repA2)]]);
    soloErrno(rs, [1062]); igual(rs.filter((r) => r.ok).length, 1, `sin bloqueo ronda ${i}: exitosas (${resumen(rs)})`);
    igual(Number((await uno(c, "SELECT COUNT(*) n FROM rep_reporte_lineas WHERE plan_id=? AND vigente=1", [p]))[0].n), 1, `sin bloqueo ronda ${i}: vigentes`);
  }
});

// T8 — vigencias concurrentes
prueba("T8", "Inserciones de tarifa traslapadas simultáneas: una sola gana (1062)", async (c, E, ctx) => {
  for (let i = 0; i < 10; i++) {
    const ruta = 80000 + i; // determinista: una ruta distinta por ronda (el azar podía repetir ruta y dejar a ambas sesiones sin ganadora)
    const ins = (monto) => async (s) => { await s.beginTransaction(); try { await s.execute("INSERT INTO rep_tarifas(empresa_id,cliente_tms_id,ruta_id,tamano_codigo,modo,monto,vigente_desde) VALUES (?,?,?,'5T','FIJA',?,'2026-12-01')", [E.A, E.cliA1, ruta, monto]); await s.query("DO SLEEP(0.1)"); await s.commit(); return { ok: true, monto }; } catch (e) { await s.rollback().catch(() => {}); throw e; } };
    const rs = await carrera(ctx.db, [["t100", ins(100)], ["t200", ins(200)]]);
    soloErrno(rs, [1062]); igual(rs.filter((r) => r.ok).length, 1, `ronda ${i}: ganadoras (${resumen(rs)})`);
    const filas = await uno(c, "SELECT monto FROM rep_tarifas WHERE empresa_id=? AND ruta_id=?", [E.A, ruta]);
    igual(filas.length, 1, `ronda ${i}: tarifas`); igual(Number(filas[0].monto), rs.find((r) => r.ok).monto, `ronda ${i}: la tarifa guardada es la de la ganadora`);
  }
});

// T9 — orden de bloqueo común con facturación
prueba("T9", "Lotes traslapados reporte/facturación en id ascendente: ambas sesiones terminan, cero deadlocks", async (c, E, ctx) => {
  const F = E.F;
  for (let i = 0; i < 10; i++) {
    const ps = []; for (let k = 0; k < 4; k++) ps.push(await F.plan(E.A, E.cliA1)); ps.sort((a, b) => a - b);
    const fac = await F.factura(E.A, E.entA1, E.ccA1, E.uA);
    const bloquear = (s, ids) => ids.reduce((pr, id) => pr.then(() => s.query("SELECT id FROM tms_planes_viaje WHERE empresa_id=? AND id=? FOR UPDATE", [E.A, id])), Promise.resolve());
    const facturacion = async (s) => { await s.beginTransaction(); try { await bloquear(s, [ps[0], ps[1]]); await s.query("DO SLEEP(0.1)"); await bloquear(s, [ps[2]]); await s.execute("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,1)", [fac, ps[2]]); await s.commit(); return { ok: true }; } catch (e) { await s.rollback().catch(() => {}); throw e; } };
    const reporte = async (s) => { await s.beginTransaction(); try { await bloquear(s, ctx.inyectar === "orden-inverso" ? [ps[2], ps[1]] : [ps[1], ps[2]]); await s.query("DO SLEEP(0.1)"); await bloquear(s, [ps[3]]); await s.execute(...insertarLinea(E, E.repA1, ps[3])); await s.commit(); return { ok: true }; } catch (e) { await s.rollback().catch(() => {}); throw e; } };
    const rs = await carrera(ctx.db, [["facturacion", facturacion], ["reporte", reporte]]);
    soloErrno(rs, []); igual(rs.filter((r) => r.ok).length, 2, `ronda ${i}: ambas deben terminar (${resumen(rs)})`);
    igual(Number((await uno(c, "SELECT COUNT(*) n FROM fact_factura_viajes WHERE plan_id=?", [ps[2]]))[0].n), 1, `ronda ${i}: factura-viaje`);
    igual(Number((await uno(c, "SELECT COUNT(*) n FROM rep_reporte_lineas WHERE plan_id=? AND vigente=1", [ps[3]]))[0].n), 1, `ronda ${i}: línea`);
  }
});

// T13 — doble facturación del mismo viaje
prueba("T13", "Dos facturas simultáneas sobre el mismo viaje: una sola vigente (1062)", async (c, E, ctx) => {
  const F = E.F;
  for (let i = 0; i < 10; i++) {
    const p = await F.plan(E.A, E.cliA1); const f1 = await F.factura(E.A, E.entA1, E.ccA1, E.uA), f2 = await F.factura(E.A, E.entA1, E.ccA1, E.uA);
    const fact = (f) => async (s) => { await s.beginTransaction(); try { await s.query("SELECT id FROM tms_planes_viaje WHERE empresa_id=? AND id=? FOR UPDATE", [E.A, p]); await s.query("DO SLEEP(0.1)"); await s.execute("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,1)", [f, p]); await s.commit(); return { ok: true }; } catch (e) { await s.rollback().catch(() => {}); throw e; } };
    const rs = await carrera(ctx.db, [["f1", fact(f1)], ["f2", fact(f2)]]);
    soloErrno(rs, [1062]); igual(rs.filter((r) => r.ok).length, 1, `ronda ${i}: facturas creadas (${resumen(rs)})`);
    igual(Number((await uno(c, "SELECT COUNT(*) n FROM fact_factura_viajes WHERE plan_id=?", [p]))[0].n), 1, `ronda ${i}: vínculos del viaje`);
  }
});

// ------------------------------------------------------------------------------------------------------------------
// Ejecución
// ------------------------------------------------------------------------------------------------------------------
export const IDS_PRUEBAS = pruebas.map((p) => p.id);

/** Ejecuta las pruebas sobre una base ya preparada. Nunca lanza por una prueba fallida: la informa. */
export async function ejecutarPruebas({ db, token, modo, soloIds, inyectar }) {
  await exigirEntornoDesechable(db, token);
  const c = await conectar(db);
  const resultados = [];
  try {
    const E = await escenario(c, modo);
    for (const p of pruebas) {
      if (soloIds && !soloIds.includes(p.id)) continue;
      const t0 = Date.now();
      try { await conPlazo(p.fn(c, E, { db, inyectar }), 120000, p.id); resultados.push({ id: p.id, nombre: p.nombre, ok: true, ms: Date.now() - t0 }); }
      catch (e) { resultados.push({ id: p.id, nombre: p.nombre, ok: false, plazo: !!e.plazo, detalle: String(e.message).slice(0, 500), ms: Date.now() - t0 }); }
    }
  } finally { await c.end().catch(() => {}); }
  return resultados;
}

async function principal() {
  const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
  const modo = arg.modo || "stubs"; const salida = arg.salida || "artifacts/rep-sem";
  mkdirSync(salida, { recursive: true });
  let entorno;
  try {
    entorno = await crearEntorno({ modo, salida }); instalarModelo(entorno.db);
    const resultados = await ejecutarPruebas({ ...entorno, inyectar: process.env.REP_ARNES_INYECTAR });
    for (const r of resultados) console.log(`${r.ok ? "OK   " : "FALLA"} ${r.id} ${r.nombre}${r.ok ? "" : `\n      ${r.detalle}`}`);
    const malas = resultados.filter((r) => !r.ok);
    writeFileSync(`${salida}/arnes-${modo}.json`, JSON.stringify({ modo, db: entorno.db, resultados }, null, 2));
    console.log(`\nResultado (${modo}): ${resultados.length - malas.length} OK, ${malas.length} fallas`);
    await eliminarEntorno(entorno);
    process.exitCode = malas.some((r) => r.plazo) ? 3 : malas.length ? 1 : 0;
  } catch (e) {
    console.error(`ERROR de preparación/guarda: ${e.message}`);
    process.exitCode = 2;
    if (entorno && !(e instanceof ErrorGuarda)) await eliminarEntorno(entorno).catch(() => {});
  }
}
if (import.meta.url === `file://${process.argv[1]}`) principal();
