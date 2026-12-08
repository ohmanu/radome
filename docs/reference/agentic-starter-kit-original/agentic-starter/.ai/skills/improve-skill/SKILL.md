---
name: improve-skill
description: Mejorar fiabilidad sin sobreajuste.
---
# improve-skill
**Entrada:** Fallo observado y baseline.

## Procedimiento
1. Clasificar causa.
2. Preferir API/lint/test si se puede automatizar.
3. Diseñar casos A/B y holdout.
4. Comparar resultados ciegos y coste.
5. Proponer cambio solo si cumple criterios.

## Salida
Comparación de evals; MR separado.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
