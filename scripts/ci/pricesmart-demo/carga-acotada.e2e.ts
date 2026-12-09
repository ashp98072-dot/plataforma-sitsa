// PRICESMART CIERRE-04 — CARGA SINTÉTICA ACOTADA contra la app real (`next dev`) y MariaDB 11.8.9 desechable, con la cuenta de aplicación de laboratorio. NO es una prueba de rendimiento de producción: fija invariantes bajo carga.
// Cota: 60 órdenes distintas, 8 en paralelo, más 15 reenvíos idénticos concurrentes. Se exige: ninguna respuesta 5xx; solo 202/429 (LIMITED es el control de cuota y es legítimo); cada orden aceptada queda con EXACTAMENTE
// una fila en `ps_api01_orders` y, tras la vinculación, EXACTAMENTE una solicitud del TMS (sin duplicados ni pérdidas); los reenvíos idénticos no crean otra orden. Se imprime la latencia (informativa; solo se acota la peor).
import { describe, expect, it, afterAll, beforeAll } from "vitest";
import { connect, empresas, post, scopeFull, uid, type Row } from "./e2e-support";

let ctx: Awaited<ReturnType<typeof connect>>;
beforeAll(async () => { ctx = await connect(); });
afterAll(async () => { await ctx.db.end().catch(() => undefined); });

const ORDENES = 60; const PARALELO = 8; const REENVIOS = 15;
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };

describe("PRICESMART CIERRE-04 carga acotada (MariaDB real, datos sintéticos)", () => {
  it("LC.1 60 órdenes en paralelo y 15 reenvíos idénticos: sin 5xx, sin duplicados ni pérdidas", async () => {
    const ids = Array.from({ length: ORDENES }, () => uid()); const estados = new Map<string, number>(); const lat: number[] = []; const aceptadas: string[] = [];
    let i = 0;
    const trabajador = async () => { for (;;) { const k = i++; if (k >= ids.length) return; const t0 = performance.now(); const r = await post("a", ids[k]); lat.push(performance.now() - t0); estados.set(String(r.status), (estados.get(String(r.status)) ?? 0) + 1); if (r.status === 202) aceptadas.push(ids[k]); } };
    await Promise.all(Array.from({ length: PARALELO }, trabajador));
    const dist = Object.fromEntries(estados); console.log(`LC.1 estados=${JSON.stringify(dist)} aceptadas=${aceptadas.length} p50=${pct(lat, 50).toFixed(0)}ms p95=${pct(lat, 95).toFixed(0)}ms max=${Math.max(...lat).toFixed(0)}ms`);
    for (const s of Object.keys(dist)) expect(["202", "429"], `estado inesperado ${s}`).toContain(s);
    expect(aceptadas.length, "al menos una orden debe haberse aceptado (si no, la prueba sería vacía)").toBeGreaterThan(0);
    expect(Math.max(...lat)).toBeLessThan(60000);
    // Reenvíos idénticos concurrentes de UNA orden aceptada: idempotencia (misma orden, sin duplicar).
    const base = aceptadas[0]; const rep = await Promise.all(Array.from({ length: REENVIOS }, () => post("a", base)));
    for (const r of rep) expect([200, 202, 409, 429], `reenvío con estado ${r.status}`).toContain(r.status);
    const s = scopeFull("a");
    for (const id of aceptadas) {
      const n = await ctx.count("SELECT COUNT(*) n FROM ps_api01_orders WHERE tenant_id = ? AND client_id = ? AND external_order_id = ?", [s.tenantId, s.clientId, Buffer.from(id)]);
      expect(n, `orden ${id}: filas en ps_api01_orders`).toBe(1);
    }
    // La vinculación con el TMS es asíncrona: se espera con cota (60 s) a que cada aceptada tenga su solicitud.
    const t1 = Date.now(); let faltan: string[] = aceptadas;
    while (faltan.length && Date.now() - t1 < 60000) {
      const hechas = new Set((await ctx.rows(`SELECT referencia_cliente r FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente IN (${aceptadas.map(() => "?").join(",")})`, [empresas.a.empresaId, ...aceptadas])).map((r: Row) => String(r.r)));
      faltan = aceptadas.filter((x) => !hechas.has(x)); if (faltan.length) await new Promise((r) => setTimeout(r, 500));
    }
    expect(faltan, "órdenes aceptadas sin solicitud del TMS tras 60 s").toEqual([]);
    for (const id of aceptadas) expect(await ctx.count("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, id]), `orden ${id}: solicitudes del TMS`).toBe(1);
  }, 240000);
});
