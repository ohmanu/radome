---
name: architecture-impact
description: Evaluar impacto transversal y fijar contratos.
inputs: [brief, repo_map]
outputs: [adr, contract, test_list]
permissions: [read_repo, write_docs]
stop: [missing_contract_source, budget_exhausted]
memory: { search_first: true, remember: [decisions, blockers] }
---
# architecture-impact

**Cuándo usarla:** cuando el cambio cruza módulos, servicios, contratos públicos o datos persistentes.

## Procedimiento
1. Leer contratos y dependencias (`memory.search` + mapa de símbolos).
2. Identificar consumidores, datos afectados y riesgos.
3. Proponer 2–3 alternativas con coste y reversibilidad; elegir una.
4. Definir pruebas que validen la hipótesis (contrato, compatibilidad).
5. Registrar la decisión como ADR.

## Salida
ADR en `docs/adr/` o contrato (OpenAPI/esquema) + lista de pruebas.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (missing_contract_source, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
