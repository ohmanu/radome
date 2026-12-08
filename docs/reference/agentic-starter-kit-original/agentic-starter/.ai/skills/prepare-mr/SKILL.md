---
name: prepare-mr
description: Preparar entrega auditable.
---
# prepare-mr
**Entrada:** SHA final, checks y review.

## Procedimiento
1. Confirmar scope y SHA.
2. Verificar evidencia de todos los criterios.
3. Registrar riesgos, rollback y checks.
4. Pedir aprobaciones, no fusionar.

## Salida
MR draft o READY_FOR_MR; no deployed.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
