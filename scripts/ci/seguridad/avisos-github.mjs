// NOVALVION SEG-03 — Contraste del package-lock.json con la GitHub Advisory Database. SOLO LECTURA.
// Uso: GH_TOKEN=… node scripts/ci/seguridad/avisos-github.mjs [package-lock.json] [--excepciones=archivo.json] [--json=salida.json]
//        [--contraste=fixtures/hostinger-38.json --base=lock-base.json]
// Código de salida: 0 sin hallazgos pendientes; 1 con hallazgos (o datos ilegibles) no exceptuados; 2 error de consulta.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { extraerPaquetes, evaluar, aplicarExcepciones, codigoSalida, contrastar, avisoDesdeOsv } from "./auditor.mjs";

const args = process.argv.slice(2);
const opcion = (n) => (args.find((a) => a.startsWith(`--${n}=`)) ?? "").slice(n.length + 3);
const lockPath = args.find((a) => !a.startsWith("--")) ?? "package-lock.json";
const gh = (ruta, paginar = true) => {
  const a = ["api", ...(paginar ? ["--paginate", "--slurp"] : []), ruta];
  const salida = JSON.parse(execFileSync("gh", a, { encoding: "utf8", maxBuffer: 128 * 1024 * 1024 }));
  return paginar ? salida.flat() : salida;
};

try {
  const paquetes = extraerPaquetes(JSON.parse(fs.readFileSync(lockPath, "utf8")));
  const nombres = [...new Set(paquetes.map((p) => p.nombre))];
  console.error(`paquetes resueltos únicos: ${paquetes.length} (${nombres.length} nombres)`);
  // Se consultan los avisos por NOMBRE (todas las versiones) y el rango se evalúa localmente contra TODAS las versiones instaladas.
  const avisos = [];
  for (let i = 0; i < nombres.length; i += 20)
    avisos.push(...gh(`advisories?ecosystem=npm&type=reviewed&per_page=100&affects=${encodeURIComponent(nombres.slice(i, i + 20).join(","))}`));
  const hallazgos = evaluar(paquetes, avisos);
  const excepciones = opcion("excepciones") ? JSON.parse(fs.readFileSync(opcion("excepciones"), "utf8")) : [];
  const res = aplicarExcepciones(hallazgos, excepciones);
  const cuenta = (l) => ({ total: l.length, critical: l.filter((h) => h.severidad === "critical").length, high: l.filter((h) => h.severidad === "high").length, moderate: l.filter((h) => h.severidad === "moderate").length, low: l.filter((h) => h.severidad === "low").length });
  console.log(`AVISOS_GITHUB resumen ${JSON.stringify({ avisos_consultados: avisos.length, pendientes: cuenta(res.pendientes), exceptuados: res.exceptuados.length })}`);
  for (const h of res.pendientes) console.log(`AVISO ${h.severidad.padEnd(8)} ${h.produccion ? "PROD" : "dev "} ${h.paquete}@${h.instalada} ${h.ghsa} rango[${h.rango}] corregida[${h.corregida_en ?? "sin corrección"}] ${h.motivo} :: ${String(h.titulo).slice(0, 100)}`);
  for (const h of res.exceptuados) console.log(`EXCEPTUADO ${h.paquete}@${h.instalada} ${h.ghsa} hasta ${h.excepcion.vence} :: ${h.excepcion.motivo}`);

  let contraste = null;
  if (opcion("contraste")) {
    const entradas = JSON.parse(fs.readFileSync(opcion("contraste"), "utf8"));
    const base = opcion("base") ? extraerPaquetes(JSON.parse(fs.readFileSync(opcion("base"), "utf8"))) : [];
    const porGhsa = new Map();
    const errores = [];
    for (const e of entradas) {
      try { porGhsa.set(e.vulnerability_id, gh(`advisories/${e.vulnerability_id}`, false)); continue; } catch (x) { errores.push(`${e.vulnerability_id}: directo ${String(x.stderr ?? x.message).trim().split("\n")[0].slice(0, 120)}`); }
      try { const l = gh(`advisories?ghsa_id=${e.vulnerability_id}`); if (l[0]?.ghsa_id === e.vulnerability_id) { porGhsa.set(e.vulnerability_id, l[0]); continue; } } catch { /* se prueba OSV */ }
      // Segunda fuente independiente: OSV (api.osv.dev) con los rangos publicados para el paquete de npm.
      try {
        const r = await fetch(`https://api.osv.dev/v1/vulns/${e.vulnerability_id}`, { signal: AbortSignal.timeout(20000) });
        if (r.ok) { const a = avisoDesdeOsv(await r.json(), e.package_name); if (a.vulnerabilities.length) { porGhsa.set(e.vulnerability_id, a); console.log(`FUENTE_OSV ${e.vulnerability_id} ${a.vulnerabilities.map((v) => v.vulnerable_version_range).join(" | ")}`); } }
        else console.log(`OSV_NO_DISPONIBLE ${e.vulnerability_id} HTTP ${r.status}`);
      } catch (x) { console.log(`OSV_ERROR ${e.vulnerability_id} ${String(x.message).slice(0, 80)}`); }
    }
    for (const x of errores.filter((m) => !porGhsa.has(m.split(":")[0]))) console.log(`SIN_AVISO_OFICIAL ${x}`);
    contraste = contrastar(entradas, porGhsa, base, paquetes);
    for (const c of contraste) console.log(`CONTRASTE ${c.estado.padEnd(10)} ${c.ghsa} ${c.paquete} hostinger=${c.hostinger_instalada}->${c.hostinger_corregida} parche=[${c.versiones_parche.join(",")}] detectado_en_base=${c.detectado_en_base}`);
    const malos = contraste.filter((c) => c.estado === "PENDIENTE" || c.estado === "SIN_VERIFICAR");
    console.log(`CONTRASTE_RESUMEN ${JSON.stringify({ total: contraste.length, corregidos: contraste.filter((c) => c.estado.startsWith("CORREGIDO")).length, pendientes: malos.length, con_aviso_oficial: contraste.filter((c) => c.aviso_oficial).length, solo_por_version_hostinger: contraste.filter((c) => !c.aviso_oficial).length })}`);
    if (malos.length) res.pendientes.push(...malos.map((c) => ({ paquete: c.paquete, ghsa: c.ghsa, motivo: "contraste-" + c.estado })));
  }
  if (opcion("json")) fs.writeFileSync(opcion("json"), JSON.stringify({ lock: lockPath, hallazgos: res.pendientes, exceptuados: res.exceptuados, contraste }, null, 1));
  process.exit(codigoSalida(res));
} catch (e) {
  console.error("ERROR del auditor:", String(e.stderr ?? e.message).slice(0, 400));
  process.exit(2);
}
