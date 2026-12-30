// NOVALVION B10 — Arranque/detención/estado del servidor de homologación desde el PAQUETE AUTÉNTICO (Windows y POSIX).
//
//   node scripts/hostinger/windows/servir-candidato.mjs iniciar  --paquete=<carpeta del ZIP extraído y compilado> --zip=<…\homologacion-servidor.zip> --secretos=<carpeta> [--puerto=3210] [--salida=<carpeta>]
//   node scripts/hostinger/windows/servir-candidato.mjs estado   --secretos=<carpeta> [--puerto=3210] [--salida=<carpeta>]
//   node scripts/hostinger/windows/servir-candidato.mjs detener  --secretos=<carpeta> [--salida=<carpeta>]
//
// Qué garantiza `iniciar` (y se niega a arrancar si algo falla):
//   1. El paquete es el auténtico: el identificador `hom-<sha256>` leído de `<zip>.id` está HORNEADO en `<paquete>/src/lib/homologacion/artefacto.ts` y existe `.next/BUILD_ID` (compilado en producción).
//   2. Arranca PRIMERO el servicio VERIFICADOR independiente (proceso aparte, único con las credenciales de hom_verif) y espera su primer latido FIRMADO, válido (ok=true) y de ESTE artefacto.
//   3. El web recibe solo: DB_* de la cuenta de aplicación, HOM_TOKEN, HOM_ARTEFACTO_ID, la clave PÚBLICA del verificador y la RUTA del latido (nunca las credenciales de hom_verif). Lista blanca de variables.
//   4. Comprueba que el servidor registró «perfil homologacion-servidor VERIFICADO», que /login responde 200 y que el BANNER de homologación está presente. Si algo falla, detiene todo y sale con código 1.
// El proceso web termina solo (código 78, fail-closed) si el verificador se detiene o el latido envejece: por eso `detener` apaga primero el web y luego el verificador.
// No imprime secretos. No toca ninguna otra instancia: solo procesos cuyos PID quedaron registrados por este script.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const [, , accion, ...resto] = process.argv;
const arg = Object.fromEntries(resto.filter((a) => a.startsWith("--")).map((a) => { const [k, ...v] = a.slice(2).split("="); return [k, v.join("=") || "si"]; }));
const fallar = (m) => { console.error("ERROR: " + m); process.exit(1); };
if (!["iniciar", "estado", "detener"].includes(accion ?? "")) fallar("uso: servir-candidato.mjs <iniciar|estado|detener> --secretos=<carpeta> …");
if (!arg.secretos) fallar("falta --secretos=<carpeta de secretos de la instalacion>");
const secretosDir = path.resolve(arg.secretos), salida = path.resolve(arg.salida ?? path.join(secretosDir, "servicio")), puerto = String(arg.puerto ?? "3210");
const archivoWeb = path.join(salida, "web.pid"), archivoVerif = path.join(salida, "verificador.pid"), latidoDir = path.join(salida, "latido"), rutaLatido = path.join(latidoDir, "latido.json");
const win = process.platform === "win32";
const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const leerPid = (f) => { try { const n = Number(fs.readFileSync(f, "utf8").trim()); return Number.isInteger(n) && n > 0 ? n : null; } catch { return null; } };
const matar = (pid) => { if (!pid || !vivo(pid)) return; if (win) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); else { try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch { /* ya terminó */ } } } };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const leerEnv = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.trim().startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
const detenerTodo = async () => { matar(leerPid(archivoWeb)); await dormir(1500); matar(leerPid(archivoVerif)); for (const f of [archivoWeb, archivoVerif]) { try { fs.unlinkSync(f); } catch { /* nada */ } } };
const lat = () => { try { return JSON.parse(fs.readFileSync(rutaLatido, "utf8")); } catch { return null; } };
const esperar = async (fn, intentos, ms = 1000) => { for (let i = 0; i < intentos; i++) { const r = await fn(); if (r) return r; await dormir(ms); } return null; };
const pedir = async (ruta) => { try { const r = await fetch(`http://127.0.0.1:${puerto}${ruta}`, { redirect: "manual" }); return { status: r.status, texto: await r.text() }; } catch { return null; } };

if (accion === "detener") {
  await detenerTodo(); console.log("Servidor web y servicio verificador detenidos (solo los registrados por este script)."); process.exit(0);
}
if (accion === "estado") {
  const w = leerPid(archivoWeb), v = leerPid(archivoVerif), l = lat();
  console.log(`web: ${w && vivo(w) ? "EN EJECUCION (pid " + w + ")" : "DETENIDO"}`);
  console.log(`verificador: ${v && vivo(v) ? "EN EJECUCION (pid " + v + ")" : "DETENIDO"}`);
  console.log(`latido: ${l ? `ok=${l.ok} edad=${Math.floor(Date.now() / 1000) - Number(l.ts)} s` : "ausente"}`);
  const p = await pedir("/login"); console.log(`/login: ${p ? p.status : "sin respuesta"}`);
  process.exit(w && vivo(w) && v && vivo(v) ? 0 : 1);
}

// ---- iniciar ----
if (!arg.paquete || !arg.zip) fallar("iniciar exige --paquete=<carpeta extraida y compilada> y --zip=<ruta del homologacion-servidor.zip>");
const paquete = path.resolve(arg.paquete), zip = path.resolve(arg.zip);
if (!fs.existsSync(zip + ".id")) fallar(`no existe ${zip}.id (identificador del artefacto generado por pack-homologacion.mjs)`);
const artefacto = fs.readFileSync(zip + ".id", "utf8").trim();
if (!/^hom-[a-f0-9]{64}$/.test(artefacto)) fallar("el identificador del artefacto no tiene la forma hom-<64 hex>");
const horneado = path.join(paquete, "src", "lib", "homologacion", "artefacto.ts");
if (!fs.existsSync(horneado) || !fs.readFileSync(horneado, "utf8").includes(`ARTEFACTO_HOMOLOGACION: string | null = "${artefacto}"`)) fallar("la carpeta NO es el paquete de homologacion auténtico: el identificador del artefacto no está horneado en artefacto.ts. Extraiga el ZIP indicado en una carpeta nueva; no arranque desde el clon ni desde el worktree.");
if (!fs.existsSync(path.join(paquete, ".next", "BUILD_ID"))) fallar("el paquete no está compilado: ejecute `npm ci` y `npm run build` (NODE_ENV=production) dentro de la carpeta del paquete.");
const sec = path.join(secretosDir, "hom-secretos.env"), secVerif = path.join(secretosDir, "hom-verificador.env");
if (!fs.existsSync(sec) || !fs.existsSync(secVerif)) fallar("faltan hom-secretos.env u hom-verificador.env en la carpeta de secretos (los genera `homologacion-servidor.mjs preparar`).");
const s = leerEnv(sec);
for (const k of ["DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME", "HOM_TOKEN", "HOM_VERIF_CLAVE_PUBLICA", "AUTH_SECRET"]) if (!s[k]) fallar(`hom-secretos.env no define ${k}`);
if (Object.keys(s).some((k) => /^HOM_VERIF_(?!CLAVE_PUBLICA$)/.test(k))) fallar("hom-secretos.env (proceso web) contiene credenciales de la cuenta verificadora: no se arranca.");
for (const f of [archivoWeb, archivoVerif]) { const p = leerPid(f); if (p && vivo(p)) fallar(`ya hay un servidor en ejecucion (pid ${p}). Use «detener» primero.`); }
fs.mkdirSync(latidoDir, { recursive: true }); try { fs.unlinkSync(rutaLatido); } catch { /* nada */ }
const SISTEMA = win ? ["SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "Path", "PATH"] : ["PATH", "HOME", "TMPDIR"];
const base = {}; for (const k of SISTEMA) if (process.env[k] !== undefined) base[k] = process.env[k];

// 1) servicio verificador independiente (proceso aparte)
const fdV = fs.openSync(path.join(salida, "verificador.log"), "a");
const verif = spawn(process.execPath, [path.join(RAIZ, "scripts", "hostinger", "verificador-hom.mjs"), `--env=${secVerif}`, `--latido=${latidoDir}`, `--artefacto=${artefacto}`, "--intervalo=60"], { cwd: RAIZ, env: base, stdio: ["ignore", fdV, fdV], detached: true, windowsHide: true });
verif.unref(); fs.writeFileSync(archivoVerif, String(verif.pid));
const primer = await esperar(() => { if (verif.exitCode !== null) return "murio"; const l = lat(); return l ? l : null; }, 90);
if (!primer || primer === "murio" || primer.ok !== true) { await detenerTodo(); fallar("el servicio verificador no publicó un latido válido (ok=true). Revise " + path.join(salida, "verificador.log")); }
if (primer.artefacto_sha256 !== sha256(artefacto)) { await detenerTodo(); fallar("el latido pertenece a OTRO artefacto: se detiene."); }

// 2) web desde el paquete auténtico
const labJson = path.join(secretosDir, "rep-lab", "laboratorio-f2.json");
const PERMITIDAS = /^(REP_SEM_LABORATORIO|REP_SEM_LAB_AUTORIZADOS|REP_SEM_LAB_TOKEN)$/;
const env = { ...base, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", NODE_OPTIONS: "--max-old-space-size=3072",
  DB_HOST: s.DB_HOST, DB_PORT: s.DB_PORT, DB_USER: s.DB_USER, DB_PASSWORD: s.DB_PASSWORD, DB_NAME: s.DB_NAME, AUTH_SECRET: s.AUTH_SECRET,
  HOM_TOKEN: s.HOM_TOKEN, HOM_ARTEFACTO_ID: artefacto, HOM_VERIF_CLAVE_PUBLICA: s.HOM_VERIF_CLAVE_PUBLICA, HOM_LATIDO_RUTA: rutaLatido,
  MIL_LAB_PERFIL: "homologacion-servidor", MIL06_ESTADOS_LAB: "si", FEL_ANULACION_SIMULADA: "LABORATORIO", NOTAS_FISCALES_PUERTO: "SIMULADO_LABORATORIO",
  MIL07_CXP_ANTICIPOS_LAB: "si", MIL_CXC_COMPENSACIONES_LAB: "si", MIL_CXC_CONTROL_CREDITO_LAB: "si", MIL_CXC_CUOTAS_LAB: "si", MIL_CXC_CHEQUES_LAB: "si", MIL_CXC_NOTAS_CONTABLES_LAB: "si" };
if (fs.existsSync(labJson)) { try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(labJson, "utf8")).env ?? {})) if (PERMITIDAS.test(k)) env[k] = String(v); } catch { /* sin variables de Reportes Semanales */ } }
const fdW = fs.openSync(path.join(salida, "web.log"), "a");
const web = spawn(process.execPath, [path.join(paquete, "node_modules", "next", "dist", "bin", "next"), "start", "--hostname", "127.0.0.1", "--port", puerto], { cwd: paquete, env, stdio: ["ignore", fdW, fdW], detached: true, windowsHide: true });
web.unref(); fs.writeFileSync(archivoWeb, String(web.pid));
const login = await esperar(async () => { if (web.exitCode !== null) return "murio"; const p = await pedir("/login"); return p && p.status === 200 ? p : null; }, 120);
const logWeb = (() => { try { return fs.readFileSync(path.join(salida, "web.log"), "utf8"); } catch { return ""; } })();
if (!login || login === "murio") { await detenerTodo(); fallar(`el servidor web no arrancó (fail-closed o error). Ultimas lineas de ${path.join(salida, "web.log")}:\n` + logWeb.split(/\r?\n/).slice(-15).join("\n")); }

// 3) verificación del perfil, latido y banner
const comprobaciones = [
  ["identificador de artefacto horneado en el paquete", true],
  ["servicio verificador independiente en ejecución, con latido firmado válido de este artefacto", true],
  ["el servidor registró «perfil homologacion-servidor VERIFICADO»", /perfil homologacion-servidor VERIFICADO/.test(logWeb)],
  ["/login responde 200", login.status === 200],
  ["banner de homologación visible en /login", /HOMOLOGACI(Ó|&Oacute;|&#211;|&#xD3;)N/i.test(login.texto) || /banner-homologacion/.test(login.texto)],
];
let ok = true; for (const [t, c] of comprobaciones) { console.log(`${c ? "OK   " : "FALLA"} ${t}`); ok = ok && !!c; }
if (!ok) { await detenerTodo(); fallar("verificación de arranque incompleta: el servidor se detuvo. Revise " + path.join(salida, "web.log")); }
console.log(`ARTEFACTO=${artefacto}`);
console.log(`NOVALVION (homologación) listo en http://127.0.0.1:${puerto}/login — pids registrados en ${salida}`);
