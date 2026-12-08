---
name: validate-mr
description: Validar un MR paso a paso siguiendo workflows/mr-validate.yaml.
inputs: [mr_ref]
outputs: [mr_validation_report]
permissions: [read_repo, read_mr, read_ci, read_evidence]
stop: [mr_not_found, ci_unavailable]
---
# validate-mr

**Cuándo usarla:** `rad mr validate`, antes de pedir la aprobación final.

## Procedimiento
Recorrer los pasos de `workflows/mr-validate.yaml` en orden. Para cada uno: estado (PASS/FAIL/BLOCKED), explicación en una línea y acción sugerida. No saltar pasos ni marcar PASS sin ejecutar el check.

## Salida
Informe por pasos y veredicto `READY_TO_MERGE_BY_HUMAN` o lista de bloqueos. Nunca fusiona.
