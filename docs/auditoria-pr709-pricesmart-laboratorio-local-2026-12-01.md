# Cierre de laboratorio local — PR #709
Fecha: 2026-12-01. SHA probado: bbf187dbb1d32cb403557dd4487a78594a735653. Base observada: 40dad7ec675d984bff4432f2e23f7ac57890c897. Complementa auditoria-pr709-pricesmart-cierre-tecnico.md; no modifica el instalador.

## Dictamen
APTO técnico para laboratorio local aislado x86-64. Pruebas principales concluidas. Merge condicionado a verificar TypeScript global con instalación limpia y revisar impacto del despliegue habitual de main. No autoriza despliegue Oracle ni activación PriceSmart.

## Evidencia
Resultados de terminal aportados por el operador, revisados independientemente en conversación; no acceso directo del auditor a las VMs.
- Dos VMs Ubuntu 24.04.5 x86-64 independientes, MariaDB 11.8.9, instalación y build Next/TypeScript exitosos. Postcheck 27/27 después de reinicios reales.
- Respaldo automático cifrado AGE, verificación SHA-256 y HMAC, exportación rsync SSH restringida a lectura; shell arbitraria y escritura rechazados. Restauración del respaldo original en segunda VM con identidad de procedencia y secretos nuevos.
- Respaldo sintético 20261201T154415Z con un archivo y registro SQL. Alteración deliberada de ambos, restauración exitosa. Registro NOVALVION-PR709-RECUPERACION-20261201 recuperado; SHA-256 del archivo original y restaurado: 0dac5074d47f5989715900d60223a57343c5a3b940ebfd51f4849df8706b62c7. Propietario pricesmart-sandbox y modo 0600 correctos.
- Interrupción SIGKILL del instalador durante pausa previa a importación SQL, seguida de reboot normal: persistió marcador de restauración, app inactiva, cuentas bloqueadas y sesiones cerradas. Postcheck 23/27 con cuatro fallos esperados. Repetición de restauración recuperó registro, hash y 27/27.
- Monitoreo detectó servicio inactivo y restauración incompleta; durante recuperación detectó servicio inactivo con operación en curso. Ejecución posterior: alertas vacías, Result=success, ExecMainStatus=0; cero servicios fallidos.
- Red IPv4 virtual aislada con conectividad ICMP comprobada: TCP 22,80,443,3100,3306 sin conexión (timeout). SSH autorizado vía NAT operativo. Reglas nftables sin modificación; red temporal retirada.
- Tabla y archivo sintéticos retirados del sistema activo; copias temporales AGE/HMAC retiradas del home; respaldo sintético cifrado conservado. No se certifica borrado forense ni ausencia de remanentes temporales de SIGKILL.
- Respaldo original 20261201T091210Z copiado de disco externo D a C; comparación SHA-256 de ambos y manifiesto devolvió True tras recalcular variables. Claves originales custodiadas en Windows; segunda custodia independiente de claves pendiente.
- Estado final 27/27, cero unidades fallidas. Sin nuevas contrataciones de alojamiento/licencias.

## Verificación GitHub
PR #709 observado Draft, abierto, mergeable, SHA exacto, 26 commits, 101 archivos. Comparación con base: cambios de host, pruebas, documentación, bundle/provision de sandbox; sin cambios directos en módulos operativos. CI [host](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/46471469373) cuatro trabajos exitosos y [E2E](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/46471469192) exitoso. No se descargaron todos los artefactos finales.

## Observaciones y límites
- TypeScript global: build local exitoso no equivale a tsc global; autor reportó errores fake-indexeddb preexistentes, pendientes de confirmación limpia comparativa.
- APT: mirror original falló; recuperación con mirror HTTPS alternativo y actualización estricta. Revisar manejo de errores. Advertencias Turbopack de trazado y MariaDB SSL en restauración por loopback pendientes de clasificación. No ocultarlas.
- 14 actualizaciones de seguridad anunciadas; revisar antes de exposición. No actualizar distribución durante pruebas.
- Interrupción probada antes de importación, no a mitad de escritura ni corte físico de energía. IPv4 local, no prueba de Internet ni IPv6 externa. Oracle A1 real, DHCP, reglas Oracle, Security List, DNS/TLS y allowlist pendientes.
- D02, D06, D08, D09, D12, referencia club, KMS y aprobaciones externas pendientes; runtime DISABLED, killswitch OFF.
- Antes de merge: comprobar SHA/base actuales y CI, verificar tsc global limpio o demostrar errores idénticos en base, revisar despliegue automático y ausencia de efectos productivos. Documentar hallazgos residuales sin repetir laboratorio innecesariamente.

Sin merge, despliegue, SQL productivo ni cambios al PR #709. Informe en rama independiente.
