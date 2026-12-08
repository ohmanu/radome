---
name: verify-feature
description: Verificar criterios en entorno reproducible y producir evidencia.
inputs: [task_id, commit, acceptance_criteria, feature_id]
outputs: [evidence_report]
permissions: [read_repo, run_test_environment]
stop: [missing_environment, unsafe_data, budget_exhausted]
memory: { search_first: true, remember: [decisions, blockers] }
---
# verify-feature

**Cuándo usarla:** en VERIFYING. No modifica la implementación.

## Procedimiento
1. Confirmar commit (SHA final) y fixtures.
2. Ejecutar cada criterio con el driver real (Playwright/API/CLI del perfil).
3. Registrar estado y artifact por criterio.
4. Ejecutar checks negativos (sin permiso, error, vacío).
5. Si un criterio obligatorio no es PASS, el resultado global no es PASS.

## Salida
`evidence.json` según `kit/contracts/evidence.md`, validable con `check_evidence.py`.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (missing_environment, unsafe_data, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
