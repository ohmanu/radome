---
name: intake
description: Convertir una solicitud o issue en un brief comprobable.
inputs: [request, issue_ref]
outputs: [brief]
permissions: [read_repo, read_issues]
stop: [blocking_ambiguity, unauthorized_data, budget_exhausted]
memory: { search_first: true, remember: [decisions, blockers] }
---
# intake

**Cuándo usarla:** al inicio de cualquier tarea (estado NEW).

## Procedimiento
1. `memory.search` sobre la feature y términos de la solicitud; identificar la entrada en el Feature Map.
2. Reformular la solicitud con tus palabras (objetivo, no solución).
3. Definir criterios de aceptación AC1..n: positivos, negativos y estados intermedios; marcar obligatorios.
4. Delimitar alcance (incluido / excluido) y riesgo (low/medium/high).
5. Si hay ambigüedad bloqueante o cambio irreversible: preguntar al humano, no suponer.

## Salida
`.radome/tasks/<id>/brief.md` con objetivo, AC con IDs, alcance, riesgo y preguntas abiertas.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (blocking_ambiguity, unauthorized_data, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
