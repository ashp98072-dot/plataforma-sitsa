// PRICESMART — monitoreo del sandbox (lo ejecuta pricesmart-sandbox-monitoreo.timer cada 5 min como root, solo lectura).
// Reutiliza las consultas y alertas que genera `provision.mjs plan` (monitoring.json) con la cuenta MONITOR (solo contadores, sin acceso a órdenes ni cargas) y añade la salud del host.
// Salida: una línea JSON en el journal. Código 1 si hay alguna alerta (la unidad queda en `systemctl --failed`).
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const ETC = '/etc/pricesmart-sandbox';
const require = createRequire('/opt/pricesmart-sandbox/app/');
const mysql = require('mysql2/promise');
const conf = Object.fromEntries(readFileSync(`${ETC}/instalador.conf`, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const plan = JSON.parse(readFileSync(`${ETC}/plan/monitoring.json`, 'utf8'));
const alertas = []; const valores = {};

const activo = (u) => { try { execFileSync('/usr/bin/systemctl', ['is-active', '--quiet', u]); return true; } catch { return false; } };
for (const u of ['mariadb', 'pricesmart-sandbox', 'pricesmart-sandbox-ops', 'nginx']) if (!activo(u)) alertas.push(`servicio_inactivo:${u}`);   // CIERRE-02B: también el proceso de Operaciones
const df = execFileSync('/usr/bin/df', ['-P', '/']).toString().trim().split('\n')[1].split(/\s+/); const usoDisco = Number(df[4].replace('%', ''));
valores.disco_uso_pct = usoDisco; if (usoDisco >= 85) alertas.push('disco_lleno');
const mem = Object.fromEntries(readFileSync('/proc/meminfo', 'utf8').split('\n').filter(Boolean).map((l) => { const [k, v] = l.split(':'); return [k, Number.parseInt(v, 10)]; }));
valores.mem_disponible_mb = Math.round(mem.MemAvailable / 1024); if (mem.MemAvailable < 300 * 1024) alertas.push('memoria_baja');
// ¿Hay una operación en curso (instalación, respaldo, restauración)? Si el cerrojo está tomado, una cuenta desbloqueada o una marca son LEGÍTIMAS: no se alerta.
let enCurso = false;
try { execFileSync('/usr/bin/flock', ['-n', '/run/lock/pricesmart-sandbox.lock', '/usr/bin/true']); } catch (e) { enCurso = e.status === 1; }
valores.operacion_en_curso = enCurso;
const sql = (q) => execFileSync('/usr/bin/mariadb', ['--protocol=socket', '--user=root', '-N', '-e', q]).toString();
if (!enCurso) {
  // Cuentas administrativas de MariaDB (instalador y restaurador): deben estar BLOQUEADAS y SIN sesiones abiertas fuera de su uso; las marcas indican una ejecución interrumpida.
  try { readFileSync('/var/lib/pricesmart-sandbox-instalador/cuentas-desbloqueadas'); alertas.push('marca_cuentas_desbloqueadas'); } catch { /* sin marca: correcto */ }
  for (const c of ['pricesmart_instalador', 'pricesmart_restaurador']) {
    try { if (!sql(`SHOW CREATE USER '${c}'@'127.0.0.1'`).includes('ACCOUNT LOCK')) alertas.push(`cuenta_desbloqueada:${c}`); }
    catch { /* la cuenta aún no existe */ }
  }
  try { if (sql("SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER IN ('pricesmart_instalador','pricesmart_restaurador')").trim() !== '0') alertas.push('sesiones_administrativas_abiertas'); } catch { /* sin acceso */ }
  try { readFileSync('/var/lib/pricesmart-sandbox-instalador/restauracion-en-curso'); alertas.push('restauracion_incompleta'); } catch { /* sin restauración pendiente */ }
  // CIERRE-02C: el indicador público debe ser coherente con la marca privada y con el estado de las cuentas de ejecución (mismas reglas que `instalar.sh indicador-coherente`).
  try { execFileSync('/usr/bin/bash', ['/opt/pricesmart-sandbox/host/instalar.sh', 'indicador-coherente'], { stdio: 'ignore' }); } catch { alertas.push('indicador_restauracion_incoherente'); }
}
try {
  const conn = await mysql.createConnection({ host: '127.0.0.1', port: 3306, user: plan.account, password: readFileSync(`${ETC}/monitor.secret`, 'utf8').trim(), database: `sandbox_api02_homolog_${conf.N}`, connectTimeout: 5000 });
  try {
    const desde = Date.now() - 3_600_000;
    for (const [id, sql] of Object.entries(plan.queries)) { const [rows] = await conn.query(sql, sql.includes('?') ? [desde] : []); valores[id] = rows[0]; }
  } finally { await conn.end(); }
  for (const a of plan.alerts) { const v = Number(valores[a.query]?.[a.field] ?? 0); if (v > a.above) alertas.push(a.id); }
} catch (e) { alertas.push(`monitor_sin_acceso:${e.code ?? 'ERROR'}`); }
console.log(JSON.stringify({ ts: new Date().toISOString(), sandbox: `homolog-${conf.N}`, alertas, valores }));
process.exitCode = alertas.length ? 1 : 0;
