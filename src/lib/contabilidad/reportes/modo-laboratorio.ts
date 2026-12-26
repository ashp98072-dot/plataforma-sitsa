/** El laboratorio sint?tico jam?s se habilita en procesos de producci?n. */
import { homologacionActiva } from '@/lib/homologacion/estado';
export function modoLaboratorioSintetico(): boolean {
  // Perfil «homologacion-servidor» (MIL-ACEL-HOSTINGER-02): solo si el proceso superó la verificación completa (artefacto horneado + entorno + marca y esquema en la base).
  // En cualquier instalación productiva `homologacionActiva()` es siempre falso y la regla original no cambia.
  return process.env.MIL06_ESTADOS_LAB === 'si' && (process.env.NODE_ENV !== 'production' || homologacionActiva());
}
