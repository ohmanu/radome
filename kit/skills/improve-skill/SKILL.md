---
name: improve-skill
description: Mejorar una skill o check con evals.
inputs: [failure_reports, skill_ref]
outputs: [skill_change_proposal, eval_report]
permissions: [read_repo, write_kit_branch, run_evals]
stop: [no_eval_cases, budget_exhausted]
memory: { search_first: true, remember: [decisions, blockers] }
---
# improve-skill

**Cuándo usarla:** cuando un error se repite (`rad reflect`).

## Procedimiento
1. Clasificar la causa.
2. Preferir API, lint o test si es automatizable.
3. Diseñar casos A/B y holdout.
4. Comparar resultados ciegos, coste y latencia.
5. Proponer el cambio solo si mejora sin fallos críticos.

## Salida
Comparación de evals y MR separado al kit.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (no_eval_cases, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
