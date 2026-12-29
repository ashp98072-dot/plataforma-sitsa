#!/usr/bin/env python3
"""Genera la matriz B07 (estado por requisito) a partir de las matrices vigentes SIN alterar sus criterios.
Uso: python3 docs/novalvion/herramientas/matriz_b07.py  (desde la raíz del repo)"""
import csv, collections, json
D = "docs/MIL-ACEL/"
rd = lambda f: {x["ID"]: x for x in csv.DictReader(open(D + f, encoding="utf-8-sig"))}
m, t, e = rd("MIL-ACEL-01-02-MATRIZ-COBERTURA.csv"), rd("MIL-CONSOL-19-TAREAS-PENDIENTES.csv"), rd("MIL-CONSOL-19-INVENTARIO-EVIDENCIA.csv")
BLOQ = {"Decisión empresarial indispensable": "Bloqueado: decisión empresarial", "Dependencia externa": "Bloqueado: dependencia externa",
        "Migración postergada": "Bloqueado: migración no autorizada", "Fuera del alcance activo": "Bloqueado: fuera del alcance activo (RRHH/SKAS)"}
filas = []
for i, r in m.items():
    if i in t:
        er = t[i]["Estado refinado"]; est = "Pendiente de homologación" if er == "Homologación pendiente" else BLOQ[er]; falta = t[i]["Tarea concreta / motivo"]; dep = t[i]["Dependencia"]
    elif r["Clase"] == "1": est, falta, dep = "Completo y verificado", "", ""
    elif r["Clasificación"] == "No aplicable": est, falta, dep = "No aplica", "", ""
    elif i in e: est, falta, dep = "Integrado (laboratorio/CI, con recorrido consolidado)", "Aprobación de negocio y homologación humana", "homologación"
    else: est, falta, dep = "Parcial (sin recorrido consolidado propio)", "Recorrido consolidado y aprobación de negocio", "técnica+homologación"
    filas.append({"ID": i, "Módulo": r["Módulo"], "Funcionalidad": r["Funcionalidad"], "Prioridad": r["Prioridad"], "Clasificación original (sin alterar)": r["Clasificación"],
                  "Estado B07": est, "Qué falta": falta, "Dependencia": dep, "Evidencia CI (inventario CONSOL-19)": "Sí" if i in e else "No", "Criterio verificable (sin alterar)": r["Criterio verificable de finalización"]})
with open(D + "../novalvion/B07-MATRIZ-ESTADO-REQUISITOS.csv", "w", encoding="utf-8-sig", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(filas[0])); w.writeheader(); w.writerows(filas)
c = collections.Counter(x["Estado B07"] for x in filas)
print(json.dumps({"total": len(filas), "por_estado": c}, ensure_ascii=False, indent=1))
