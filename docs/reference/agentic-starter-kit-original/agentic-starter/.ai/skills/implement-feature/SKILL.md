---
name: implement-feature
description: Crear un cambio acotado y probado.
---
# implement-feature
**Entrada:** Brief aprobado, worktree.

## Procedimiento
1. Leer ejemplos válidos.
2. Escribir test de regresión cuando corresponda.
3. Implementar cambio mínimo.
4. Ejecutar checks; entregar diff y SHA.

## Salida
Diff, comandos, resultados y limitaciones.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
