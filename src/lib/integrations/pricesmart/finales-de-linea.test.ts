import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// PS-H01: con `core.autocrlf=true` (Windows) Git convertía engine-manifest.json y el laboratorio fallaba con «engine-manifest.json alterado». El hash esperado NO se toca: se fija en .gitattributes que el archivo
// no sufra conversión alguna, y los demás archivos del laboratorio de PriceSmart usen LF también en Windows.
const root = path.resolve(__dirname, "../../../..");
const MANIFEST_SHA = /manifestSha256:\s*'([0-9a-f]{64})'/.exec(readFileSync(path.join(root, "scripts/ci/pricesmart-api06a/constants.mjs"), "utf8"))![1];
const attr = (rel: string) => Object.fromEntries(execFileSync("git", ["check-attr", "text", "eol", "--", rel], { cwd: root, encoding: "utf8" }).trim().split("\n").map((l) => { const [, k, v] = /: (\w+): (.*)$/.exec(l)!; return [k, v]; }));

describe("PS-H01 finales de línea del laboratorio de PriceSmart", () => {
  it("engine-manifest.json queda SIN conversión (text: unset) y su SHA-256 sigue siendo el oficial (no se cambió el hash esperado)", () => {
    expect(attr("scripts/ci/pricesmart-api06a/engine-manifest.json").text).toBe("unset");
    const bytes = readFileSync(path.join(root, "scripts/ci/pricesmart-api06a/engine-manifest.json"));
    expect(crypto.createHash("sha256").update(bytes).digest("hex")).toBe(MANIFEST_SHA);
    expect(MANIFEST_SHA).toBe("0ed5810ba8479f1b70987880231582fba68c3639037592678e53c57201db49ab");
    expect(bytes.includes(13), "no debe contener CR").toBe(false);
  });
  it("scripts del laboratorio, plantillas SQL y scripts de shell del sandbox usan LF siempre", () => {
    for (const rel of ["scripts/ci/pricesmart-api06a/safety.mjs", "scripts/ci/pricesmart-demo/demo.mjs", "docs/integraciones/pricesmart/api12/staging-tms-link.sql.in", "infra/pricesmart-sandbox/host/instalar.sh"]) {
      expect(attr(rel), rel).toMatchObject({ text: "set", eol: "lf" });
    }
  });
});
