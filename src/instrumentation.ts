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

    // MIL-ACEL-HOSTINGER-02 — perfil «homologacion-servidor». Un paquete productivo (artefacto null) lo ignora por completo; un artefacto de homologación verifica TODO o termina.
    const { ARTEFACTO_HOMOLOGACION } = await import("./lib/homologacion/artefacto");
    if (ARTEFACTO_HOMOLOGACION !== null) {
      const { getPool } = await import("./lib/db");
      const { iniciarPerfilHomologacion } = await import("./lib/homologacion/verificar");
      const { instalarBloqueoSalidaExterna } = await import("./lib/homologacion/salida-externa");
      // Cuenta VERIFICADORA (solo lectura de catálogos): conexión efímera por verificación completa; nunca se comparte con el pool de la aplicación.
      const mysql = (await import("mysql2/promise")).default;
      const conVerif = async <T,>(fn: (q: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>): Promise<T> => {
        const c = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.HOM_VERIF_USER, password: process.env.HOM_VERIF_PASSWORD, connectTimeout: 10000 });
        try { return await fn(async (sql, params) => { const [rows] = await c.query(sql, params ?? []); return rows as Record<string, unknown>[]; }); } finally { await c.end().catch(() => null); }
      };
      const r = await iniciarPerfilHomologacion(async (sql, params) => { const [rows] = await getPool().query(sql, params ?? []); return rows as Record<string, unknown>[]; }, conVerif);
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