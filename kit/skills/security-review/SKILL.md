---
name: security-review
description: Revisión de seguridad acotada al cambio.
inputs: [diff, brief]
outputs: [security_findings]
permissions: [read_repo, run_test_environment]
stop: [unauthorized_scope, budget_exhausted]
memory: { search_first: true, remember: [decisions, blockers] }
---
# security-review

**Cuándo usarla:** si el cambio toca authn/authz, entrada de usuario, datos o dependencias.

## Procedimiento
1. Revisar autenticación, autorización, validación y exposición de datos.
2. Buscar secretos y dependencias vulnerables.
3. Probar usuarios sin permiso.
4. Escalar hallazgos críticos al humano de inmediato.

## Salida
Hallazgos sustentados y límites de cobertura.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (unauthorized_scope, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
