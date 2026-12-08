---
name: maintain-feature-map
description: Mantener el Feature Map alineado con el producto.
inputs: [diff, feature_map]
outputs: [feature_map_diff]
permissions: [read_repo, run_test_environment]
stop: [missing_environment]
memory: { search_first: true, remember: [decisions, blockers] }
---
# maintain-feature-map

**Cuándo usarla:** cuando cambian rutas, pantallas o selectores.

## Procedimiento
1. Detectar cambios de rutas y componentes en el diff.
2. Probar navegación y selectores en runtime.
3. Actualizar solo entradas confirmadas; marcar el resto UNVERIFIED.

## Salida
Diff del mapa con evidencia de navegación.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (missing_environment). Indicar la causa; nunca declarar PASS sin comprobar.
