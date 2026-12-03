import { readFileSync } from 'node:fs';
const s = readFileSync('artifacts/mil-cont04/resultados.tap', 'utf8');
for (const name of ['decimales y opcionales equivalentes', 'lista permitida rechaza', 'límites decimales', 'rechazo de bien y servicio', 'fechas válidas', 'hash requiere', 'concurrencia real e idempotencia', 'respuesta perdida y cambio posterior', 'clave foránea impide', 'empresa ajena y versión posterior', 'fallo de auditoría', 'el motor rechaza', 'las reservas idempotentes', 'preflight y postcheck consultan', 'instalación parcial se identifica', 'estructura existente incompatible']) {
  const found = s.split('\n').filter(x => /^ok \d+ - /.test(x) && x.includes(name));
  if (found.length !== 1) throw Error(`Prueba obligatoria ausente o duplicada: ${name}`);
}
if (/^not ok |^ok \d+ - .*# (?:SKIP|TODO)\b/im.test(s) || !/^# fail 0$/m.test(s) || !/^# skipped 0$/m.test(s) || !/^# todo 0$/m.test(s)) throw Error('Fallos u omisiones detectados');
