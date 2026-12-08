---
name: architecture-impact
description: Determinar impacto antes de implementar.
---
# architecture-impact
**Entrada:** Brief y mapa.

## Procedimiento
1. Leer contratos y dependencias.
2. Identificar consumidores, datos y riesgos.
3. Proponer alternativas y verificar hipótesis con tests.
4. Registrar decisiones de alto impacto.

## Salida
ADR o contrato y lista de pruebas.

## Stop conditions
Entorno ausente, permisos insuficientes, datos no autorizados, presupuesto agotado o ambigüedad bloqueante: devolver BLOCKED con causa. Nunca declarar PASS sin comprobación.
