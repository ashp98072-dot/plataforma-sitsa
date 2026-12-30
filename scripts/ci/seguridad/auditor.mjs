// NOVALVION SEG-03 — Núcleo del auditor de dependencias (funciones puras, sin red). SOLO LECTURA.
// Garantías (cubiertas por auditor.test.mjs):
//  - se evalúan TODAS las versiones instaladas de cada paquete (no solo la primera);
//  - un rango de versiones o una versión instalada ilegible se informa como infracción (nunca se descarta ni se da por segura);
//  - cualquier hallazgo no exceptuado expresamente y con vigencia hace fallar el control (código de salida ≠ 0).
import semver from "semver";

export const SEVERIDADES = ["critical", "high", "moderate", "low"];

export function extraerPaquetes(lock) {
  const mapa = new Map();
  for (const [ruta, p] of Object.entries(lock.packages ?? {})) {
    if (!ruta || !ruta.includes("node_modules/") || p.link) continue;
    const nombre = ruta.slice(ruta.lastIndexOf("node_modules/") + "node_modules/".length);
    const version = p.version ?? null;
    const clave = `${nombre}@${version}`;
    const previo = mapa.get(clave);
    const prod = !p.dev && !p.devOptional;
    mapa.set(clave, { nombre, version, prod: (previo?.prod ?? false) || prod, rutas: [...(previo?.rutas ?? []), ruta].slice(0, 3) });
  }
  return [...mapa.values()];
}

/** Analiza un rango del formato de GitHub Advisory DB: ">= 7.0.0, < 11.0.1", "<= 3.24.6", "= 1.2.3". null si no es legible. */
export function analizarRango(rango) {
  if (typeof rango !== "string" || !rango.trim()) return null;
  const condiciones = [];
  for (const parte of rango.split(",")) {
    const m = parte.trim().match(/^(<=|>=|<|>|=)\s*(\S+)$/);
    if (!m) return null;
    // GitHub publica a veces versiones parciales ("13.0"): se completan a X.Y.0 / X.0.0; cualquier otra cosa es ilegible.
    const v = /^\d+$/.test(m[2]) ? `${m[2]}.0.0` : /^\d+\.\d+$/.test(m[2]) ? `${m[2]}.0` : m[2];
    if (!semver.valid(v)) return null;
    condiciones.push({ op: m[1], version: v });
  }
  return condiciones.length ? condiciones : null;
}

export function enRango(version, condiciones) {
  return condiciones.every(({ op, version: v }) => {
    const c = semver.compare(version, v);
    return op === "<" ? c < 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : op === ">=" ? c >= 0 : c === 0;
  });
}

/** Evalúa avisos contra los paquetes. Devuelve hallazgos (incluidas infracciones por datos ilegibles). */
export function evaluar(paquetes, avisos) {
  const porNombre = new Map();
  for (const p of paquetes) (porNombre.get(p.nombre) ?? porNombre.set(p.nombre, []).get(p.nombre)).push(p);
  const hallazgos = [];
  for (const a of avisos) {
    if (a.withdrawn_at) continue;
    for (const v of a.vulnerabilities ?? []) {
      const instalados = porNombre.get(v.package?.name) ?? [];   // TODAS las versiones del paquete
      if (!instalados.length) continue;
      const condiciones = analizarRango(v.vulnerable_version_range);
      for (const p of instalados) {
        let motivo = null;
        if (!semver.valid(p.version)) motivo = "version-instalada-ilegible";
        else if (!condiciones) motivo = "rango-ilegible";
        else if (enRango(p.version, condiciones)) motivo = "dentro-del-rango";
        if (motivo) hallazgos.push({ paquete: p.nombre, instalada: p.version, ghsa: a.ghsa_id, cve: a.cve_id ?? null, severidad: a.severity, titulo: a.summary, rango: v.vulnerable_version_range ?? null, corregida_en: v.first_patched_version ?? null, publicado: (a.published_at ?? "").slice(0, 10), produccion: p.prod, rutas: p.rutas, motivo });
      }
    }
  }
  const unicos = [...new Map(hallazgos.map((h) => [`${h.paquete}@${h.instalada}|${h.ghsa}|${h.motivo}`, h])).values()];
  return unicos.sort((x, y) => SEVERIDADES.indexOf(x.severidad) - SEVERIDADES.indexOf(y.severidad) || x.paquete.localeCompare(y.paquete));
}

/** Una excepción solo vale si nombra GHSA y paquete, tiene motivo y vigencia (fecha futura) y, si indica versión, coincide. */
export function aplicarExcepciones(hallazgos, excepciones, hoy = new Date()) {
  const vigentes = (excepciones ?? []).filter((e) => e && e.ghsa && e.paquete && e.motivo && e.vence && new Date(e.vence) >= hoy);
  const exceptuados = [], pendientes = [];
  for (const h of hallazgos) {
    const e = vigentes.find((x) => x.ghsa === h.ghsa && x.paquete === h.paquete && (!x.version || x.version === h.instalada));
    (e ? exceptuados : pendientes).push(e ? { ...h, excepcion: { motivo: e.motivo, vence: e.vence } } : h);
  }
  return { exceptuados, pendientes };
}

export const codigoSalida = ({ pendientes }) => (pendientes.length ? 1 : 0);

/** Contraste con un listado externo (p. ej. Hostinger): cada aviso debe quedar sin versiones instaladas dentro del rango oficial. */
export function contrastar(entradas, avisosPorGhsa, paquetesBase, paquetesParche) {
  return entradas.map((e) => {
    const aviso = avisosPorGhsa.get(e.vulnerability_id);
    const evalEn = (paquetes) => (aviso ? evaluar(paquetes, [aviso]).filter((h) => h.paquete === e.package_name) : null);
    const antes = evalEn(paquetesBase), despues = evalEn(paquetesParche);
    const instaladasParche = paquetesParche.filter((p) => p.nombre === e.package_name).map((p) => p.version);
    let estado;
    if (!aviso) {
      // Sin aviso oficial recuperable: solo se acepta la regla por versión de Hostinger si el paquete tiene UNA sola línea mayor instalada.
      const mayores = new Set(instaladasParche.map((v) => semver.valid(v) ? semver.major(v) : "x"));
      estado = instaladasParche.length && mayores.size === 1 && instaladasParche.every((v) => semver.valid(v) && semver.gte(v, e.fix_version)) ? "CORREGIDO (solo por versión Hostinger)" : "SIN_VERIFICAR";
    }
    else estado = despues.length === 0 ? "CORREGIDO" : "PENDIENTE";
    return { ghsa: e.vulnerability_id, paquete: e.package_name, hostinger_instalada: e.installed_version, hostinger_corregida: e.fix_version, detectado_en_base: aviso ? antes.length > 0 : null, versiones_parche: instaladasParche, aviso_oficial: !!aviso, estado };
  });
}

/** Convierte un registro OSV (api.osv.dev) en un aviso con el mismo formato que usa `evaluar` (rangos SEMVER/ECOSYSTEM de npm). */
export function avisoDesdeOsv(osv, nombrePaquete) {
  const vulnerabilities = [];
  for (const a of osv.affected ?? []) {
    if (a.package?.ecosystem !== "npm" || a.package?.name !== nombrePaquete) continue;
    for (const r of a.ranges ?? []) {
      if (!["SEMVER", "ECOSYSTEM"].includes(r.type)) continue;
      let desde = null;
      for (const ev of r.events ?? []) {
        if (ev.introduced !== undefined) desde = ev.introduced;
        else if (ev.fixed !== undefined) { vulnerabilities.push({ package: { name: nombrePaquete }, vulnerable_version_range: `>= ${desde ?? "0"}, < ${ev.fixed}`, first_patched_version: ev.fixed }); desde = null; }
        else if (ev.last_affected !== undefined) { vulnerabilities.push({ package: { name: nombrePaquete }, vulnerable_version_range: `>= ${desde ?? "0"}, <= ${ev.last_affected}`, first_patched_version: null }); desde = null; }
      }
      if (desde !== null) vulnerabilities.push({ package: { name: nombrePaquete }, vulnerable_version_range: `>= ${desde}`, first_patched_version: null });
    }
  }
  return { ghsa_id: osv.id, severity: osv.database_specific?.severity?.toLowerCase?.() ?? "unknown", summary: osv.summary ?? "", vulnerabilities, fuente: "osv" };
}
