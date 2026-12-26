// REP-SEM-04/05 (F2 + F3) — LABORATORIO visual con datos SINTÉTICOS. Crea una base desechable (rep_sem_arnes_<12 hex>) con el esquema real de main,
// el modelo rep_* y datos de ejemplo, más un usuario de BD acotado a ESA base. Nunca toca bases reales ni producción.
//
//   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock node scripts/ci/rep-sem/laboratorio-f2.mjs [--accion=crear|eliminar] [--salida=/tmp/rep-lab]
//
// `crear` escribe <salida>/laboratorio-f2.json con las variables de entorno para `next dev` (incluye contraseñas SINTÉTICAS aleatorias; el archivo
// queda fuera del repositorio). `eliminar` borra la base (con todas las guardas del arnés) y el usuario de BD.
import { randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { conectar, crearEntorno, eliminarEntorno, fixtures, instalarModelo, instalarTarifas, instalarEconomia, instalarExportaciones, instalarAprobacion, instalarInmutabilidad, instalarFiscalLab, instalarComplementoTms } from "./lib/entorno.mjs";

const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const salida = arg.salida || "/tmp/rep-lab";
const archivo = `${salida}/laboratorio-f2.json`;
const accion = arg.accion || "crear";
const hom = arg.perfil === "homologacion";   // MIL-ACEL-HOSTINGER-03 P0-B: siembra REP-SEM en `hom_sintetico` (esquema consolidado ya instalado, ANTES de sellar). No relaja ninguna guarda del arnés: las comprobaciones de `rep_sem_arnes_*` siguen vigentes para los demás perfiles.
const integrado = arg.perfil === "integrado";   // MIL-CONSOL-17: perfil combinado rep-sem-integrado-ci (solo GitHub Actions; la guarda lo exige además en tiempo de ejecución)
const puertoApp = Number(process.env.REP_LAB_DB_PUERTO || 3410);
// En CI la base corre en un contenedor: las conexiones llegan desde la pasarela de Docker, no desde 127.0.0.1.
const HOST_USUARIO = process.env.REP_DB_HOST ? "%" : "127.0.0.1";

const hashScrypt = (password) => { const salt = randomBytes(32).toString("hex"); return { salt, hash: scryptSync(password, salt, 64).toString("hex") }; };
const aleatorio = (n = 12) => randomBytes(n).toString("hex");

if (accion === "eliminar") {
  if (!existsSync(archivo)) { console.error(`No existe ${archivo}`); process.exit(2); }
  const lab = JSON.parse(readFileSync(archivo, "utf8"));
  const c = await conectar(undefined);
  try { await c.query(`DROP USER IF EXISTS '${lab.env.DB_USER}'@'${HOST_USUARIO}'`); } finally { await c.end(); }
  await eliminarEntorno({ db: lab.env.DB_NAME, token: lab.token });
  console.log(`Laboratorio eliminado: ${lab.env.DB_NAME}`);
  process.exit(0);
}

mkdirSync(salida, { recursive: true });
let amb, secretosHom = {};
if (hom) {
  // El esquema (incluido el modelo rep_*) lo instaló `homologacion-servidor.mjs instalar`; aquí solo se verifica y se añaden las tablas del proveedor fiscal SINTÉTICO.
  if (process.env.HOM_SEGURO !== "SI" && !/^(127\.0\.0\.1|localhost)$/.test(process.env.REP_DB_HOST || "127.0.0.1")) throw new Error("La siembra de homologación solo opera sobre un servidor local");
  secretosHom = Object.fromEntries(readFileSync(`${process.env.HOM_SECRETOS}/hom-secretos.env`, "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  amb = { db: "hom_sintetico", token: null };
  const v = await conectar(amb.db);
  try {
    const [[t]] = await v.query("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA='hom_sintetico' AND TABLE_NAME IN ('rep_reportes','tms_planes_viaje','cont_motor_laboratorio')");
    if (Number(t.n) !== 3) throw new Error("hom_sintetico no tiene el esquema consolidado: ejecute «instalar» antes");
    const [[m]] = await v.query("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA='hom_control'");
    if (Number(m.n) !== 0) throw new Error("la base ya está sellada: la siembra va ANTES de «sellar»");
  } finally { await v.end(); }
  await instalarComplementoTms(amb.db); await instalarFiscalLab(amb.db);
} else {
  amb = await crearEntorno({ modo: "real", salida });
  instalarModelo(amb.db); instalarTarifas(amb.db); instalarEconomia(amb.db); instalarExportaciones(amb.db); instalarAprobacion(amb.db); instalarInmutabilidad(amb.db); instalarFiscalLab(amb.db);
}
const c = await conectar(amb.db);
const fx = fixtures(c, "real");
const ins = async (sql, p = []) => Number((await c.execute(sql, p))[0].insertId);
try {
  // Empresas (códigos/slug legibles)
  const e1 = await ins("INSERT INTO empresas(codigo,nombre,slug) VALUES (?,?,?)", ["LAB1", "Transportes Laboratorio Uno", "lab-uno"]);
  const e2 = await ins("INSERT INTO empresas(codigo,nombre,slug) VALUES (?,?,?)", ["LAB2", "Logística Laboratorio Dos", "lab-dos"]);

  // Usuarios SINTÉTICOS: contraseñas aleatorias, solo para esta base.
  const claves = { admin: `Lab-${aleatorio(6)}`, sinFiscal: `Lab-${aleatorio(6)}`, operador: `Lab-${aleatorio(6)}`, lector: `Lab-${aleatorio(6)}`, gestor: `Lab-${aleatorio(6)}`, consultor: `Lab-${aleatorio(6)}`, unaEntidad: `Lab-${aleatorio(6)}`, aprobador: `Lab-${aleatorio(6)}`, revisor: `Lab-${aleatorio(6)}`, politica: `Lab-${aleatorio(6)}` };
  const usuario = async (username, nombre, rol, clave, todas) => {
    const { salt, hash } = hashScrypt(clave);
    return ins("INSERT INTO usuarios(username,password_hash,salt,nombre,rol_global,activo,acceso_todas_empresas) VALUES (?,?,?,?,?,1,?)", [username, hash, salt, nombre, rol, todas ? 1 : 0]);
  };
  const admin = await usuario("lab.admin", "Admin con autorización fiscal (lab)", "Admin", claves.admin, true);
  const sinFiscal = await usuario("lab.admin.sin-fiscal", "Admin SIN autorización fiscal (lab)", "Admin", claves.sinFiscal, true);
  const operador = await usuario("lab.operador", "Operador sin permisos (lab)", "Operaciones", claves.operador, false);
  await c.execute("INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES (?,?)", [operador, e1]);
  // Lector: mismo alcance que el admin pero con autorización de SOLO LECTURA (puede ver reportes, no gestionarlos).
  const lector = await usuario("lab.lector", "Lector de reportes, solo lectura (lab)", "Admin", claves.lector, true);

  // F4d: usuarios con permisos económicos DIFERENCIADOS (consulta / gestión / ajustes / alcance parcial de entidades).
  const gestor = await usuario("lab.gestor", "Gestor de tarifas sin ajustes (lab)", "Admin", claves.gestor, true);
  const consultor = await usuario("lab.consultor", "Consulta de tarifas (lab)", "Admin", claves.consultor, true);
  const unaEntidad = await usuario("lab.una-entidad", "Autorizado solo para una de dos entidades (lab)", "Admin", claves.unaEntidad, true);

  // F6: aprobador independiente del preparador (admin), autorizador de ajustes/revisor y administrador de política (sin permiso de tarifas).
  const aprobador = await usuario("lab.aprobador", "Aprobador independiente (lab)", "Admin", claves.aprobador, true);
  const revisor = await usuario("lab.revisor", "Revisor que devuelve, sin aprobar (lab)", "Admin", claves.revisor, true);
  const politica = await usuario("lab.politica", "Administrador de la política (lab)", "Admin", claves.politica, true);

  // Catálogo
  const alfa = await ins("INSERT INTO tms_clientes(empresa_id,nombre,nit,direccion) VALUES (?,?,?,?)", [e1, "Alfa Distribuidora", "1234567-8", "Dirección sintética, Zona 1"]);
  const beta = await ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [e1, "Beta Logística"]);
  const gamma = await ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [e2, "Gamma Comercial (otra empresa)"]);
  const alfaComercial = await ins("INSERT INTO clientes(empresa_id,nombre,tms_cliente_id,codigo) VALUES (?,?,?,?)", [e1, "Alfa Distribuidora", alfa, "ALF-01"]);
  const unidades = [];
  for (const placa of ["C-101ABC", "C-202DEF", "C-303GHI", "C-404JKL"]) unidades.push(await ins("INSERT INTO tms_unidades(empresa_id,placa,tipo) VALUES (?,?,'Camión')", [e1, placa]));
  const pilotos = [];
  for (const n of ["Pedro Ramírez", "Luis Morales", "Carlos Gómez", "Jorge López"]) pilotos.push(await ins("INSERT INTO tms_personal(empresa_id,nombre,tipo) VALUES (?,?,'Piloto')", [e1, n]));
  const auxiliares = [];
  for (const n of ["Ana Castillo", "Beto Herrera", "Carmen Ruiz", "Diego Pérez"]) auxiliares.push(await ins("INSERT INTO tms_personal(empresa_id,nombre,tipo) VALUES (?,?,'Auxiliar')", [e1, n]));
  const vehiculoFlota = await ins("INSERT INTO flota_vehiculos(empresa_id,placa) VALUES (?,?)", [e1, "FLOTA-1"]).catch(() => 1);
  const rutas = [["R-GUA-XEL", "Quetzaltenango"], ["R-GUA-ESC", "Escuintla"], ["R-GUA-PET", "Santa Elena, Petén"], ["R-GUA-ZAC", "Zacapa"], ["R-GUA-COB", "Cobán"]];
  const solicitados = ["Camión 10 t", "Camión 5 t", "Furgón 53 pies", "Pick-up", null];
  const estados = ["Cerrado", "Cerrado", "Cerrado", "Cerrado", "Descargado", "En ruta", "Cargado", "Programado"];

  // 58 viajes de Alfa en la semana 2026-12-07..13 (muestra paginación), con todos los casos de datos
  const plan = async (codigo, estado, fecha, extra = {}, cliente = alfa, empresa = e1) => {
    const cols = { empresa_id: empresa, codigo, cliente_id: cliente, estado, fecha_plan: fecha, tarifa_comercial: 1500, ...extra };
    return ins(`INSERT INTO tms_planes_viaje(${Object.keys(cols).join(",")}) VALUES (${Object.keys(cols).map(() => "?").join(",")})`, Object.values(cols));
  };
  const flota = (planId, ks, kl, estado = "cerrado") =>
    ins("INSERT INTO flota_viajes(empresa_id,vehiculo_id,piloto_nombre,hora_salida,km_salida,km_llegada,estado,plan_id) VALUES (?,?,'Piloto',?,?,?,?,?)", [e1, vehiculoFlota, "2026-12-08 06:00:00", ks, kl, estado, planId]);
  const planes = [];
  for (let i = 1; i <= 58; i++) {
    const dia = 7 + ((i - 1) % 7);
    const estado = estados[i % estados.length];
    const [rc, destino] = rutas[i % rutas.length];
    const conExterno = i % 11 === 0;
    const id = await plan(`ALF-${String(i).padStart(3, "0")}`, estado, `2026-12-${String(dia).padStart(2, "0")}`, {
      unidad_id: conExterno ? null : unidades[i % unidades.length], piloto_id: conExterno ? null : pilotos[i % pilotos.length],
      unidad_externa_placa: conExterno ? `EXT-${100 + i}` : null, piloto_externo_nombre: conExterno ? "Transportista Externo" : null,
      ruta_codigo_historico: i % 13 === 0 ? null : rc, lugar_descarga_historico: i % 13 === 0 ? null : destino,
      vehiculo_solicitado_nombre: solicitados[i % solicitados.length], tipo_traslado: i % 2 ? "Nacional" : "Local",
    });
    planes.push({ id, i, estado });
    if (!conExterno && i % 3 !== 0) await ins("INSERT INTO tms_plan_auxiliares(plan_id,personal_id,orden) VALUES (?,?,1)", [id, auxiliares[i % auxiliares.length]]);
    if (i % 5 === 0) await ins("INSERT INTO tms_plan_auxiliares(plan_id,personal_id,orden) VALUES (?,?,2)", [id, auxiliares[(i + 1) % auxiliares.length]]);
    await ins("INSERT INTO tms_plan_paradas(plan_id,orden,lugar_nombre,tipo) VALUES (?,1,'Planta Guatemala','Carga'),(?,2,?,'Descarga')", [id, id, `Bodega ${destino}`]);
    // Kilómetros: casos distintos
    const caso = i % 9;
    if (caso === 0) await flota(id, 1000 + i, 1000 + i);                 // 0 km REAL
    else if (caso === 1) await flota(id, 2000 + i, 2000 + i + 180 + i);   // km normales
    else if (caso === 2) await flota(id, 3000 + i, null, "abierto");      // incompleto
    else if (caso === 3) await flota(id, 5000 + i, 4900 + i);             // inconsistente
    else if (caso === 4 || caso === 5 || caso === 6) await flota(id, 100 * i, 100 * i + 95 + i); // normales
    // caso 7 y 8: sin registro de km (no se inventa nada)
  }
  await plan("ALF-CANCELADO", "Cancelado", "2026-12-09");           // nunca visible
  await plan("ALF-FUERA-RANGO", "Cerrado", "2026-12-28");           // fuera del rango
  await plan("BETA-001", "Cerrado", "2026-12-08", { unidad_id: unidades[0] }, beta);
  await plan("GAMMA-001", "Cerrado", "2026-12-08", { unidad_externa_placa: "OTRA-EMP" }, gamma, e2);

  // Facturación y reportes previos (estados derivados)
  const entidad = await ins("INSERT INTO cont_entidades(empresa_id,codigo,nombre) VALUES (?,?,?)", [e1, "LAB-A", "Transportes Laboratorio, S.A."]);
  const entidad2 = await ins("INSERT INTO cont_entidades(empresa_id,codigo,nombre) VALUES (?,?,?)", [e1, "LAB-B", "Servicios Laboratorio, S.A."]);
  const entidad3 = await ins("INSERT INTO cont_entidades(empresa_id,codigo,nombre) VALUES (?,?,?)", [e1, "LAB-C", "Entidad sin autorización (lab)"]);
  const facEmitida = await fx.factura(e1, entidad, alfaComercial, admin);
  const facBorrador = await fx.factura(e1, entidad, alfaComercial, admin);
  await c.execute("UPDATE fact_facturas SET estado_admin='Emitida' WHERE id=?", [facEmitida]);
  const cerrados = planes.filter((p) => p.estado === "Cerrado");
  await c.execute("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,1500),(?,?,1500),(?,?,1500)", [facEmitida, cerrados[0].id, facEmitida, cerrados[1].id, facBorrador, cerrados[2].id]);
  // Casos de integridad: vínculo con una factura de OTRA empresa (H04) y dos registros de Flota para el mismo viaje.
  const entidadE2 = await ins("INSERT INTO cont_entidades(empresa_id,codigo,nombre) VALUES (?,?,?)", [e2, "LAB-X", "Entidad de la otra empresa"]);
  const ccE2 = await ins("INSERT INTO clientes(empresa_id,nombre) VALUES (?,?)", [e2, "Cliente comercial otra empresa"]);
  const facAjena = await fx.factura(e2, entidadE2, ccE2, admin);
  const vinculo = await plan("ALF-VINCULO", "Cerrado", "2026-12-10", { unidad_id: unidades[0], piloto_id: pilotos[0], ruta_codigo_historico: "R-GUA-XEL", lugar_descarga_historico: "Quetzaltenango" });
  await c.execute("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,1500)", [facAjena, vinculo]);
  const multi = await plan("ALF-MULTI-KM", "Cerrado", "2026-12-11", { unidad_id: unidades[1], piloto_id: pilotos[1], ruta_codigo_historico: "R-GUA-ESC", lugar_descarga_historico: "Escuintla" });
  await flota(multi, 100, 160); await flota(multi, 160, 230);
  // Plantilla VIGENTE del cliente (admite dos entidades) y un reporte guardado de ejemplo con número.
  const plantilla = await fx.plantilla(e1, alfa);
  await c.execute("UPDATE rep_plantillas SET estado='VIGENTE', nombre='Reporte semanal Alfa' WHERE id=?", [plantilla]);
  await fx.plantillaEntidad(e1, plantilla, entidad);
  await fx.plantillaEntidad(e1, plantilla, entidad2);
  const reporte = await fx.reporte({ empresa: e1, cliente: alfa, plantilla, usuario: admin, entidad });
  await c.execute("UPDATE rep_reportes SET numero='RS-2026-000001', clave_envio=? WHERE id=?", [`lab-${aleatorio(8)}`, reporte]);
  await c.execute("INSERT INTO rep_secuencias(empresa_id,clave,ultimo) VALUES (?,?,1)", [e1, "REPORTE-2026"]);
  await fx.linea({ empresa: e1, reporte, cliente: alfa, plantilla, plan: cerrados[3].id, usuario: admin });
  await fx.linea({ empresa: e1, reporte, cliente: alfa, plantilla, plan: cerrados[4].id, usuario: admin });
  await c.execute("UPDATE rep_reporte_lineas SET modo_calculo=NULL, monto_calculado=NULL, monto_final=NULL WHERE reporte_id=?", [reporte]);
  // F4d: rutas del cliente, tarifas de PROGRAMACIÓN (origen de la adopción) y datos económicos de las líneas del reporte de ejemplo.
  const rutaXel = await ins("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo,nombre) VALUES (?,?,?,?)", [e1, alfa, "R-GUA-XEL", "Guatemala – Quetzaltenango"]);
  const rutaEsc = await ins("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo,nombre) VALUES (?,?,?,?)", [e1, alfa, "R-GUA-ESC", "Guatemala – Escuintla"]);
  await ins("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo,nombre) VALUES (?,?,?,?)", [e1, alfa, "R-GUA-PET", "Guatemala – Petén"]);
  await c.execute("INSERT INTO tms_ruta_tarifas(empresa_id,ruta_id,nombre,monto,moneda,vigente_desde,activa) VALUES (?,?,?,?,?,?,1),(?,?,?,?,?,?,1)", [e1, rutaXel, "Tarifa XEL (Programación)", "1425.00", "GTQ", "2026-01-01", e1, rutaEsc, "Tarifa ESC (Programación)", "980.50", "Q", "2026-01-01"]);
  const lineasEj = (await c.query("SELECT id, plan_id FROM rep_reporte_lineas WHERE reporte_id=? ORDER BY id", [reporte]))[0];
  await c.execute("UPDATE rep_reporte_lineas SET precio_incluye_iva=1 WHERE reporte_id=?", [reporte]);   // F7: el tratamiento de IVA se define ANTES de aprobar (forma parte de la huella)
  await c.execute("UPDATE rep_reporte_lineas SET ruta_codigo='R-GUA-XEL', km_origen=335, fecha_servicio='2026-12-08' WHERE id=?", [lineasEj[0].id]);
  await c.execute("UPDATE rep_reporte_lineas SET ruta_codigo='R-GUA-ESC', km_origen=60, fecha_servicio='2026-12-09' WHERE id=?", [lineasEj[1].id]);
  await c.execute("UPDATE tms_planes_viaje SET tarifa_moneda_historico='GTQ' WHERE id=?", [lineasEj[0].plan_id]);   // la 2.ª línea queda con moneda NO determinada (no se asume GTQ)
  await c.execute("INSERT INTO rep_reporte_historial(empresa_id,reporte_id,accion,clave,huella,version_resultante,motivo,detalle_json,usuario_id) VALUES (?,?,'CREAR',NULL,NULL,1,'Reporte de ejemplo del laboratorio','{}',?)", [e1, reporte, admin]);

  // F6: proveedor fiscal SINTÉTICO (el real es de Codex/Milenium y sigue NO_INTEGRADO): autorización por usuario+entidad, entidades acreditadas (LAB-A y LAB-B; LAB-C no) y atribución fiscal de los viajes de Alfa a LAB-A.
  for (const u of [admin, aprobador, revisor, unaEntidad, gestor, consultor]) for (const en of [entidad, entidad2]) await c.execute("INSERT INTO rep_lab_fiscal_autorizacion(empresa_id,entidad_id,usuario_id,vigente) VALUES (?,?,?,1)", [e1, en, u]);
  for (const en of [entidad, entidad2]) await c.execute("INSERT INTO rep_lab_fiscal_entidad(empresa_id,entidad_id,acreditada) VALUES (?,?,1)", [e1, en]);
  await c.execute("INSERT INTO rep_lab_fiscal_atribucion(empresa_id,plan_id,entidad_id) SELECT empresa_id,id,? FROM tms_planes_viaje WHERE empresa_id=? AND cliente_id=?", [entidad, e1, alfa]);

  // Usuario de BD acotado a ESTA base (la aplicación de laboratorio no usa root).
  let dbUser = hom ? secretosHom.DB_USER : integrado ? `rep_int_${aleatorio(4)}` : `rep_lab_${aleatorio(4)}`;
  let dbPass = hom ? secretosHom.DB_PASSWORD : `lab${aleatorio(10)}`;
  if (!hom) {
    const root = await conectar(undefined);
    try {
      await root.query(`CREATE USER '${dbUser}'@'${HOST_USUARIO}' IDENTIFIED BY '${dbPass}'`);
      await root.query(`GRANT ALL PRIVILEGES ON \`${amb.db}\`.* TO '${dbUser}'@'${HOST_USUARIO}'`);
    } finally { await root.end(); }
  }

  const authSecret = hom ? secretosHom.AUTH_SECRET : aleatorio(32);
  const env = {
    NODE_ENV: hom ? "production" : "development", NEXT_TELEMETRY_DISABLED: "1",
    DB_HOST: "127.0.0.1", DB_PORT: hom ? String(secretosHom.DB_PORT) : String(puertoApp), DB_NAME: amb.db, DB_USER: dbUser, DB_PASSWORD: dbPass,
    AUTH_SECRET: authSecret,
    REP_SEM_LABORATORIO: "SI",
    FEL_ANULACION_SIMULADA: "LABORATORIO",   // MIL-ACEL-08: servicio de anulación fiscal SIMULADO, solo en este entorno aislado (nunca en producción)
    ...(hom ? {} : { REP_SEM_LAB_TOKEN: amb.token }),
    ...(hom ? { MIL_LAB_PERFIL: "homologacion-servidor", MIL06_ESTADOS_LAB: "si", MIL07_CXP_ANTICIPOS_LAB: "si", MIL_CXC_COMPENSACIONES_LAB: "si", ...(("sin-control-credito" in arg) ? {} : { MIL_CXC_CONTROL_CREDITO_LAB: "si" }), MIL_CXC_CUOTAS_LAB: "si", MIL_CXC_CHEQUES_LAB: "si", MIL_CXC_NOTAS_CONTABLES_LAB: "si", NOTAS_FISCALES_PUERTO: "SIMULADO_LABORATORIO" } : {}),
    ...(integrado ? { MIL_LAB_PERFIL: "rep-sem-integrado-ci", MIL_REP_INT_TOKEN: aleatorio(16), MIL06_ESTADOS_LAB: "si", MIL07_CXP_ANTICIPOS_LAB: "si", MIL_CXC_COMPENSACIONES_LAB: "si", MIL_CXC_CONTROL_CREDITO_LAB: "si", MIL_CXC_CUOTAS_LAB: "si", MIL_CXC_CHEQUES_LAB: "si", MIL_CXC_NOTAS_CONTABLES_LAB: "si" } : {}),
    // formato usuario:empresa:entidades(|):permiso:fiscal[:L][:T1|2|3][:A][:E][:P][:W][:R][:V][:N][:J][:C][:G]. G=generar borrador de factura (F7). W=enviar a revisión; R=revisar/devolver; V=aprobar; N=anular aprobados; J=autorizar ajustes; C=configurar política. E = exportar reportes; P = configurar plantillas de exportación. El admin gestiona LAB-A y LAB-B (no LAB-C); el segundo admin tiene permiso pero NO autorización fiscal.
    REP_SEM_LAB_AUTORIZADOS: `${admin}:${e1}:${entidad}|${entidad2}:1:1:T3:A:E:P:W:G,${sinFiscal}:${e1}:${entidad}:1:0,${lector}:${e1}:${entidad}|${entidad2}:1:1:L,${gestor}:${e1}:${entidad}|${entidad2}:1:1:T2,${consultor}:${e1}:${entidad}|${entidad2}:1:1:T1:E,${unaEntidad}:${e1}:${entidad}:1:1:T3:A,${aprobador}:${e1}:${entidad}|${entidad2}:1:1:T3:R:V:N:J,${revisor}:${e1}:${entidad}|${entidad2}:1:1:T3:R,${politica}:${e1}:${entidad}|${entidad2}:1:1:C`,
  };
  writeFileSync(archivo, JSON.stringify({ token: amb.token, env, usuarios: { admin: { username: "lab.admin", password: claves.admin }, sinFiscal: { username: "lab.admin.sin-fiscal", password: claves.sinFiscal }, operador: { username: "lab.operador", password: claves.operador }, lector: { username: "lab.lector", password: claves.lector }, gestor: { username: "lab.gestor", password: claves.gestor }, consultor: { username: "lab.consultor", password: claves.consultor }, unaEntidad: { username: "lab.una-entidad", password: claves.unaEntidad }, aprobador: { username: "lab.aprobador", password: claves.aprobador }, revisor: { username: "lab.revisor", password: claves.revisor }, politica: { username: "lab.politica", password: claves.politica } }, empresas: { e1: "lab-uno", e2: "lab-dos" }, entidades: { a: entidad, b: entidad2, c: entidad3 }, cliente: "Alfa Distribuidora", rango: ["2026-12-07", "2026-12-13"] }, null, 2), { mode: 0o600 });
  console.log(`Laboratorio creado: base ${amb.db}; configuración en ${archivo}`);
} finally { await c.end(); }
