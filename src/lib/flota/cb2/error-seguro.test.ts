import { describe, expect, it } from "vitest";
import { diagnosticoErrorSeguro } from "./error-seguro";

const sql = (code: string, errno: number, sqlMessage: string) => Object.assign(new Error(sqlMessage), { code, errno, sqlState: "42S22", sqlMessage });

describe("diagnosticoErrorSeguro (CB2)", () => {
  it("error de esquema: incluye código, errno, sqlState y el identificador faltante", () => {
    const t = diagnosticoErrorSeguro(sql("ER_BAD_FIELD_ERROR", 1054, "Unknown column 'c.nueva_col' in 'SELECT'"));
    expect(t).toContain("codigo=ER_BAD_FIELD_ERROR"); expect(t).toContain("errno=1054"); expect(t).toContain("sqlState=42S22"); expect(t).toContain("c.nueva_col");
  });
  it("NO filtra datos: el mensaje de un duplicado, un truncamiento o un error con valores no se incluye", () => {
    for (const [c, n, m] of [["ER_DUP_ENTRY", 1062, "Duplicate entry 'jperez@empresa.com-9988' for key 'uq'"], ["WARN_DATA_TRUNCATED", 1265, "Data truncated for column 'nit' at row 1 NIT 1234567-8"]] as const) {
      const t = diagnosticoErrorSeguro(sql(c, n, m)); expect(t).toContain(`codigo=${c}`); expect(t).not.toMatch(/jperez|9988|1234567|Duplicate entry|for column|at row/i);
    }
  });
  it("no incluye contraseñas ni cadenas arbitrarias del mensaje de una excepción común", () => {
    const t = diagnosticoErrorSeguro(new Error("fallo con password=Secreta123 token=abc"));
    expect(t).not.toMatch(/Secreta123|token=abc/);
  });
  it("la pila sale sin rutas absolutas ni node_modules", () => {
    const e = new Error("x"); e.stack = "Error: x\n    at consultar (/home/runner/work/app/src/lib/flota/cb2/service.ts:120:15)\n    at /home/runner/work/app/node_modules/mysql2/lib/a.js:1:1\n    at GET (/home/runner/work/app/src/app/api/r/route.ts:9:3)";
    const t = diagnosticoErrorSeguro(e); expect(t).toContain("service.ts:120"); expect(t).toContain("route.ts:9"); expect(t).not.toMatch(/\/home\/runner|node_modules/);
  });
  it("incluye SOLO los mensajes estáticos de la envoltura sandbox y omite cualquier otro", () => {
    expect(diagnosticoErrorSeguro(new Error("Conexión sandbox liberada."))).toContain('mensaje="Conexión sandbox liberada."');
    expect(diagnosticoErrorSeguro(new Error("Operación de conexión no permitida en sandbox."))).toContain("no permitida en sandbox");
    expect(diagnosticoErrorSeguro(new Error("Conexión sandbox liberada. cliente=ACME"))).not.toMatch(/ACME|mensaje=/);
  });
  it("valores que no son Error", () => { expect(diagnosticoErrorSeguro("texto con secreto")).toBe("tipo=string"); expect(diagnosticoErrorSeguro(null)).toBe("tipo=object"); });
});
