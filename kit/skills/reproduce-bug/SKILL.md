---
name: reproduce-bug
description: Reproducir un bug con evidencia o declararlo no reproducible.
inputs: [issue_ref, affected_version]
outputs: [reproduction_report, regression_test]
permissions: [read_repo, run_test_environment]
stop: [missing_environment, unsafe_data, budget_exhausted]
memory: { search_first: true, remember: [decisions, blockers] }
---
# reproduce-bug

**Cuándo usarla:** al inicio del workflow bug.

## Procedimiento
1. Preparar fixtures sintéticos y entorno aislado.
2. Identificar feature y escenario en el Feature Map.
3. Ejecutar en la versión afectada; guardar logs/traces sin datos sensibles.
4. Comparar con la rama base.
5. Si se reproduce, escribir test de regresión que falle.

## Salida
REPRODUCED, NOT_REPRODUCED (con intentos y entorno), ALREADY_FIXED (con commit) o BLOCKED.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (missing_environment, unsafe_data, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
