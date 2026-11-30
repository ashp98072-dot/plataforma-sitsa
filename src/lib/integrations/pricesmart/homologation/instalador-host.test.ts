import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as B from '../../../../../scripts/ci/pricesmart-homologation/bundle.mjs';

// Instalador del HOST del sandbox (infra/pricesmart-sandbox/host): invariantes estáticos. La ejecución real (x86-64 y ARM64) la hace .github/workflows/pricesmart-sandbox-host.yml.
const root = path.resolve(__dirname, '../../../../..'); const dir = path.join(root, 'infra/pricesmart-sandbox/host');
const leer = (f: string) => readFileSync(path.join(dir, f), 'utf8');
const instalar = leer('instalar.sh');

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
    expect(instalar.match(/GRANT [A-Z ]+ ON/g)).toEqual(['GRANT ALL PRIVILEGES ON']);   // solo la cuenta administrativa del aprovisionamiento, bloqueada fuera de él
    expect(instalar).toMatch(/ACCOUNT LOCK/); expect(instalar).toMatch(/con_admin_desbloqueada/);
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
  it('firewall: entrada solo SSH desde el origen indicado; 80/443 cerrados; tabla propia sin vaciar el resto', () => {
    const nft = leer('nftables-sandbox.nft.in');
    expect(nft).toMatch(/policy drop;/); expect(nft).toMatch(/tcp dport 22/); expect(nft).not.toMatch(/dport \{?[^}\n]*\b(80|443)\b/);
    expect(nft).not.toMatch(/flush ruleset/); expect(nft).toMatch(/^table inet pricesmart_sandbox \{/m);
  });
  it('respaldos: solo cifrados con age (sin destinatario no hay respaldo) y la restauración verifica SHA-256 y rechaza otra instalación', () => {
    expect(instalar).toMatch(/sin destinatario age .* no se generan respaldos sin cifrar/); expect(instalar).toMatch(/age -R "\$ETC\/respaldo.recipients"/);
    expect(instalar).toMatch(/sha256sum -c --quiet SHA256SUMS/); expect(instalar).toMatch(/cmp -s "\$stage\/isolation.json" "\$SBX\/isolation.json" \|\| fallar/);
  });
  it('preflight: se niega a instalar sobre hosting compartido, producción o una MariaDB con otras bases', () => {
    expect(instalar).toMatch(/\/etc\/hostinger/); expect(instalar).toMatch(/u\[0-9\]\*_\*/); expect(instalar).toMatch(/instancia dedicada/);
  });
});
