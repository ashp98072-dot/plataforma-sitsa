// Conexión del cliente `mariadb` para los recorridos de navegador: por socket local (laboratorio manual) o por TCP (CI: REP_DB_HOST/REP_DB_PORT). Solo destinos locales.
export function conexionCli() {
  const extra = process.env.REP_LAB_SIN_TLS === "SI" ? ["--skip-ssl"] : [];
  if (process.env.REP_DB_PORT && !process.env.REP_DB_SOCKET) return ["--no-defaults", ...extra, "-h", process.env.REP_DB_HOST || "127.0.0.1", "-P", String(process.env.REP_DB_PORT)];
  return ["--no-defaults", ...extra, "-S", process.env.REP_DB_SOCKET || "/tmp/mdb.sock"];
}
