// MIL-ACEL-HOSTINGER-03B — Pruebas NEGATIVAS del servicio verificador independiente: es de solo lectura, sus permisos son los mínimos, y sus credenciales
// no existen para el proceso web (ni en su entorno, ni en su código, ni en el archivo de secretos que recibe).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { HOM } from "./estado";
import { evaluarEntorno, evaluarLatido } from "./verificar";
import { HOM_NUCLEO, PRIVILEGIOS_VERIFICADOR, ALCANCE_VERIF, evaluarConcesiones } from "../../../scripts/hostinger/verificador-nucleo.mjs";
import { soloLectura, verificarUnaVez, firmarLatido, generarClaves } from "../../../scripts/hostinger/verificador-hom.mjs";

const RAIZ = path.resolve(__dirname, "../../..");
const leer = (r: string) => readFileSync(path.join(RAIZ, r), "utf8");
const ID = "hom-" + "a".repeat(64);

describe("el núcleo del verificador coincide con el estado del perfil", () => {
  it("bases y cuenta verificadora iguales", () => { expect(HOM_NUCLEO).toEqual({ db: HOM.db, dbControl: HOM.dbControl, usuarioVerif: HOM.usuarioVerif }); });
});

describe("la cuenta verificadora tiene los permisos mínimos y ninguno de escritura", () => {
  it("privilegios exactos: solo lectura de catálogos (SELECT, TRIGGER para LEER triggers, EXECUTE, SHOW VIEW)", () => {
    expect([...PRIVILEGIOS_VERIFICADOR]).toEqual(["SELECT", "TRIGGER", "EXECUTE", "SHOW VIEW"]);
    for (const p of ["INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE", "CREATE ROUTINE", "ALTER ROUTINE", "INDEX", "REFERENCES", "FILE", "SUPER", "GRANT OPTION", "RELOAD", "PROCESS", "ALL PRIVILEGES"]) expect(PRIVILEGIOS_VERIFICADOR).not.toContain(p);
    expect(ALCANCE_VERIF[`\`hom\\_control\`.*`].permitidos).toEqual(["SELECT", "TRIGGER"]);
  });
  const G = (priv: string, ambito = "`hom\\_sintetico`.*") => ["GRANT USAGE ON *.* TO `hom_verif`@`127.0.0.1`", `GRANT ${priv} ON ${ambito} TO \`hom_verif\`@\`127.0.0.1\``, "GRANT SELECT, TRIGGER ON `hom\\_control`.* TO `hom_verif`@`127.0.0.1`"];
  it("cualquier privilegio de escritura, DDL o global en la verificadora se detecta (y el servicio verificador se negaría a firmar un latido ok)", () => {
    expect(evaluarConcesiones(G("SELECT, TRIGGER, EXECUTE, SHOW VIEW"), ALCANCE_VERIF, "v")).toEqual([]);
    for (const extra of ["INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE", "CREATE ROUTINE", "FILE"]) expect(evaluarConcesiones(G(`SELECT, TRIGGER, EXECUTE, SHOW VIEW, ${extra}`), ALCANCE_VERIF, "v").join(), extra).toMatch(new RegExp(extra));
    expect(evaluarConcesiones([...G("SELECT, TRIGGER, EXECUTE, SHOW VIEW"), "GRANT SELECT ON `mysql`.* TO `hom_verif`@`127.0.0.1`"], ALCANCE_VERIF, "v").join()).toMatch(/mysql/);
    expect(evaluarConcesiones(["GRANT ALL PRIVILEGES ON *.* TO `hom_verif`@`127.0.0.1` WITH GRANT OPTION"], ALCANCE_VERIF, "v").join()).toMatch(/GRANT OPTION/);
    expect(evaluarConcesiones(G("SELECT, TRIGGER, EXECUTE, SHOW VIEW", "`otra`.*"), ALCANCE_VERIF, "v").join()).toMatch(/otra/);
  });
});

describe("el servicio solo ejecuta consultas de lectura", () => {
  const registro: string[] = [], q = soloLectura(async (sql: string) => { registro.push(sql); return []; });
  it("permite SELECT y SHOW", async () => { await q("SELECT 1"); await q("  select a from t"); await q("SHOW GRANTS FOR CURRENT_USER()"); await q("SHOW DATABASES"); expect(registro).toHaveLength(4); });
  it.each([
    "INSERT INTO hom_control.hom_perfil_origen (id) VALUES (2)", "UPDATE hom_control.hom_perfil_origen SET sintetico=0", "DELETE FROM hom_control.hom_esquema_sellado", "REPLACE INTO t VALUES (1)", "TRUNCATE TABLE t", "DROP TABLE t", "DROP TRIGGER hom_control.hom_perfil_origen_nu",
    "CREATE TRIGGER x BEFORE INSERT ON t FOR EACH ROW SET @a=1", "CREATE TABLE t (id INT)", "ALTER TABLE t ADD COLUMN x INT", "GRANT ALL ON *.* TO x", "SET GLOBAL read_only=1", "FLUSH PRIVILEGES", "CALL p()", "USE hom_control", "KILL 1", "LOAD DATA INFILE '/etc/passwd' INTO TABLE t",
    "SELECT 1; DROP TABLE t", "SELECT 1;\nDELETE FROM t", "/* SELECT */ DROP TABLE t", "-- SELECT\nDROP TABLE t", "SELECT 'x' INTO OUTFILE '/tmp/x'", "SELECT 'x' INTO DUMPFILE '/tmp/x'", "SELECT * FROM t FOR UPDATE", "SELECT * FROM t LOCK IN SHARE MODE", "", "  ",
  ])("rechaza antes de llegar a la base: %s", async (sql) => { const antes = registro.length; await expect(q(sql)).rejects.toThrow(/solo lectura/); expect(registro.length).toBe(antes); });
  it("el código del verificador no contiene ninguna sentencia de escritura (solo SELECT/SHOW) y su única escritura de archivo es el latido atómico", () => {
    for (const f of ["scripts/hostinger/verificador-hom.mjs", "scripts/hostinger/verificador-nucleo.mjs", "scripts/hostinger/huella-esquema.mjs"]) {
      const t = leer(f).split("\n").filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).join("\n");
      expect(t, f).not.toMatch(/["'`]\s*(INSERT|UPDATE|DELETE|REPLACE|DROP|CREATE|ALTER|TRUNCATE|GRANT|REVOKE|FLUSH|SET|CALL|KILL|LOAD|RENAME)\s/i);
    }
    const v = leer("scripts/hostinger/verificador-hom.mjs"); expect(v.match(/writeFileSync/g)?.length).toBe(1); expect(v.match(/renameSync/g)?.length).toBe(1);
    expect(v).toMatch(/consulta, artefacto[^)]*\)[\s\S]*soloLectura\(consulta\)/); expect(v).toMatch(/verificarUnaVez\(async \(sql, params\) =>/);
  });
});

describe("verificarUnaVez: solo declara ok lo que comprobó (fail-closed)", () => {
  it("marca ausente, base caída o artefacto ajeno ⇒ ok:false con motivo; nunca ok por omisión", async () => {
    const vacia = await verificarUnaVez(async () => [], ID, () => 1); expect(vacia.ok).toBe(false); expect(vacia.fallas.join()).toMatch(/marca persistida ausente/);
    const caida = await verificarUnaVez(async () => { throw new Error("ECONNREFUSED"); }, ID, () => 1); expect(caida.ok).toBe(false); expect(caida.fallas.join()).toMatch(/ECONNREFUSED/);
    const ajena = await verificarUnaVez(async (sql: string) => (/hom_perfil_origen WHERE id=1/.test(sql) ? [{ perfil: "homologacion-servidor", artefacto_sha256: "0".repeat(64), sintetico: 1, huella_esquema: "h" }] : []), ID, () => 1);
    expect(ajena.ok).toBe(false); expect(ajena.fallas.join()).toMatch(/artefacto no corresponde/);
    const noSint = await verificarUnaVez(async (sql: string) => (/hom_perfil_origen WHERE id=1/.test(sql) ? [{ perfil: "otro", artefacto_sha256: "0".repeat(64), sintetico: 0, huella_esquema: "h" }] : []), ID, () => 1);
    expect(noSint.ok).toBe(false); expect(noSint.fallas.join()).toMatch(/procedencia sintética/);
  });
  it("una escritura intentada por el catálogo sería rechazada por la protección de solo lectura (error ⇒ ok:false)", async () => {
    const r = await verificarUnaVez(async (sql: string) => { if (/hom_perfil_origen WHERE id=1/.test(sql)) throw new Error("x"); return []; }, ID, () => 1); expect(r.ok).toBe(false);
  });
  it("el latido de un verificador fail-closed (ok:false) firmado es rechazado por el web aunque la firma sea auténtica", () => {
    const k = generarClaves(), l = JSON.stringify(firmarLatido({ artefacto_sha256: createHash("sha256").update(ID).digest("hex"), huella: "h", ts: 100, ok: false, fallas: ["manifiesto"] }, k.privada));
    expect(evaluarLatido(l, k.publica, ID, "h", 110).join()).toMatch(/alteración/);
  });
});

describe("las credenciales de la verificadora no existen para el proceso web", () => {
  const web = ["src/lib/homologacion/verificar.ts", "src/lib/homologacion/estado.ts", "src/lib/homologacion/artefacto.ts", "src/lib/homologacion/salida-externa.ts", "src/instrumentation.ts"];
  it("el código del web no lee HOM_VERIF_PASSWORD/USER/CLAVE_PRIVADA, no abre conexiones con la verificadora y no importa el servicio verificador", () => {
    for (const f of web) {
      const t = leer(f).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
      expect(t, f).not.toMatch(/process\.env\.HOM_VERIF_(USER|PASSWORD|CLAVE_PRIVADA)/); expect(t, f).not.toMatch(/env\.HOM_VERIF_(USER|PASSWORD|CLAVE_PRIVADA)/);
      expect(t, f).not.toMatch(/createConnection/); expect(t, f).not.toMatch(/verificador-hom/); expect(t, f).not.toMatch(/createPrivateKey|sign\(/);
    }
  });
  it("ningún archivo de src (salvo pruebas) menciona las credenciales de la verificadora fuera de la regla que las prohíbe", () => {
    const hallazgos: string[] = [];
    const rec = (d: string) => { for (const n of readdirSync(d)) { const f = path.join(d, n); if (statSync(f).isDirectory()) rec(f); else if (/\.(ts|tsx|mjs|js)$/.test(n) && !/\.test\./.test(n)) { const t = readFileSync(f, "utf8"); if (/HOM_VERIF_(PASSWORD|CLAVE_PRIVADA|USER)/.test(t) && !f.endsWith("homologacion/verificar.ts")) hallazgos.push(path.relative(RAIZ, f)); } } };
    rec(path.join(RAIZ, "src")); expect(hallazgos).toEqual([]);
  });
  it("el entorno del web con cualquiera de ellas se rechaza (la regla que las prohíbe es la única mención en verificar.ts)", () => {
    const base: NodeJS.ProcessEnv = { NODE_ENV: "production", HOM_ARTEFACTO_ID: ID, HOM_TOKEN: "b".repeat(64), HOM_VERIF_CLAVE_PUBLICA: generarClaves().publica, HOM_LATIDO_RUTA: "/run/hom-verificador/latido.json", DB_PASSWORD: "d".repeat(24), MIL_LAB_PERFIL: "homologacion-servidor", DB_NAME: "hom_sintetico", DB_USER: "hom_app", DB_HOST: "127.0.0.1", MIL06_ESTADOS_LAB: "si", FEL_ANULACION_SIMULADA: "LABORATORIO" };
    expect(evaluarEntorno(base, ID)).toEqual([]);
    for (const k of ["HOM_VERIF_USER", "HOM_VERIF_PASSWORD", "HOM_VERIF_CLAVE_PRIVADA"]) expect(evaluarEntorno({ ...base, [k]: "x".repeat(30) }, ID).join(), k).toContain(k);
    const m = leer("src/lib/homologacion/verificar.ts").match(/HOM_VERIF_(?!CLAVE_PUBLICA)\w*/g) ?? []; expect(m.length).toBeLessThanOrEqual(3);
  });
  it("el instalador entrega al web un archivo SIN credenciales de la verificadora y guarda las de ella en un archivo propio (0600)", () => {
    const t = leer("scripts/hostinger/homologacion-servidor.mjs"), web = /escribirSecreto\(cfg, 'hom-secretos\.env', `([^`]*)`\)/.exec(t)?.[1] ?? "", ver = /escribirSecreto\(cfg, 'hom-verificador\.env', `([^`]*)`\)/.exec(t)?.[1] ?? "";
    expect(web).toContain("HOM_VERIF_CLAVE_PUBLICA="); expect(web).not.toMatch(/HOM_VERIF_(USER|PASSWORD|CLAVE_PRIVADA)/);
    for (const k of ["HOM_VERIF_USER", "HOM_VERIF_PASSWORD", "HOM_VERIF_CLAVE_PRIVADA"]) expect(ver).toContain(`${k}=`);
    expect(t).toMatch(/fs\.writeFileSync\(ruta, texto, \{ mode: 0o600 \}\)/);
  });
  it("los lanzadores de CI no pasan credenciales de la verificadora al web y arrancan el servicio verificador aparte", () => {
    for (const f of ["scripts/ci/hostinger/servir-homologacion.mjs", "scripts/ci/integracion/consolidado-navegador.mjs", "scripts/ci/hostinger/verificar-cierre-laboratorio.mjs"]) {
      const t = leer(f); expect(t, f).toContain("arrancarVerificador"); expect(t, f).not.toMatch(/HOM_VERIF_PASSWORD: sec|HOM_VERIF_PASSWORD: process\.env|process\.env\.HOM_VERIF_PASSWORD/);
    }
  });
});
