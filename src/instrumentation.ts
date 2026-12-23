export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { loadRuntimeEnv } = await import("./lib/load-env");
    loadRuntimeEnv();

    // Falla rápido y con un mensaje claro si AUTH_SECRET no está bien
    // configurado, en vez de arrancar y degradar silenciosamente a un
    // secreto inseguro conocido públicamente (ver src/lib/auth-secret.ts).
    const { verificarAuthSecretAlArrancar } = await import(
      "./lib/auth-secret"
    );
    verificarAuthSecretAlArrancar();

    // ANULACIÓN FISCAL SIMULADA — SOLO entorno aislado de pruebas: nunca en producción (NODE_ENV=production la ignora) y solo con la bandera explícita. Sin ella la ruta responde 503.
    if (process.env.NODE_ENV !== "production" && process.env.FEL_ANULACION_SIMULADA === "LABORATORIO") {
      const { servicioAnulacionSimulado } = await import("./lib/fel/anulacion-laboratorio");
      const { registrarServicioAnulacionFiscal } = await import("./lib/facturacion/servicio-anulacion-fiscal");
      registrarServicioAnulacionFiscal(servicioAnulacionSimulado());
      const { servicioReconciliacionSimulado } = await import("./lib/fel/reconciliacion-laboratorio");
      const { registrarServicioReconciliacionFiscal } = await import("./lib/facturacion/servicio-reconciliacion-fiscal");
      registrarServicioReconciliacionFiscal(servicioReconciliacionSimulado());
      const { servicioRecuperacionSimulado } = await import("./lib/fel/recuperacion-laboratorio");
      const { registrarServicioRecuperacionCertificacion } = await import("./lib/facturacion/servicio-recuperacion-certificacion");
      registrarServicioRecuperacionCertificacion(servicioRecuperacionSimulado() as never);
    }

    // PRICESMART — arranque real del runtime de homologación. SOLO en un proceso que se declara sandbox y pide un modo distinto de DISABLED; en cualquier otro caso (producción, laboratorio, sin modo) no se importa
    // nada de PriceSmart. El arranque falla cerrado: si falta cualquier requisito deja las rutas en 503 DISABLED y el proceso sigue sirviendo el resto de la aplicación.
    const priceSmartMode = process.env.PRICESMART_RUNTIME_MODE;
    if (process.env.NOVALVION_ENV === "sandbox" && priceSmartMode && priceSmartMode !== "DISABLED") {
      try {
        const { bootHomologationRuntime } = await import("./lib/integrations/pricesmart/homologation/boot");
        const report = await bootHomologationRuntime(process.env);
        console.log(`[pricesmart] runtime de homologación: ${report.state} (${report.blockers.map((b) => `${b.code}${b.code === "PROBE_FAILED" ? `:${b.detail}` : ""}`).join(",") || "sin bloqueos"})`);
      } catch {
        console.error("[pricesmart] el arranque del runtime de homologación falló; permanece cerrado.");
      }
    }
  }
}