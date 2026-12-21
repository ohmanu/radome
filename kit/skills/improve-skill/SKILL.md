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
3. Diseñar casos A/B en `kit/evals/cases.yaml`. No leer los casos con `holdout: true` ni sus fixtures: sirven para comprobar que la mejora no se ajusta solo a los casos que ves.
4. Comparar con `rad eval run --candidate <carpeta>`, mejor con varios motores (`--models`): resultados, coste y latencia. Del holdout solo sale el total.
5. Proponer el cambio solo si `rad eval` dice que la candidata mejora: sin fallos críticos nuevos, sin empeorar en el holdout ni con ningún motor.

## Salida
Comparación de evals y MR separado al kit.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (no_eval_cases, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
