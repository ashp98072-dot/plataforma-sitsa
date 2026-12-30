// NOVALVION B10 / P0 — Carga HTTP de extremo a extremo (Next REAL, guarda de laboratorio REAL, sesiones JWT independientes, MariaDB 11.8.9 desechable). Cliente con reintento limitado ante 503 SERVIDOR_SATURADO.
// Escenarios de 10/25/50/100 usuarios virtuales (UV) como REFERENCIA TÉCNICA; NO es capacidad aprobada por el negocio. Sin FEL real; datos sintéticos.
// Cada UV tiene su PROPIA sesión (sessionId distinto). Se separan: intentos, reintentos idempotentes, operaciones únicas confirmadas y rechazos esperados.
// Servidor en modo desarrollo (`next dev`, el único que admite los endpoints de laboratorio): las cifras son una cota técnica CONSERVADORA, no el rendimiento de producción.
import assert from 'node:assert/strict'; import { spawn, execFileSync } from 'node:child_process'; import crypto from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import mysql from 'mysql2/promise'; import { SignJWT } from 'jose';
if (process.env.CONS_CARGA !== 'SI') throw Error('Solo con CONS_CARGA=SI contra la base desechable del perfil de CI');
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Solo dentro de GitHub Actions (perfil de CI)');
const insumos = JSON.parse(fs.readFileSync(process.env.CONS_INSUMOS_ARCHIVO, 'utf8')); assert.equal(insumos.db, 'mil_ci_sintetico');
const PORT = process.env.CARGA_PUERTO || '3172', BASE = `http://127.0.0.1:${PORT}`, DBPORT = String(process.env.CONS_DB_PORT || '3407');
const NIVELES = (process.env.CARGA_NIVELES || '10,25,50,100').split(',').map(Number), SALIDA = process.env.CARGA_SALIDA || 'artifacts/carga-http.json';
const root = await mysql.createConnection({ host: '127.0.0.1', port: Number(DBPORT), user: 'root', password: '', database: insumos.db, multipleStatements: true });
const qd = async (s, p = []) => (await root.query(s, p))[0];
const secret = crypto.randomBytes(32).toString('hex'), E = insumos.entidadId, F = insumos.facturaPendienteId;
const R = { ok: false, advertencia: 'Referencia técnica en next dev sobre un runner de CI; NO es capacidad aprobada por el negocio.', nodo: { cpus: os.cpus().length, memoriaMB: Math.round(os.totalmem() / 1048576), node: process.version }, niveles: [], invariantes: [] };
const inv = (n, c, x) => { R.invariantes.push({ n, ok: !!c, ...(c ? {} : { detalle: x }) }); assert.ok(c, `${n} · ${JSON.stringify(x ?? '').slice(0, 800)}`); };
const pct = (a, p) => a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.ceil(p / 100 * a.length) - 1)] : null;
const saldo = async codigo => Number((await qd("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.empresa_id=1 AND d.entidad_id=? AND c.codigo=?", [E, codigo]))[0].s);
let next, nextLog = '';
try {
  const [[v]] = await root.query('SELECT VERSION() v'); R.version = v.v; assert.match(v.v, /^11\.8\.9-MariaDB/);
  for (const m of ['cxc_cuentas', 'cxc_cobros', 'facturacion', 'contabilidad']) await qd("INSERT INTO usuario_modulo (usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar) SELECT 91, NULL, ?, 1, 1, 1, 0 WHERE NOT EXISTS (SELECT 1 FROM usuario_modulo WHERE usuario_id=91 AND modulo=?)", [m, m]);
  await qd("UPDATE empresas SET modulos_json='[\"contabilidad\",\"facturacion\",\"compras\",\"reportes\",\"tms\"]' WHERE id IN (1,2)");
  const env = { ...process.env, DB_HOST: '127.0.0.1', DB_PORT: DBPORT, DB_USER: 'mil_ci_app', DB_PASSWORD: '', DB_NAME: insumos.db, AUTH_SECRET: secret, NEXT_TELEMETRY_DISABLED: '1', CONS_NAV_RETENCION: 'SI', NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=7168`.trim(), MIL_LAB_PERFIL: 'ci-desechable', FEL_ANULACION_SIMULADA: 'LABORATORIO', MIL06_ESTADOS_LAB: 'si', MIL07_CXP_ANTICIPOS_LAB: 'si', MIL_CXC_COMPENSACIONES_LAB: 'si', MIL_CXC_CONTROL_CREDITO_LAB: 'si', MIL_CXC_CUOTAS_LAB: 'si', MIL_CXC_CHEQUES_LAB: 'si', MIL_CXC_NOTAS_CONTABLES_LAB: 'si', MIL04_LAB: 'aislado-3407', MIL04_DB: insumos.db, NOTAS_FISCALES_PUERTO: 'SIMULADO_LABORATORIO' };
  const compilado = (process.env.CARGA_MODO ?? 'dev') === 'compilado'; R.modoServidor = compilado ? 'compilado (next start)' : 'desarrollo (next dev)';
  if (compilado) assert(false, 'CARGA_MODO=compilado NO es compatible con la guarda de laboratorio (modoLaboratorioSintetico exige NODE_ENV!==production o el perfil de homologación verificado); no se debilita la guarda. Ver docs/novalvion/B10-CARGA-HTTP-RESULTADOS.md');
  next = spawn(process.execPath, [path.join(process.cwd(), 'node_modules/next/dist/bin/next'), compilado ? 'start' : 'dev', '--hostname', '127.0.0.1', '--port', PORT, ...(compilado ? [] : ['--webpack'])], { cwd: process.cwd(), env: compilado ? { ...env, NODE_ENV: 'test' } : env, stdio: ['ignore', 'pipe', 'pipe'] });
  next.stdout.on('data', d => { nextLog += d; }); next.stderr.on('data', d => { nextLog += d; });
  let ready = false; for (let i = 0; i < 180; i++) { if (next.exitCode !== null) throw Error('Next finalizó'); try { await fetch(`${BASE}/login`); ready = true; break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
  assert(ready, 'Next no arrancó');
  const now = Math.floor(Date.now() / 1000);
  const token = (id, username, empresaId, slug) => new SignJWT({ id, username, sessionId: crypto.randomUUID(), rol: 'Contabilidad', accesoTodas: false, empresaId, empresaSlug: slug, empresaNombre: 'Empresa sintética', authAt: now, lastActivityAt: now }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(now).setExpirationTime(now + 3000).sign(new TextEncoder().encode(secret));
  const COBROS = `/api/empresas/qa/contabilidad/cxc/cobros-aplicados?entidad=${E}`;
  // Una petición: mide la latencia, NO reintenta (los reintentos del cliente son una operación explícita y contada aparte).
  const pet = async (tk, metodo, ruta, cuerpo) => { const t0 = performance.now(); try { const r = await fetch(`${BASE}${ruta}`, { method: metodo, headers: { 'content-type': 'application/json', cookie: `sitsa_session=${tk}` }, body: cuerpo ? JSON.stringify(cuerpo) : undefined, signal: AbortSignal.timeout(120000) }); let j = null; try { j = await r.json(); } catch { /* sin cuerpo */ } return { status: r.status, json: j, ra: r.headers.get('retry-after'), ms: performance.now() - t0 }; } catch (e) { return { status: 0, json: { error: String(e) }, ms: performance.now() - t0 }; } };
  // Calentamiento secuencial (compilación bajo demanda de next dev): no se mide.
  const tw = await token(91, 'u91', 1, 'qa'); for (let i = 0; i < 3; i++) { await pet(tw, 'GET', COBROS); await pet(await token(98, 'u98', 2, 'qb'), 'GET', COBROS.replace('/qa/', '/qb/').replace(`entidad=${E}`, 'entidad=20')); }
  const w0 = await pet(tw, 'POST', COBROS, { clienteId: insumos.clienteId, fechaCobro: '2026-12-16', referencia: 'CALENT', claveIdempotencia: 'b09-calentamiento-0001', cuentaBancariaId: insumos.cuentaBancariaId, aplicaciones: [{ facturaId: F, monto: '0.50' }] });
  inv('calentamiento: el primer cobro HTTP real responde 201', w0.status === 201, w0);
  const total0 = Number(String(insumos.facturaPendienteTotal));
  const sample = []; const muestrear = () => { try { const filas = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,pcpu='], { encoding: 'utf8' }).trim().split('\n').map(l => l.trim().split(/\s+/).map(Number)); const hijos = new Set([next.pid]); let c = true; while (c) { c = false; for (const [p, pp] of filas) if (hijos.has(pp) && !hijos.has(p)) { hijos.add(p); c = true; } } const mias = filas.filter(f => hijos.has(f[0])); sample.push({ rssMB: mias.reduce((a, f) => a + f[2], 0) / 1024, cpu: mias.reduce((a, f) => a + f[3], 0), carga1m: os.loadavg()[0] }); } catch { /* ps no disponible */ } };
  for (const N of NIVELES) {
    const pre = { cobros: Number((await qd("SELECT COUNT(*) n FROM fact_cobros WHERE empresa_id=1 AND clave_idempotencia LIKE 'b09-%'"))[0].n), s1201: await saldo('1201') };
    const toks = await Promise.all(Array.from({ length: N }, (_, j) => token(91, 'u91', 1, 'qa')));            // N sesiones INDEPENDIENTES
    const tokB = await Promise.all(Array.from({ length: Math.max(1, Math.ceil(N / 5)) }, () => token(98, 'u98', 2, 'qb')));
    const tokSin = await token(93, 'u93', 1, 'qa');
    const cat = { cobro_nuevo: [], cobro_reintento: [], sobreaplicacion: [], otra_empresa: [], sin_autorizacion: [], lectura: [] };
    const cnt = { operaciones: 0, intentosHttp: 0, reintentosPorSaturacion: 0, rechazos503: 0, operacionesRechazadas503Final: 0, http500: 0, confirmadas: 0, repetidasIdempotentes: 0, rechazosEsperados: 0, inesperados: [] };
    const latIntento = [], conf = new Set(), claves503sin = [], sinRetryAfter = [];
    const logAntes = nextLog.length;
    const cuerpo = (clave, monto) => ({ clienteId: insumos.clienteId, fechaCobro: '2026-12-16', referencia: 'B10-' + clave.slice(-14), claveIdempotencia: clave, cuentaBancariaId: insumos.cuentaBancariaId, aplicaciones: [{ facturaId: F, monto }] });
    const dormir = ms => new Promise(r => setTimeout(r, ms));
    // Cliente bien portado: ante un 503 SERVIDOR_SATURADO reintenta (máx. 3) con espera progresiva y la MISMA clave; toda operación aquí es segura de repetir (lectura o clave de idempotencia).
    const op = async (cat1, tk, metodo, ruta, cuerpoReq, esperado) => {
      cnt.operaciones++; const t0 = performance.now(); let r, n = 0;
      for (;;) {
        n++; cnt.intentosHttp++; r = await pet(tk, metodo, ruta, cuerpoReq); latIntento.push(r.ms);
        const sat503 = r.status === 503 && r.json?.codigo === 'SERVIDOR_SATURADO';
        if (r.status === 503) { cnt.rechazos503++; if (!/^\d+$/.test(r.ra ?? '') || !sat503) sinRetryAfter.push({ status: r.status, ra: r.ra, cuerpo: JSON.stringify(r.json).slice(0, 120) }); }
        if (!sat503 || n > 3) break;
        cnt.reintentosPorSaturacion++; await dormir(Math.min(15000, Math.max(400 * 2 ** (n - 1), Number(r.ra) * 1000) + Math.floor(Math.random() * 400)));
      }
      cat[cat1].push(performance.now() - t0);
      if (r.status === 500) cnt.http500++;
      if (r.status === 503) { cnt.operacionesRechazadas503Final++; return r; }                      // se informa APARTE: no es confirmación ni rechazo de negocio
      if (!esperado(r)) cnt.inesperados.push({ c: cat1, status: r.status, cuerpo: JSON.stringify(r.json).slice(0, 200) });
      return r;
    };
    const timer = setInterval(muestrear, 500); muestrear();
    const t0 = performance.now();
    await Promise.all(toks.map(async (tk, j) => {
      const k1 = `b10-carga-n${N}-uv${j}-a`, k2 = `b10-carga-n${N}-uv${j}-b`;
      for (const k of [k1, k2]) { const r = await op('cobro_nuevo', tk, 'POST', COBROS, cuerpo(k, '0.50'), r => r.status === 201 || r.status === 409 || r.status === 422); if (r.status === 201) conf.add(k); }
      const rep = await op('cobro_reintento', tk, 'POST', COBROS, cuerpo(k1, '0.50'), r => (r.status === 200 && r.json?.repetido === true) || r.status === 201 || r.status === 409 || r.status === 422);   // reintento deliberado con la MISMA clave
      if (rep.status === 201) conf.add(k1); if (rep.status === 200 && rep.json?.repetido === true) cnt.repetidasIdempotentes++;
      const so = await op('sobreaplicacion', tk, 'POST', COBROS, cuerpo(`b10-carga-n${N}-uv${j}-sobre`, '9999.00'), r => r.status >= 400 && r.status < 500); if (so.status >= 400 && so.status < 500) cnt.rechazosEsperados++;
      await op('lectura', tk, 'GET', COBROS, undefined, r => r.status === 200);
      if (j % 5 === 0) {
        const aj = await op('otra_empresa', tokB[Math.min(tokB.length - 1, Math.floor(j / 5))], 'POST', COBROS, cuerpo(`b10-carga-n${N}-uv${j}-ajeno`, '0.50'), r => r.status >= 400 && r.status < 500); if (aj.status >= 400 && aj.status < 500) cnt.rechazosEsperados++;
        const si = await op('sin_autorizacion', tokSin, 'POST', COBROS, cuerpo(`b10-carga-n${N}-uv${j}-sinaut`, '0.50'), r => r.status >= 400 && r.status < 500); if (si.status >= 400 && si.status < 500) cnt.rechazosEsperados++;
      }
    }));
    cnt.confirmadas = conf.size;
    const seg = (performance.now() - t0) / 1000; clearInterval(timer);
    const lineasPool = (nextLog.slice(logAntes).match(/POOL_ENQUEUELIMIT|Queue limit reached/g) || []).length;
    inv(`N=${N}: ningún 500 (ninguna saturación se expone como error interno)`, cnt.http500 === 0, { http500: cnt.http500, lineasPool });
    inv(`N=${N}: todo 503 es SERVIDOR_SATURADO con Retry-After entero`, sinRetryAfter.length === 0, sinRetryAfter.slice(0, 3));
    // ── Invariantes de ESTE nivel, contra la base ──
    const filas = await qd("SELECT clave_idempotencia c, COUNT(*) n FROM fact_cobros WHERE empresa_id=1 AND clave_idempotencia LIKE ? GROUP BY clave_idempotencia", [`b10-carga-n${N}-%`]);
    inv(`N=${N}: ninguna clave de idempotencia con más de un cobro`, filas.every(f => Number(f.n) === 1), filas.filter(f => Number(f.n) > 1));
    const enBase = new Set(filas.map(f => f.c).filter(c => !/-(sobre|ajeno|sinaut)$/.test(c))); inv(`N=${N}: las claves con 201 por HTTP son EXACTAMENTE las filas de la base (ni escritura sin confirmar ni confirmación sin escritura; una operación que terminó en 503 no escribió)`, enBase.size === conf.size && [...conf].every(k => enBase.has(k)), { base: enBase.size, confirmadas: conf.size });
    inv(`N=${N}: sobreaplicaciones, otra empresa y usuario sin autorización NO escribieron nada`, !filas.some(f => /-(sobre|ajeno|sinaut)$/.test(f.c)) && Number((await qd("SELECT COUNT(*) n FROM fact_cobros WHERE empresa_id=2"))[0].n) === 0);
    const aplicado = Number((await qd("SELECT COALESCE(SUM(a.monto),0) s FROM fact_cobro_aplicaciones a JOIN fact_cobros c ON c.id=a.cobro_id WHERE a.factura_id=? AND c.estado<>'ANULADO'", [F]))[0].s).toFixed(2);
    inv(`N=${N}: lo aplicado a la factura no excede su total (${aplicado} ≤ ${total0.toFixed(2)})`, Number(aplicado) <= total0 + 1e-9, { aplicado });
    const [[bal]] = await root.query("SELECT ROUND(SUM(debe),2) d, ROUND(SUM(haber),2) h FROM cont_asiento_detalle WHERE empresa_id=1");
    inv(`N=${N}: Σdebe = Σhaber en el Mayor de la empresa`, Number(bal.d) === Number(bal.h), bal);
    const s1201 = await saldo('1201'); inv(`N=${N}: el Mayor de Clientes (1201) baja exactamente lo confirmado (0.50 por cobro único)`, Math.round((pre.s1201 - s1201) * 100) === cnt.confirmadas * 50, { antes: pre.s1201, despues: s1201, confirmadas: cnt.confirmadas });
    const todas = Object.values(cat).flat();
    R.niveles.push({ usuariosVirtuales: N, sesionesIndependientes: N, segundos: +seg.toFixed(2), operacionesPorSegundo: +(cnt.operaciones / seg).toFixed(2), intentosHttpPorSegundo: +(cnt.intentosHttp / seg).toFixed(2), latenciaIntentoMs: { n: latIntento.length, p50: pct(latIntento, 50)?.toFixed(0), p95: pct(latIntento, 95)?.toFixed(0), p99: pct(latIntento, 99)?.toFixed(0) }, lineasRegistroPool: lineasPool, ...cnt, inesperadosN: cnt.inesperados.length, inesperados: cnt.inesperados.slice(0, 5), latenciaMs: Object.fromEntries([['todas', todas], ...Object.entries(cat)].map(([k, a]) => [k, { n: a.length, p50: pct(a, 50)?.toFixed(0), p95: pct(a, 95)?.toFixed(0), p99: pct(a, 99)?.toFixed(0), max: a.length ? Math.max(...a).toFixed(0) : null }])),
      recursos: { rssMaxMB: Math.round(Math.max(0, ...sample.map(s => s.rssMB))), cpuMaxPct: Math.round(Math.max(0, ...sample.map(s => s.cpu))), carga1mMax: +Math.max(0, ...sample.map(s => s.carga1m)).toFixed(2), muestras: sample.length } });
    sample.length = 0;
    assert.equal(cnt.inesperados.length, 0, `N=${N}: respuestas inesperadas (5xx, red o estado no previsto): ${JSON.stringify(cnt.inesperados.slice(0, 5))}`);
  }
  R.ok = true;
} catch (e) { R.error = String(e?.stack ?? e).slice(0, 3000); R.nextLog = nextLog.slice(-6000); console.log('--- REGISTRO DEL SERVIDOR (últimas líneas con error) ---'); console.log(nextLog.split('\n').filter(l => /error|Error|ECONN|deadlock|timeout|lock|ER_|pool/i.test(l)).slice(-40).join('\n').slice(-6000)); throw e; }
finally { fs.mkdirSync(path.dirname(SALIDA), { recursive: true }); fs.writeFileSync(SALIDA, JSON.stringify(R, null, 2)); console.log('CARGA_NIVELES_JSON ' + JSON.stringify({ nodo: R.nodo, version: R.version, niveles: R.niveles, hallazgos: R.hallazgos ?? [], invariantes: R.invariantes.length })); console.log(JSON.stringify(R.niveles.map(n => ({ uv: n.usuariosVirtuales, ops_s: n.operacionesPorSegundo, p50: n.latenciaMs.todas.p50, p95: n.latenciaMs.todas.p95, p99: n.latenciaMs.todas.p99, confirmadas: n.confirmadas, inesperados: n.inesperadosN })))); if (next) next.kill('SIGTERM'); await root.end().catch(() => {}); }
