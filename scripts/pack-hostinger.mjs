/**
 * Empaqueta la plataforma para Hostinger (sin node_modules / .env / .next / docs / evidencias / datos locales).
 * MIL-ACEL-HOSTINGER-01: LISTA PERMITIDA + verificación automática (antes de comprimir y sobre el ZIP ya generado). Fail-closed.
 * Uso: npm run pack:hostinger
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { tmpdir } from "os";
import { execFileSync } from "child_process";
import { prepararStage, verificarZip } from "./hostinger/paquete.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const outDir = join(root, "dist-hostinger");
const zipPath = join(outDir, "plataforma-sitsa.zip");

const NOTA = [
  "Variables en hPanel o en .builds/config/.env (NUNCA dentro de este paquete):",
  "",
  "DB_HOST=127.0.0.1",
  "DB_PORT=3306",
  "DB_USER=tu_usuario_mysql",
  "DB_PASSWORD=tu_password_mysql",
  "DB_NAME=tu_base_plataforma",
  "AUTH_SECRET=secreto-largo-aleatorio",
  "",
  "Guía: DEPLOY-HOSTINGER.md",
  "",
].join("\n");

function main() {
  mkdirSync(outDir, { recursive: true });
  if (existsSync(zipPath)) rmSync(zipPath, { force: true });
  const stage = mkdtempSync(join(tmpdir(), "sitsa-pack-"));
  try {
    const plan = prepararStage(root, stage); // lanza si algún archivo viola las reglas
    writeFileSync(join(stage, "HOSTINGER-ENV.txt"), NOTA);
    if (process.platform === "win32") {
      execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${join(stage, "*")}' -DestinationPath '${zipPath}' -Force`], { stdio: "inherit" });
    } else {
      execFileSync("zip", ["-q", "-r", zipPath, "."], { cwd: stage, stdio: "inherit" });
    }
    const informe = verificarZip(zipPath); // verifica el contenido REAL del ZIP generado
    if (informe.violaciones.length) { rmSync(zipPath, { force: true }); throw new Error("ZIP rechazado:\n" + informe.violaciones.map(v => `  - ${v.ruta}: ${v.regla}`).join("\n")); }
    console.log(`Verificado: ${informe.archivos} archivos (${plan.length + 1} esperados), 0 violaciones.`);
    console.log(`Listo: ${zipPath}`);
  } finally { rmSync(stage, { recursive: true, force: true }); }
}
try { main(); } catch (e) { console.error(e.message); process.exit(1); }
