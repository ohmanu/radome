---
name: review-change
description: Revisión independiente de riesgos y regresiones.
inputs: [diff, brief, evidence_report]
outputs: [review]
permissions: [read_repo, read_evidence]
stop: [missing_evidence, budget_exhausted]
memory: { search_first: true, remember: [decisions, blockers] }
---
# review-change

**Cuándo usarla:** en REVIEWING, por un agente distinto del autor.

## Procedimiento
1. Comprobar que el diff está dentro del scope del manifest.
2. Buscar casos límite, regresiones y patrones frágiles (timeouts, workarounds).
3. Reproducir cuando sea posible.
4. Clasificar hallazgos: blocker / major / minor, con fichero, impacto y evidencia.
5. Separar hechos de sospechas.

## Salida
Lista priorizada de hallazgos y un veredicto de los criterios: PASS si no hay ningún blocker ni major (el cambio es apto aunque queden minors), FAIL si hay alguno (no apto) y BLOCKED si falta lo necesario para revisar. Un hallazgo que no se puede comprobar es una sospecha: va como minor, no impide el PASS.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (missing_evidence, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
