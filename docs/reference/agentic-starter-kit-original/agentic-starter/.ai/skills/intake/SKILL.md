---
name: intake
description: Preparar un brief comprobable.
---
# intake
**Entrada:** Issue o solicitud.

## Procedimiento
1. Identificar feature y objetivo.
2. Restituir la solicitud.
3. Definir criterios positivos, negativos y alcance.
4. Escalar ambigüedad bloqueante.

## Salida
Brief con IDs AC y riesgo.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
