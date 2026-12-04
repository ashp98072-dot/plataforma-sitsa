import { registerLabHooks } from '../runtime-state';
import { autoInstallLabDemo } from './autoinstall';

// PRICESMART CIERRE-03 E6 — ÚNICO punto de entrada del laboratorio hacia el runtime operativo. Registra los ganchos (instalación perezosa del manejador de laboratorio y carga diferida de los proveedores sintéticos).
// Registrar NO activa nada: `autoInstallLabDemo` comprueba la bandera, NODE_ENV≠production, sandbox, loopback y la clave; los proveedores sintéticos los vuelve a comprobar `homologation/providers.ts` (compuerta propia).
// Lo invoca `lab-registration.ts` desde el arranque (`instrumentation.ts`) en el proceso de la aplicación (no en el de Operaciones). Mecanismo de instalación (perezosa, en la primera solicitud) SIN cambios (P2).
export function registerLab(): void {
  registerLabHooks({
    install: (env) => autoInstallLabDemo(env),
    loadSynthetic: () => import('./synthetic-providers'),
  });
}
