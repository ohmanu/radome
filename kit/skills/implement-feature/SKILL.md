---
name: implement-feature
description: Implementar el cambio mínimo útil con tests.
inputs: [task_manifest, brief, scope]
outputs: [diff, tests, commit_sha]
permissions: [read_repo, write_scope, run_stack_commands]
stop: [scope_conflict, failing_baseline, budget_exhausted]
memory: { search_first: true, remember: [decisions, blockers] }
---
# implement-feature

**Cuándo usarla:** en IMPLEMENTING, dentro del worktree y scope asignados.

## Procedimiento
1. Leer ejemplos válidos del propio repo (no inventar patrones).
2. Escribir primero el test que falla (regresión o AC).
3. Implementar el cambio mínimo que lo hace pasar.
4. Ejecutar comandos del perfil de stack: build, lint, test.
5. Commit atómico; entregar SHA y resumen.

## Salida
Diff, comandos ejecutados con resultado, SHA y limitaciones conocidas.

## Criterios
- PASS: salida completa y comprobable.
- FAIL: la comprobación se ejecutó y no se cumple.
- BLOCKED: falta una precondición (scope_conflict, failing_baseline, budget_exhausted). Indicar la causa; nunca declarar PASS sin comprobar.
