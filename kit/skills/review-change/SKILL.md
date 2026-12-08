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
Lista priorizada de hallazgos y veredicto (approve / changes_requested).

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (missing_evidence, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
