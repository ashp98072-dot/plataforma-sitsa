#!/usr/bin/env bash
# REP-SEM-02 — pruebas de restricciones y concurrencia a nivel de BASE DE DATOS (borrador).
# SOLO para una MariaDB DESECHABLE. Se niega a correr si la base no se llama rep_test*. No toca ninguna base real.
# Uso:  REP_DB=rep_test REP_SOCKET=/tmp/mdb.sock bash REP-SEM-02-002-pruebas-db.sh
# Requisito: haber cargado antes REP-SEM-02-000 (stubs) y REP-SEM-02-001 (modelo) en esa base.
set -u
DB="${REP_DB:-rep_test}"; SOCK="${REP_SOCKET:-/tmp/mdb.sock}"
case "$DB" in rep_test*) ;; *) echo "RECHAZADO: la base debe llamarse rep_test*"; exit 2;; esac
M=(mariadb --no-defaults -uroot -S "$SOCK" "$DB" -N -B)
q() { "${M[@]}" -e "$1" 2>&1; }
ok=0; fail=0
esperar_error() { # nombre, errno esperado, sql
  local out; out=$(q "$3"); if grep -q "ERROR $2" <<<"$out"; then echo "OK   $1"; ok=$((ok+1)); else echo "FALLA $1 -> $out"; fail=$((fail+1)); fi; }
esperar_ok() { local out; out=$(q "$2"); if ! grep -q "ERROR" <<<"$out"; then echo "OK   $1"; ok=$((ok+1)); else echo "FALLA $1 -> $out"; fail=$((fail+1)); fi; }
igual() { if [ "$2" = "$3" ]; then echo "OK   $1"; ok=$((ok+1)); else echo "FALLA $1 (esperado '$3', obtenido '$2')"; fail=$((fail+1)); fi; }

# ---- Preparación (datos sintéticos; se borran al inicio de cada corrida) ----
q "SET FOREIGN_KEY_CHECKS=0; TRUNCATE rep_linea_facturas; TRUNCATE rep_linea_evidencias; TRUNCATE rep_linea_ajustes; TRUNCATE rep_reporte_lineas;
   TRUNCATE rep_operaciones; TRUNCATE rep_reportes; TRUNCATE rep_tarifas; TRUNCATE rep_plantilla_entidades; TRUNCATE rep_plantilla_requisitos;
   TRUNCATE rep_plantilla_categorias; TRUNCATE rep_plantillas; TRUNCATE rep_categorias_servicio; TRUNCATE fact_factura_viajes; TRUNCATE fact_facturas;
   TRUNCATE tms_planes_viaje; TRUNCATE tms_clientes; TRUNCATE cont_entidades; TRUNCATE usuarios; TRUNCATE empresas; SET FOREIGN_KEY_CHECKS=1;
   INSERT INTO empresas(id,nombre) VALUES (1,'A'),(2,'B'); INSERT INTO usuarios(id,nombre) VALUES (1,'u');
   INSERT INTO tms_clientes(id,empresa_id,nombre) VALUES (10,1,'cli A'),(20,2,'cli B');
   INSERT INTO cont_entidades(id,empresa_id,codigo,nombre) VALUES (5,1,'E1','ent A');
   INSERT INTO rep_plantillas(id,empresa_id,cliente_tms_id,codigo,nombre,columnas_json) VALUES (1,1,10,'P','plantilla','[\"fecha\"]'),(2,2,20,'P','plantilla','[\"fecha\"]');
   INSERT INTO rep_reportes(id,empresa_id,cliente_tms_id,plantilla_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por)
     VALUES (1,1,10,1,'2026-12-07','2026-12-11','clave-a-0000000001','h1',1),(2,1,10,1,'2026-12-07','2026-12-11','clave-a-0000000002','h2',1),(3,2,20,2,'2026-12-07','2026-12-11','clave-b-0000000001','h3',1);" >/dev/null
for i in $(seq 1 12); do q "INSERT INTO tms_planes_viaje(id,empresa_id,codigo,cliente_id,fecha_plan) VALUES ($i,1,'V$i',10,'2026-12-07')" >/dev/null; done
q "INSERT INTO tms_planes_viaje(id,empresa_id,codigo,cliente_id,fecha_plan) VALUES (100,2,'W100',20,'2026-12-07')" >/dev/null

L() { # reporte, plan, [vigente]
  echo "INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,plan_id,vigente,retirada_motivo,retirada_por,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por)
        VALUES (1,$1,$2,${3:-1},$([ "${3:-1}" = 0 ] && echo "'x',1" || echo "NULL,NULL"),'V$2','2026-12-07','Cerrado',NOW(),'TARIFA_FIJA',100,100,1)"; }

# ---- T1 unicidad de viaje vigente + historial ----
esperar_ok    "T1a línea vigente en reporte 1" "$(L 1 1)"
esperar_error "T1b el mismo viaje vigente en otro reporte es rechazado (1062)" 1062 "$(L 2 1)"
esperar_ok    "T1c retirar la línea conserva la fila (historial)" "UPDATE rep_reporte_lineas SET vigente=0,retirada_motivo='cambio',retirada_por=1 WHERE reporte_id=1 AND plan_id=1"
esperar_ok    "T1d tras retirar, el viaje puede entrar en otro reporte" "$(L 2 1)"
igual         "T1e historial intacto: 2 filas del viaje 1 (1 vigente)" "$(q "SELECT COUNT(*),SUM(vigente) FROM rep_reporte_lineas WHERE plan_id=1" | tr '\t' ',')" "2,1"
esperar_ok    "T1f varias líneas retiradas del mismo viaje coexisten" "$(L 2 3 0); $(L 1 3 0)"

# ---- T2 aislamiento por empresa en la base ----
esperar_error "T2a línea de empresa 1 con viaje de empresa 2 (FK compuesta, 1452)" 1452 "$(L 1 100)"
esperar_error "T2b reporte de empresa 1 con cliente de empresa 2 (1452)" 1452 "INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES (1,20,1,'2026-12-07','2026-12-11','clave-x-0000000001','h',1)"
esperar_error "T2c reporte con plantilla de otra empresa (1452)" 1452 "INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES (1,10,2,'2026-12-07','2026-12-11','clave-x-0000000002','h',1)"
esperar_error "T2d entidad emisora de otra empresa (1452)" 1452 "INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,entidad_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES (2,20,2,5,'2026-12-07','2026-12-11','clave-x-0000000003','h',1)"

# ---- T3 vigencias de tarifa ----
T="INSERT INTO rep_tarifas(empresa_id,cliente_tms_id,ruta_id,tamano_codigo,modo,monto,vigente_desde,vigente_hasta_excl)"
esperar_ok    "T3a tarifa 1 320 hasta 2026-09-28 (excl.)" "$T VALUES (1,10,7,'5T','FIJA',1320,'2026-01-01','2026-09-28')"
esperar_ok    "T3b tarifa contigua 1 425 desde 2026-09-28 sin fin" "$T VALUES (1,10,7,'5T','FIJA',1425,'2026-09-28','9999-12-31')"
esperar_error "T3c traslape rechazado (1062)" 1062 "$T VALUES (1,10,7,'5T','FIJA',1500,'2026-12-01','2027-01-01')"
esperar_ok    "T3d mismo periodo con otro tamaño o modo no es traslape" "$T VALUES (1,10,7,'10T','FIJA',1600,'2026-09-28','9999-12-31'),(1,10,0,'','POR_KM',9.3700,'2026-01-01','9999-12-31')"
esperar_error "T3e monto 0 rechazado (4025)" 4025 "$T VALUES (1,10,8,'5T','FIJA',0,'2026-01-01','2026-02-01')"
igual         "T3f resolución por fecha: 2026-09-27 → 1320.0000" "$(q "SELECT monto FROM rep_tarifas WHERE empresa_id=1 AND cliente_tms_id=10 AND ruta_id=7 AND tamano_codigo='5T' AND modo='FIJA' AND '2026-09-27' >= vigente_desde AND '2026-09-27' < vigente_hasta_excl")" "1320.0000"
igual         "T3g resolución por fecha: 2026-09-28 → 1425.0000" "$(q "SELECT monto FROM rep_tarifas WHERE empresa_id=1 AND cliente_tms_id=10 AND ruta_id=7 AND tamano_codigo='5T' AND modo='FIJA' AND '2026-09-28' >= vigente_desde AND '2026-09-28' < vigente_hasta_excl")" "1425.0000"

esperar_ok    "T3h cerrar la vigencia abierta (UPDATE) y abrir otra contigua" "UPDATE rep_tarifas SET vigente_hasta_excl='2026-12-15' WHERE empresa_id=1 AND cliente_tms_id=10 AND ruta_id=7 AND tamano_codigo='5T' AND monto=1425; $T VALUES (1,10,7,'5T','FIJA',1500,'2026-12-15','9999-12-31')"
esperar_error "T3i un UPDATE que reabre el traslape es rechazado (1062)" 1062 "UPDATE rep_tarifas SET vigente_hasta_excl='9999-12-31' WHERE empresa_id=1 AND cliente_tms_id=10 AND ruta_id=7 AND tamano_codigo='5T' AND monto=1425"

# ---- T4 CHECK de coherencia ----
esperar_error "T4a monto_final distinto del calculado sin marcar ajuste (4025)" 4025 "INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por) VALUES (1,1,4,'V4','2026-12-07','Cerrado',NOW(),'TARIFA_FIJA',100,90,1)"
esperar_error "T4b línea retirada sin motivo (4025)" 4025 "INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,plan_id,vigente,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por) VALUES (1,1,5,0,'V5','2026-12-07','Cerrado',NOW(),'TARIFA_FIJA',1,1,1)"
esperar_error "T4c monto manual autorizado sin marca de ajuste (4025)" 4025 "INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por) VALUES (1,1,6,'V6','2026-12-07','Cerrado',NOW(),'MANUAL_AUTORIZADO',0,50,1)"
esperar_error "T4d reporte APROBADO sin huella (4025)" 4025 "UPDATE rep_reportes SET estado='APROBADO' WHERE id=1"
esperar_error "T4e reporte ANULADO sin motivo (4025)" 4025 "UPDATE rep_reportes SET estado='ANULADO' WHERE id=1"
esperar_error "T4f periodo invertido (4025)" 4025 "INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES (1,10,1,'2026-12-11','2026-12-07','clave-y-0000000001','h',1)"

# ---- T5 idempotencia de creación ----
esperar_error "T5a misma clave de envío en la misma empresa (1062)" 1062 "INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES (1,10,1,'2026-12-07','2026-12-11','clave-a-0000000001','h9',1)"
esperar_ok    "T5b la misma clave en otra empresa es independiente" "INSERT INTO rep_reportes(empresa_id,cliente_tms_id,plantilla_id,periodo_desde,periodo_hasta,clave_envio,huella_creacion,creado_por) VALUES (2,20,2,'2026-12-07','2026-12-11','clave-a-0000000001','h9',1)"
esperar_error "T5c operación duplicada por (empresa,tipo,clave) (1062)" 1062 "INSERT INTO rep_operaciones(empresa_id,tipo,clave,huella,usuario_id) VALUES (1,'FACTURAR','op-0000000000000001','h',1),(1,'FACTURAR','op-0000000000000001','h',1)"

# ---- T6 procedencia reporte→factura ----
q "INSERT INTO fact_facturas(id,empresa_id) VALUES (1,1),(2,1)" >/dev/null
LID=$(q "SELECT id FROM rep_reporte_lineas WHERE plan_id=1 AND vigente=1")
esperar_ok    "T6a vínculo vigente línea→factura" "INSERT INTO rep_linea_facturas(empresa_id,linea_id,factura_id,monto_facturado,creado_por) VALUES (1,$LID,1,100,1)"
esperar_error "T6b segunda factura vigente para la misma línea (1062)" 1062 "INSERT INTO rep_linea_facturas(empresa_id,linea_id,factura_id,monto_facturado,creado_por) VALUES (1,$LID,2,100,1)"
esperar_ok    "T6c cerrar el vínculo (factura anulada) y vincular otra" "UPDATE rep_linea_facturas SET vigente=0,cerrado_motivo='factura anulada',cerrado_en=NOW() WHERE linea_id=$LID; INSERT INTO rep_linea_facturas(empresa_id,linea_id,factura_id,monto_facturado,creado_por) VALUES (1,$LID,2,100,1)"

# ---- T7 concurrencia: dos sesiones reclaman el mismo viaje (READ COMMITTED, como crearFactura) ----
ganadores=0; deadlocks=0
for r in $(seq 1 15); do
  p=$((200+r)); q "INSERT INTO tms_planes_viaje(id,empresa_id,codigo,cliente_id,fecha_plan) VALUES ($p,1,'C$p',10,'2026-12-07')" >/dev/null
  one() { q "SET TRANSACTION ISOLATION LEVEL READ COMMITTED; START TRANSACTION; SELECT id FROM tms_planes_viaje WHERE empresa_id=1 AND id=$p FOR UPDATE;
        SELECT plan_id FROM rep_reporte_lineas WHERE plan_vigente_id=$p FOR UPDATE; DO SLEEP(0.15);
        INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,modo_calculo,monto_calculado,monto_final,creado_por) VALUES (1,$1,$p,'C$p','2026-12-07','Cerrado',NOW(),'TARIFA_FIJA',1,1,1); COMMIT;" ; }
  one 1 >/tmp/rep_c1.out 2>&1 & one 2 >/tmp/rep_c2.out 2>&1 & wait
  n=$(q "SELECT COUNT(*) FROM rep_reporte_lineas WHERE plan_id=$p AND vigente=1"); [ "$n" = "1" ] && ganadores=$((ganadores+1))
  grep -qh "1213" /tmp/rep_c1.out /tmp/rep_c2.out && deadlocks=$((deadlocks+1))
done
igual "T7a 15 carreras por el mismo viaje: exactamente una línea vigente cada vez" "$ganadores" "15"
igual "T7b 15 carreras: cero deadlocks (el segundo espera el FOR UPDATE del plan y se rechaza limpio)" "$deadlocks" "0"

# ---- T8 vigencias concurrentes: dos inserciones traslapadas simultáneas ----
g=0
for r in $(seq 1 10); do
  rt=$((300+r))
  ins() { q "SET TRANSACTION ISOLATION LEVEL READ COMMITTED; START TRANSACTION; INSERT INTO rep_tarifas(empresa_id,cliente_tms_id,ruta_id,tamano_codigo,modo,monto,vigente_desde,vigente_hasta_excl) VALUES (1,10,$rt,'5T','FIJA',$1,'2026-12-01','9999-12-31'); DO SLEEP(0.15); COMMIT;"; }
  ins 100 >/tmp/rep_t1.out 2>&1 & ins 200 >/tmp/rep_t2.out 2>&1 & wait
  [ "$(q "SELECT COUNT(*) FROM rep_tarifas WHERE ruta_id=$rt")" = "1" ] && g=$((g+1))
done
igual "T8 10 inserciones traslapadas simultáneas: solo una tarifa queda vigente" "$g" "10"

# ---- T9 orden de bloqueo común con facturación: lotes que se traslapan, ids ascendentes, sin deadlock ----
dl=0
for r in $(seq 1 10); do
  base=$((400+r*10)); for k in 0 1 2 3; do q "INSERT INTO tms_planes_viaje(id,empresa_id,codigo,cliente_id,fecha_plan,estado) VALUES ($((base+k)),1,'L$((base+k))',10,'2026-12-07','Cerrado')" >/dev/null; done
  fact() { q "SET TRANSACTION ISOLATION LEVEL READ COMMITTED; START TRANSACTION;
     SELECT id FROM tms_planes_viaje WHERE empresa_id=1 AND id=$((base+0)) FOR UPDATE; SELECT id FROM tms_planes_viaje WHERE empresa_id=1 AND id=$((base+1)) FOR UPDATE; DO SLEEP(0.1);
     SELECT id FROM tms_planes_viaje WHERE empresa_id=1 AND id=$((base+2)) FOR UPDATE; INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (1,$((base+2)),1); COMMIT;"; }
  rep() { q "SET TRANSACTION ISOLATION LEVEL READ COMMITTED; START TRANSACTION;
     SELECT id FROM tms_planes_viaje WHERE empresa_id=1 AND id=$((base+1)) FOR UPDATE; SELECT id FROM tms_planes_viaje WHERE empresa_id=1 AND id=$((base+2)) FOR UPDATE; DO SLEEP(0.1);
     SELECT id FROM tms_planes_viaje WHERE empresa_id=1 AND id=$((base+3)) FOR UPDATE; COMMIT;"; }
  fact >/tmp/rep_f.out 2>&1 & rep >/tmp/rep_r.out 2>&1 & wait
  grep -qh "1213" /tmp/rep_f.out /tmp/rep_r.out && dl=$((dl+1))
done
igual "T9 10 pares facturación/reporte con lotes traslapados en orden ascendente: cero deadlocks" "$dl" "0"

echo; echo "Resultado: $ok OK, $fail FALLAS"; [ "$fail" = 0 ]
