// Verifica que una corrida de capacidad REALMENTE midió algo (API-18C: el workflow terminó «success» sin ejecutar la carga). Falla si falta el informe, un escenario, un escalón, solicitudes ejecutadas, duración, histogramas o integridad.
import fs from "node:fs";

/** @returns {string[]} problemas (vacío = evidencia suficiente). */
export function verificar(informe, esperado) {
  const p = [];
  if (!informe || typeof informe !== "object") return ["el informe no es un objeto"];
  const suma0 = (h) => (h && typeof h === "object" ? Object.values(h).reduce((a, b) => a + Number(b), 0) : -1);
  const modo = esperado.modo ?? "sostenido";
  if ((informe.modo ?? "sostenido") !== modo) return [`el informe es del modo «${informe.modo}», se esperaba «${modo}»`];
  const asentadas = (a) => { const q = []; const L = esperado.asentar ?? []; if (!Array.isArray(a) || a.length !== L.length) q.push(`conexiones asentadas: ${Array.isArray(a) ? a.length : 0} muestras ≠ ${L.length} pedidas`); else a.forEach((m, i) => { if (m.trasSeg !== L[i] || !Number.isFinite(m.total) || !Number.isFinite(m.activas)) q.push(`conexiones asentadas #${i + 1} inválida`); }); return q; };
  if (modo === "rafagas") {
    const q = []; const R = informe.rafagas ?? []; const T = esperado.rafagas ?? [];
    if (R.length !== T.length * 2) q.push(`ráfagas medidas ${R.length} ≠ ${T.length * 2} (GET y POST por tamaño)`);
    for (const f of R) { const id = `ráfaga ${f.tam} ${f.tipo}`; const n = Object.values(f.estados ?? {}).reduce((a, b) => a + Number(b), 0); if (n !== f.tam) q.push(`${id}: los estados suman ${n} ≠ ${f.tam}`); if (suma0(f.histograma) !== f.tam) q.push(`${id}: el histograma no suma ${f.tam}`); if (!f.recuperacion?.sondas) q.push(`${id}: sin recuperación`); if (typeof f.cumple !== "boolean") q.push(`${id}: sin veredicto`); }
    if (!informe.integridad) q.push("sin verificación de integridad"); else { if (informe.integridad.duplicadas !== 0) q.push(`duplicadas ${informe.integridad.duplicadas}`); if (informe.integridad.sinVincularInexplicadas !== 0) q.push(`sin vincular sin explicación ${informe.integridad.sinVincularInexplicadas}`); }
    return [...q, ...asentadas(informe.conexionesAsentadas)];
  }
  if (modo === "reintentos") {
    const q = []; const X = informe.experimentos ?? []; if (!X.length) q.push("sin experimentos de reintentos");
    for (const f of X) { const id = `reintentos ${f.tam} ${f.tipo}`; if (!f.conReintentos || !f.sinReintentos) q.push(`${id}: falta un brazo`); else if (f.conReintentos.ok + f.conReintentos.fallidos !== f.tam) q.push(`${id}: ok+fallidos ≠ ${f.tam}`); if (!f.politica || !(f.politica.maxReintentos > 0)) q.push(`${id}: sin política con límites`); }
    if (!informe.integridad) q.push("sin verificación de integridad"); else { if (informe.integridad.duplicadas !== 0) q.push(`duplicadas ${informe.integridad.duplicadas}`); if (informe.integridad.sinVincularInexplicadas !== 0) q.push(`sin vincular sin explicación ${informe.integridad.sinVincularInexplicadas}`); }
    return q;
  }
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
    else { const r = e.recuperacion; if (!r.sondasBase?.secuencial || !r.sondasBase?.concurrente) p.push(`escenario ${N}: sin sondas de línea base`); if (!r.sondasTrasEnfriar?.secuencial || !r.sondasTrasEnfriar?.concurrente) p.push(`escenario ${N}: sin sondas de recuperación`); p.push(...asentadas(r.conexionesAsentadas).map((x) => `escenario ${N}: ${x}`)); }
  });
  return p;
}

export function esperadoDeEntorno(env) {
  const num = (s) => String(s ?? "").split(",").map((x) => Number(x.trim())).filter((n) => n > 0);
  return { modo: env.PS_CAP_MODO ?? "sostenido", escenarios: num(env.PS_CAP_ESCENARIOS), escalones: num(env.PS_CAP_ESCALONES), segundos: Number(env.PS_CAP_SEG), repeticiones: Math.max(1, Number(env.PS_CAP_REPS ?? 1)), rafagas: num(env.PS_CAP_RAFAGAS ?? "25,50,65,80,100"), asentar: num(env.PS_CAP_ASENTAR ?? "60,120,180") };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const ruta = process.argv[2] ?? "ps-capacidad/resultados.json";
  if (!fs.existsSync(ruta)) { console.error(`[capacidad] FALLA: no existe ${ruta}: la carga no se ejecutó`); process.exit(1); }
  let informe; try { informe = JSON.parse(fs.readFileSync(ruta, "utf8")); } catch (e) { console.error(`[capacidad] FALLA: informe ilegible: ${e.message}`); process.exit(1); }
  const problemas = verificar(informe, esperadoDeEntorno(process.env));
  if (problemas.length) { for (const x of problemas) console.error(`[capacidad] FALLA: ${x}`); process.exit(1); }
  console.log(`[capacidad] evidencia suficiente (${informe.modo ?? "sostenido"}): ${(informe.escenarios ?? informe.rafagas ?? informe.experimentos).length} elemento(s), ${informe.solicitudesTotales} solicitudes, ${informe.duracionTotalSeg} s`);
}
