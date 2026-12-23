// MIL-CONSOL-17 P0-A — Instala las dependencias integradas (Contabilidad/Facturación/CxC/Tesorería) en el laboratorio REP-SEM creado por laboratorio-f2.mjs --perfil=integrado.
//   REP_ARNES_DESTRUCTIVO=SI node scripts/ci/rep-sem/instalar-integrado.mjs [--lab=/tmp/rep-lab/laboratorio-f2.json]
import { readFileSync, writeFileSync } from "node:fs";
import { instalarIntegrado } from "./lib/integrado.mjs";
const arg = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const lab = JSON.parse(readFileSync(arg.lab || "/tmp/rep-lab/laboratorio-f2.json", "utf8"));
const inf = await instalarIntegrado({ db: lab.env.DB_NAME, token: lab.token, tokenIntegrado: lab.env.MIL_REP_INT_TOKEN });
writeFileSync(arg.salida || "/tmp/rep-lab/integrado.json", JSON.stringify(inf, null, 1));
for (const x of [...inf.oficial, ...inf.laboratorio]) if (x.estado !== "OK") console.log(x.estado, x.archivo, x.error ?? "");
for (const f of inf.verificacion.faltantes) console.log("FALTA", f.tipo, f.objeto, "←", f.archivo);
console.log(`oficial ${inf.oficial.length} · laboratorio ${inf.laboratorio.length} · objetos verificados ${inf.verificacion.objetosVerificados} · faltantes ${inf.verificacion.faltantes.length} · fallas ${inf.fallas}`);
process.exit(inf.fallas ? 1 : 0);
