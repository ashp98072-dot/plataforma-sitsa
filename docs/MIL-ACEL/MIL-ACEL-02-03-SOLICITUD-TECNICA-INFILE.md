# MIL-ACEL-02-03 — Solicitud técnica a INFILE y componentes FEL que avanzan sin credenciales

**Uso:** texto para enviar a INFILE por el canal oficial de la empresa (lo envía Administración/Contabilidad, no un agente). **No se pide ni se transmite ninguna contraseña por chat o correo ordinario**: las credenciales de sandbox las entrega INFILE a la persona responsable por su canal seguro y TI las carga como secreto del servidor (`FEL_CREDENTIALS_KEY`, nunca en git).

## 1. Carta técnica (borrador)

> Asunto: Integración de facturación electrónica (FEL) – solicitud de documentación técnica y acceso a ambiente de pruebas
>
> Somos usuarios de INFILE como certificador desde Milenium (emisores: Transportes SITSA Kuiq Trans y Logiservicios Mónaco, [completar con NIT por canal interno]). Estamos desarrollando una plataforma propia que emitirá y certificará DTE mediante su servicio y necesitamos lo siguiente por escrito, con versión y fecha de cada documento:
>
> 1. Documentación oficial vigente de la API y política de cambios y versionado.
> 2. URL de ambiente de pruebas (sandbox) y de producción, y cómo se distinguen técnicamente (host, credenciales, campos) para evitar que una configuración de pruebas se use en producción.
> 3. Método de autenticación, vigencia y renovación de tokens, rotación de credenciales; credenciales de sandbox por emisor, entregadas por su canal seguro al responsable designado.
> 4. Formato de entrada: ¿XML DTE firmado por nosotros o por INFILE, o JSON? Esquema y versión (hoy en Milenium se observa DTE 0.2.0), y quién firma.
> 5. Tipos de documento soportados y su código (factura cambiaria, notas de crédito/abono/débito, factura especial, exportación) y las frases y escenarios requeridos por régimen.
> 6. Operación de **certificación**: solicitud y respuesta, campos devueltos (autorización, serie, número, fecha, XML, PDF).
> 7. **Idempotencia**: ¿aceptan un identificador propio del emisor que impida duplicados? Qué responden ante el reenvío del mismo documento y si se puede reutilizar la referencia tras un rechazo definitivo.
> 8. Operación de **consulta de estado**: por qué identificador, cómo responde cuando el documento **no existe** y cuando está **en proceso**, y si existe **consistencia eventual** (cuánto esperar tras el envío para que «no existe» sea confiable).
> 9. Operación de **anulación**: payload, plazos, condiciones, respuesta; **consulta del estado de una anulación** y si es idempotente ante reenvío.
> 10. Catálogo de errores y cuáles son reintentables; timeout recomendado, límites de tasa y concurrencia máxima.
> 11. Series y correlativos: quién los asigna, si hay series por establecimiento y si se puede usar una serie separada durante la transición.
> 12. Adenda y campos libres; generación y descarga posterior de PDF y XML (vigencia del enlace, personalización).
> 13. Notificaciones o webhooks de estado, si existen.
> 14. Relación con el ambiente de pruebas de la SAT y requisitos de homologación/certificación del integrador para pasar a producción.
> 15. Soporte técnico, canal y tiempos de respuesta; condiciones comerciales relevantes (costo por documento, límites, saldo y su consulta).

## 2. Evidencia que conviene adjuntar (sin datos sensibles)

Estructuras de solicitud/respuesta ya observadas en Milenium (en `docs/AUDITORIA-MILENIUM-CONTABILIDAD-FACTURACION.md` §7.1, sin credenciales). Los ensayos usarán documentos sintéticos y los XML históricos solo para comparar estructura y totales.

## 3. Qué se puede avanzar sin credenciales (y qué no)

| Componente | Estado hoy | ¿Avanza sin INFILE? |
|---|---|---|
| Contrato neutral de proveedor (certificar/consultar/anular, resultados `CERTIFICADO/RECHAZADO/PENDIENTE/INCIERTO/NO_ENCONTRADO/ERROR_CONFIG`) | Hecho (`src/lib/fel/provider.ts`) | Sí; revisar con la respuesta de INFILE |
| Máquina de estados, intentos, huella, redacción de secretos, cifrado de credenciales por ámbito | Hecho (FEL-2A) | Sí |
| Idempotencia y recuperación (consultar antes de reenviar; `INCIERTO` obliga a consultar; anulación incierta) | Hecho en `servicio.ts` con proveedor MOCK | Sí |
| Mapeo factura → DTO y bloqueos por datos faltantes | Hecho (`mapper.ts`) | Parcial: depende de reglas de IVA y frases (decisiones DC-02, DC-03) |
| **Conservación de documentos** (XML y PDF certificados con hash, solo-lectura, índice de consulta) | **No existe**: `fel_documentos` no guarda XML/PDF | **Sí** — bloque propuesto FEL-3a: tabla de archivos con hash, almacenamiento y verificación de integridad |
| **Reconciliación** (barrido de documentos `PENDIENTE/INCIERTO` con consulta y alertas) | No existe como tarea | **Sí** — FEL-3b, con proveedor MOCK |
| Marca de viajes facturados externamente (`fact_viajes_facturacion_externa`) y corte por emisor | Diseñado | Sí, tras decidir criterio de corte |
| Adaptador INFILE (transporte HTTP, autenticación, mapeo de errores) | No existe | **No**: depende de documentación y sandbox. No se inventan endpoints ni respuestas |
| PDF oficial del DTE | Solo PDF de demostración | Depende de si INFILE entrega el PDF |
| Certificar documentos reales | — | **No se hace** hasta piloto autorizado |

## 4. Plan al recibir la información

FEL-3 adaptador en sandbox (≈ 5 días) → FEL-4 flujo completo y UI (≈ 5 días) → FEL-5 notas y anulaciones (≈ 8 días) → FEL-6 piloto con un emisor (Mónaco) y comparación en paralelo con Milenium. Estimaciones a recalibrar cuando se conozcan las respuestas.
