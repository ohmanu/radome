# ADR-0011 · Los workflows son ejecuciones del daemon, proyectadas desde eventos

**Estado:** Propuesta · 2026-12-17

## Contexto
`kit/workflows/*.yaml` define las máquinas de estado (`feature`, `bug`) y `core/workflow.ts` las compila y las avanza, pero nada las ejecutaba: el estado de una tarea no existía fuera de la cabeza de la persona. F6 pide que una tarea recorra `NEW → READY_FOR_MR` con gates y aprobaciones. Desde las dos primeras entregas hay ya evidencia real (ADR-0009) y política (ADR-0010) con las que evaluar esos gates.

## Decisión
1. **Una ejecución por tarea y repositorio, como proyección de eventos.** Los eventos son:
   - `workflow.started`: la tarea entra en el workflow, con su checkout (el worktree de la tarea).
   - `workflow.transition`: un cambio de estado, con los reintentos.
   - `approval.requested`: la ejecución queda BLOCKED y espera a una persona.
   - `approval.resolved`: la decisión de una persona.

   `core/flows.ts` construye las ejecuciones a partir de esos eventos, igual que las sesiones y los agentes, así que sobreviven a reinicios del daemon. Una ejecución terminada puede volver a empezar.
2. **Los gates se evalúan con lo que hay en disco y en la forja, nunca con lo que diga un agente:**
   - `compile`, `lint`, `tests`, `architecture`, `runtime` y `security` salen de las filas `gate:*` de la evidencia del runner para HEAD. Si la evidencia es de otro commit, el gate no está cumplido.
   - `mandatory_criteria_pass` y `regression_test_passes` piden que la evidencia sea válida para HEAD y para los criterios obligatorios del manifiesto.
   - `commit_available` pide commits en la rama y el árbol limpio fuera de `.radome/tasks/`.
   - `no_blocking_findings` y `ci_pass_on_final_sha` usan las mismas comprobaciones que `rad mr validate`.
   - `scope_approved` mira la aprobación del manifiesto. Con una autonomía que no está en `require_scope_approval` (L2 o más), pasa sola.
   - `report_available` (spike) mira si hay `report.md` o `adr-draft.md` en la carpeta de la tarea.
3. **Lo que el daemon no sabe comprobar lo decide una persona.** Por ejemplo, `reproduced_on_affected_version` o `regression_test_fails` en `bug`: se confirma o se rechaza con `rad flow approve|reject --gate`. Una persona no puede anular un gate que el daemon sí comprueba: no se aprueba un lint rojo. Aprobar `scope_approved` también escribe `approval: approved` en el manifiesto, porque el runner solo ejecuta los comandos de un manifiesto aprobado.
4. **`rad flow advance` solo mueve la ejecución con resultados.** Si todos los gates pasan, avanza. Si alguno falla, reintenta (`on_failure.retry_state`) y, cuando se agotan los reintentos, queda BLOCKED. Si falta alguno, la ejecución se queda donde está (`waiting`) y no pasa a BLOCKED: decidir que una precondición no va a cumplirse es cosa del scheduler (entrega 4), no de un `advance` lanzado demasiado pronto.
5. **Una ejecución BLOCKED solo la mueve una persona.** `rad flow approve` la reanuda en el estado donde se bloqueó y le devuelve los reintentos; `rad flow reject` la lleva a FAILED. `rad flow list` pone primero las BLOCKED: esa es la cola de aprobaciones.
6. **Se añaden `spike` y `refactor` al kit.** El `spike` termina en DONE con un informe revisado. El `refactor` pasa por el Architect antes de implementar.
7. **Hasta que llegue el scheduler, el trabajo de cada estado lo lanza la persona.** El estado dice qué rol trabaja y con qué skill, y `next` sugiere el comando que mueve la ejecución ese día (`rad analyze`, `rad run verify`, `rad mr review`…).

## Consecuencias
+ Cada tarea tiene un estado verificable, con el historial de transiciones y de decisiones en el registro de eventos.
+ El runner, la política y la revisión se conectan: el mismo `evidence.json` alimenta `rad mr validate` y los gates del workflow.
+ El scheduler podrá lanzar agentes por estado y decidir cuándo una ejecución pasa a BLOCKED, sin cambiar este modelo.
− Una ejecución es por tarea, no por worker: dos workers en paralelo sobre la misma tarea los coordinará el scheduler.
− Las aprobaciones llegan por RPC, sin distinguir a una persona de un agente con shell que ejecute `rad flow approve`. Esa separación (identidad del que llama, token distinto para agentes) queda para la auditoría de seguridad de F9 (resuelto en ADR-0019). Mientras tanto, cada decisión queda registrada como `approval.resolved`.

## Alternativas
- **Pasar a BLOCKED en cuanto falte una precondición, como hace `step()` en core:** con un uso manual, cualquier `advance` adelantado obligaría a una persona a desbloquear. Se mantiene en la máquina pura para el scheduler.
- **Guardar el estado en `.radome/tasks/<id>/flow.yaml`:** sería visible en git, pero lo podría editar un agente. El registro de eventos del daemon es la fuente, como en el resto de RADOME (ADR-0001).
