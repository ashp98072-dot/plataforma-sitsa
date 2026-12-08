# Plan de pruebas de capacidad y dimensionamiento del futuro VPS (hipotético)

Estado: **DISEÑO — NO EJECUTADO. No hay ninguna cifra medida en este documento.** Los escenarios son **hipotéticos**: PriceSmart **no ha confirmado** ningún volumen real de órdenes. Ninguna cifra que salga de estas pruebas se presenta como volumen real ni como compromiso de capacidad. Objetivo: aportar evidencia para decidir si Hostinger KVM 4 (4 vCPU, 16 GB de RAM) basta o si hace falta otra configuración. Sin contratación, sin despliegue, sin SQL productivo.

## 1. Escenarios (órdenes activas simultáneamente en el sistema)
100 · 500 · 1 000 · 5 000 · 10 000. «Activa» = orden recibida y no terminada (estados `RECEIVED`…`IN_TRANSIT` del contrato recibido). La mezcla de tráfico por escenario también es una **suposición** a ratificar: p. ej. 1 `POST` por orden nueva, N `GET` de estado por orden activa por intervalo de consulta de PriceSmart (frecuencia **sin confirmar**), algunas cancelaciones, reenvíos idénticos (idempotencia).

## 2. Qué se mide (y cómo)
| Métrica | Fuente |
|---|---|
| Solicitudes por segundo (aceptadas / limitadas / error) | contador del generador de carga por clase de respuesta |
| Latencia p50 / p95 / p99 por operación (`POST`, `GET`, cancelación) | cronómetro del cliente (`performance.now()`), histograma por operación |
| CPU y RAM de la app y de MariaDB | `/proc/<pid>/stat` y `/proc/<pid>/status` (RSS) muestreados cada 1 s; promedio y pico |
| Conexiones MariaDB | `information_schema.PROCESSLIST` (patrón de `conexiones.e2e.ts`); debe respetar el tope de 15 del pool |
| Errores HTTP | distribución de estados; cualquier 5xx invalida el escenario |
| Crecimiento de almacenamiento | tamaño de las tablas `ps_api01_*` y del esquema (`information_schema.TABLES`: `data_length + index_length`) antes y después; bytes por orden |
| Procesamiento de tareas y reintentos | cola/outbox (`ps_api01_*` pendientes, edad del más antiguo, intentos y reintentos), tiempo hasta vincular cada orden con el TMS |

## 3. Condiciones obligatorias para que el resultado sea interpretable
1. **Build de producción** (`next build` + `next start`, p. ej. con `scripts/start-sandbox.mjs`), **no** `next dev`: el arnés actual de laboratorio usa `next dev` y sus latencias no representan producción.
2. **Cuota del laboratorio.** La política de laboratorio limita a **600 solicitudes por minuto por identidad** (`lab-demo/composition.ts`), es decir ≤ 10 solicitudes/s: con ella solo se medirían los 429. Para medir capacidad hay que subir la cuota del **laboratorio** (parámetro de entorno de laboratorio) o repartir la carga entre varias identidades; la cuota real de producción es una decisión pendiente y **no** se debe deducir de estas pruebas.
3. **Hardware comparable.** Un runner de GitHub (4 vCPU / 16 GB) es del mismo orden que KVM 4 pero compartido, con MariaDB y generador de carga en la misma máquina: sirve para **comparar escenarios entre sí y detectar cuellos de botella**, no para garantizar la capacidad de un VPS. La confirmación final exige una prueba en una instancia equivalente (con autorización y sin datos reales).
4. **Datos sintéticos** únicamente; la siembra de N órdenes pasa por la API real (respeta idempotencia y cuota); el tiempo de siembra se informa aparte.
5. Cada escenario: calentamiento, meseta de duración fija (≥ 5 min), enfriamiento; tres repeticiones; se reportan mediana y rango.

## 4. Criterio de lectura (a definir con el propietario, no se asume)
Umbrales de aceptación (p95/p99 máximos, uso de CPU/RAM, margen de conexiones) **no están definidos**: se proponen tras ver los primeros números. La conclusión sobre KVM 4 será «suficiente / ajustada / insuficiente para el escenario X **bajo la mezcla hipotética Y**», nunca «soporta N órdenes de PriceSmart».

## 5. Decisiones que se necesitan antes de ejecutar
1. Autorizar el parámetro de entorno que sube la cuota **solo en el laboratorio** (cambio pequeño en `lab-demo/composition.ts`, sin tocar el runtime real).
2. Autorizar un workflow manual (`workflow_dispatch`) para los escenarios grandes (5 000 y 10 000 duran decenas de minutos por la siembra), de modo que no corran en cada PR.
3. Confirmar la mezcla de tráfico hipotética y los umbrales de aceptación.
4. Confirmar si se desea además una prueba en una instancia equivalente a KVM 4 (requiere autorización expresa; no se contrata nada).
