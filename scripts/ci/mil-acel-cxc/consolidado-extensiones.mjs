// Instalacion aislada: corte consolidado propietario + extensiones CxC, solo GitHub Actions desechable.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';
if (process.env.CI !== 'true' || process.env.GITHUB_ACTIONS !== 'true' || process.platform !== 'linux' || process.env.CXC_CONSOLIDADO_E11_CI !== 'si') throw Error('Solo CI desechable');
const raiz=process.cwd(), propietario=resolve(raiz,'consolidado-propietario');
const nombre=`cons_${randomBytes(8).toString('hex')}`;
if(!/^cons_[a-f0-9]{16}$/.test(nombre))throw Error('Nombre inesperado');
const conf={host:'127.0.0.1',port:3407},admin=await mysql.createConnection({...conf,user:'root',password:'',multipleStatements:true});
let creada=false;
try {
 const [identidad]=await admin.query('SELECT @@datadir d,@@port p,VERSION() v');
 if(identidad[0].d!=='/var/lib/mysql/'||Number(identidad[0].p)!==3306||!String(identidad[0].v).startsWith('11.8.9-MariaDB'))throw Error('Servidor no desechable');
 process.chdir(propietario);
 const {instalarConsolidado}=await import(pathToFileURL(resolve(propietario,'scripts/ci/integracion/instalador-consolidado.mjs')).href);
 // El instalador crea esta base exacta y la conserva para verificar las extensiones.
 const informe=await instalarConsolidado({conf,db:nombre,conservar:true,exigir1189:true});creada=true;
 if(informe.resumen.falla||informe.resumen.ausentes||informe.resumen.fkAusentes||!informe.resumen.repeticionEstable)throw Error(`Instalador consolidado incompleto: ${JSON.stringify(informe.resumen)}`);
 await admin.query(`USE \`${nombre}\``);await admin.query('SET SESSION foreign_key_checks=1');
 const extensiones=['sql/mil-cxc-cheque-cobro-lab.sql','sql/mil-cxc-cuotas-lab.sql','sql/mil-cxc-compensacion-lab.sql'];
 for(const archivo of extensiones){const ddl=readFileSync(resolve(raiz,archivo),'utf8').replace(/^\uFEFF/,'');await admin.query(ddl);await admin.query(ddl);}
 const [fks]=await admin.query("SELECT CONSTRAINT_NAME n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=? AND TABLE_NAME IN ('cxc_cheque_cobro_lab','cxc_plan_cuotas_lab','cxc_cuota_lab','cxc_cuota_aplicacion_lab','cxc_compensacion_lab','cxc_compensacion_aplicacion_lab')",[nombre]);
 const presentes=new Set(fks.map(x=>String(x.n).toLowerCase()));
 for(const fk of ['fk_cxc_cheque_cobro','fk_cxc_cheque_recibido','fk_plan_factura_lab','fk_cuota_plan_lab','fk_cuota_aplicacion_lab','fk_cuota_cobro_lab','fk_cxc_comp_cxp','fk_cxc_comp_aplicacion','fk_cxc_comp_factura'])if(!presentes.has(fk))throw Error(`Falta FK ${fk}`);
 const [huerfanos]=await admin.query(`SELECT (SELECT COUNT(*) FROM cxc_cheque_cobro_lab x LEFT JOIN tes_cheques_recibidos_lab t ON t.empresa_id=x.empresa_id AND t.entidad_id=x.entidad_id AND t.id=x.cheque_id WHERE t.id IS NULL) cheques,
 (SELECT COUNT(*) FROM cxc_cuota_lab q LEFT JOIN cxc_plan_cuotas_lab p ON p.empresa_id=q.empresa_id AND p.entidad_id=q.entidad_id AND p.id=q.plan_id WHERE p.id IS NULL) cuotas,
 (SELECT COUNT(*) FROM cxc_compensacion_aplicacion_lab a LEFT JOIN cxp_compensacion_lab p ON p.empresa_id=a.empresa_id AND p.entidad_id=a.entidad_id AND p.id=a.compensacion_id WHERE p.id IS NULL) compensaciones`);
 if(Object.values(huerfanos[0]).some(n=>Number(n)!==0))throw Error('Referencias huerfanas');
 console.log(JSON.stringify({base:nombre,version:identidad[0].v,instalador:informe.resumen,extensiones,repeticion:'OK',claves:presentes.size,huerfanos:huerfanos[0]}));
} finally {
 process.chdir(raiz);
 if(creada)await admin.query(`DROP DATABASE \`${nombre}\``);
 await admin.end();
}
