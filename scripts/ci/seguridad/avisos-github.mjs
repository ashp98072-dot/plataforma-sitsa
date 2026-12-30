// NOVALVION SEG-01 — Contraste del package-lock.json con la GitHub Advisory Database (fuente oficial de los avisos de npm), SOLO LECTURA.
// `npm audit` depende del endpoint de npm, que puede ir por detrás de la base de GitHub: este script consulta la API oficial de avisos por cada paquete@versión
// resuelto en el lockfile y comprueba con semver que la versión INSTALADA cae dentro del rango vulnerable. No modifica nada.
// Uso: GH_TOKEN=… node scripts/ci/seguridad/avisos-github.mjs [package-lock.json] [--json=salida.json]
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import semver from "semver";

const lockPath = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "package-lock.json";
const salidaJson = (process.argv.find((a) => a.startsWith("--json=")) ?? "").slice(7);
const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
const paquetes = new Map();   // "nombre@version" -> { nombre, version, prod, ruta }
for (const [ruta, p] of Object.entries(lock.packages ?? {})) {
  if (!ruta || !ruta.includes("node_modules/") || !p.version || p.link) continue;
  const nombre = ruta.slice(ruta.lastIndexOf("node_modules/") + 13);
  const k = `${nombre}@${p.version}`, prod = !p.dev && !p.devOptional ? true : false;
  const previo = paquetes.get(k);
  paquetes.set(k, { nombre, version: p.version, prod: (previo?.prod ?? false) || prod, optional: !!p.optional, rutas: [...(previo?.rutas ?? []), ruta].slice(0, 3) });
}
const lista = [...paquetes.values()];
console.error(`paquetes resueltos únicos: ${lista.length}`);
const hallazgos = [];
const LOTE = 25;
for (let i = 0; i < lista.length; i += LOTE) {
  const lote = lista.slice(i, i + LOTE);
  const affects = lote.map((p) => `${p.nombre}@${p.version}`).join(",");
  let datos;
  try { datos = JSON.parse(execFileSync("gh", ["api", "--paginate", "--slurp", `advisories?ecosystem=npm&type=reviewed&per_page=100&affects=${affects}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })).flat(); }
  catch (e) { console.error("error de la API de avisos:", String(e.stderr ?? e.message).slice(0, 300)); process.exit(2); }
  for (const a of datos) {
    if (a.withdrawn_at) continue;
    for (const v of a.vulnerabilities ?? []) {
      const p = lote.find((x) => x.nombre === v.package?.name); if (!p) continue;
      const rango = String(v.vulnerable_version_range ?? "").replace(/,/g, " ").trim();
      let dentro = false; try { dentro = semver.satisfies(p.version, rango, { includePrerelease: true }); } catch { dentro = true; }   // rango ilegible: se informa (no se oculta)
      if (dentro) hallazgos.push({ paquete: p.nombre, instalada: p.version, ghsa: a.ghsa_id, cve: a.cve_id, severidad: a.severity, titulo: a.summary, rango: v.vulnerable_version_range, corregida_en: v.first_patched_version ?? null, publicado: (a.published_at ?? "").slice(0, 10), produccion: p.prod, rutas: p.rutas });
    }
  }
}
const orden = ["critical", "high", "moderate", "low"];
hallazgos.sort((a, b) => orden.indexOf(a.severidad) - orden.indexOf(b.severidad) || a.paquete.localeCompare(b.paquete));
const unicos = [...new Map(hallazgos.map((h) => [`${h.paquete}@${h.instalada}|${h.ghsa}`, h])).values()];
const cuenta = Object.fromEntries(orden.map((s) => [s, unicos.filter((h) => h.severidad === s).length]));
console.log(`AVISOS_GITHUB resumen ${JSON.stringify({ total: unicos.length, ...cuenta, produccion: unicos.filter((h) => h.produccion).length })}`);
for (const h of unicos) console.log(`AVISO ${h.severidad.padEnd(8)} ${h.produccion ? "PROD" : "dev "} ${h.paquete}@${h.instalada} ${h.ghsa}${h.cve ? "/" + h.cve : ""} rango[${h.rango}] corregida[${h.corregida_en ?? "sin corrección"}] pub ${h.publicado} :: ${String(h.titulo).slice(0, 110)}`);
if (salidaJson) fs.writeFileSync(salidaJson, JSON.stringify({ lock: lockPath, paquetes: lista.length, resumen: { total: unicos.length, ...cuenta }, hallazgos: unicos }, null, 1));
