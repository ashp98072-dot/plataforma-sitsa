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

    // PRICESMART-CIERRE-02B — rol del proceso. Un rol desconocido o un proceso de Operaciones con variables del runtime M2M, del worker o del laboratorio
    // NO arranca. El proceso de Operaciones nunca arranca el runtime de homologación ni workers.
    const { problemasProcesoOperaciones, rolProceso } = await import("./lib/proceso-rol");
    const rol = rolProceso(process.env);
    // Fallo RÁPIDO de verdad: Next.js registra un error de `register()` pero sigue sirviendo; el proceso debe TERMINAR (verificado en el CI, OP.12).
    const abortar = (motivo: string): never => { console.error(`[pricesmart] ${motivo}: el proceso no arranca.`); process.exit(1); };
    if (rol === "INVALIDO") abortar("NOVALVION_PROCESS_ROLE desconocido");
    if (rol === "OPERACIONES") {
      const problemas = problemasProcesoOperaciones(process.env);
      if (problemas.length) abortar(`proceso de Operaciones mal configurado (${problemas.join(", ")})`);
      console.log("[pricesmart] proceso de Operaciones: sin rutas M2M ni workers");
      return;
    }

    // PRICESMART CIERRE-03 E6 — registra los ganchos de laboratorio (solo funciones; cada una comprueba sus condiciones y las rechaza en producción). Mecanismo de instalación perezosa SIN cambios (P2).
    try { await (await import("./lib/integrations/pricesmart/lab-registration")).registerLabHooksAtBoot(); } catch { console.error("[pricesmart] no se pudieron registrar los ganchos de laboratorio."); }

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