import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// PS-H02: la bandeja «Solicitudes de clientes» no tenía NINGUNA entrada en el menú lateral (solo se llegaba por URL). Estas pruebas fijan que existe y que su audiencia coincide con la lectura de la bandeja en el servidor
// (requireTenantProgramacionOTms: permiso de Programación O de TMS, módulo TMS de la empresa) sin conceder nada nuevo.
const shell = readFileSync(path.join(__dirname, "app-shell.tsx"), "utf8");
const tenant = readFileSync(path.join(__dirname, "../lib/tenant.ts"), "utf8");
const bloque = shell.slice(shell.indexOf("const puedeSolicitudesClientes"), shell.indexOf("const puedeSolicitudesClientes") + 900);

describe("PS-H02 menú «Solicitudes de clientes»", () => {
  it("existe el enlace hacia la bandeja de la empresa activa", () => {
    expect(shell).toContain("`${base}/tms/solicitudes-clientes`");
    expect(shell).toContain('label: "Solicitudes de clientes"');
    expect(shell).toContain('key: "solicitudes-clientes"');
  });
  it("audiencia: nunca el Piloto; Admin, o módulo TMS con permiso de Programación O de TMS (igual que la lectura del servidor)", () => {
    expect(bloque).toMatch(/rol !== "Piloto"/);
    expect(bloque).toMatch(/isAdmin/);
    expect(bloque).toMatch(/modulos\.includes\("tms"\)/);
    expect(bloque).toMatch(/tienePermisoBase\(permisos, "programacion"\) \|\| tienePermisoBase\(permisos, "tms"\)/);
    const guardaServidor = tenant.slice(tenant.indexOf("export async function requireTenantProgramacionOTms"), tenant.indexOf("export async function requireTenantProgramacionOTms") + 1400);
    expect(guardaServidor).toMatch(/tienePermiso\(perms, "programacion", accion\)/); expect(guardaServidor).toMatch(/tienePermiso\(perms, "tms", accion\)/);
  });
  it("no se añadió ningún permiso global ni se tocó el gating de Programación", () => {
    expect(shell).toMatch(/const puedeProgramacion =\s+rol !== "Piloto" &&\s+\(isAdmin \|\|\s+\(modulos\.includes\("tms"\) &&\s+\(tienePermisoBase\(permisos, "programacion"\)\)\)\);/);
  });
});
