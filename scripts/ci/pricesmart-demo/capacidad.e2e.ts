// CAPACIDAD (hipotética) — carga SINTÉTICA escalonada contra la app de laboratorio y MariaDB 11.8.9 desechable. NO se ejecuta con el resto del E2E: solo cuando se pide (PS_E2E_FILES) desde el workflow manual.
// ESTADO: mediciones PRELIMINARES de ingeniería sobre un runner compartido de GitHub Actions (la app, MariaDB y el generador comparten máquina; la app corre en `next dev`, servidor de desarrollo de Next.js, NO producción: las cifras
// NO son una cota garantizada del rendimiento productivo ni una certificación de Hostinger KVM 4). El volumen real de PriceSmart NO está confirmado: los escenarios son hipotéticos. Ver PLAN-CAPACIDAD-VPS.md.
// Generador de lazo ABIERTO (la tasa pedida no depende de la latencia), sin reintentos automáticos (un 5xx es un 5xx). Mezcla: 90 % GET, 7 % POST nuevo, 2 % reenvío idéntico, 1 % cancelación.
import { readdirSync, readFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { API, connect, empresas, evidence, labOrder, uid, scopeFull, type Key, type Row } from "./e2e-support";
import type { Operation } from "../../../src/lib/integrations/pricesmart/security-contracts";

const ESCENARIOS = (process.env.PS_CAP_ESCENARIOS ?? "100").split(",").map((x) => Number(x.trim())).filter((n) => n > 0);
const ESCALONES = (process.env.PS_CAP_ESCALONES ?? "1,5,10,20").split(",").map((x) => Number(x.trim())).filter((n) => n > 0);
const SEG = Number(process.env.PS_CAP_SEG ?? 20); const CALENT = Number(process.env.PS_CAP_CALENT ?? 5); const ENFRIA = Number(process.env.PS_CAP_ENFRIA ?? 10); const REPS = Math.max(1, Number(process.env.PS_CAP_REPS ?? 1));
const WORKER_MS = Number(process.env.PS_CAP_WORKER_MS ?? 0);   // trabajador de reintentos de la vinculación dentro de la app (como el consumidor del runtime real); 0 = sin trabajador
const RAFAGA = Math.min(300, Math.max(0, Number(process.env.PS_CAP_RAFAGA ?? 0)));   // 0 = 10 × rps (máx. 300); >0 fija el tamaño (diagnóstico del límite de concurrencia)
const UMBRAL = { getP95: 500, postP95: 1000, p99: 2000, cpu: 70, ram: 75, pool: 15 };
const SALIDA = path.join(process.cwd(), process.env.PS_CAP_SALIDA ?? "ps-capacidad");
const KEY: Key = "a"; const LOCALHOST = "127.0.0.1";
let ctx: Awaited<ReturnType<typeof connect>>; const usuario = String(process.env.DB_USER); const schema = String(process.env.DB_NAME);
const stateRaw = JSON.parse(readFileSync(path.join(String(process.env.PS_DEMO_RUNDIR), "state.json"), "utf8")) as { app: { pid: number } };
const logApp = path.join(String(process.env.PS_DEMO_RUNDIR), "next.log");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
beforeAll(async () => { ctx = await connect(); mkdirSync(SALIDA, { recursive: true }); });
afterAll(async () => { await ctx.db.end().catch(() => undefined); });

// ---------- solicitudes crudas (SIN el reintento ante HTML de `call`: aquí no se oculta nada) ----------
type Op = "GET" | "POST" | "REENVIO" | "CANCEL";
type Res = { op: Op; status: number; ms: number; ok: boolean };
async function peticion(op: Op, id: string): Promise<Res> {
  const t0 = performance.now();
  try {
    let url = `${API}/${id}`; let method: "GET" | "POST" = "GET"; let operation: Operation = "orders:read"; let body: unknown;
    if (op === "POST" || op === "REENVIO") { url = API; method = "POST"; operation = "orders:create"; body = labOrder(id); }
    if (op === "CANCEL") { url = `${API}/${id}/cancellation-requests`; method = "POST"; operation = "orders:cancel"; body = { reason: "ORIGIN_REQUEST" }; }
    const bytes = body === undefined ? new Uint8Array(0) : new TextEncoder().encode(JSON.stringify(body));
    const headers: Record<string, string> = { accept: "application/json", "x-lab-evidence": evidence(KEY, operation, id, bytes) }; if (method === "POST") headers["content-type"] = "application/json";
    const res = await fetch(url, { method, headers, body: method === "POST" ? Buffer.from(bytes) : undefined, signal: AbortSignal.timeout(60000) }); await res.text();
    const esperado = op === "GET" ? [200] : op === "POST" ? [202] : op === "REENVIO" ? [200, 202] : [200, 202, 409];
    return { op, status: res.status, ms: performance.now() - t0, ok: esperado.includes(res.status) };
  } catch { return { op, status: 0, ms: performance.now() - t0, ok: false }; }
}
const pct = (xs: number[], p: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 10) / 10; };

// ---------- recursos: sistema, árbol de la app y MariaDB (de /proc) ----------
type Proc = { pid: number; ppid: number; comm: string; ticks: number; rssKb: number };
function procs(): Proc[] {
  const out: Proc[] = [];
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try { const st = readFileSync(`/proc/${d}/stat`, "utf8"); const r = st.lastIndexOf(")"); const f = st.slice(r + 2).split(" "); const comm = st.slice(st.indexOf("(") + 1, r);
      const rss = Number(f[21]) * 4; out.push({ pid: Number(d), ppid: Number(f[1]), comm, ticks: Number(f[11]) + Number(f[12]), rssKb: rss }); } catch { /* terminó */ }
  }
  return out;
}
function arbol(raiz: number, todos: Proc[]): Proc[] { const hijos = new Map<number, Proc[]>(); for (const p of todos) { const l = hijos.get(p.ppid) ?? []; l.push(p); hijos.set(p.ppid, l); } const acc: Proc[] = []; const pila = [raiz]; while (pila.length) { const x = pila.pop() as number; const me = todos.find((p) => p.pid === x); if (me) acc.push(me); for (const h of hijos.get(x) ?? []) pila.push(h.pid); } return acc; }
const cpuSistema = () => { const l = readFileSync("/proc/stat", "utf8").split("\n")[0].split(/\s+/).slice(1).map(Number); const idle = l[3] + (l[4] ?? 0); return { total: l.reduce((a, b) => a + b, 0), idle }; };
const ramSistema = () => { const m = readFileSync("/proc/meminfo", "utf8"); const g = (k: string) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(m)?.[1] ?? 0); return { totalKb: g("MemTotal"), usadaPct: (1 - g("MemAvailable") / g("MemTotal")) * 100 }; };
type Muestra = { t: number; cpuSis: number; ramSis: number; appCpu: number; appRssMb: number; dbCpu: number; dbRssMb: number; conexiones: number };
function muestreador() {
  let vivo = true; const serie: Muestra[] = []; let prev = { sis: cpuSistema(), t: Date.now(), app: 0, db: 0 }; const hz = 100; const nProc = Number(process.env.PS_CAP_NCPU ?? 0);
  const tarea = (async () => {
    while (vivo) {
      await sleep(1000);
      try {
        const todos = procs(); const app = arbol(stateRaw.app.pid, todos); const db = todos.filter((p) => p.comm === "mariadbd");
        const sis = cpuSistema(); const t = Date.now(); const dt = (t - prev.t) / 1000; const appT = app.reduce((a, p) => a + p.ticks, 0); const dbT = db.reduce((a, p) => a + p.ticks, 0);
        const cpuSis = 100 * (1 - (sis.idle - prev.sis.idle) / Math.max(1, sis.total - prev.sis.total));
        const conexiones = Number((await ctx.rows("SELECT COUNT(*) n FROM information_schema.PROCESSLIST WHERE USER = ? AND ID <> CONNECTION_ID()", [usuario]))[0].n);
        serie.push({ t, cpuSis, ramSis: ramSistema().usadaPct, appCpu: (100 * (appT - prev.app)) / hz / dt, appRssMb: app.reduce((a, p) => a + p.rssKb, 0) / 1024, dbCpu: (100 * (dbT - prev.db)) / hz / dt, dbRssMb: db.reduce((a, p) => a + p.rssKb, 0) / 1024, conexiones });
        prev = { sis, t, app: appT, db: dbT };
      } catch { /* una muestra perdida no invalida la medición */ }
    }
  })();
  void nProc;
  return { desde: () => serie.length, detener: async () => { vivo = false; await tarea; return serie; }, serie };
}
const media = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pico = (xs: number[]) => (xs.length ? Math.max(...xs) : 0);

// ---------- carga ----------
type Ctx = { aceptadas: string[]; porCancelar: string[]; cancelados: Set<string>; tot: Map<string, number> };
const contar = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
function elegir(c: Ctx): { op: Op; id: string } {
  const r = Math.random(); const pick = () => c.aceptadas[Math.floor(Math.random() * c.aceptadas.length)];
  if (r < 0.90 || !c.aceptadas.length) return { op: "GET", id: pick() ?? "inexistente" };
  if (r < 0.97) return { op: "POST", id: uid() };
  if (r < 0.99) return { op: "REENVIO", id: pick() };
  const id = c.porCancelar.splice(Math.floor(Math.random() * c.porCancelar.length), 1)[0]; return id ? { op: "CANCEL", id } : { op: "GET", id: pick() };
}
function aplicar(c: Ctx, p: { op: Op; id: string }, r: Res) { if (r.ok && r.op === "POST") { c.aceptadas.push(p.id); c.porCancelar.push(p.id); } if (r.op === "CANCEL") c.cancelados.add(p.id); contar(c.tot, `${r.op}:${r.status}`); }
/** Lazo ABIERTO a `rps` durante `seg` s: la solicitud i sale en t0 + i/rps aunque las anteriores no hayan vuelto. */
async function tramo(c: Ctx, rps: number, seg: number): Promise<{ res: Res[]; emitidas: number; objetivo: number; saltadas: number; atraso: number }> {
  const res: Res[] = []; const pend = new Set<Promise<void>>(); const objetivo = Math.round(rps * seg); const t0 = performance.now(); let emitidas = 0; let saltadas = 0; let atraso = 0;
  for (let i = 0; i < objetivo; i++) {
    const due = t0 + (i * 1000) / rps; const w = due - performance.now(); if (w > 1) await sleep(w); atraso = Math.max(atraso, performance.now() - due);
    if (pend.size >= 400) { saltadas++; continue; }   // el generador no puede sostener la tasa: se anota, NO se oculta
    const p = elegir(c); emitidas++; const h: Promise<void> = peticion(p.op, p.id).then((r) => { res.push(r); aplicar(c, p, r); }).finally(() => pend.delete(h)); pend.add(h);
  }
  await Promise.all(pend); return { res, emitidas, objetivo, saltadas, atraso: Math.round(atraso) };
}
const CUBOS = [10, 25, 50, 100, 200, 500, 1000, 2000, 5000];
const histograma = (xs: number[]) => { const h: Record<string, number> = {}; for (const c of CUBOS) h[`<=${c}ms`] = 0; h[`>${CUBOS[CUBOS.length - 1]}ms`] = 0; for (const x of xs) { const c = CUBOS.find((b) => x <= b); h[c === undefined ? `>${CUBOS[CUBOS.length - 1]}ms` : `<=${c}ms`]++; } return h; };
const resumen = (res: Res[]) => { const por = (op: Op[]) => res.filter((r) => op.includes(r.op)).map((r) => r.ms); const g = por(["GET"]); const po = por(["POST", "REENVIO", "CANCEL"]); const todo = res.map((r) => r.ms);
  const st = new Map<number, number>(); for (const r of res) st.set(r.status, (st.get(r.status) ?? 0) + 1);
  return { n: res.length, histGet: histograma(g), histEscritura: histograma(po), getP50: pct(g, 50), getP95: pct(g, 95), getP99: pct(g, 99), postP50: pct(po, 50), postP95: pct(po, 95), postP99: pct(po, 99), p99: pct(todo, 99), estados: Object.fromEntries(st), cincos: res.filter((r) => r.status >= 500).length, inesperados: res.filter((r) => !r.ok).length, limitadas: res.filter((r) => r.status === 429).length }; };

const tablas = async () => Number((await ctx.rows("SELECT COALESCE(SUM(data_length + index_length), 0) b FROM information_schema.TABLES WHERE table_schema = ? AND (table_name LIKE 'ps\\_%' OR table_name LIKE 'tms\\_solicitud%' OR table_name = 'auditoria')", [schema]))[0].b);
const s = scopeFull(KEY);
const ordenesBD = async () => Number((await ctx.rows("SELECT COUNT(*) n FROM ps_api01_orders WHERE tenant_id = ? AND client_id = ?", [s.tenantId, s.clientId]))[0].n);
const solicitudesBD = async () => Number((await ctx.rows("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente LIKE 'PS%'", [empresas.a.empresaId]))[0].n);
// Estado de los trabajos de vinculación: una orden CANCELADA antes de vincularse NO genera solicitud por diseño (queda BLOQUEADA/ORDER_NOT_ELIGIBLE, API13.12); eso no es una pérdida.
const trabajos = async () => { const r = await ctx.rows("SELECT status, COALESCE(last_outcome, '') oc, COUNT(*) n FROM ps_api13_link_jobs WHERE empresa_id = ? GROUP BY status, last_outcome", [empresas.a.empresaId]); const m: Record<string, number> = {}; for (const x of r) m[`${x.status}/${x.oc}`] = Number(x.n); return m; };
const colaVinculacion = async () => { const r = (await ctx.rows("SELECT SUM(status = 'PENDING') pend, SUM(attempts > 0) reint, MAX(attempts) maxInt FROM ps_api13_link_jobs WHERE empresa_id = ?", [empresas.a.empresaId]))[0]; return { pendientes: Number(r.pend ?? 0), conReintentos: Number(r.reint ?? 0), maxIntentos: Number(r.maxInt ?? 0) }; };
const AGOTAMIENTO = /Too many connections|ER_CON_COUNT_ERROR|Queue limit reached|PROTOCOL_CONNECTION_LOST|ECONNREFUSED|connect ETIMEDOUT|ER_LOCK_DEADLOCK/i;
const tamLog = () => (existsSync(logApp) ? statSync(logApp).size : 0);
const logDesde = (o: number) => (existsSync(logApp) ? readFileSync(logApp).subarray(o).toString("utf8") : "").replace(/((?:cookie|authorization|x-lab-evidence|password|secret|token)["']?\s*[:=]\s*)[^\s,;"']+/gi, "$1[TACHADO]").replace(/\b[0-9a-f]{40,}\b/gi, "[HEX]");

type Escalon = Row;
async function sembrar(c: Ctx, n: number) {
  const t0 = performance.now(); const ids = Array.from({ length: n }, () => uid()); let i = 0; let limitadas = 0; let fallos = 0;
  await Promise.all(Array.from({ length: 10 }, async () => { for (;;) { const k = i++; if (k >= ids.length) return; for (let intento = 0; intento < 30; intento++) { const r = await peticion("POST", ids[k]); if (r.ok) { c.aceptadas.push(ids[k]); c.porCancelar.push(ids[k]); break; } if (r.status === 429) { limitadas++; await sleep(500); continue; } fallos++; break; } } }));
  const seg = (performance.now() - t0) / 1000; return { pedidas: n, aceptadas: c.aceptadas.length, segundos: Math.round(seg * 10) / 10, porSegundo: Math.round((c.aceptadas.length / seg) * 10) / 10, limitadas, fallos };
}

describe("capacidad hipotética (preliminar, GitHub Actions; no certifica Hostinger KVM 4)", () => {
  it("CAP escenarios, escalones y umbrales", async () => {
    const ram = ramSistema(); const ncpu = readFileSync("/proc/cpuinfo", "utf8").split("\n").filter((l) => l.startsWith("processor")).length;
    const inicioMs = Date.now(); const informe: Row = { generado: new Date().toISOString(), aviso: "Mediciones preliminares sintéticas; escenarios hipotéticos; no es volumen real de PriceSmart ni certificación de Hostinger KVM 4. La app corre en `next dev` (servidor de desarrollo; no es producción).", maquina: { vcpu: ncpu, ramMb: Math.round(ram.totalKb / 1024), generadorYBdEnLaMismaMaquina: true },
      config: { escenarios: ESCENARIOS, escalones: ESCALONES, segundosEstables: SEG, calentamiento: CALENT, enfriamiento: ENFRIA, repeticiones: REPS, trabajadorMs: WORKER_MS, rafaga: RAFAGA || "10 × rps (máx. 300)", mezcla: { GET: 90, POST: 7, REENVIO: 2, CANCEL: 1 }, umbrales: UMBRAL }, escenarios: [] as Row[] };
    for (const N of ESCENARIOS) {
      const c: Ctx = { aceptadas: [], porCancelar: [], cancelados: new Set(), tot: new Map() }; const log0 = tamLog();
      const ord0 = await ordenesBD(); const sol0 = await solicitudesBD(); const alm0 = await tablas(); const trab0 = await trabajos();
      const mu = muestreador(); const siembra = await sembrar(c, N);
      console.log(`[CAP] N=${N} siembra ${JSON.stringify(siembra)} (consulta individual por orden cada hora ≈ ${(N / 3600).toFixed(3)} req/s)`);
      const escalones: Escalon[] = []; let saturado: string | null = null;
      for (let rep = 1; rep <= REPS && !saturado; rep++) {
        for (const rps of ESCALONES) {
          await tramo(c, rps, CALENT);                       // calentamiento (no se mide)
          const i0 = mu.serie.length; const l0 = tamLog(); const t = await tramo(c, rps, SEG);
          // ráfaga concentrada: 10 × rps consultas simultáneas (máx. 300) tras la meseta
          const lRafaga = tamLog();
          const rafaga = await Promise.all(Array.from({ length: RAFAGA > 0 ? RAFAGA : Math.min(300, rps * 10) }, () => peticion("GET", c.aceptadas[Math.floor(Math.random() * c.aceptadas.length)])));
          const ser = mu.serie.slice(i0); const r = resumen(t.res); const rf = resumen(rafaga);
          const cpu = media(ser.map((x) => x.cpuSis)); const ramU = media(ser.map((x) => x.ramSis)); const con = pico(ser.map((x) => x.conexiones)); const lg = logDesde(l0);
          const motivos: string[] = [];
          if ((r.getP95 ?? 0) > UMBRAL.getP95) motivos.push(`GET p95 ${r.getP95} > ${UMBRAL.getP95}`); if ((r.postP95 ?? 0) > UMBRAL.postP95) motivos.push(`POST p95 ${r.postP95} > ${UMBRAL.postP95}`);
          if ((r.p99 ?? 0) > UMBRAL.p99) motivos.push(`p99 ${r.p99} > ${UMBRAL.p99}`); if (cpu > UMBRAL.cpu) motivos.push(`CPU ${cpu.toFixed(0)}% > ${UMBRAL.cpu}`); if (ramU > UMBRAL.ram) motivos.push(`RAM ${ramU.toFixed(0)}% > ${UMBRAL.ram}`);
          if (con > UMBRAL.pool) motivos.push(`conexiones ${con} > ${UMBRAL.pool}`); if (r.cincos || rf.cincos) motivos.push(`HTTP 5xx ${r.cincos}+${rf.cincos}`); if (r.inesperados) motivos.push(`respuestas inesperadas ${r.inesperados}`);
          if (AGOTAMIENTO.test(lg)) motivos.push("indicios de saturación en el log del servidor"); if (t.emitidas < t.objetivo * 0.9) motivos.push(`el generador emitió ${t.emitidas}/${t.objetivo}`);
          const fila: Row = { escenario: N, repeticion: rep, rpsObjetivo: rps, duracionSeg: SEG, emitidas: t.emitidas, objetivoSolicitudes: t.objetivo, saltadasPorGenerador: t.saltadas, rpsLogrado: Math.round((t.emitidas / SEG) * 10) / 10, atrasoMaxMs: t.atraso, ...r, rafaga: { n: rf.n, getP99: rf.getP99, cincos: rf.cincos, inesperados: rf.inesperados }, sistemaCpuMedia: Math.round(cpu), sistemaRamMedia: Math.round(ramU), appCpuMedia: Math.round(media(ser.map((x) => x.appCpu))), appRssMbPico: Math.round(pico(ser.map((x) => x.appRssMb))), dbCpuMedia: Math.round(media(ser.map((x) => x.dbCpu))), dbRssMbPico: Math.round(pico(ser.map((x) => x.dbRssMb))), conexionesPico: con, cumple: motivos.length === 0, motivos };
          fila.colaVinculacion = await colaVinculacion(); escalones.push(fila); console.log(`[CAP] N=${N} rep=${rep} ${rps} rps → ${JSON.stringify(fila)}`);
          if (motivos.length) { saturado = `N=${N} rep=${rep} ${rps} rps: ${motivos.join("; ")}`; console.log(`[CAP] SATURACIÓN detectada, se detiene el incremento: ${saturado}`); if (r.cincos || rf.cincos) { const lr = logDesde(lRafaga).replace(/\x1b\[[0-9;]*m/g, "").split("\n"); const err = lr.filter((x) => /\b5\d\d in\b|Error|error|⨯|ER_|ECONN|timeout/i.test(x)); console.log(`[CAP] causas 5xx (primeras líneas del servidor, tachadas): ${JSON.stringify(err.slice(0, 25).map((x) => x.slice(0, 400)))} total=${err.length}`); } break; }
          await sleep(ENFRIA * 100);
        }
      }
      // enfriamiento y recuperación
      await sleep(ENFRIA * 1000); const rec = await Promise.all(Array.from({ length: 20 }, () => peticion("GET", c.aceptadas[Math.floor(Math.random() * c.aceptadas.length)]))); const recR = resumen(rec);
      const serie = await mu.detener(); const conFinal = serie.length ? serie[serie.length - 1].conexiones : null;
      // integridad: sin órdenes perdidas ni duplicadas; vinculación al TMS con cota
      const aceptadas = new Set(c.aceptadas).size; const t1 = Date.now(); let ord1 = await ordenesBD(); let sol1 = await solicitudesBD();
      while (Date.now() - t1 < 120000 && (sol1 - sol0 < aceptadas)) { await sleep(1000); sol1 = await solicitudesBD(); } ord1 = await ordenesBD();
      const dup = Number((await ctx.rows("SELECT COUNT(*) n FROM (SELECT external_order_id FROM ps_api01_orders WHERE tenant_id = ? AND client_id = ? GROUP BY external_order_id HAVING COUNT(*) > 1) d", [s.tenantId, s.clientId]))[0].n);
      const alm1 = await tablas(); const lgAll = logDesde(log0);
      const trab1 = await trabajos(); const deltaTrab: Record<string, number> = {}; for (const k of new Set([...Object.keys(trab0), ...Object.keys(trab1)])) { const d = (trab1[k] ?? 0) - (trab0[k] ?? 0); if (d !== 0) deltaTrab[k] = d; }
      const porCancelacionPrevia = Object.entries(deltaTrab).filter(([k]) => /^(BLOCKED|EXHAUSTED)\/ORDER_NOT_ELIGIBLE/.test(k)).reduce((a, [, v]) => a + v, 0); const sinVincular = aceptadas - (sol1 - sol0);
      const integridad = { trabajosDelta: deltaTrab, sinVincularPorCancelacionPrevia: porCancelacionPrevia, sinVincularInexplicadas: sinVincular - porCancelacionPrevia, aceptadasDistintas: aceptadas, ordenesNuevasEnBD: ord1 - ord0, solicitudesNuevasEnTMS: sol1 - sol0, perdidas: aceptadas - (ord1 - ord0), sinVincularAlFinal: sinVincular, duplicadas: dup, cancelaciones: c.cancelados.size, almacenamientoBytes: alm1 - alm0, bytesPorOrden: Math.round((alm1 - alm0) / Math.max(1, aceptadas)), errores5xxEnElLog: (lgAll.match(/⨯|\b5\d\d\b in/g) ?? []).length, saturacionEnElLog: AGOTAMIENTO.test(lgAll) };
      const recuperacion = { getP95: recR.getP95, estados: recR.estados, conexionesFinal: conFinal };
      console.log(`[CAP] N=${N} integridad=${JSON.stringify(integridad)} recuperacion=${JSON.stringify(recuperacion)} saturado=${saturado ?? "no"} totales=${JSON.stringify(Object.fromEntries(c.tot))}`);
      (informe.escenarios as Row[]).push({ N, siembra, escalones, saturadoEn: saturado, integridad, recuperacion, totales: Object.fromEntries(c.tot) });
      informe.solicitudesTotales = (informe.escenarios as Row[]).reduce((a, e) => a + (e.escalones as Row[]).reduce((b, f) => b + Number(f.n), 0), 0); informe.duracionTotalSeg = Math.round((Date.now() - inicioMs) / 1000);
      writeFileSync(path.join(SALIDA, "resultados.json"), JSON.stringify(informe, null, 1));
      expect(integridad.perdidas, `N=${N}: órdenes perdidas`).toBe(0); expect(integridad.sinVincularInexplicadas, `N=${N}: órdenes aceptadas sin vincular y sin explicación (trabajos ${JSON.stringify(deltaTrab)})`).toBe(0); expect(integridad.duplicadas, `N=${N}: duplicados`).toBe(0);
    }
    const md = ["# Capacidad hipotética — mediciones preliminares (GitHub Actions)", "", String(informe.aviso), "", `Máquina: ${(informe.maquina as Row).vcpu} vCPU, ${(informe.maquina as Row).ramMb} MB.`, "", "| N | rep | rps obj/log | GET p95 | POST p95 | p99 | CPU sis % | RAM sis % | app CPU % | app RSS MB | BD CPU % | BD RSS MB | conex. | 5xx | cola vinc. | cumple |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|"];
    for (const e of informe.escenarios as Row[]) for (const f of e.escalones as Row[]) md.push(`| ${f.escenario} | ${f.repeticion} | ${f.rpsObjetivo}/${f.rpsLogrado} | ${f.getP95} | ${f.postP95} | ${f.p99} | ${f.sistemaCpuMedia} | ${f.sistemaRamMedia} | ${f.appCpuMedia} | ${f.appRssMbPico} | ${f.dbCpuMedia} | ${f.dbRssMbPico} | ${f.conexionesPico} | ${f.cincos} | ${(f.colaVinculacion as Row | undefined)?.pendientes ?? "?"} | ${f.cumple ? "sí" : "NO: " + (f.motivos as string[]).join("; ")} |`);
    writeFileSync(path.join(SALIDA, "resumen.md"), md.join("\n") + "\n"); console.log(md.join("\n"));
    void LOCALHOST; void empresas;
  }, 6 * 60 * 60 * 1000);
});
