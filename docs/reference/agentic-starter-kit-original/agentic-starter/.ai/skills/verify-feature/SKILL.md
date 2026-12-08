---
name: verify-feature
description: Demostrar comportamiento de cada criterio.
---
# verify-feature
**Entrada:** Brief, SHA y entorno.

## Procedimiento
1. Confirmar commit y fixture.
2. Ejecutar todos los criterios con el driver real.
3. Registrar resultado y artifact por criterio.
4. Ejecutar checks negativos.
5. Si un criterio obligatorio no es PASS, no declarar listo.

## Salida
Evidence report con PASS/FAIL/BLOCKED.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
