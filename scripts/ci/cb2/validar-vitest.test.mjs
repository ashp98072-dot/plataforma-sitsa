import test from "node:test";
import assert from "node:assert/strict";
import { validar } from "./validar-vitest.mjs";

const obligatorias = [{ file: "src/a.test.ts", name: "suite caso" }];
const reporte = () => ({ success: true, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0, numTotalTests: 1, numPassedTests: 1, testResults: [{ name: "/repo/src/a.test.ts", assertionResults: [{ fullName: "suite caso", status: "passed" }] }] });
test("acepta el caso obligatorio aprobado", () => validar(reporte(), 1, obligatorias));
test("rechaza casos ausentes, omitidos, fallidos y duplicados", () => {
  for (const estado of ["absent", "pending", "failed", "duplicate"]) {
    const r = reporte(), casos = r.testResults[0].assertionResults;
    if (estado === "absent") casos.length = 0;
    else if (estado === "duplicate") casos.push({ ...casos[0] });
    else casos[0].status = estado;
    assert.throws(() => validar(r, 1, obligatorias), /obligatoria/);
  }
});
test("rechaza totales, omisiones y manifiestos inválidos", () => {
  for (const [campo, valor] of [["success", false], ["numFailedTests", 1], ["numPendingTests", 1], ["numTodoTests", 1], ["numTotalTests", 0], ["numPassedTests", 0]]) {
    const r = reporte(); r[campo] = valor; assert.throws(() => validar(r, 1, obligatorias));
  }
  assert.throws(() => validar(reporte(), 1, [...obligatorias, ...obligatorias]), /duplicada/);
  assert.throws(() => validar(reporte(), 1, []));
});
