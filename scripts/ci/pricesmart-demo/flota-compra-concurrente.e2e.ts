// F1 (H29) — POST /api/empresas/{slug}/flota/servicios (tipo compra) contra la app real y MariaDB 11.8.9 desechable: control de duplicados con candado bajo concurrencia, política RESTRICTIVA
// (sin candado acreditado no se registra: 503 controlado y reintento seguro) y ausencia de candados/conexiones retenidos. Datos sintéticos (vehículo ficticio de la empresa A).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, connect, empresas, uid } from "./e2e-support";

let ctx: Awaited<ReturnType<typeof connect>>; let vehiculoId = 0;
const slug = empresas.a.slug; const empresaId = empresas.a.empresaId; const usuario = process.env.DB_USER as string;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const claveLock = () => `flota_compra_${empresaId}_${vehiculoId}`;
beforeAll(async () => {
  ctx = await connect();
  vehiculoId = Number(((await ctx.db.query("INSERT INTO flota_vehiculos (empresa_id, placa) VALUES (?, ?)", [empresaId, `C${uid().slice(2, 8)}`.toUpperCase()])) as unknown as [{ insertId: number }])[0].insertId);
});
afterAll(async () => { await ctx.db.query("SELECT RELEASE_LOCK(?)", [claveLock()]).catch(() => undefined); await ctx.db.end().catch(() => undefined); });
const compra = async (idem: string, extra: Record<string, unknown> = {}) => {
  const res = await fetch(`${BASE}/api/empresas/${slug}/flota/servicios`, { method: "POST", headers: { cookie: ctx.cookie, "content-type": "application/json" }, body: JSON.stringify({ vehiculoId, tipo: "compra", fechaServicio: new Date().toISOString().slice(0, 10), costo: 123.45, descripcion: `Compra ficticia ${idem}`, idempotencyKey: idem, ...extra }) });
  const texto = await res.text(); let json: Record<string, unknown> = {}; try { json = JSON.parse(texto); } catch { /* no JSON */ }
  return { status: res.status, json, texto };
};
const filas = async (idem: string) => Number((await ctx.rows("SELECT COUNT(*) n FROM flota_servicios WHERE empresa_id = ? AND vehiculo_id = ? AND idempotency_key = ?", [empresaId, vehiculoId, idem]))[0].n);
const dueno = async () => { const r = await ctx.rows("SELECT IS_USED_LOCK(?) AS d", [claveLock()]); return r[0].d == null ? null : Number(r[0].d); };
const conexiones = async () => Number((await ctx.rows("SELECT COUNT(*) n FROM information_schema.PROCESSLIST WHERE USER = ? AND ID <> CONNECTION_ID()", [usuario]))[0].n);

describe("F1 flota/servicios (compra) — duplicados y candado bajo concurrencia (MariaDB real)", () => {
  it("FC.1 25 solicitudes concurrentes con la MISMA clave de idempotencia: una sola fila, sin 5xx inesperados, sin candado ni conexiones retenidos", async () => {
    const idem = `idem-${uid()}`; let pico = 0; let vivo = true;
    const muestreo = (async () => { while (vivo) { pico = Math.max(pico, await conexiones()); await sleep(100); } })();
    const rs = await Promise.all(Array.from({ length: 25 }, () => compra(idem)));
    vivo = false; await muestreo;
    const dist = new Map<number, number>(); for (const r of rs) dist.set(r.status, (dist.get(r.status) ?? 0) + 1);
    console.log(`[F1] FC.1 estados=${JSON.stringify(Object.fromEntries(dist))} duplicados=${rs.filter((r) => r.json.duplicado === true).length} pico_conexiones=${pico}`);
    for (const r of rs) expect([200, 503], `estado ${r.status}: ${r.texto.slice(0, 200)}`).toContain(r.status);
    expect(rs.some((r) => r.status === 200 && r.json.duplicado !== true), "exactamente una solicitud crea la compra").toBe(true);
    expect(await filas(idem), "filas con esa clave de idempotencia").toBe(1);
    for (const r of rs.filter((x) => x.status === 503)) expect(String(r.json.error)).toMatch(/No se pudo comprobar si esta compra ya fue registrada/);
    for (let i = 0; i < 40 && (await dueno()) !== null; i++) await sleep(100);
    expect(await dueno(), "candado nombrado retenido tras la ráfaga").toBeNull();
    expect(pico, "conexiones de la app (tope de un pool = 15)").toBeLessThanOrEqual(15);
  }, 120000);

  it("FC.2 candado tomado por otra sesión: la compra NO se registra (503 controlado, mensaje claro); al liberarse, el MISMO reintento se registra una sola vez", async () => {
    const idem = `idem-${uid()}`; const [t] = await ctx.rows("SELECT GET_LOCK(?, 5) AS l", [claveLock()]); expect(Number(t.l)).toBe(1);
    const t0 = Date.now(); const bloqueada = await compra(idem); const ms = Date.now() - t0;
    expect(bloqueada.status, bloqueada.texto.slice(0, 200)).toBe(503); expect(String(bloqueada.json.error)).toMatch(/No se pudo comprobar si esta compra ya fue registrada.*vuelve a intentarlo/);
    expect(ms, "espera acotada del candado (8 s)").toBeLessThan(30000); expect(await filas(idem), "no se escribió nada").toBe(0);
    await ctx.rows("SELECT RELEASE_LOCK(?) AS l", [claveLock()]);
    const reintento = await compra(idem); expect(reintento.status, reintento.texto.slice(0, 200)).toBe(200); expect(await filas(idem)).toBe(1);
    const otra = await compra(idem); expect(otra.status).toBe(200); expect(otra.json.duplicado).toBe(true); expect(await filas(idem), "el reintento repetido no duplica").toBe(1);
    for (let i = 0; i < 40 && (await dueno()) !== null; i++) await sleep(100);
    expect(await dueno()).toBeNull();
  }, 120000);
});
