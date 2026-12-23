// MIL-CONSOL-16 P0-A — Instalación INTEGRADA opcional sobre el laboratorio REP-SEM: aplica SOLO las migraciones oficiales y de laboratorio de Contabilidad/Facturación/CxC/Tesorería
// que el laboratorio base no trae (esquema-consolidado.json). Conserva intactas las guardas: exige la identidad `rep_sem_arnes_<12 hex>`, la tabla marcador `rep_arnes_identidad` con el token del
// laboratorio y no crea ni toca usuarios de BD. No se ejecuta nunca contra una base que no sea el laboratorio REP-SEM.
import { readFileSync, existsSync } from "node:fs";
import { conectar } from "./entorno.mjs";

const DEPENDENCIA = new Set([1005, 1215, 1824, 1146, 1451, 1452]);
const YA_EXISTE = new Set([1050, 1060, 1061, 1068, 1091, 1826, 1022]);
const YA_APLICADA = [   // aplicadas por crearEntorno({modo:"real"}): no se repiten
  "migrate-2026-08-clientes-facturacion", "migrate-2026-08-fact-1-facturas-pagos", "migrate-2026-10-fact-2-borrador-snapshots-iva", "migrate-2026-10-fact-3-anuladas-historico",
  "migrate-2026-10-fact-4-lineas-contado-retencion", "migrate-2026-10-fel-2a-modelo", "migrate-2026-09-tms-plan-pilotos-adicionales"];

export async function instalarIntegrado({ db, token }) {
  if (!/^rep_sem_arnes_[a-f0-9]{12}$/.test(db)) throw new Error("La instalación integrada solo opera sobre rep_sem_arnes_<12 hex>");
  const root = await conectar(undefined);
  try {
    const [m] = await root.query(`SELECT token FROM \`${db}\`.rep_arnes_identidad`).catch(() => [[]]);
    if (m.length !== 1 || m[0].token !== token) throw new Error("Marcador de identidad del laboratorio ausente o con otro token: no se instala nada");
  } finally { await root.end(); }
  const manifiesto = JSON.parse(readFileSync("ci/integracion/esquema-consolidado.json", "utf8"));
  const normalizar = (sql) => sql.replace(/^\s*DELIMITER\s+\S+\s*$/gim, "").replace(/(^|\S)[ \t]*\/\/[ \t]*$/gm, (_m, a) => `${a};`).replace(/\{\{\w*SCHEMA\w*\}\}/g, db);
  const aplicar = async (sql) => {
    const c = await conectar(db, { multipleStatements: true });
    try { await c.query("SET SESSION foreign_key_checks=1"); await c.query(normalizar(sql)); return { ok: true }; }
    catch (e) { return { ok: false, errno: e.errno, error: `${e.code ?? ""} ${String(e.message).slice(0, 300)}` }; }
    finally { await c.end(); }
  };
  const informe = { oficial: [], laboratorio: [], fallas: 0 };
  let pendientes = manifiesto.oficial.filter((x) => typeof x === "string" && !YA_APLICADA.some((y) => x.includes(y)) && existsSync(x)).map((f) => ({ f, sql: readFileSync(f, "utf8") }));
  for (let pase = 1; pendientes.length; pase++) {
    const sig = []; let progreso = false;
    for (const u of pendientes) {
      const r = await aplicar(u.sql);
      if (r.ok || YA_EXISTE.has(r.errno)) { progreso = true; informe.oficial.push({ archivo: u.f, estado: r.ok ? "OK" : "YA_EXISTIA" }); }
      else if (DEPENDENCIA.has(r.errno)) sig.push({ ...u, error: r.error });
      else { informe.fallas++; informe.oficial.push({ archivo: u.f, estado: "FALLA", error: r.error }); progreso = true; }
    }
    pendientes = sig;
    if (!progreso) { for (const u of pendientes) { informe.fallas++; informe.oficial.push({ archivo: u.f, estado: "PENDIENTE", error: u.error }); } break; }
  }
  for (const f of manifiesto.laboratorio.map((x) => (typeof x === "string" ? x : x.archivo))) {
    if (!existsSync(f)) { informe.fallas++; informe.laboratorio.push({ archivo: f, estado: "AUSENTE" }); continue; }
    const r = await aplicar(readFileSync(f, "utf8"));
    if (!r.ok && !YA_EXISTE.has(r.errno)) informe.fallas++;
    informe.laboratorio.push({ archivo: f, estado: r.ok ? "OK" : YA_EXISTE.has(r.errno) ? "YA_EXISTIA" : "FALLA", error: r.ok ? undefined : r.error });
  }
  return informe;
}
