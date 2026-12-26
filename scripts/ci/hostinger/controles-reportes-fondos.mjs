// MIL-ACEL-HOSTINGER-03 P0-B — Controles posteriores a los recorridos en el artefacto de homologación (solo LECTURA, con la cuenta administrativa del servidor de CI):
//  A) REP-SEM → Facturación → CxC → Tesorería → Mayor: residuo contable Q0 (todas las partidas registradas cuadran, Mayor global en cero) y SIN duplicados
//     (una factura vigente por línea de reporte, un cobro vivo por factura, un ingreso por cobro, un evento contable por clave).
//  B) Fondos y liquidaciones: los recorridos de navegador correspondientes (resultados.json de los grupos) deben EXISTIR y estar en OK; el saldo de ningún fondo es negativo,
//     ningún anticipo se liquida dos veces y la suma comprobada+devuelta de un anticipo liquidado cuadra con su monto.
//   node controles-reportes-fondos.mjs --db-host=127.0.0.1 --db-port=3418 [--resultados=<dir con resultados.json>…] [--solo-reportes|--solo-fondos]
import { readFileSync, existsSync } from 'node:fs';
import mysql from 'mysql2/promise';
const arg = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || 'si']; }));
const c = await mysql.createConnection({ host: arg['db-host'] || '127.0.0.1', port: Number(arg['db-port'] || 3418), user: 'root', password: process.env.REP_DB_PASSWORD ?? '', database: 'hom_sintetico' });
const n = async (sql) => Number(Object.values((await c.query(sql))[0][0])[0] ?? 0);
const filas = []; let fallas = 0;
const ok = (id, cond, detalle = '') => { filas.push({ id, ok: !!cond, detalle }); console.log(`${cond ? 'OK   ' : 'FALLA'} ${id} ${detalle}`); if (!cond) fallas++; };
try {
  if (!arg['solo-fondos']) {
    ok('Q0-a', await n("SELECT COUNT(*) FROM (SELECT a.id FROM cont_asientos a LEFT JOIN cont_asiento_detalle d ON d.asiento_id=a.id AND d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id WHERE a.estado='Registrado' GROUP BY a.id HAVING COUNT(d.id)<2 OR ROUND(SUM(d.debe)-SUM(d.haber),2)<>0) x") === 0, 'ninguna partida registrada descuadrada o incompleta');
    ok('Q0-b', Math.abs(await n("SELECT COALESCE(SUM(d.debe)-SUM(d.haber),0) FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id AND a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id WHERE a.estado='Registrado'")) < 0.005, 'Mayor general: debe − haber = 0 (residuo contable Q0)');
    ok('Q0-c', (await n("SELECT COUNT(*) FROM cont_asientos WHERE estado='Registrado'")) > 0, 'hubo partidas registradas por el recorrido (el control no es vacío)');
    ok('D1', await n("SELECT COUNT(*) FROM (SELECT linea_id FROM rep_linea_facturas WHERE vigente=1 GROUP BY linea_id HAVING COUNT(*)>1) x") === 0, 'una sola factura vigente por línea de reporte');
    ok('D2', await n("SELECT COUNT(*) FROM rep_linea_facturas l JOIN fact_facturas f ON f.id=l.factura_id WHERE l.vigente=1 AND f.estado_admin='Anulada'") === 0, 'no hay vínculos vigentes a facturas anuladas');
    ok('D3', await n("SELECT COUNT(*) FROM (SELECT clave_idempotencia FROM fact_cobros WHERE clave_idempotencia IS NOT NULL GROUP BY empresa_id, entidad_id, clave_idempotencia HAVING COUNT(*)>1) x") === 0, 'ningún cobro duplicado por clave de idempotencia');
    ok('D4', await n("SELECT COUNT(*) FROM (SELECT origen_tipo, origen_id FROM tes_ingresos_lab WHERE estado<>'REVERTIDO' GROUP BY empresa_id, entidad_id, origen_tipo, origen_id HAVING COUNT(*)>1) x") === 0, 'un ingreso de Tesorería vivo por cobro');
    ok('D5', await n("SELECT COUNT(*) FROM (SELECT clave_evento FROM cont_eventos WHERE clave_evento IS NOT NULL GROUP BY empresa_id, entidad_id, clave_evento HAVING COUNT(*)>1) x") === 0, 'un evento contable por clave (idempotencia del motor)');
    ok('D6', await n("SELECT COUNT(*) FROM (SELECT numero_factura FROM fact_facturas WHERE numero_factura IS NOT NULL AND numero_factura<>'' GROUP BY empresa_id, numero_factura HAVING COUNT(*)>1) x") === 0, 'ningún número de factura repetido');
  }
  if (!arg['solo-reportes']) {
    ok('F1', await n("SELECT COUNT(*) FROM cont_caja_fondo_lab") > 0, 'existen fondos de caja chica sintéticos (recorrido ejecutado)');
    ok('F2', await n("SELECT COUNT(*) FROM cont_caja_anticipo_lab WHERE estado='LIQUIDADO' AND ROUND(comprobado+devuelto-monto,2)<>0") === 0, 'todo anticipo liquidado cuadra: comprobado + devuelto = monto (una diferencia se RECHAZA, no se ajusta)');
    ok('F3', await n("SELECT COUNT(*) FROM cont_caja_anticipo_lab WHERE liquidado_en IS NOT NULL AND estado<>'LIQUIDADO'") === 0, 'ningún anticipo liquidado cambia de estado después');
    const dirs = [].concat(arg.resultados ?? []).flatMap(x => String(x).split(','));
    const nombres = dirs.flatMap(d => { const f = `${d}/resultados.json`; return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')).pruebas ?? []).map(String) : []; });
    if (dirs.length) {
      // Cada recorrido corre en su grupo de CI (GRUPO_DE en consolidado-navegador.mjs): caja chica J01/J04/J05 en consol11; la integración de fondos CIERRE-05 en contab.
      const porGrupo = { consol11: [/J01: el fondo queda abierto/, /J04: una liquidación que no cuadra se rechaza/, /J05: el faltante queda registrado/, /J01: el fondo queda cerrado/], contab: [/CIERRE-05 J02\/J03: la integración de fondos nace sin configurar/, /CIERRE-05 J02\/J03: una solicitud no autorizada no se entrega/] };
      const exigidas = arg.exigir ? porGrupo[arg.exigir] : [...porGrupo.consol11, ...porGrupo.contab];
      if (!exigidas) throw new Error(`--exigir desconocido: ${arg.exigir}`);
      for (const re of exigidas) { const hit = nombres.filter(p => re.test(p)); ok(`R:${re.source.slice(0, 48)}`, hit.length >= 1, `${hit.length} comprobación(es) de navegador superadas (una fallida habría abortado el recorrido)`); }
    }
  }
} finally { await c.end(); }
console.log(JSON.stringify({ controles: filas.length, fallas }));
process.exit(fallas ? 1 : 0);
