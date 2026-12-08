---
name: prepare-mr
description: Preparar un MR con evidencia; nunca fusionar.
inputs: [task_manifest, evidence_report, review]
outputs: [mr_draft]
permissions: [read_repo, create_mr_draft]
stop: [evidence_invalid, blocking_findings]
memory: { search_first: true, remember: [decisions, blockers] }
---
# prepare-mr

**Cuándo usarla:** al llegar a READY_FOR_MR.

## Procedimiento
1. Confirmar scope y SHA final.
2. Validar evidencia de todos los criterios (`check_evidence`).
3. Redactar resumen, riesgos, rollback y checks.
4. Crear MR en borrador y solicitar aprobación; no fusionar.

## Salida
MR draft con plantilla completa; estado READY_FOR_MR (no desplegado).

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (evidence_invalid, blocking_findings). Indicar la causa; nunca declarar PASS sin comprobar.
