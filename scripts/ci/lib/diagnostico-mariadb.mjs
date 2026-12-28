/** MIL-ACEL-UAT-01 P2-12 — Diagnóstico de SOLO LECTURA de compatibilidad de MariaDB 11.8.x con el cliente mysql2. No ejecuta GRANT/REVOKE/ALTER USER ni cambia permisos ajenos: devuelve hallazgos y SQL SUGERIDO para revisión humana. */

/** Plugins de autenticación que mysql2 (JavaScript puro) sabe negociar. */
export const PLUGINS_COMPATIBLES = ['mysql_native_password', 'caching_sha2_password', 'sha256_password', 'mysql_clear_password', 'mysql_old_password'];

/** Clasifica el plugin de autenticación de una cuenta (columna `plugin` de mysql.user / information_schema). */
export function clasificarPluginAutenticacion(plugin) {
  const p = String(plugin ?? '').trim().toLowerCase();
  if (!p) return { compatible: false, codigo: 'SIN_PLUGIN', detalle: 'La cuenta no declara plugin de autenticación.' };
  if (p === 'gssapi' || p === 'auth_gssapi' || p === 'auth_gssapi_client') return { compatible: false, codigo: 'GSSAPI_INCOMPATIBLE_MYSQL2', detalle: 'GSSAPI (Kerberos/SSPI de Windows) requiere un plugin cliente nativo que mysql2 no incluye: la conexión desde Node falla aunque funcione desde el cliente mariadb.exe. Usar una cuenta DEDICADA con mysql_native_password (o ed25519 con soporte en el cliente) para la plataforma; NO se modifica la cuenta existente.' };
  if (p === 'ed25519' || p === 'client_ed25519') return { compatible: false, codigo: 'ED25519_REQUIERE_PLUGIN_CLIENTE', detalle: 'ed25519 requiere un plugin cliente adicional; mysql2 no lo trae por defecto.' };
  if (PLUGINS_COMPATIBLES.includes(p)) return { compatible: true, codigo: 'COMPATIBLE', detalle: `Plugin ${p} soportado por mysql2.` };
  return { compatible: false, codigo: 'PLUGIN_DESCONOCIDO', detalle: `Plugin ${p} no verificado con mysql2.` };
}

/** Busca, en el texto de SHOW GRANTS (o en filas de privilegios), permisos sobre el esquema `test` concedidos a PUBLIC (MariaDB 11.x). Solo lee. */
export function detectarPublicSobreTest(grants) {
  const hallazgos = [];
  for (const g of grants ?? []) {
    const t = String(g);
    if (/\bTO\s+`?PUBLIC`?\b/i.test(t) && /\bON\s+`?test(\\_%|_%|%)?`?\.\*/i.test(t)) hallazgos.push({ grant: t, codigo: 'PUBLIC_SOBRE_TEST', detalle: 'Cualquier cuenta puede operar en el esquema `test`: no es un defecto de la plataforma, es una concesión del servidor. Decisión del administrador de la base.' });
  }
  const sugerido = hallazgos.map(h => `-- SUGERIDO, NO EJECUTADO: ${h.grant.replace(/^GRANT/i, 'REVOKE').replace(/\bTO\b/i, 'FROM')}`);
  return { hallazgos, ejecutaCambios: false, sugerido };
}
