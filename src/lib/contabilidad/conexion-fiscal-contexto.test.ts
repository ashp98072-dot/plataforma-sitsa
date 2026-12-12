import { describe, expect, it } from "vitest";
import { exigirSqlCompatibleConTransaccionFiscal } from "./conexion-fiscal-contexto";

describe("protección de la transacción fiscal", () => {
  it.each(["CREATE TABLE x(id INT)", " /* preparación */ ALTER TABLE x ADD y INT", "-- comentario\nTRUNCATE TABLE x", "SET autocommit=1", "COMMIT", "LOCK TABLES x READ"])("rechaza sentencia con confirmación implícita: %s", sql => {
    expect(() => exigirSqlCompatibleConTransaccionFiscal(sql)).toThrow();
  });
  it.each(["SELECT 1", "UPDATE x SET n=1", "INSERT INTO x VALUES(1)"])("permite sentencias transaccionales: %s", sql => {
    expect(() => exigirSqlCompatibleConTransaccionFiscal(sql)).not.toThrow();
  });
});
