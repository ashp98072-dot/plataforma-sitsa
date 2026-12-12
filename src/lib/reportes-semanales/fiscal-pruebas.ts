import type { ProveedorFiscalTx } from "./fiscal-tx";

/**
 * SOLO PRUEBAS de fases que no tratan la atribución fiscal (F3–F5): un proveedor que atribuye TODO viaje a la entidad indicada y declara el módulo HABILITADO. Existe porque la ausencia de
 * proveedor ahora falla CERRADA en los caminos económicos (REP-SEM-09). No se resuelve en producción: nadie lo importa fuera de pruebas.
 */
export function fiscalPruebas(entidadId: number): ProveedorFiscalTx {
  return {
    integrado: true,
    async autorizadoTx() { return true; },
    async entidadAcreditadaTx() { return true; },
    async estadoModuloTx() { return "HABILITADO"; },
    async atribucionViajesTx(_c, _e, ids) { return new Map(ids.map((p) => [p, entidadId] as [number, number | null])); },
  };
}
