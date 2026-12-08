---
name: review-change
description: Buscar fallos con evidencia.
---
# review-change
**Entrada:** Diff y evidencia.

## Procedimiento
1. Revisar scope y contratos.
2. Buscar casos límite y regresiones.
3. Ejecutar reproducción si es posible.
4. Clasificar hallazgos con archivo, impacto y evidencia.

## Salida
Findings y veredicto; separar sospecha de hecho.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
