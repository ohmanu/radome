---
name: security-review
description: Comprobar riesgos de seguridad.
---
# security-review
**Entrada:** Diff, política y contratos.

## Procedimiento
1. Revisar authn/authz, validación y exposición de datos.
2. Ejecutar checks autorizados.
3. Probar usuarios sin permiso.
4. Escalar hallazgos críticos.

## Salida
Findings sustentados y límites de cobertura.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
