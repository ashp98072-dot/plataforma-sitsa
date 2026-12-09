// H29 — CONEXIONES ACOTADAS contra la app real (`next dev`) y MariaDB 11.8.9 desechable. Antes de la corrección cada paquete de ruta y cada recarga en caliente creaba su propio pool de 15 conexiones
// (400 conexiones ≈ 27 pools) y nunca las devolvía. Aquí se recorren decenas de rutas DISTINTAS (cada una es un paquete distinto de `next dev`) varias rondas, se mide el número de conexiones de la app en el
// servidor (information_schema.PROCESSLIST) ANTES, DURANTE (muestreo cada 250 ms) y DESPUÉS, y se exige: pico ≤ 15 (el tope de UN pool), retorno a pocas conexiones al quedar inactiva y recuperación tras matar
// sus conexiones desde el servidor. No sube `max_connections`. Datos sintéticos; no es una prueba de rendimiento de producción.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { API, BASE, call, connect, empresas, get, post, uid } from "./e2e-support";

const TOPE_POOL = 15;            // CONEXIONES_MAX_POOL de src/lib/db.ts
const MAX_OCIOSAS = 3;           // maxIdle del pool
let ctx: Awaited<ReturnType<typeof connect>>;
const slug = empresas.a.slug;
const usuario = process.env.DB_USER as string;
beforeAll(async () => { ctx = await connect(); });
afterAll(async () => { await ctx.db.end().catch(() => undefined); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Conexiones de la APP al servidor (todas las de su usuario salvo la de esta prueba). */
const conexiones = async () => Number((await ctx.rows("SELECT COUNT(*) n FROM information_schema.PROCESSLIST WHERE USER = ? AND ID <> CONNECTION_ID()", [usuario]))[0].n);
/** Muestrea el número de conexiones hasta que se pida detener; devuelve el máximo observado. */
function muestrear() {
  let alto = 0, vivo = true; const serie: number[] = [];
  const tarea = (async () => { while (vivo) { try { const n = await conexiones(); serie.push(n); alto = Math.max(alto, n); } catch { /* una muestra perdida no invalida el máximo */ } await sleep(250); } })();
  return { detener: async () => { vivo = false; await tarea; return { pico: alto, muestras: serie.length }; } };
}

/** Rutas GET de empresa SIN otros segmentos dinámicos: cada una es un paquete distinto en `next dev`. */
function rutasGet(): string[] {
  const raiz = path.join(process.cwd(), "src", "app", "api", "empresas", "[slug]"); const out: string[] = [];
  const visitar = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = path.join(dir, n); const st = statSync(p);
      if (st.isDirectory()) { if (!n.startsWith("[") || n === "[slug]") visitar(p); continue; }
      if (n !== "route.ts") continue;
      const rel = path.relative(raiz, dir).split(path.sep).join("/");
      if (!rel || rel.includes("[") || /export|import|descarg|backup|cron|reciclaje/i.test(rel)) continue;
      if (/export\s+(async\s+)?function\s+GET\b|export\s+const\s+GET\b/.test(readFileSync(p, "utf8"))) out.push(`/api/empresas/{slug}/${rel}`);
    }
  };
  visitar(raiz); out.sort();
  const paso = Math.max(1, Math.floor(out.length / 45)); return out.filter((_, i) => i % paso === 0).slice(0, 45);
}
type Visita = { status: number; resumen: string };
const visitar = async (url: string): Promise<Visita> => {
  try {
    const r = await fetch(`${BASE}${url.replace("{slug}", slug)}`, { headers: { cookie: ctx.cookie }, signal: AbortSignal.timeout(90000), redirect: "manual" }); const t = await r.text();
    return { status: r.status, resumen: t.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160) };
  } catch (e) { return { status: 0, resumen: `sin respuesta: ${(e as Error).message}`.slice(0, 160) }; }
};
/** Log de `next dev` (estándar del arnés): permite atribuir cada 5xx a su causa real. */
const logApp = path.join(String(process.env.PS_DEMO_RUNDIR), "next.log");
const tamanoLog = () => (existsSync(logApp) ? statSync(logApp).size : 0);
const logDesde = (desde: number) => (existsSync(logApp) ? readFileSync(logApp).subarray(desde).toString("utf8") : "");
/** Causas distintas registradas en el log (líneas de error normalizadas), con su recuento. */
const causasDelLog = (texto: string) => {
  const m = new Map<string, number>();
  for (const l of texto.split("\n")) { if (!/⨯|Error|ER_|errno|ECONN|Cannot|not exist|doesn't exist/.test(l)) continue; const k = l.replace(/\x1b\[[0-9;]*m/g, "").replace(/\d{2,}/g, "N").trim().slice(0, /combustibles-cb2/.test(l) ? 700 : 170); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
};
/** Indicios de AGOTAMIENTO de conexiones (lo que H29 corrige): no deben aparecer en una carga normal. */
const AGOTAMIENTO = /Too many connections|ER_CON_COUNT_ERROR|Queue limit reached|PROTOCOL_CONNECTION_LOST|ECONNREFUSED|connect ETIMEDOUT/i;
const enParalelo = async <T>(items: T[], n: number, f: (x: T) => Promise<unknown>) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { for (;;) { const k = i++; if (k >= items.length) return; await f(items[k]); } })); };

describe("H29 conexiones acotadas (MariaDB real, next dev)", () => {
  it("CX.1 recorrido prolongado de muchas rutas distintas: el pico no supera el tope de UN pool y, al quedar inactiva, las conexiones se devuelven", async () => {
    const rutas = [...rutasGet(), "/portal/login", "/api/cliente-portal/solicitudes", "/api/portal/viajes", `/e/{slug}/programacion`];
    expect(rutas.length, "debe haber decenas de paquetes de ruta distintos (si no, la prueba sería vacía)").toBeGreaterThan(25);
    const antes = await conexiones();
    const m = muestrear(); const estados = new Map<number, number>(); const cincos = new Map<string, string>(); const t0 = Date.now(); const log0 = tamanoLog();
    // 3 rondas: la primera compila cada ruta (paquete nuevo = antes, pool nuevo); las siguientes repiten navegación, API de PriceSmart y consultas repetidas.
    for (let ronda = 0; ronda < 3; ronda++) {
      await enParalelo(rutas, 6, async (u) => { const v = await visitar(u); estados.set(v.status, (estados.get(v.status) ?? 0) + 1); if (v.status >= 500 || v.status === 0) cincos.set(`${u} → ${v.status}`, v.resumen); });
      await enParalelo(Array.from({ length: 12 }, () => uid()), 6, async (id) => { const p = await post("a", id); if (p.status === 202) { await get("a", id); await call("GET", `${API}/${id}`, "orders:read", "a", id); } });
    }
    const durante = await m.detener();
    console.log(`[H29] CX.1 rutas=${rutas.length} peticiones=${[...estados.values()].reduce((a, b) => a + b, 0)} estados=${JSON.stringify(Object.fromEntries(estados))} antes=${antes} pico=${durante.pico} (muestras=${durante.muestras}) duración=${Math.round((Date.now() - t0) / 1000)}s`);
    // H29: causa de CADA 5xx (ruta + cuerpo) y causas distintas del log del servidor durante el recorrido.
    for (const [k, v] of [...cincos.entries()].sort()) console.log(`[H29] CX.1 5xx ${k} :: ${v}`);
    // Atribución EXACTA: cada ruta con 5xx se repite UNA vez, sola y en serie, y se toma su error del log del servidor (así la causa queda ligada a la ruta, no inferida del agregado).
    for (const k of [...cincos.keys()].sort()) {
      const u = k.split(" → ")[0]; const o = tamanoLog(); const v = await visitar(u); await sleep(400);
      const causa = causasDelLog(logDesde(o)).filter(([l]) => /Error|ER_|errno/.test(l) && !/^N \||^> N \|/.test(l)).slice(0, 2).map(([l]) => l).join(" | ") || "(sin error en el log)";
      console.log(`[H29] CX.1 causa ${u} → ${v.status} :: ${causa}`);
    }
    const log = logDesde(log0); for (const [k, n] of causasDelLog(log)) console.log(`[H29] CX.1 log x${n} :: ${k}`);
    expect(log.match(AGOTAMIENTO)?.[0] ?? null, "el log del servidor no debe mostrar agotamiento de conexiones").toBeNull();
    for (const [k, v] of cincos) expect(v, `5xx de ${k}`).not.toMatch(AGOTAMIENTO);
    expect(durante.muestras, "el muestreo debe haber medido").toBeGreaterThan(10);
    expect(durante.pico, `pico de conexiones de la app (tope de un pool = ${TOPE_POOL})`).toBeLessThanOrEqual(TOPE_POOL);
    // Inactiva: el pool devuelve las ociosas (idleTimeout 60 s; el temporizador del pool corre cada 60 s).
    let despues = await conexiones(); const t1 = Date.now();
    while (despues > MAX_OCIOSAS + 2 && Date.now() - t1 < 150000) { await sleep(5000); despues = await conexiones(); }
    console.log(`[H29] CX.1 despues=${despues} tras ${Math.round((Date.now() - t1) / 1000)}s de inactividad`);
    expect(despues, "conexiones tras quedar inactiva").toBeLessThanOrEqual(MAX_OCIOSAS + 2);
  }, 600000);

  it("CX.2 recuperación tras errores: se matan las conexiones de la app desde el servidor durante la carga y la app se recupera sin superar el tope", async () => {
    const url = "/api/empresas/{slug}/tms/catalogos";
    expect((await visitar(url)).status, "la ruta de comprobación responde antes de la prueba").toBe(200);
    const m = muestrear(); let matando = true; let muertas = 0;
    const verdugo = (async () => { while (matando) { try { const ids = (await ctx.rows("SELECT ID id FROM information_schema.PROCESSLIST WHERE USER = ? AND ID <> CONNECTION_ID()", [usuario])).map((r) => Number(r.id)); for (const id of ids) { try { await ctx.db.query(`KILL CONNECTION ${id}`); muertas++; } catch { /* ya cerrada */ } } } catch { /* siguiente vuelta */ } await sleep(300); } })();
    const estados = new Map<number, number>(); const resumenes = new Map<string, number>(); const log0 = tamanoLog();
    await enParalelo(Array.from({ length: 60 }, () => url), 6, async (u) => { const v = await visitar(u); estados.set(v.status, (estados.get(v.status) ?? 0) + 1); if (v.status !== 200) resumenes.set(`${v.status} ${v.resumen}`, (resumenes.get(`${v.status} ${v.resumen}`) ?? 0) + 1); });
    matando = false; await verdugo;
    // Con el verdugo detenido la app debe responder otra vez con normalidad (el pool descarta las conexiones muertas y abre nuevas).
    let ok = 0; for (let i = 0; i < 20 && ok < 5; i++) { if ((await visitar(url)).status === 200) ok++; else await sleep(500); }
    const r = await m.detener();
    for (const [k, n] of resumenes) console.log(`[H29] CX.2 respuesta no 200 x${n} :: ${k}`);
    for (const [k, n] of causasDelLog(logDesde(log0))) console.log(`[H29] CX.2 log x${n} :: ${k}`);
    console.log(`[H29] CX.2 conexiones_matadas=${muertas} estados_durante=${JSON.stringify(Object.fromEntries(estados))} recuperada=${ok >= 5} pico=${r.pico}`);
    expect(muertas, "la prueba debe haber matado conexiones (si no, sería vacía)").toBeGreaterThan(0);
    expect(ok, "la app responde 200 de nuevo tras los errores").toBeGreaterThanOrEqual(5);
    expect(r.pico, "tras errores y reconexiones el pico sigue ≤ tope de un pool").toBeLessThanOrEqual(TOPE_POOL);
  }, 300000);
});
