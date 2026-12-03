import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as B from '../../../../../scripts/ci/pricesmart-homologation/bundle.mjs';

// Instalador del HOST del sandbox (infra/pricesmart-sandbox/host): invariantes estáticos. La ejecución real (x86-64 y ARM64) la hace .github/workflows/pricesmart-sandbox-host.yml.
const root = path.resolve(__dirname, '../../../../..'); const dir = path.join(root, 'infra/pricesmart-sandbox/host');
const leer = (f: string) => readFileSync(path.join(dir, f), 'utf8');
const instalar = leer('instalar.sh');
/** Solo el código (sin las líneas de comentario), para afirmar lo que el script HACE y no lo que explica. */
const codigo = instalar.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n');

describe('plantillas de provision.mjs que instala el host', () => {
  it('la unidad systemd da escritura EXACTAMENTE a la carpeta de cargas del sandbox (la misma de UPLOAD_DIR)', () => {
    const unidad = B.renderSystemd({}); const env = B.renderEnvTemplate(B.homologNames('sbx1'));
    const upload = /^UPLOAD_DIR=(.+)$/m.exec(env)![1]; expect(unidad).toContain(`ReadWritePaths=${upload}`);
    expect(unidad.match(/^ReadWritePaths=/gm)).toHaveLength(1);
  });
  it('MariaDB: secure-file-priv apunta a un directorio dedicado (MariaDB no admite «NULL») y la verificación previa a exponer sigue rechazando un valor vacío o la raíz', () => {
    const cnf = B.renderMariaDbConfig({}); expect(cnf).toMatch(/^secure-file-priv=\/var\/lib\/pricesmart-sandbox-mysql-archivos$/m); expect(cnf).not.toMatch(/secure-file-priv=NULL/);
    const base = { nginx: B.renderNginx({ publicHostname: 'a.example.test', certPath: '/etc/x/c.pem', keyPath: '/etc/x/k.pem', allowlist: ['192.0.2.0/24'], appPort: 3100 }), systemd: B.renderSystemd({}), mariadb: cnf };
    const falla = (m: string) => (B.evaluateExposureArtifacts({ ...base, mariadb: m }).checks as { id: string; ok: boolean }[]).filter((c) => !c.ok).map((c) => c.id);
    expect(falla(cnf)).not.toContain('MARIADB_NO_UNSAFE_OPTIONS');
    expect(falla(cnf.replace(/^secure-file-priv=.*$/m, 'secure-file-priv='))).toContain('MARIADB_NO_UNSAFE_OPTIONS');
    expect(falla(cnf.replace(/^secure-file-priv=.*$/m, 'secure-file-priv=/'))).toContain('MARIADB_NO_UNSAFE_OPTIONS');
  });
});

describe('nginx generado por provision.mjs plan', () => {
  it('las rutas con expresión regular van ENTRE COMILLAS: sin ellas nginx interpreta la llave de {0,119} como bloque y `nginx -t` falla (detectado en el CI del host)', () => {
    const conf = B.renderNginx({ publicHostname: 'a.example.test', certPath: '/etc/x/c.pem', keyPath: '/etc/x/k.pem', allowlist: ['192.0.2.0/24'], appPort: 3100 });
    const regex = conf.split(/\r?\n/).filter((l: string) => /location ~/.test(l));
    expect(regex).toHaveLength(2); for (const l of regex) expect(l).toMatch(/^ {2}location ~ "\^[^"]+\$" \{$/);
  });
});

describe('CLI provision.mjs que usa el instalador', () => {
  it('la conexión administrativa admite sentencias múltiples (el esquema del TMS agrupa PREPARE/EXECUTE/DEALLOCATE); sin ello `apply` nunca completa por la CLI', () => {
    const cli = readFileSync(path.join(root, 'scripts/ci/pricesmart-homologation/provision.mjs'), 'utf8');
    expect(cli).toMatch(/password: env\.PS_HOMOLOG_ADMIN_PASSWORD, multipleStatements: true \}\);/); expect(cli).not.toMatch(/multipleStatements: false/);
    expect(cli).toMatch(/B\.assertApplyTarget\(\{ host: '127\.0\.0\.1'/);   // sigue limitada a loopback y con ACK
  });
});

describe('instalador del host: invariantes de seguridad', () => {
  it('reutiliza provision.mjs (plan, init-secrets, apply, finalize, status, verify-exposure) y no reimplementa DDL, cuentas ni privilegios de PriceSmart', () => {
    for (const c of ['plan', 'init-secrets', 'apply --execute', 'finalize', 'status', 'verify-exposure']) expect(instalar).toContain(c);
    expect(instalar).not.toMatch(/CREATE TABLE|GRANT (SELECT|INSERT|UPDATE)/);
    // Solo dos cuentas administrativas, ambas BLOQUEADAS fuera de su uso: la del aprovisionamiento (la exige provision.mjs) y la de restauración (solo el esquema + SET USER).
    expect(instalar.match(/GRANT [A-Z ]+ ON [^ ]+ TO '\$[A-Z_]+'/g)).toEqual(["GRANT ALL PRIVILEGES ON *.* TO '$ADMIN_DB'", "GRANT ALL PRIVILEGES ON \\`$SCHEMA\\`.* TO '$RESTAURADOR_DB'", "GRANT SET USER ON *.* TO '$RESTAURADOR_DB'"]);
    expect(instalar).not.toMatch(/GRANT ALL PRIVILEGES ON \\`\$SCHEMA\\`\.\* TO '\$RESTAURADOR_DB'@'127\.0\.0\.1' WITH GRANT OPTION/);
  });
  it('cuentas administrativas: se vuelven a bloquear SIEMPRE y se verifica el estado final; una interrupción abrupta se recupera (trampa EXIT, marca en disco, unidad de arranque, monitoreo)', () => {
    expect(instalar).toMatch(/^trap al_salir EXIT$/m); expect(instalar).toMatch(/^trap 'exit 130' INT TERM HUP$/m);
    expect(instalar).toMatch(/bloquear_cuentas \|\| fallar "la cuenta \$cuenta NO quedó bloqueada/); expect(instalar).not.toMatch(/ACCOUNT LOCK" \|\| true/);
    expect(instalar).toMatch(/SHOW CREATE USER '\$cuenta'@'127\.0\.0\.1'" \| grep -q 'ACCOUNT LOCK'/);
    expect(instalar).toMatch(/: > "\$MARCA_CUENTAS"\n {2}sql_root -e "ALTER USER '\$cuenta'@'127\.0\.0\.1' ACCOUNT UNLOCK"/);
    expect(leer('systemd/pricesmart-sandbox-cuentas.service')).toMatch(/ExecStart=\/usr\/bin\/bash \/opt\/pricesmart-sandbox\/host\/instalar\.sh bloquear-admin/);
    // Las unidades invocan bash explícitamente: no dependen del bit de ejecución del script (falló en el CI con 100644).
    expect(leer('systemd/pricesmart-sandbox-respaldo.service')).toMatch(/ExecStart=\/usr\/bin\/bash \/opt\/pricesmart-sandbox\/host\/instalar\.sh respaldo/);
    expect(leer('monitoreo.mjs')).toMatch(/cuenta_desbloqueada/);
  });
  it('el runtime nace DISABLED, sin decisiones ratificadas, con el interruptor en OFF; el instalador nunca escribe otro modo', () => {
    expect(instalar).toContain("grep -q '^PRICESMART_RUNTIME_MODE=DISABLED$'"); expect(instalar).toContain("grep -q '^PRICESMART_RATIFIED_DECISIONS=$'");
    expect(instalar).toContain('echo OFF > "$SBX/killswitch"');
    expect(instalar).not.toMatch(/PRICESMART_RUNTIME_MODE=(ENABLED|READ_ONLY)|PRICESMART_RUNTIME_ACK|PS_HOMOLOG_SYNTHETIC|PRICESMART_LAB_/);
  });
  it('la compilación corre con entorno vacío como usuario sin privilegios y los secretos quedan 0600 de root', () => {
    expect(instalar).toMatch(/env -i PATH=\/usr\/bin:\/bin HOME="\$BUILD" NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS="--max-old-space-size=\$heap"/); expect(instalar).toMatch(/--uid="\$U_BUILD"/);
    expect(instalar).toMatch(/install -o root -g root -m 0600 "\$tmp" "\$ETC\/runtime.env"/); expect(instalar).toMatch(/^umask 077$/m);
  });
  it('paquetes fijados y verificados: MariaDB 11.8.9 con huella de clave fijada, Node con SHA-256 fijado para arm64 y x64', () => {
    const v = leer('versiones.env');
    expect(v).toMatch(/^PS_HOST_MARIADB_VERSION=11\.8\.9$/m); expect(v).toMatch(/^PS_HOST_MARIADB_KEY_FPR=[0-9A-F]{40}$/m);
    expect(v).toMatch(/^PS_HOST_NODE_VERSION=v22\.\d+\.\d+$/m); expect(v).toMatch(/^PS_HOST_NODE_SHA256_ARM64=[0-9a-f]{64}$/m); expect(v).toMatch(/^PS_HOST_NODE_SHA256_X64=[0-9a-f]{64}$/m);
    expect(instalar).toMatch(/sha256sum -c --quiet -/); expect(instalar).toMatch(/grep -qx "\$PS_HOST_MARIADB_KEY_FPR"/); expect(instalar).toMatch(/apt-mark hold mariadb-server/);
  });
  it('firewall: entrada solo SSH desde el origen indicado (+ respuestas DHCP); 80/443/3100/3306 cerrados; tabla propia con unidad propia, sin vaciar reglas ajenas', () => {
    const nft = leer('nftables-sandbox.nft.in');
    expect(nft).toMatch(/policy drop;/); expect(nft).toMatch(/ip saddr @SSH_DESDE@ tcp dport 22/); expect(nft).not.toMatch(/dport \{?[^}\n]*\b(80|443|3100|3306)\b/);
    expect(nft).toMatch(/udp sport 67 udp dport 68 accept/);
    expect(nft).not.toMatch(/flush ruleset/); expect(nft).toMatch(/^table inet pricesmart_sandbox \{/m);
    // No se toca /etc/nftables.conf ni nftables.service (su «flush ruleset» borraría las reglas de Oracle): unidad propia ordenada después de ellos.
    expect(codigo).not.toMatch(/\/etc\/nftables\.conf|enable nftables/);
    const unidad = leer('systemd/pricesmart-sandbox-firewall.service');
    expect(unidad).toMatch(/After=.*netfilter-persistent\.service nftables\.service/); expect(unidad).toMatch(/ExecStart=\/usr\/sbin\/nft -f \/etc\/nftables\.d\/pricesmart-sandbox\.nft/);
    expect(instalar).toMatch(/desbloquear_firewall\(\)/);
  });
  it('respaldos: solo cifrados con age, incluyen las cargas, procedencia HMAC sobre SHA256SUMS y la app se reanuda siempre', () => {
    expect(instalar).toMatch(/sin destinatario age .* no se generan respaldos sin cifrar/); expect(instalar).toMatch(/age -R "\$ETC\/respaldo.recipients"/);
    expect(instalar).toMatch(/-C "\$SBX" -cf "\$stage\/uploads.tar" uploads/); expect(instalar).toMatch(/hmac_de "\$ETC\/respaldo-procedencia.key" "\$stage\/SHA256SUMS"/);
    expect(instalar).toMatch(/--no-create-db "\$SCHEMA"/); expect(instalar).toMatch(/REANUDAR_APP=1/);
  });
  it('restauración: inspecciona el tar antes de extraer, verifica procedencia/identidad/contenido, cuenta restringida con cliente --sandbox y marca de restauración incompleta', () => {
    expect(instalar).toMatch(/\[\[ "\$\(tar -tf "\$d\/paquete.tar" \| sort\)" == "\$esperados" \]\]/); expect(instalar).toMatch(/tar --no-same-owner --no-same-permissions -xf "\$d\/paquete.tar"/);
    expect(instalar).toMatch(/procedencia NO verificada/); expect(instalar).toMatch(/el respaldo se generó en OTRO servidor/); expect(instalar).toMatch(/cmp -s "\$d\/x\/isolation.json" "\$SBX\/isolation.json" \|\| fallar/);
    expect(instalar).toMatch(/mariadb --sandbox --protocol=tcp --host=127\.0\.0\.1 --port="\$DB_PORT" --user="\$RESTAURADOR_DB"/); expect(instalar).not.toMatch(/sql_root < /);
    expect(instalar).toMatch(/validar_volcado "\$d\/x\/db.sql"/); expect(instalar).toMatch(/validar_cargas "\$d\/x"/); expect(instalar).toMatch(/MARCA_RESTAURACION/);
    expect(instalar).toMatch(/los privilegios de las cuentas cambiaron durante la restauración/);
    expect(instalar).toMatch(/esperar_app \|\| fallar "la base y las cargas se restauraron, pero la aplicación NO respondió/);   // nunca éxito silencioso si la app no responde
  });
  it('exportación: cuenta SSH de solo lectura con rrsync -ro y «restrict»', () => {
    expect(instalar).toMatch(/printf 'restrict,command="%s -ro %s\/" %s\\n'/); expect(instalar).toMatch(/--clave-ssh debe ser una clave PÚBLICA ssh-ed25519/);
  });
  it('preflight: se niega en servidores con otros usos (hosting, paneles, servicios, puertos, sitios, bases, configuración, unidades y cron ajenos) salvo en CI desechable', () => {
    for (const t of ['/etc/hostinger', 'u[0-9]*_*', 'apache2', 'postgresql', 'docker-ce', 'puerto en escucha', 'sitio o configuración de nginx existente', 'bases de datos existentes', 'configuración de MariaDB/MySQL agregada', 'servicio systemd propio de otra aplicación', 'tarea cron agregada']) expect(instalar).toContain(t);
    expect(instalar).toMatch(/FALLA: el servidor ya tiene otro uso/); expect(codigo).not.toMatch(/strtonum/);
  });
  it('exclusión mutua: un cerrojo flock en /run/lock para instalar, estado, respaldo, restaurar, exportación, bloqueo de cuentas, firewall y dependencias; desbloquear-firewall queda libre (emergencia)', () => {
    expect(instalar).toMatch(/^CERROJO=\/run\/lock\/pricesmart-sandbox\.lock$/m); expect(instalar).toMatch(/flock -w "\$espera" 9 \|\| fallar "otra operación del sandbox está en curso/);
    expect(instalar).toMatch(/case "\$cmd" in instalar\|estado\|respaldo\|restaurar\|habilitar-exportacion\|bloquear-admin\|reactivar-firewall\|dependencias\) exige_root; tomar_cerrojo "\$cmd" ;; esac/);
    expect(codigo).toMatch(/if mariadb_activa && ! operacion_en_curso; then recuperar_cuentas; fi/);
    expect(codigo).toMatch(/if \[\[ \$TENGO_CERROJO -eq 1 && -f "\$MARCA_CUENTAS" \]\] && mariadb_activa; then bloquear_cuentas/);   // un comando rechazado no toca las cuentas de otra operación
    expect(leer('systemd/pricesmart-sandbox-respaldo.service')).toMatch(/ReadWritePaths=.*\/run\/lock/); expect(leer('monitoreo.mjs')).toMatch(/operacion_en_curso/);
  });
  it('systemd no arranca la app con una restauración incompleta (también tras reiniciar) y el bloqueo de cuentas cierra sesiones privilegiadas abiertas', () => {
    expect(instalar).toMatch(/ConditionPathExists=!%s\\n' "\$MARCA_RESTAURACION"/); expect(instalar).toMatch(/chk ARRANQUE_BLOQUEADO_SI_RESTAURACION_PENDIENTE/);
    expect(instalar).toMatch(/KILL CONNECTION \$id/); expect(instalar).toMatch(/\[\[ -z "\$\(sesiones_admin\)" \]\] \|\| return 1/); expect(instalar).toMatch(/chk SIN_SESIONES_ADMIN_ABIERTAS/);
  });
  it('recuperación ante desastre: clave de procedencia custodiada (--clave-procedencia) y, con --servidor-nuevo, misma identidad de sandbox y base aunque cambien los secretos', () => {
    expect(instalar).toMatch(/--clave-procedencia\) CLAVE_PROCEDENCIA=\$2/); expect(instalar).toMatch(/hmac_de "\$CLAVE_PROCEDENCIA" "\$d\/x\/SHA256SUMS"/);
    expect(instalar).toMatch(/JSON\.stringify\(\[x\.environment,x\.id,x\.database\]\)/);
  });
  it('pruebas del CI versionadas y sin tocar producción', () => {
    for (const f of ['comun.sh', 'firewall.sh', 'cuentas.sh', 'respaldos.sh', 'exportacion.sh', 'minimal.sh', 'concurrencia.sh', 'desastre.sh']) expect(leer(`pruebas/${f}`)).toMatch(/^#!\/usr\/bin\/env bash/);
  });
});
