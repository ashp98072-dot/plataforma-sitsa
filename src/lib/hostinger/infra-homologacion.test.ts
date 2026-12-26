// MIL-ACEL-HOSTINGER-03 P0-C — Verificación estática de las plantillas de infraestructura de homologación (infra/homologacion). No ejecuta nada: comprueba que las plantillas
// conservan sus garantías (servicio sin privilegios, solo loopback, proxy HTTPS restringido, bloqueo de salida del SO, separación de secretos y procedimientos de apagado/retorno).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const RAIZ = path.resolve(__dirname, "../../..", "infra/homologacion");
const leer = (r: string) => readFileSync(path.join(RAIZ, r), "utf8");
const sinComentarios = (t: string) => t.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
const todos = (d = RAIZ): string[] => readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? todos(p) : [p]; });

describe("servicio systemd sin privilegios", () => {
  const u = sinComentarios(leer("systemd/hom-web.service"));
  it.each([
    [/^User=hom-web$/m], [/^Group=hom-web$/m], [/^NoNewPrivileges=yes$/m], [/^CapabilityBoundingSet=$/m], [/^ProtectSystem=strict$/m], [/^ProtectHome=yes$/m],
    [/^PrivateTmp=yes$/m], [/^PrivateDevices=yes$/m], [/^RestrictSUIDSGID=yes$/m], [/^IPAddressDeny=any$/m], [/^IPAddressAllow=127\.0\.0\.0\/8 ::1\/128$/m],
    [/^RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX$/m], [/^RestartPreventExitStatus=78$/m], [/^EnvironmentFile=\/etc\/hom\/hom-web\.env$/m],
    [/--hostname 127\.0\.0\.1 --port 3100/], [/^Environment=NODE_ENV=production$/m],
  ])("exige %s", (re) => { expect(u).toMatch(re); });
  it("no corre como root ni abre la red", () => { expect(u).not.toMatch(/^User=root/m); expect(u).not.toMatch(/0\.0\.0\.0|--hostname ::/); expect(u).not.toMatch(/^IPAddressAllow=.*(any|0\.0\.0\.0\/0)/m); });
  it("la base de datos de homologación también queda confinada", () => {
    const d = sinComentarios(leer("systemd/hom-mariadb.service.d-override.conf"));
    expect(d).toMatch(/^User=hom-mysql$/m); expect(d).toMatch(/^NoNewPrivileges=yes$/m); expect(d).toMatch(/^IPAddressDeny=any$/m); expect(d).toMatch(/^IPAddressAllow=127\.0\.0\.0\/8$/m);
  });
});

describe("bloqueo de salida del SO (nftables)", () => {
  const n = sinComentarios(leer("nftables/hom-salida.nft"));
  it("solo permite loopback a hom-web y hom-mysql y rechaza el resto", () => {
    expect(n).toMatch(/meta skuid \{ "hom-web", "hom-mysql" \} oifname "lo" accept/);
    expect(n).toMatch(/meta skuid \{ "hom-web", "hom-mysql" \} counter reject/);
    expect(n.indexOf("accept")).toBeLessThan(n.indexOf("reject"));
    expect(n).toMatch(/hook output/);
  });
});

describe("proxy inverso HTTPS restringido", () => {
  const c = sinComentarios(leer("nginx/hom.conf"));
  it("TLS moderno, lista blanca + autenticación, y solo proxy a loopback", () => {
    expect(c).toMatch(/listen 443 ssl;/); expect(c).toMatch(/ssl_protocols TLSv1\.2 TLSv1\.3;/); expect(c).toMatch(/\ballow [0-9./]+;/); expect(c).toMatch(/\bdeny all;/); expect(c).toMatch(/satisfy all;/);
    expect(c).toMatch(/auth_basic_user_file \/etc\/hom-secretos\//); expect(c).toMatch(/proxy_pass http:\/\/127\.0\.0\.1:3100;/); expect(c).toMatch(/return 301 https:\/\//);
    expect(c).toMatch(/server_tokens off;/); expect(c).toMatch(/X-Robots-Tag "noindex/); expect(c).toMatch(/Strict-Transport-Security/); expect(c).toMatch(/autoindex off;/);
    expect(c).not.toMatch(/allow all;|allow 0\.0\.0\.0\/0;/); expect(c).not.toMatch(/proxy_pass http:\/\/(?!127\.0\.0\.1)/);
  });
});

describe("MariaDB 11.8.9 exclusiva", () => {
  const m = sinComentarios(leer("mariadb/hom-mariadb.cnf"));
  it("loopback, sin infile, sin resolución de nombres, puerto/datadir/socket propios", () => {
    expect(m).toMatch(/^bind-address\s*=\s*127\.0\.0\.1$/m); expect(m).toMatch(/^local_infile\s*=\s*0$/m); expect(m).toMatch(/^skip-name-resolve$/m); expect(m).toMatch(/^skip-symbolic-links$/m);
    expect(m).toMatch(/^port\s*=\s*3418$/m); expect(m).toMatch(/^datadir\s*=\s*\/var\/lib\/hom-mysql\/$/m); expect(m).toMatch(/hom-mysqld\.sock/);
    expect(m).not.toMatch(/bind-address\s*=\s*(0\.0\.0\.0|::)/);
  });
});

describe("separación de secretos, usuarios y respaldos", () => {
  it("las cuentas y rutas de homologación son propias y los respaldos no comparten dueño ni ruta", () => {
    const su = leer("systemd/hom-sysusers.conf"), tf = leer("systemd/hom-tmpfiles.conf");
    for (const u of ["hom-web", "hom-mysql", "hom-respaldo"]) expect(su).toContain(u);
    expect(su.match(/\/usr\/sbin\/nologin/g)?.length).toBe(3);
    expect(tf).toMatch(/^d \/var\/backups\/hom\s+0700 hom-respaldo hom-respaldo/m); expect(tf).toMatch(/^d \/etc\/hom-secretos\s+0700 root\s+root/m); expect(tf).toMatch(/^d \/etc\/hom\s+0750 root\s+hom-web/m);
    expect(tf).not.toMatch(/\/var\/backups\/(?!hom\b)/);
  });
  it("la plantilla de entorno no trae valores y prohíbe servicios externos; ningún archivo de la carpeta contiene secretos", () => {
    const e = leer("hom-web.env.example");
    for (const k of ["DB_PASSWORD", "HOM_VERIF_PASSWORD", "HOM_TOKEN", "HOM_ARTEFACTO_ID", "AUTH_SECRET"]) expect(e).toMatch(new RegExp(`^${k}=$`, "m"));
    expect(e).toMatch(/^FEL_ANULACION_SIMULADA=LABORATORIO$/m); expect(e).toMatch(/^DB_NAME=hom_sintetico$/m); expect(e).toMatch(/^DB_HOST=127\.0\.0\.1$/m);
    for (const f of todos()) { const t = readFileSync(f, "utf8"); expect(t, f).not.toMatch(/(?:PASSWORD|SECRET|TOKEN)[ \t]*=[ \t]*[A-Za-z0-9_\-+/]{12,}/); expect(t, f).not.toMatch(/BEGIN (?:RSA |EC )?PRIVATE KEY/); }
  });
});

describe("procedimientos de apagado y retorno", () => {
  const a = leer("procedimientos/apagar.sh"), r = leer("procedimientos/revertir.sh");
  it("apagar cierra el acceso, detiene la app y la base, hace el respaldo final y conserva el bloqueo; no borra datos", () => {
    expect(a).toMatch(/set -euo pipefail/); expect(a).toMatch(/systemctl stop hom-web\.service/); expect(a).toMatch(/systemctl stop hom-mariadb\.service/); expect(a).toMatch(/respaldar/); expect(a).toMatch(/nft list table inet hom_salida/);
    expect(a).not.toMatch(/\brm -rf|DROP |TRUNCATE/);
  });
  it("revertir elimina unidades y bloqueo, y solo destruye datos con confirmación explícita; nunca toca producción ni DNS", () => {
    expect(r).toMatch(/--destruir-datos/); expect(r).toMatch(/apagar\.sh/); expect(r).toMatch(/Producción no fue modificada/);
    expect(r.replace(/#.*$/gm, "")).not.toMatch(/dns|certbot|\/var\/www|produccion/i);
    const rm = [...r.matchAll(/rm -rf ([^\n]+)/g)].map((m) => m[1]); for (const x of rm) expect(x).toMatch(/hom/);
  });
  it("las plantillas no mencionan rutas de producción", () => { for (const f of todos()) if (!f.endsWith("README.md") && !f.endsWith("secretos.md")) expect(readFileSync(f, "utf8"), f).not.toMatch(/\/var\/www|\/home\/|sitsa-prod/); });
});
