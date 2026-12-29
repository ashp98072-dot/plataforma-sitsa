#!/usr/bin/env python3
"""Genera la matriz de correspondencia NOVALVION ↔ Milenium (B09) a partir de las matrices vigentes SIN alterar sus criterios.
Uso (desde la raíz del repo): python3 docs/novalvion/herramientas/matriz_b09.py"""
import csv, collections, json
D = "docs/MIL-ACEL/"
rd = lambda f, base=D: {x["ID"]: x for x in csv.DictReader(open(base + f, encoding="utf-8-sig"))}
m = rd("MIL-ACEL-01-02-MATRIZ-COBERTURA.csv"); b07 = rd("B07-MATRIZ-ESTADO-REQUISITOS.csv", "docs/novalvion/")
# Hoja de decisión que desbloquea cada requisito (B08: C-*/AD-*; B09 anexo: E-*). Ningún requisito en decisión queda sin hoja.
DEC = {"A02": "E-1", "A08": "C-6", "A10": "C-2", "A14": "AD-2", "D03": "C-5", "D13": "C-2", "E09": "E-2", "O09": "AD-1", "R03": "AD-2", "B12": "C-3", "C05": "E-3", "C10": "C-2", "C11": "E-4",
       "J02": "E-5", "J03": "E-5", "J06": "E-6", "O04": "C-2", "Q02": "E-6", "Q03": "E-7", "Q04": "E-8", "R12": "E-9", "B19": "C-7", "D14": "C-2", "D15": "C-7", "E12": "C-7", "Q06": "E-6",
       "H11": "C-1", "F06": "C-1", "G01": "C-1", "S09": "AD-3", "S03": "AD-3", "R11": "AD-3"}
# Cambios de estado respecto de B07 acreditados en B09 (con su evidencia).
CAMBIOS = {"A03": ("Completo técnicamente (B09); pendiente de homologación", "monedas-empresa.db.test.ts (instalación limpia, actualización, vigencia, aislamiento)")}
# Contraste B08 (B08-EVIDENCIA-P0-REQUISITOS.md y B08-EVIDENCIA-24-PARCIALES.md). T = técnico acreditado; T+D = además falta decisión/dato; Ext = tercero.
NIVEL = {**{i: "T" for i in "B02 B20 D16 D18 H09 R02 R07 B14 C06 D20 D24 E04 E11 G14 I03 O05".split()},
         **{i: "T+D" for i in "A09 B11 B15 B21 E07 F06 G01 H05 H11 H12 I04 N05".split()}, "D11": "T+Ext", "D12": "Ext",
         **{i: "DECL" for i in "B05 C02 D04 E08 E13 J01 J04 J05 K01 K02 M01 H13 G11".split()}}
EST_NIVEL = {"T": "Técnicamente acreditado (B08/B09); pendiente de homologación", "T+D": "Técnicamente acreditado; falta decisión o dato de negocio",
             "T+Ext": "Técnicamente acreditado; depende de un tercero (INFILE)", "Ext": "Bloqueado: dependencia externa (INFILE: series y correlativos reales)",
             "DECL": "Mecanismo existente; falta declaración de uso, decisión o dato de negocio"}
filas = []
for i, r in m.items():
    b = b07[i]; est = b["Estado B07"]; falta = b["Qué falta"]; ev = r["Pruebas existentes"]
    if est.startswith("Parcial") and i in NIVEL:
        est = EST_NIVEL[NIVEL[i]]; falta = {"T": "Homologación humana", "T+D": "Decisión o dato de negocio (ver hoja) y homologación", "T+Ext": "Documentación/proveedor real", "Ext": "Documentación del certificador real", "DECL": "Declaración de uso o decisión de Contabilidad"}[NIVEL[i]]
    if i in CAMBIOS: est, extra = CAMBIOS[i]; falta = "Homologación humana; el catálogo por empresa es nuevo y no infiere monedas (la empresa debe declararlas)"; ev = (ev + ";" if ev else "") + extra
    filas.append({"ID": i, "Módulo": r["Módulo"], "Funcionalidad": r["Funcionalidad"], "Prioridad": r["Prioridad"],
                  "Evidencia en Milenium": r["Evidencia en Milenium"], "¿Existe en NOVALVION?": r["En NOVALVION"],
                  "Implementación (archivos)": r["Archivos de implementación"], "Tablas": r["Tablas"], "Rutas API": r["Rutas API"], "Interfaz": r["Interfaz"],
                  "Pruebas": ev, "Estado B09": est, "Qué falta": falta, "Dependencia": b["Dependencia"], "Hoja de decisión": DEC.get(i, ""),
                  "Criterio verificable (sin alterar)": r["Criterio verificable de finalización"]})
with open("docs/novalvion/B09-MATRIZ-CORRESPONDENCIA-MILENIUM.csv", "w", encoding="utf-8-sig", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(filas[0])); w.writeheader(); w.writerows(filas)
c = collections.Counter(x["Estado B09"] for x in filas)
sin_hoja = [x["ID"] for x in filas if x["Estado B09"].startswith("Bloqueado: decisión") and not x["Hoja de decisión"]]
print(json.dumps({"total": len(filas), "por_estado": c, "decision_sin_hoja": sin_hoja}, ensure_ascii=False, indent=1))
