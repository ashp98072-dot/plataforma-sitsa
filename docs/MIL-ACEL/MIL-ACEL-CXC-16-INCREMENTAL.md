# MIL-ACEL-CXC-16 — transferencia candidata E08

Base CxC: `9db4bb079bf606eebbf14329bba83d9cc812825b`. Contratos consultados en `4b38d513894d425a3050314853dcdb44f7dd0e10`, rama `origin/claude/milenium-consolidacion-lab`. A+B1 permanece **NO APROBADO**.

## Candidato separado

`MIL-ACEL-CXC-16-E08-REVERSO-CANDIDATO.patch` propone agregar a `reversarCompensacionCxpTx` un callback opcional ejecutado después de los bloqueos CxP, ámbito y B1 y de verificar que la operación no se haya revertido, pero antes de `reversarEventoTx`. El consumidor tendría que bloquear y validar sus documentos CxC allí, mantener la misma transacción y restaurar cartera y cuotas conjuntamente. El retorno repetido sucede antes del callback; el consumidor debe comprobar la integridad y la huella completa de sus aplicaciones sin volver a escribirlas. La propuesta conserva la compatibilidad de los llamadores actuales y no cambia el escritor activo.

Verificación realizada: `git apply --check` contra la base CxC indicada. No se aplicó el parche, ni se ejecutaron pruebas de MariaDB o navegador sobre él. No demuestra que el orden de todos los bloqueos auxiliares sea seguro ni que la reversión concurrente sea correcta. Debe revisarlo el propietario de CxP y acreditarse con pruebas conjuntas de idempotencia, concurrencia, revocación B1, rollback, cuotas y Mayor antes de consumirlo. No habilita reversión parcial.

## Estado de los requisitos

- E08: contrato CxP existente; consumidor CxC, huella completa, API, pantalla, conciliación y pruebas conjuntas pendientes. La propuesta de reversión está sin integrar y sin acreditar.
- E12: contrato actualizado localizado en el corte citado; incorporación selectiva y consumidor, pruebas y conciliación pendientes. El fallo del navegador consolidado comunicado no se considera resuelto.
- E11: permanece la evidencia previa de CXC-15; instalación consolidada pendiente.
- E13: permanece la evidencia previa de CXC-15; protección exhaustiva e instalación consolidada pendientes.
- E04 y E07: recorridos e integración pendientes según la solicitud y CXC-15.

Ningún requisito se reclasifica como integración funcional, homologación empresarial ni autorización productiva. No se ejecutaron migraciones ni operaciones sobre bases reales.

## Continuacion: contrato de reverso activo

Se aplico el candidato al escritor propietario de esta rama y se endurecio: sin callback se rechaza toda reversion, incluso el reintento, porque no existe un marcador fiable que permita distinguir vinculaciones CxC. Es una restriccion deliberada de laboratorio; requiere adaptar los consumidores y coordinar su transferencia al propietario. Con callback, una reversion nueva lo ejecuta antes del motor; un reintento ya completado no vuelve a ejecutarlo. Esto no verifica que un callback aportado realmente restaure cartera: esa garantia corresponde al consumidor y a la transaccion conjunta, que siguen pendientes. Tres pruebas locales con dobles cubren rechazo, error del callback, orden y reintento; no acreditan MariaDB ni concurrencia. Se incorporaron al workflow CxC.

## Lecturas compartidas E08 (candidato)

Se agrega persistencia de laboratorio de aplicaciones CxC con claves hacia la compensacion CxP y la factura, y lecturas de compensaciones vigentes separadas de los cobros. La consulta transaccional comprueba empresa, entidad y moneda; una instalacion parcial falla cerrada. Se conectan saldos de cobro, anticipos, notas, estado de cuenta, exposicion derivada de estado de cuenta, cartera, antiguedad y validaciones de pago y anulacion. Los informes exponen compensado aparte; no se cambia SQL_COBRADO. Un plan de cuotas nuevo rechaza historial de compensaciones, incluidas las revertidas.

Esta integracion calcula saldos actuales: la fecha de corte de antiguedad clasifica dias y no reconstruye saldos historicos. Aun no hay consumidor E08, ruta, pantalla ni datos de compensacion creados mediante el flujo real. Falta acreditar el caso financiero, transaccion conjunta, concurrencia y recorrido Playwright. Las pruebas de lectura en MariaDB usan un propietario CxP sintetico y no acreditan el escritor financiero ni el Mayor.

## Consumidor E08 interno candidato

Se agrega un consumidor interno sin API ni pantalla, condicionado a `MIL_CXC_COMPENSACIONES_LAB=si` y a la guarda completa del escritor CxP. Bloquea documentos CxC desde el callback del propietario, verifica contraparte, moneda, saldo, planes de cuotas y evento de factura; la clave del propietario incorpora una huella de todas las aplicaciones CxC. Un reintento no escribe de nuevo y exige evidencia compatible. La reversa verifica permisos CxC, exige identificadores devueltos por el callback, contrasta las aplicaciones persistidas con el total CxP y bloquea las facturas antes del motor; la vigencia del lado CxP determina el saldo del lado CxC en la misma transaccion. Esta modificacion del propietario requiere transferirse a la suite consolidada y adaptar sus llamadores antiguos.

La prueba financiera de saldos sobre Q1,000/Q400 en CI usa un registro CxP sintetico creado para el test; no demuestra la aplicacion ni reversa real del consumidor. Este candidato no se habilita publicamente y NO acredita concurrencia, rollback conjunto, B1, Mayor o Playwright del consumidor E08. La evidencia MariaDB del escritor propietario y todas las pruebas conjuntas siguen pendientes.

## Evidencia financiera posterior

El commit 920b98ffd95ee01e35fbfbe10338813b0db56b1f paso los ocho jobs del CI 50500850635. En MariaDB 11.8.9, la prueba invoco el consumidor CxC y el escritor CxP reales con politicas y datos sinteticos: Q1,000 de CxC, Q600 de CxP y compensacion Q400; comprobo Q600 y Q200, un asiento de compensacion y su contrapartida inversa, ausencia de ingreso bancario adicional, cuatro solicitudes identicas concurrentes, rechazo de exceso y autorizacion no independiente, rollback forzado tras el asiento y revocacion B1 al revertir. La suite de saldos probo tambien rechazo de exceso mediante cobro, anticipo y nota sobre una cabecera CxP sintetica. Esta evidencia no acredita integracion de navegador, aislamiento integral entre empresas, homologacion empresarial ni autorizacion productiva.

El CI 50501359323 del commit 7bcac1d1d0b1aa8604621bc4baa15f2c9cfbadc6 paso ocho jobs, incluidos rechazos de reverso desde empresa y entidad ajenas y consulta del historial por fecha de reversion. Se agrega API y pantalla de laboratorio condicionadas a `MIL_CXC_COMPENSACIONES_LAB=si`; el recorrido Playwright correspondiente debe pasar antes de acreditar la interfaz. La consolidacion propietaria, E12 y demas bloques siguen pendientes.

## E12: contrato propietario actualizado

Se incorporan sin cambios `src/lib/contabilidad/monedas/monedas.ts`, `src/lib/contabilidad/diferencia-cambiaria.ts` y `src/lib/tesoreria/contabilizacion.ts` del corte propietario 4b38d513894d425a3050314853dcdb44f7dd0e10. Antes se agregaron rechazos explicitos a cobros bancarios no GTQ de facturas y abiertos migrados: el contrato de valoracion por si solo no registra conjuntamente la diferencia ni acredita el valor historico en Mayor. No se habilita E12, anticipos USD ni revaluaciones. El motor conserva GTQ. La incorporacion no acredita consumidor ni politica de valor historico; debe verificarse contra el asiento realmente registrado, no inferirse solo por fecha.

## Instalacion consolidada aislada y limites E12

El job `consolidado-cxc-extensiones` del CI 50502724990 instalo el corte propietario 4b38d513894d425a3050314853dcdb44f7dd0e10 en MariaDB 11.8.9 desechable: 266 tablas, 542 FK, ninguna FK oficial ausente; las extensiones CxC de cheques, cuotas y compensaciones instalaron y repitieron con nueve FK verificadas y sin huerfanos en la base vacia. El instalador general informo 14 archivos de laboratorio no repetibles; la repeticion de estas tres extensiones paso. Esto acredita instalacion limpia aislada, no actualizacion de bases existentes ni la suite consolidada con consumidores E08.

E12 permanece bloqueado funcionalmente: `evaluarContabilizacionFactura` rechaza factura con moneda distinta de GTQ y `AbiertoNeutral` solo admite GTQ. No existe en este corte una fuente de factura USD cuyo valor historico este acreditado en Mayor. Habilitar el ingreso USD sin resolver esa procedencia generaria diferencias no sustentadas; se mantiene rechazo en cobros bancarios USD y abiertos migrados. Se requiere coordinacion con Facturacion/Contabilidad para un origen y valor historico verificables y para la politica de parciales y residuos. No se cambio FEL, el escritor de emision ni la restriccion GTQ del motor.

## Limite de autorizacion independiente E08

El contrato CxP comprueba que el ID de autorizador es distinto del actor y que conserva permiso y B1; el ID llega en la solicitud. No existe en este corte una aprobacion autenticada y persistida por esa segunda persona vinculada a la huella completa. Por tanto, las pruebas acreditan separacion de identidades y permisos, no consentimiento efectivo del autorizador. Mantener E08 en laboratorio y coordinar un flujo de aprobacion vinculada a contenido antes de considerarlo homologado o productivo.

El CI 50502955553 del commit 8669ad9470ee4ab39b1c7447c4ac0f843e864ee9 paso sus nueve jobs, incluidos el recorrido Playwright de alta y reverso E08, las pruebas financieras y la instalacion consolidada aislada. El CI anterior 50502306656 fallo por la precedencia de la guarda USD sobre la validacion del cheque; esa precedencia se corrigio y la regresion paso en 50502955553. La fuente actual separa compensaciones de notas en cartera unificada y muestra historial de aplicaciones y reversos en estado de cuenta y Excel.

Permanece una limitacion adicional: las lecturas de detalle y KPI de Facturacion en `facturas.ts` siguen calculando saldo sin compensaciones. Sus validaciones de pago y anulacion si las consideran; no se modificaron las demas lecturas propietarias porque la autorizacion recibida limita ese archivo a validaciones de saldo y anulaciones. Se requiere coordinacion para evitar que esas vistas presenten un importe distinto de la cartera CxC. La suite consolidada propietaria tambien conserva llamadas antiguas de reverso sin vinculacion CxC y debe adaptarse con aplicaciones reales, no callbacks vacios.
