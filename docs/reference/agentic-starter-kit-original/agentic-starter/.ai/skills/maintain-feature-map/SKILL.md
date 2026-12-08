---
name: maintain-feature-map
description: Mantener mapa navegable.
---
# maintain-feature-map
**Entrada:** Mapa y build de test.

## Procedimiento
1. Detectar cambios en rutas y componentes.
2. Probar navegación y selectores.
3. Actualizar solo entradas confirmadas.

## Salida
Diff del mapa con evidencia de navegación.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
