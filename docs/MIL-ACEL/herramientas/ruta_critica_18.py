#!/usr/bin/env python3
"""MIL-CONSOL-18 P0-C: ruta crítica refinada con REGISTRO EXPLÍCITO de evidencia y pendientes (sustituye la asignación por clase de ruta_critica_15b.py).
No reclasifica la matriz histórica: lee su clase solo como dato de origen y la deja intacta.
Uso (raíz del repo): python3 docs/MIL-ACEL/herramientas/ruta_critica_18.py
Salidas: MIL-CONSOL-18-RUTA-CRITICA.csv/.md y MIL-CONSOL-18-TAREAS-PENDIENTES.csv en docs/MIL-ACEL."""
import csv, os, collections, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import evidencia_17 as E17, evidencia_18 as E18
ALL = {**E17.E, **E18.E}
SHA = lambda i: E18.SHA_FUNCIONAL if i in E18.E else E17.SHA_FUNCIONAL
RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
D = os.path.join(RAIZ, "docs", "MIL-ACEL")
filas = [f for f in csv.DictReader(open(os.path.join(D, "MIL-ACEL-01-02-MATRIZ-COBERTURA.csv"), encoding="utf-8-sig")) if f["Clase"] != "9"]
TT, PP, PF, HO, DE, DX, MP, FA = ("Terminado técnicamente en laboratorio", "Programación pendiente", "Prueba funcional pendiente", "Homologación pendiente",
    "Decisión empresarial indispensable", "Dependencia externa", "Migración postergada", "Fuera del alcance activo")
# ── 1. Evidencia de NAVEGADOR (Playwright) ya acreditada en CI: ID → archivo/sección (verificado contra los scripts scripts/ci/**; ver generación en MIL-CONSOL-18-ENTREGA)
NAV = "scripts/ci/integracion/consolidado-navegador.mjs"
EVID_NAVEGADOR = {i: NAV for i in ("A09 A10 A14 B02 B05 B14 B15 B20 C02 C06 D04 D05 D11 D12 D13 D24 E04 E07 E08 E11 E13 F06 G01 G11 G14 H11 H12 H13 I03 I04 J01 J04 J05 N05 O05 R03").split()}
EVID_NAVEGADOR.update({"A03": "pantalla de monedas (CI)", "B21": "migración neutral (CI Playwright)", "B11": "cierre/reapertura (CI Playwright)", "H05": "reimpresión controlada (CI Playwright 61)",
                       "D19": "scripts/ci/rep-sem/recorrido-f6.sh", "D20": "scripts/ci/rep-sem/capturas-f7.mjs", "D21": "scripts/ci/rep-sem/capturas-f7.mjs",
                       "K01": NAV + "", "K02": NAV + " (MIL-CONSOL-18 P0-B; CI pendiente de confirmar)", "M01": NAV + " (MIL-CONSOL-18 P0-B; CI pendiente de confirmar)"})
# ── 1b. MIL-CONSOL-18: contraste contra la evidencia REAL ya acreditada en CI (scripts de navegador no listados antes) y el recorrido integrado nuevo
for _i, (_a, _j, _t) in ALL.items(): EVID_NAVEGADOR[_i] = _a.split(';')[0] + " · " + _j
# ── 2. Pendientes explícitos por requisito: ID → (estado, tarea concreta, dependencia)
T = {
 # Programación / prueba funcional integrada
 "D01": (PF, "Recorrido de navegador integrado Reportes Semanales→factura→póliza (arnés REP-SEM integrado, PJ-06)", "ninguna"),
 "D02": (PF, "Recorrido de navegador viaje cerrado→factura en el arnés REP-SEM integrado (PJ-06); regla de anulación fiscal sigue simulada", "ninguna"),
 "D05": (PF, "Recorrido de contado/crédito con póliza y cobro en el arnés REP-SEM integrado (PJ-06)", "ninguna"),
 "E05": (PF, "Cobro y reversión desde el arnés REP-SEM integrado (PJ-06); parciales/multifactura ya acreditados en MariaDB", "ninguna"),
 "E10": (PF, "Reversión del cobro con contra-asiento en navegador (PJ-06)", "ninguna"),
 "E14": (PF, "Cobro→Tesorería→conciliación→Mayor en navegador sobre el arnés REP-SEM integrado (PJ-06)", "ninguna"),
 "Q01": (PF, "Ver D02: mismo recorrido de ingresos por viajes", "ninguna"),
 "D16": (TT, "Rutas indirectas de cartera: guarda estática src/lib/contabilidad/auditoria-escritores-fiscales.test.ts (todo escritor de fact_cobros/facturas exige protocolo B1)", "ninguna"),
 "E01": (PF, "Prueba de carga/volumen de cartera por cliente (escenario R08) y revisión de rutas indirectas (ver D16)", "ninguna"),
 "D18": (TT, "Auditoría de escritores de facturas/cobros/viajes: los 3 archivos escritores usan B1/transacción fiscal; guarda estática añadida (MIL-CONSOL-18). Prueba MariaDB de atribución TMS ya existente", "ninguna"),
 "R02": (TT, "Cerrado en dd2d9c83: B1 transaccional en Tesorería (conTxTes) y CxP legado; prueba R02/R07 en MariaDB", "ninguna"),
 "R07": (TT, "Cerrado en dd2d9c83: mismas escrituras con idempotencia verificada; CI de dd2d9c83/aacc017d pendiente de confirmar", "ninguna"),
 "R04": (PP, "Bitácora de accesos (lectura) por módulo financiero: tabla insert-only + consulta; la retención es parámetro configurable", "ninguna"),
 "R05": (PF, "Prueba de paginación/filtros con volumen sintético en reportes de Mayor y libros fiscales", "ninguna"),
 "R06": (PF, "Navegador de adjuntos de Tesorería/CxP (patrón de hash ya existe)", "ninguna"),
 "R12": (PP, "Corregir las 46 pruebas de Codex fallidas y retirar las 84 heredadas con inventario por archivo (sin tocar guardas)", "ninguna"),
 "O07": (PF, "Navegador de vigencias e historial de configuración fiscal", "ninguna"),
 "A11": (PP, "Inventario de parámetros por módulo contable en pantalla de solo lectura generado desde la configuración real", "ninguna"),
 "A15": (PF, "Navegador de flujos de autorización de pagos/cheques/partidas (backend ya probado)", "ninguna"),
 "C05": (PF, "Navegador de compra al contado vs crédito con autorización de Tesorería", "ninguna"),
 "G09": (PF, "Navegador de confirmación bancaria enlazada al cobro", "ninguna"),
 "H08": (PF, "Navegador de anulación de cheque completo", "ninguna"),
 "H09": (TT, "Historial/auditoría de cheques con reporte (CI Playwright 61)", "ninguna"),
 "I03": (TT, "Adjuntos con hash y tipo por firma (navegador acreditado)", "ninguna"),
 "G01": (TT, "Catálogo bancario con pantalla y navegador; migración real queda fuera (dependencia de datos)", "ninguna"),
 # Homologación
 "A12": (HO, "Homologar clientes de Milenium con el catálogo (comparación por NIT) cuando existan los datos neutros; decidir autorización fiscal por entidad para clientes", "negocio+datos"),
 "A13": (HO, "Homologar proveedores (código, NIT, cuentas, duplicados) cuando existan los datos neutros", "datos"),
 "E02": (HO, "Homologar tramos de antigüedad con Contabilidad", "negocio"),
 # Decisiones empresariales
 "D03": (DE, "Aprobación de negocio de la facturación consolidada (varios viajes por factura)", "negocio"),
 "D13": (DE, "Ratificar IVA y redondeo de ventas (valor en el motor es sintético)", "negocio"),
 "D14": (DE, "Confirmar si se retiene IVA/ISR en ventas", "negocio"),
 "A10": (DE, "Ratificar IVA/redondeo y retención de IVA; ISR proveedor M3B1_V1 ya confirmado", "negocio"),
 "C11": (DE, "Resolver la autorización fiscal por entidad (503 AUTORIZACION_ENTIDAD_PENDIENTE) para Compras→CxP", "negocio"),
 "O09": (DE, "Aprobación de A+B1 por la administración (NO APROBADO hoy)", "negocio"),
 "R03": (DE, "Decisión transversal de permisos por entidad fiscal individual (#555)", "negocio"),
 "A14": (DE, "Ratificar la política única de segregación de funciones", "negocio"),
 "A02": (DE, "Modelo de establecimientos/sucursales fiscales", "negocio"),
 "C10": (DE, "Decidir si alguna entidad es agente retenedor de IVA", "negocio"),
 "D15": (DE, "Facturación en moneda extranjera: depende de tipo de cambio autorizado (A04)", "negocio"),
 "J06": (DE, "Qué gastos operativos TMS generan partida", "negocio"),
 "Q02": (DE, "Qué gastos de TMS/Flota generan partida", "negocio"),
 "Q03": (DE, "Consumo vs factura del proveedor y redondeo en combustibles", "negocio"),
 "Q06": (DE, "Qué operaciones de Compras/Reciclaje/Tarimas generan partida", "negocio"),
 # Dependencias externas
 "D06": (DX, "Proveedor FEL real (INFILE): documentación y sandbox", "externa"),
 "D07": (DX, "Adaptador INFILE: bloqueado hasta recibir documentación y sandbox", "externa"),
 "D09": (DX, "Factura especial (FESP): requiere certificador real", "externa"),
 "D10": (DX, "Anulación fiscal FEL real; la simulada ya está acreditada en laboratorio", "externa"),
 "D22": (DX, "PDF oficial del DTE emitido por el certificador", "externa"),
 "O03": (DX, "Formato oficial vigente de ASISTE LIBROS de la SAT", "externa"),
 "R01": (DX, "PR #708 (límite de intentos de login) de Codex abierto", "externa"),
 "R10": (DX, "Confirmar versión de MariaDB y privilegio TRIGGER del hosting", "externa"),
 # Migración postergada
 "B01": (MP, "Importar las 658 cuentas por entidad (requiere extracción DBF y autorización)", "migración"),
 "F12": (MP, "Histórico cont_cxp legado", "migración"),
 "S04": (MP, "CxC/CxP abiertas históricas", "migración"),
 "S01": (MP, "Extracción DBF", "migración"), "S03": (MP, "Saldos y apertura 2027", "migración"), "S06": (MP, "Partidas históricas", "migración"),
 "S07": (MP, "XML FEL históricos de f61", "migración"), "O08": (MP, "Preservar f61 y XML (depende de migración histórica)", "migración"), "S09": (MP, "Paralelo y control de doble facturación", "migración"),
 # Fuera del alcance activo
 "P06": (FA, "RRHH/SKAS (no se inicia)", "SKAS"), "Q05": (FA, "RRHH/SKAS (no se inicia)", "SKAS"), "P02": (FA, "Obligaciones con colaboradores: depende de SKAS", "SKAS"),
 "P04": (FA, "Conciliación de planilla: depende de SKAS", "SKAS"), "R11": (FA, "UAT con usuarios reales: fase posterior", "usuarios"),
}
def grupo(i):
    m = i[0]
    return {"B": "contab", "A": "contab", "N": "contab", "O": "contab", "M": "contab", "K": "contab", "C": "cxp", "F": "cxp", "E": "cxc", "D": "facturación", "G": "tesorería", "H": "tesorería", "I": "tesorería", "J": "tesorería"}.get(m, "otros")
PJ06 = {"D01", "D02", "D05", "D19", "D20", "D21", "E05", "E10", "E14", "Q01"}
for _i in ALL:
    if _i in T and T[_i][0] in (PF, PP): del T[_i]
T['R12'] = (PP, 'Medido en CI (suite completa sin BD, 16 656 pruebas): 0 fallas de Codex en Facturación (las 2 filas «codex» de la lista eran obsoletas y se retiraron; ambas pasan) y 82 fallas heredadas de main en Flota/TMS/Compras (mocks de SQL desactualizados), fuera del alcance Milenium: no se tocan sin autorización del dueño de esos módulos', 'dueño de Flota/TMS/Compras')
T['D01'] = (PF, 'Reabierto en CONSOL-18 (P0-C): f8 solo acredita factura generada DESDE REPORTE; la factura MANUAL con líneas (borrador, edición, emisión) solo tiene bitacora.db.test.ts, cuyo workflow (mil-cont05d-cxc, solo manual) falla hoy en cobros.db y bitacora.db por deriva del esquema B1 (verificado en CI 51237974256). Falta un recorrido manual en el consolidado o reparar esa suite', 'ninguna')
for _i, (_e, _t, _d) in E18.RECLASIFICAR.items(): T[_i] = ({"Fuera del alcance activo": FA, "Decisión empresarial indispensable": DE, "Migración postergada": MP}[_e], _t, _d)
salida = []
for f in filas:
    i, cl = f["ID"], f["Clase"]
    ev = EVID_NAVEGADOR.get(i)
    if i in T: est, tarea, dep = T[i]
    elif cl == "1": est, tarea, dep = TT, "—", "ninguna"
    elif i in ALL: est, tarea, dep = TT, "Evidencia explícita MIL-CONSOL-18 (ver MIL-CONSOL-18-INVENTARIO-EVIDENCIA.csv)", "ninguna"
    elif cl == "3" and ev: est, tarea, dep = TT, "—", "ninguna"
    elif cl == "3": est, tarea, dep = PF, f"Playwright de «{f['Funcionalidad'][:60]}» en el grupo «{grupo(i)}» del navegador consolidado (backend y MariaDB ya acreditados)", "ninguna"
    elif cl == "2" and ev: est, tarea, dep = TT, "Con evidencia de navegador en CI; el residuo descrito en la matriz es de negocio/datos, no de programación", "ninguna"
    elif cl == "10": est, tarea, dep = HO, "Levantar evidencia con la administración/otras empresas (no es programación)", "datos"
    elif cl == "2": est, tarea, dep = PP, f["Trabajo pendiente"][:200] or "Revisar", "ninguna"
    else: est, tarea, dep = DE, f["Trabajo pendiente"][:200] or "Decisión de negocio", "negocio"
    if i in T and est in (TT,) and not tarea.startswith("—"): pass
    salida.append({"ID": i, "Módulo": f["Módulo"], "Funcionalidad": f["Funcionalidad"], "Clase histórica (sin cambio)": cl, "Estado refinado": est,
                   "Evidencia de navegador": ev or "—", "Tarea concreta / motivo": tarea, "Dependencia": dep, "Trabajo PJ-06": "sí" if i in PJ06 else "", "Prioridad": f["Prioridad"]})
cab = list(salida[0])
with open(os.path.join(D, "MIL-CONSOL-18-RUTA-CRITICA.csv"), "w", newline="", encoding="utf-8-sig") as o:
    w = csv.DictWriter(o, fieldnames=cab); w.writeheader(); w.writerows(salida)
pend = [s for s in salida if s["Estado refinado"] != TT]
with open(os.path.join(D, "MIL-CONSOL-18-TAREAS-PENDIENTES.csv"), "w", newline="", encoding="utf-8-sig") as o:
    w = csv.DictWriter(o, fieldnames=["ID", "Estado refinado", "Tarea concreta / motivo", "Dependencia", "Prioridad", "Funcionalidad"], extrasaction="ignore"); w.writeheader(); w.writerows(pend)
c = collections.Counter(s["Estado refinado"] for s in salida)
esc = lambda s: str(s).replace("|", "/").replace("\n", " ")
with open(os.path.join(D, "MIL-CONSOL-18-RUTA-CRITICA.md"), "w", encoding="utf-8") as o:
    o.write("# MIL-CONSOL-18 — Ruta crítica refinada (registro explícito de evidencia)\n\nGenerado por `docs/MIL-ACEL/herramientas/ruta_critica_18.py`. Sustituye la asignación por clase de 15B: el estado sale de un registro explícito de evidencia (navegador/CI) y de pendientes concretos. La clase histórica de la matriz no se modifica. «Terminado técnicamente en laboratorio» NO equivale a aprobado para producción.\n\n## Resumen\n\n| Estado | Requisitos |\n|---|---|\n")
    for k in (TT, PP, PF, HO, DE, DX, MP, FA): o.write(f"| {k} | {c.get(k, 0)} |\n")
    o.write(f"\nTotal: {len(salida)}.\n\n## Requisitos no terminados\n\n| ID | Estado | Tarea concreta / motivo | Dependencia |\n|---|---|---|---|\n")
    for s in pend: o.write(f"| {s['ID']} | {s['Estado refinado']} | {esc(s['Tarea concreta / motivo'])} | {s['Dependencia']} |\n")
print(len(salida), dict(c))

# ── Inventario de evidencia: requisito → archivo, sección/aserciones, job de CI y SHA (MIL-CONSOL-18)
fun = {f["ID"]: f["Funcionalidad"] for f in filas}
with open(os.path.join(D, "MIL-CONSOL-18-INVENTARIO-EVIDENCIA.csv"), "w", newline="", encoding="utf-8-sig") as o:
    w = csv.writer(o); w.writerow(["ID", "Funcionalidad", "Archivo(s)", "Aserciones / sección", "Job de CI", "SHA funcional"])
    for i, (a, j, t) in ALL.items(): w.writerow([i, fun.get(i, ""), a, t, j, SHA(i)])
# Los 38 «Prueba funcional pendiente» restantes: recorrido compartido al que pertenecen (para cerrarlos con un recorrido, no con un test por requisito)
JOURNEY = {"A08": "J5 cierre/numeraciones", "B04": "J2 compras→CxP→pago + J1 (falta bienes/pagos en navegador)", "B08": "J2/J3", "B12": "J5 cierre mensual", "B16": "J5 saldos iniciales", "B19": "J6 multimoneda", "C03": "J2", "C05": "J2",
 "C07": "J2", "C08": "J4 anticipos", "E01": "volumen (R08)", "E06": "J4 anticipos", "E09": "J1", "E12": "J6 multimoneda", "F05": "J2", "F07": "J2", "G02": "migración saldos bancarios", "G04": "J3", "G06": "J3", "G07": "J3",
 "G08": "J3", "G09": "J1/J3", "G12": "J3", "G13": "J3", "H06": "J3 cheques", "H07": "J3 cheques", "J02": "fondos/viáticos", "J03": "fondos/viáticos", "N03": "—", "O04": "J5", "O07": "J5", "Q04": "otros", "R05": "volumen (R05)", "R06": "adjuntos", "S02": "migración", "S05": "migración", "S08": "migración", "A15": "J3/J2 autorizaciones", "D25": "J1 (XML/PDF)"}
pf = [s for s in salida if s["Estado refinado"] == PF]
with open(os.path.join(D, "MIL-CONSOL-18-PENDIENTES-POR-RECORRIDO.csv"), "w", newline="", encoding="utf-8-sig") as o:
    w = csv.writer(o); w.writerow(["ID", "Funcionalidad", "Recorrido compartido propuesto", "Prioridad"])
    for s in pf: w.writerow([s["ID"], s["Funcionalidad"], JOURNEY.get(s["ID"], "por definir"), s["Prioridad"]])
