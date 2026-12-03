// PRICESMART CIERRE-03 E6 — registro de los ganchos de laboratorio al arrancar el proceso de la aplicación. Es el ÚNICO archivo operativo que menciona el punto de entrada de laboratorio (excepción R2 de la guarda de límites):
// importación DIFERIDA, solo registra funciones (no instala el manejador ni lee la bandera). Cada gancho comprueba por sí mismo todas sus condiciones; en producción las rechazan.
export async function registerLabHooksAtBoot(): Promise<void> {
  const { registerLab } = await import('./lab-demo/lab-entry');
  registerLab();
}
