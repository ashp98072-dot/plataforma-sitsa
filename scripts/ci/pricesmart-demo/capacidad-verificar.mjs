// Verifica que una corrida de capacidad REALMENTE midió algo (API-18C: el workflow terminó «success» sin ejecutar la carga). Falla si falta el informe, un escenario, un escalón, solicitudes ejecutadas, duración, histogramas o integridad.
import fs from "node:fs";

/** @returns {string[]} problemas (vacío = evidencia suficiente). */
export function verificar(informe, esperado) {
  const p = [];
  if (!informe || typeof informe !== "object") return ["el informe no es un objeto"];
  const esc = Array.isArray(informe.escenarios) ? informe.escenarios : [];
  if (esc.length !== esperado.escenarios.length) p.push(`escenarios medidos ${esc.length} ≠ pedidos ${esperado.escenarios.length}`);
  if (!(Number(informe.solicitudesTotales) > 0)) p.push("solicitudesTotales ausente o 0");
  if (!(Number(informe.duracionTotalSeg) > 0)) p.push("duracionTotalSeg ausente o 0");
  esperado.escenarios.forEach((N, i) => {
    const e = esc[i]; if (!e) { p.push(`falta el escenario ${N}`); return; }
    if (e.N !== N) p.push(`escenario #${i + 1}: N=${e.N} ≠ ${N}`);
    if (!e.siembra || e.siembra.aceptadas !== N) p.push(`escenario ${N}: siembra incompleta (${e.siembra?.aceptadas ?? "?"}/${N})`);
    const fs_ = Array.isArray(e.escalones) ? e.escalones : [];
    const minimo = e.saturadoEn ? 1 : esperado.escalones.length * esperado.repeticiones;
    if (fs_.length < minimo) p.push(`escenario ${N}: ${fs_.length} escalones medidos, se esperaban ≥ ${minimo}${e.saturadoEn ? "" : " (sin saturación declarada)"}`);
    for (const f of fs_) {
      const id = `escenario ${N} ${f.rpsObjetivo} rps rep ${f.repeticion}`;
      if (!(Number(f.n) > 0)) p.push(`${id}: 0 solicitudes ejecutadas`);
      if (Number(f.duracionSeg) !== esperado.segundos) p.push(`${id}: duración ${f.duracionSeg} ≠ ${esperado.segundos} s`);
      if (!(Number(f.emitidas) > 0)) p.push(`${id}: el generador no emitió solicitudes`);
      const suma = (h) => (h && typeof h === "object" ? Object.values(h).reduce((a, b) => a + Number(b), 0) : -1);
      if (suma(f.histGet) < 0 || suma(f.histEscritura) < 0) p.push(`${id}: faltan histogramas`);
      else if (suma(f.histGet) + suma(f.histEscritura) !== Number(f.n)) p.push(`${id}: los histogramas (${suma(f.histGet) + suma(f.histEscritura)}) no suman las solicitudes (${f.n})`);
      if (!f.estados || !Object.keys(f.estados).length) p.push(`${id}: sin códigos de estado`);
      if (f.getP95 == null) p.push(`${id}: sin p95 de GET`);
    }
    if (!e.integridad) p.push(`escenario ${N}: sin verificación de integridad`);
    else { if (e.integridad.sinVincularInexplicadas !== 0) p.push(`escenario ${N}: sin vincular sin explicación ${e.integridad.sinVincularInexplicadas}`); if (e.integridad.perdidas !== 0) p.push(`escenario ${N}: órdenes perdidas ${e.integridad.perdidas}`); if (e.integridad.duplicadas !== 0) p.push(`escenario ${N}: duplicadas ${e.integridad.duplicadas}`); }
    if (!e.recuperacion) p.push(`escenario ${N}: sin medición de recuperación`);
  });
  return p;
}

export function esperadoDeEntorno(env) {
  const num = (s) => String(s ?? "").split(",").map((x) => Number(x.trim())).filter((n) => n > 0);
  return { escenarios: num(env.PS_CAP_ESCENARIOS), escalones: num(env.PS_CAP_ESCALONES), segundos: Number(env.PS_CAP_SEG), repeticiones: Math.max(1, Number(env.PS_CAP_REPS ?? 1)) };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const ruta = process.argv[2] ?? "ps-capacidad/resultados.json";
  if (!fs.existsSync(ruta)) { console.error(`[capacidad] FALLA: no existe ${ruta}: la carga no se ejecutó`); process.exit(1); }
  let informe; try { informe = JSON.parse(fs.readFileSync(ruta, "utf8")); } catch (e) { console.error(`[capacidad] FALLA: informe ilegible: ${e.message}`); process.exit(1); }
  const problemas = verificar(informe, esperadoDeEntorno(process.env));
  if (problemas.length) { for (const x of problemas) console.error(`[capacidad] FALLA: ${x}`); process.exit(1); }
  console.log(`[capacidad] evidencia suficiente: ${informe.escenarios.length} escenario(s), ${informe.solicitudesTotales} solicitudes, ${informe.duracionTotalSeg} s`);
}
