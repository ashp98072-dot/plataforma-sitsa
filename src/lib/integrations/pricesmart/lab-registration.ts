// PRICESMART CIERRE-03 E6 — registro de los ganchos de laboratorio al arrancar el proceso de la aplicación. Es el ÚNICO archivo operativo que menciona el punto de entrada de laboratorio (excepción R2 de la guarda de límites):
// importación DIFERIDA, solo registra funciones (no instala el manejador ni lee la bandera). Cada gancho comprueba por sí mismo todas sus condiciones; en producción las rechazan.
//
// PRICESMART CIERRE-04 P7 — el laboratorio NO forma parte del artefacto de producción. `process.env.NODE_ENV` lo sustituye el compilador por un literal en `next build`, de modo que en el artefacto la
// condición es constante y la rama (con su importación diferida) se elimina: los módulos de laboratorio no se emiten. Es un `if` y NO un `return` anticipado a propósito: el compilador descarta una rama muerta,
// pero no descarta el código que sigue a un `return`. Comportamiento en producción sin cambios: `labDemoGate` y `syntheticProvidersDecision` ya rechazaban NODE_ENV=production, así que los ganchos nunca
// se habrían activado. Verificación: `scripts/ci/pricesmart-boundaries/inspect-artifact.mjs --enforce` (workflow `pricesmart-artefacto.yml`) y `lab-registration.test.ts`.
export async function registerLabHooksAtBoot(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    const { registerLab } = await import('./lab-demo/lab-entry');
    registerLab();
  }
}
