import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { huellaDe, normalizarCreacion, pareceAppDelLaboratorio, verificarIdentidad } from "../pricesmart-api06a/identidad-proceso.mjs";
import { acreditarDetencionApp, detenerApp, estadoServidor, registrarHuella } from "../pricesmart-api06a/apagado-verificado.mjs";
import { classifyProcess, processesReferencing } from "../pricesmart-api06a/procinfo.mjs";

// PS-H13 — reutilización de PID en Windows: el PID 24020 de MariaDB pasó a node_repl.exe (Codex). Estas pruebas son ESTÁTICAS (sin PowerShell ni procesos): las consultas se inyectan.
const MARIADB = { pid: 24020, exe: "D:\\lab\\engine\\bin\\mariadbd.exe", cmd: "mariadbd.exe --datadir=D:\\lab\\run\\data", created: "2026-12-07T14:00:00.1234567Z" };
const REPL = { pid: 24020, exe: "C:\\Users\\x\\AppData\\codex\\node_repl.exe", cmd: "node_repl.exe --serve", created: "2026-12-07T15:42:10.5000000Z" };
const APP = { pid: 31000, exe: "C:\\Program Files\\nodejs\\node.exe", cmd: "node D:\\lab\\repo\\node_modules\\next\\dist\\bin\\next dev --webpack --hostname 127.0.0.1 --port 5123", created: "2026-12-07T14:05:00.0000000Z" };
const present = (info: object) => ({ state: "present", info });
const huellaBd = huellaDe(MARIADB); const huellaApp = huellaDe(APP);

describe("PS-H13 huella e identidad (más allá del PID)", () => {
  it("la huella guarda PID, hora de creación UTC normalizada a milisegundos y nombre del ejecutable (sin ruta ni línea de comandos)", () => {
    expect(huellaBd).toEqual({ pid: 24020, created: "2026-12-07T14:00:00.123Z", exe: "mariadbd.exe" });
    expect(normalizarCreacion("2026-12-07T14:00:00Z")).toBe("2026-12-07T14:00:00.000Z");
    for (const malo of [undefined, null, "", "ayer", "2026-12-07 14:00:00", "2026-12-07T14:00:00+06:00", "2026-13-40T99:00:00Z", 5]) expect(normalizarCreacion(malo as never), String(malo)).toBeNull();
    expect(huellaDe({ pid: 1, exe: "x.exe" })).toBeNull(); expect(huellaDe({ pid: 1, created: "2026-12-07T14:00:00Z" })).toBeNull();   // datos insuficientes: no se inventa
  });
  it("mismo proceso (misma hora de creación y ejecutable) → same, aunque la hora llegue con otra precisión", () => {
    expect(verificarIdentidad({ ...MARIADB, created: "2026-12-07T14:00:00.1234999Z" }, huellaBd)).toEqual({ estado: "same" });
  });
  it("EL CASO REAL: el PID 24020 ahora es node_repl.exe creado más tarde → reused (el servidor original ya no existe)", () => {
    expect(verificarIdentidad(REPL, huellaBd)).toMatchObject({ estado: "reused", ejecutableActual: "node_repl.exe" });
  });
  it("misma hora pero otro ejecutable, o mismo ejecutable con otra hora de creación → reused", () => {
    expect(verificarIdentidad({ ...MARIADB, exe: "C:\\otro\\node.exe" }, huellaBd).estado).toBe("reused");
    expect(verificarIdentidad({ ...MARIADB, created: "2026-12-07T14:00:07.0000000Z" }, huellaBd).estado).toBe("reused");
  });
  it("SIN evidencia positiva NUNCA se concluye «reutilizado»: ejecuciones anteriores sin huella, huella corrupta, PID distinto o proceso sin hora de creación → unproven", () => {
    expect(verificarIdentidad(REPL, undefined).estado).toBe("unproven"); expect(verificarIdentidad(REPL, null).estado).toBe("unproven");
    expect(verificarIdentidad(REPL, { pid: 24020, created: "mal", exe: "mariadbd.exe" }).estado).toBe("unproven");
    expect(verificarIdentidad({ ...REPL, pid: 99 }, huellaBd).estado).toBe("unproven");
    const { created: _c, ...sinHora } = REPL; void _c; expect(verificarIdentidad(sinHora, huellaBd).estado).toBe("unproven");
  });
  it("respaldo para la app sin huella: solo node.exe ejecutando next con el puerto registrado; nunca por nombre solo", () => {
    expect(pareceAppDelLaboratorio(APP, 5123)).toBe(true);
    expect(pareceAppDelLaboratorio(APP, 5124)).toBe(false); expect(pareceAppDelLaboratorio(REPL, 5123)).toBe(false);
    expect(pareceAppDelLaboratorio({ ...APP, cmd: "node server.js --port 5123" }, 5123)).toBe(false);
    expect(pareceAppDelLaboratorio({ ...APP, exe: "C:\\x\\notnode.exe" }, 5123)).toBe(false);
  });
});

describe("PS-H13 apagado de la app: solo se detiene lo demostrado como del laboratorio", () => {
  const estado = (ident?: object) => ({ app: { pid: 31000, port: 5123 }, ident });
  it("misma identidad → se detiene con taskkill sobre ESE PID", () => {
    const taskkill = vi.fn(); const r = detenerApp(estado({ app: huellaApp }), { inspect: () => present(APP), taskkill });
    expect(r).toMatchObject({ detenida: true }); expect(taskkill).toHaveBeenCalledWith(31000);
  });
  it("PID reutilizado por otro proceso (node_repl.exe) → NO se toca; se informa", () => {
    const taskkill = vi.fn(); const r = detenerApp(estado({ app: huellaApp }), { inspect: () => present({ ...REPL, pid: 31000 }), taskkill });
    expect(r).toMatchObject({ detenida: false, pidReutilizado: true, ejecutableActual: "node_repl.exe" }); expect(taskkill).not.toHaveBeenCalled();
  });
  it("ejecución ANTERIOR sin huella: se detiene solo si la línea de comandos es la de next con el puerto registrado; un proceso ajeno NO se mata", () => {
    const a = vi.fn(); expect(detenerApp(estado(), { inspect: () => present(APP), taskkill: a }).detenida).toBe(true); expect(a).toHaveBeenCalledOnce();
    const b = vi.fn(); expect(detenerApp(estado(), { inspect: () => present({ ...REPL, pid: 31000 }), taskkill: b })).toMatchObject({ detenida: false }); expect(b).not.toHaveBeenCalled();
  });
  it("proceso ausente, consulta no verificable o sin app: nunca se llama a taskkill", () => {
    const k = vi.fn();
    expect(detenerApp(estado({ app: huellaApp }), { inspect: () => ({ state: "absent" }), taskkill: k })).toMatchObject({ accion: "ya ausente" });
    expect(detenerApp(estado({ app: huellaApp }), { inspect: () => ({ state: "unknown", reason: "acceso denegado" }), taskkill: k }).detenida).toBe(false);
    expect(detenerApp({ app: null, ident: {} }, { inspect: () => { throw new Error("no debe consultar"); }, taskkill: k })).toMatchObject({ accion: "sin app" });
    expect(k).not.toHaveBeenCalled();
  });
});

describe("PS-H13 estado del servidor MariaDB al apagar", () => {
  const st = (ident?: object) => ({ m: { pid: 24020, runDir: "D:\\lab\\run\\novalvion-ps-api06a-abc123" }, ident });
  const ninguno = () => ({ state: "none" });
  it("PID reutilizado por node_repl.exe + huella registrada + nadie menciona el directorio → el servidor está ausente (y se informa el ejecutable ajeno, sin tocarlo)", () => {
    expect(estadoServidor(st({ db: huellaBd }), { inspect: () => present(REPL), referencing: ninguno })).toEqual({ estado: "absent", pidReutilizado: true, ejecutableActual: "node_repl.exe" });
  });
  it("si otro proceso aún menciona el directorio de ejecución, NO se concluye ausencia (la guarda no se debilita)", () => {
    expect(estadoServidor(st({ db: huellaBd }), { inspect: () => present(REPL), referencing: () => ({ state: "present", procs: [{ pid: 7, exe: "x", cmd: "y" }] }) }).estado).toBe("present");
    expect(estadoServidor(st({ db: huellaBd }), { inspect: () => present(REPL), referencing: () => ({ state: "unknown", reason: "x" }) }).estado).toBe("unknown");
  });
  it("sin huella (ejecuciones anteriores, como el laboratorio actual) el comportamiento cauteloso NO cambia: un proceso con ese PID cuenta como vivo", () => {
    expect(estadoServidor(st(), { inspect: () => present(REPL), referencing: ninguno }).estado).toBe("present");
    expect(estadoServidor(st({}), { inspect: () => present(REPL), referencing: ninguno }).estado).toBe("present");
  });
  it("el servidor real sigue contando como vivo; ausente y no verificable se respetan", () => {
    expect(estadoServidor(st({ db: huellaBd }), { inspect: () => present(MARIADB), referencing: ninguno })).toMatchObject({ estado: "present", identidad: "same" });
    expect(estadoServidor(st({ db: huellaBd }), { inspect: () => ({ state: "absent" }), referencing: ninguno }).estado).toBe("absent");
    expect(estadoServidor(st({ db: huellaBd }), { inspect: () => ({ state: "unknown", reason: "x" }), referencing: ninguno }).estado).toBe("unknown");
  });
  it("registrarHuella reintenta hasta que el proceso es visible y devuelve null (sin inventar) si nunca lo es", async () => {
    let n = 0; const inspect = () => (++n < 3 ? { state: "absent" } : present(MARIADB));
    expect(await registrarHuella(24020, { inspect, wait: async () => undefined })).toEqual(huellaBd);
    expect(await registrarHuella(1, { inspect: () => ({ state: "absent" }), wait: async () => undefined, intentos: 3 })).toBeNull();
  });
});

describe("PS-H13 consultas de procesos (sin PowerShell real)", () => {
  const ok = (v: unknown) => ({ status: 0, signal: null, error: undefined, stdout: JSON.stringify(v), stderr: "" });
  it("classifyProcess conserva la forma anterior y añade `created` solo si la consulta lo trae", () => {
    const base = { found: true, pid: 24020, exe: MARIADB.exe, cmd: MARIADB.cmd };
    expect(classifyProcess(ok(base), 24020)).toEqual({ state: "present", info: { pid: 24020, exe: MARIADB.exe, cmd: MARIADB.cmd } });
    expect(classifyProcess(ok({ ...base, created: MARIADB.created }), 24020)).toMatchObject({ state: "present", info: { created: MARIADB.created } });
  });
  it("processesReferencing: solo acepta una ruta absoluta de Windows sin comillas ni metacaracteres y devuelve none/present según la consulta", () => {
    for (const mala of ["", "relativo\\ruta", "D:\\lab'; calc; '", "D:\\lab\\a`b\\ruta", "C:\\x", "D:\\lab\\$env:TEMP\\run-01"]) expect(processesReferencing(mala, () => { throw new Error("no debe ejecutar"); }).state, mala).toBe("unknown");
    const dir = "D:\\lab\\run\\novalvion-ps-api06a-abc123";
    expect(processesReferencing(dir, () => ok({ ok: true, total: 80, procs: [] }))).toEqual({ state: "none" });
    expect(processesReferencing(dir, () => ok({ ok: true, total: 80, procs: [{ pid: 9, exe: "x.exe", cmd: dir }] })).state).toBe("present");
    expect(processesReferencing(dir, () => ok({ ok: true, total: 2, procs: [] })).state).toBe("unknown");   // lista global sospechosamente corta
  });
});

// H29 — `restart-app` no arranca otro servidor si no se acredita la detención del anterior (dos apps a la vez duplican pools y conexiones).
describe("H29 acreditación de la detención de la app anterior", () => {
  const state = { app: { pid: 31000, port: 5123 }, ident: { app: huellaApp } };
  const libre = () => ({ state: "free" }); const ocupado = () => ({ state: "busy", count: 3, timeWait: 0 });
  const sinDesc = () => ({ state: "none" }); const sinEspera = { wait: async () => undefined, intentos: 3 };
  const detenida = { accion: "detenida (identidad verificada)", detenida: true };
  const ausente = () => ({ state: "absent" });

  it("detenida + proceso ausente + sin descendientes + puerto libre → ok", async () => {
    expect(await acreditarDetencionApp(state, detenida, { ...sinEspera, inspect: ausente, descendants: sinDesc, port: libre })).toMatchObject({ ok: true });
  });
  it("el proceso sigue vivo tras la espera → NO ok (no se arranca otro)", async () => {
    const r = await acreditarDetencionApp(state, detenida, { ...sinEspera, inspect: () => present(APP), descendants: sinDesc, port: libre });
    expect(r.ok).toBe(false); expect(r.motivo).toMatch(/sigue vivo/);
  });
  it("ausente pero el puerto sigue ocupado (hijo huérfano de next dev con el pool abierto) → NO ok", async () => {
    const r = await acreditarDetencionApp(state, detenida, { ...sinEspera, inspect: ausente, descendants: sinDesc, port: ocupado });
    expect(r.ok).toBe(false); expect(r.motivo).toMatch(/puerto 5123/);
  });
  it("quedan descendientes del PID → NO ok", async () => {
    const r = await acreditarDetencionApp(state, detenida, { ...sinEspera, inspect: ausente, descendants: () => ({ state: "present", procs: [{ pid: 29924 }] }), port: libre });
    expect(r.ok).toBe(false); expect(r.motivo).toMatch(/29924/);
  });
  it("cualquier consulta que no se pueda completar falla CERRADO (proceso, descendientes o puerto desconocidos)", async () => {
    for (const d of [{ inspect: () => ({ state: "unknown", reason: "acceso denegado" }), descendants: sinDesc, port: libre }, { inspect: ausente, descendants: () => ({ state: "unknown", reason: "x" }), port: libre }, { inspect: ausente, descendants: sinDesc, port: () => ({ state: "unknown", reason: "x" }) }])
      expect((await acreditarDetencionApp(state, detenida, { ...sinEspera, ...d })).ok).toBe(false);
  });
  it("detenerApp NO detuvo nada (no verificable / PID no demostrado / sin permiso) → NO ok, sin consultar más", async () => {
    for (const accion of ["no verificable (acceso denegado); NO se detiene", "el PID no se demostró de la app del laboratorio; NO se detiene"]) {
      const r = await acreditarDetencionApp(state, { accion, detenida: false }, { ...sinEspera, inspect: ausente, descendants: sinDesc, port: libre });
      expect(r.ok).toBe(false); expect(r.motivo).toMatch(/NO se detuvo/);
    }
  });
  it("«ya ausente» o PID reutilizado solo se aceptan con el puerto registrado LIBRE", async () => {
    for (const previa of [{ accion: "ya ausente", detenida: false }, { accion: "el PID fue reutilizado por otro proceso; NO se toca", detenida: false, pidReutilizado: true }]) {
      expect((await acreditarDetencionApp(state, previa, { port: libre })).ok).toBe(true);
      expect((await acreditarDetencionApp(state, previa, { port: ocupado })).ok).toBe(false);
      expect((await acreditarDetencionApp(state, previa, { port: () => ({ state: "unknown", reason: "x" }) })).ok).toBe(false);
    }
  });
  it("un PID reutilizado por otro proceso tras taskkill cuenta como «la app original ya no existe»", async () => {
    expect(await acreditarDetencionApp(state, detenida, { ...sinEspera, inspect: () => present({ ...REPL, pid: 31000 }), descendants: sinDesc, port: libre })).toMatchObject({ ok: true });
  });
  it("restart-app invoca la acreditación ANTES de arrancar el servidor nuevo y aborta (fail) si no se acredita", () => {
    const src = readFileSync("scripts/ci/pricesmart-demo/demo.mjs", "utf8"); const f = src.slice(src.indexOf("async function restartApp()"), src.indexOf("async function addPersonal()"));
    const iAcredita = f.indexOf("acreditarDetencionApp(state, previa)"); const iFail = f.indexOf("restart-app NO arrancó otra app"); const iSpawn = f.indexOf("cp.spawn(");
    expect(iAcredita).toBeGreaterThan(0); expect(iFail).toBeGreaterThan(iAcredita); expect(iSpawn).toBeGreaterThan(iFail);
    expect(f.slice(0, iFail)).not.toMatch(/writeState/);   // no se modifica state.json antes de acreditar
  });
});
