---
name: reproduce-bug
description: Obtener reproducción independiente.
---
# reproduce-bug
**Entrada:** Issue, versión afectada.

## Procedimiento
1. Preparar fixtures y entorno aislado.
2. Identificar feature y escenario.
3. Ejecutar en versión afectada.
4. Comparar rama base cuando sea posible.
5. Guardar logs/traces sin datos sensibles.

## Salida
REPRODUCED, NOT_REPRODUCED, ALREADY_FIXED o BLOCKED.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
