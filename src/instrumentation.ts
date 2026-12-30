export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { loadRuntimeEnv } = await import("./lib/load-env");
    loadRuntimeEnv();

    // B10 P0 — saturación del pool de conexiones → HTTP 503 + Retry-After (central; no toca las rutas). Solo 500 por saturación acreditada; 401/403 y demás no se transforman.
    const { instalarProteccionSaturacionHttp } = await import("./lib/saturacion-http");
    instalarProteccionSaturacionHttp();

    // Falla rápido y con un mensaje claro si AUTH_SECRET no está bien
    // configurado, en vez de arrancar y degradar silenciosamente a un
    // secreto inseguro conocido públicamente (ver src/lib/auth-secret.ts).
    const { verificarAuthSecretAlArrancar } = await import(
      "./lib/auth-secret"
    );
    verificarAuthSecretAlArrancar();

    // MIL-ACEL-HOSTINGER-02 — perfil «homologacion-servidor». Un paquete productivo (artefacto null) lo ignora por completo; un artefacto de homologación verifica TODO o termina.
    const { ARTEFACTO_HOMOLOGACION } = await import("./lib/homologacion/artefacto");
    if (ARTEFACTO_HOMOLOGACION !== null) {
      const { getPool } = await import("./lib/db");
      const { iniciarPerfilHomologacion } = await import("./lib/homologacion/verificar");
      const { instalarBloqueoSalidaExterna } = await import("./lib/homologacion/salida-externa");
      // HOSTINGER-03B: este proceso NO tiene ninguna credencial de la cuenta verificadora. La vigilancia del catálogo (huella, triggers, manifiesto sellado) la hace el servicio
      // verificador independiente, que publica un latido firmado (Ed25519); aquí solo se LEE ese archivo y se valida con la clave pública.
      const { readFile } = await import("node:fs/promises");
      const leerLatido = async () => readFile(process.env.HOM_LATIDO_RUTA ?? "", "utf8").catch(() => null);
      const r = await iniciarPerfilHomologacion(async (sql, params) => { const [rows] = await getPool().query(sql, params ?? []); return rows as Record<string, unknown>[]; }, leerLatido);
      if (r.ok) instalarBloqueoSalidaExterna();
    }
    const { homologacionActiva } = await import("./lib/homologacion/estado");
    // HOSTINGER-02 (P0-D): en producción real (sin perfil de homologación verificado) la bandera de laboratorio se anula al arrancar. Decenas de rutas y páginas leen
    // `process.env.MIL06_ESTADOS_LAB === "si"` directamente (TMS, CxP, páginas *-lab): una variable puesta por accidente NO debe abrirlas. En desarrollo/pruebas y en el artefacto verificado no cambia nada.
    if (process.env.NODE_ENV === "production" && !homologacionActiva() && process.env.MIL06_ESTADOS_LAB !== undefined) {
      console.warn("[laboratorio] MIL06_ESTADOS_LAB ignorada: el laboratorio no existe en producción real.");
      delete process.env.MIL06_ESTADOS_LAB;
    }

    // ANULACIÓN FISCAL SIMULADA — SOLO entorno aislado de pruebas: nunca en producción (NODE_ENV=production la ignora) y solo con la bandera explícita. Sin ella la ruta responde 503.
    if ((process.env.NODE_ENV !== "production" || homologacionActiva()) && process.env.FEL_ANULACION_SIMULADA === "LABORATORIO") {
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