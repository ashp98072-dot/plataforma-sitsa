import type { PoolConnection, RowDataPacket } from "mysql2/promise";

/**
 * Cuentas de CONTROL de terceros: el Mayor de estas cuentas debe coincidir con un auxiliar (cartera, proveedores, anticipos). Por eso un movimiento directo
 * (asiento manual, importación, ajuste o escritor sin auxiliar) NO se permite: solo lo mueve un escritor AUTORIZADO que mantiene el auxiliar correspondiente.
 * No es una política contable nueva: es la consecuencia de que el auxiliar y el Mayor deben cuadrar (B08). La lista de roles es cerrada.
 */
export const ROLES_CONTROL_TERCEROS = ["CLIENTES", "ANTICIPOS", "PROVEEDORES", "ANTICIPOS_PROVEEDORES"] as const;
export type RolControl = (typeof ROLES_CONTROL_TERCEROS)[number];

/** Escritores que mantienen su auxiliar y por eso pueden mover cuentas de control. Cualquier otro nombre se rechaza. */
export const ESCRITORES_AUTORIZADOS = ["MOTOR_EVENTOS", "SALDOS_INICIALES"] as const;
export type EscritorAutorizado = (typeof ESCRITORES_AUTORIZADOS)[number];
export type OpcionesAsiento = { escritorAutorizado?: EscritorAutorizado };

export class CuentaDeControlProtegida extends Error { readonly status = 409; readonly codigo = "CUENTA_DE_CONTROL_PROTEGIDA"; }

/** Devuelve las cuentas de la lista que son de control de terceros (rol → cuenta) en la entidad. */
export async function cuentasDeControlTx(c: PoolConnection, empresaId: number, entidadId: number, cuentaIds: number[]): Promise<{ cuentaId: number; rol: string; codigo: string }[]> {
  if (!cuentaIds.length) return [];
  const [r] = await c.query<RowDataPacket[]>(
    `SELECT r.cuenta_id, r.rol, cu.codigo FROM cont_cuentas_rol r JOIN cont_cuentas cu ON cu.empresa_id=r.empresa_id AND cu.entidad_id=r.entidad_id AND cu.id=r.cuenta_id
     WHERE r.empresa_id=? AND r.entidad_id=? AND r.activa=1 AND r.rol IN (${ROLES_CONTROL_TERCEROS.map(() => "?").join(",")}) AND r.cuenta_id IN (${cuentaIds.map(() => "?").join(",")})`,
    [empresaId, entidadId, ...ROLES_CONTROL_TERCEROS, ...cuentaIds]);
  return r.map(x => ({ cuentaId: Number(x.cuenta_id), rol: String(x.rol), codigo: String(x.codigo) }));
}

/** Falla cerrado: sin escritor autorizado, ningún asiento puede tocar una cuenta de control. */
export async function exigirSinCuentaDeControlTx(c: PoolConnection, empresaId: number, entidadId: number, cuentaIds: number[], opciones?: OpcionesAsiento) {
  if (opciones?.escritorAutorizado && (ESCRITORES_AUTORIZADOS as readonly string[]).includes(opciones.escritorAutorizado)) return;
  const control = await cuentasDeControlTx(c, empresaId, entidadId, cuentaIds);
  if (control.length) throw new CuentaDeControlProtegida(`La cuenta ${control[0].codigo} es de control de terceros (${control[0].rol}): no admite movimientos directos; solo un escritor autorizado que mantenga su auxiliar puede moverla.`);
}
