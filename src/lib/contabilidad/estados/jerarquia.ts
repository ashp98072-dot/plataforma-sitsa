import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "../ambito";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { conTx, ErrorEstados, exigirGestionTx, lectura } from "./estados";

/**
 * Jerarquía padre/hijo del catálogo de cuentas (tabla `cont_cuentas_jerarquia_lab`, la misma que usa el balance jerárquico y la guarda de agrupadoras).
 * Solo reglas de INTEGRIDAD estructural (sin ciclos, mismo ámbito, una agrupadora no admite movimientos); la política contable de niveles es de Contabilidad.
 */
export type FilaCatalogo = { cuentaId: number; codigo: string; nombre: string; activa: boolean; padreId: number | null; padreCodigo: string | null; nivel: number; imputable: boolean; tieneHijas: boolean; movimientos: number; ruta: string };

async function cargar(c: PoolConnection, empresaId: number, entidadId: number, bloquear = false): Promise<FilaCatalogo[]> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT cu.id, cu.codigo, cu.nombre, cu.activa, j.padre_id, COALESCE(j.imputable,1) imputable,
      (SELECT COUNT(*) FROM cont_asiento_detalle d WHERE d.empresa_id=cu.empresa_id AND d.entidad_id=cu.entidad_id AND d.cuenta_id=cu.id) movs
    FROM cont_cuentas cu LEFT JOIN cont_cuentas_jerarquia_lab j ON j.empresa_id=cu.empresa_id AND j.entidad_id=cu.entidad_id AND j.cuenta_id=cu.id
    WHERE cu.empresa_id=? AND cu.entidad_id=? ORDER BY cu.codigo${bloquear ? " FOR UPDATE" : ""}`, [empresaId, entidadId]);
  const porId = new Map(r.map(x => [Number(x.id), x])), hijas = new Set<number>();
  for (const x of r) if (x.padre_id != null && porId.has(Number(x.padre_id))) hijas.add(Number(x.padre_id));
  const nivel = (id: number): number => { let n = 1, p = porId.get(id)?.padre_id, g = 0; while (p != null && porId.has(Number(p)) && g++ < 100) { n++; p = porId.get(Number(p))?.padre_id; } return n; };
  const ruta = (id: number): string => { const t: string[] = []; let cur: number | null = id, g = 0; while (cur != null && porId.has(cur) && g++ < 100) { t.unshift(String(porId.get(cur)!.codigo)); const p: unknown = porId.get(cur)!.padre_id; cur = p == null ? null : Number(p); } return t.join(" › "); };
  const salida = r.map(x => ({ cuentaId: Number(x.id), codigo: String(x.codigo), nombre: String(x.nombre), activa: Number(x.activa) === 1, padreId: x.padre_id == null ? null : Number(x.padre_id), padreCodigo: x.padre_id == null ? null : String(porId.get(Number(x.padre_id))?.codigo ?? ""), nivel: nivel(Number(x.id)), imputable: Number(x.imputable) === 1, tieneHijas: hijas.has(Number(x.id)), movimientos: Number(x.movs), ruta: ruta(Number(x.id)) }));
  // Orden de árbol: por ruta de códigos
  return salida.sort((a, b) => a.ruta.localeCompare(b.ruta, "es", { numeric: true }));
}

export async function leerCatalogoJerarquico(empresaId: number, entidadId: number) {
  return lectura(async c => { const cuentas = await cargar(c, empresaId, entidadId); return { cuentas, resumen: { total: cuentas.length, agrupadoras: cuentas.filter(x => !x.imputable || x.tieneHijas).length, imputables: cuentas.filter(x => x.imputable && !x.tieneHijas).length, raices: cuentas.filter(x => x.padreId == null).length, nivelMaximo: cuentas.reduce((m, x) => Math.max(m, x.nivel), 0) } }; });
}

export async function asignarJerarquia(empresaId: number, usuario: string, ambito: AmbitoContable, d: { cuentaId: unknown; padreId?: unknown; imputable?: unknown }) {
  const cuentaId = Number(d.cuentaId), padreId = d.padreId == null || d.padreId === "" ? null : Number(d.padreId);
  if (!Number.isSafeInteger(cuentaId) || cuentaId < 1 || (padreId !== null && (!Number.isSafeInteger(padreId) || padreId < 1)) || (d.imputable !== undefined && typeof d.imputable !== "boolean")) throw new ErrorEstados("Datos de jerarquía inválidos.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito);
    const filas = await cargar(c, empresaId, ambito.entidadId, true), por = new Map(filas.map(f => [f.cuentaId, f])), cuenta = por.get(cuentaId);
    if (!cuenta) throw new ErrorEstados("La cuenta no pertenece a esta entidad.", "CUENTA_FUERA_DE_AMBITO", 404);
    if (padreId !== null) {
      const padre = por.get(padreId);
      if (!padre) throw new ErrorEstados("La cuenta padre no pertenece a esta entidad.", "CUENTA_FUERA_DE_AMBITO", 404);
      if (padreId === cuentaId) throw new ErrorEstados("Una cuenta no puede ser su propio padre.", "JERARQUIA_CICLO", 409);
      for (let cur: number | null = padre.padreId, g = 0; cur != null && g++ < 100; cur = por.get(cur)?.padreId ?? null) if (cur === cuentaId) throw new ErrorEstados("La asignación crearía un ciclo en la jerarquía.", "JERARQUIA_CICLO", 409);
      if (padre.movimientos > 0) throw new ErrorEstados("La cuenta padre ya tiene movimientos: una agrupadora no admite movimientos.", "PADRE_CON_MOVIMIENTOS", 409);
    }
    const imputable = d.imputable === undefined ? cuenta.imputable : d.imputable === true;
    if (!imputable && cuenta.movimientos > 0) throw new ErrorEstados("La cuenta tiene movimientos: no puede marcarse como agrupadora.", "CUENTA_CON_MOVIMIENTOS", 409);
    if (imputable && cuenta.tieneHijas) throw new ErrorEstados("La cuenta tiene hijas: debe seguir siendo agrupadora.", "CUENTA_CON_HIJAS", 409);
    await c.execute(`INSERT INTO cont_cuentas_jerarquia_lab (empresa_id, entidad_id, cuenta_id, padre_id, imputable) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE padre_id=VALUES(padre_id), imputable=VALUES(imputable)`, [empresaId, ambito.entidadId, cuentaId, padreId, imputable ? 1 : 0]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "catalogo_jerarquia", detalle: `Entidad #${ambito.entidadId}; cuenta ${cuenta.codigo}: padre ${padreId == null ? "ninguno" : por.get(padreId)!.codigo}, ${imputable ? "imputable" : "agrupadora"}.` });
    return { cuentaId, padreId, imputable };
  });
}

export function csvCatalogoJerarquico(r: Awaited<ReturnType<typeof leerCatalogoJerarquico>>): string {
  const cel = (x: unknown) => { const t = String(x ?? ""); return /[",\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
  return ["codigo,nombre,padre,nivel,tipo,movimientos,ruta", ...r.cuentas.map(x => [x.codigo, x.nombre, x.padreCodigo ?? "", x.nivel, x.imputable && !x.tieneHijas ? "IMPUTABLE" : "AGRUPADORA", x.movimientos, x.ruta].map(cel).join(","))].join("\n") + "\n";
}
