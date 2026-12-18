# ADR-0012 · El scheduler mueve las ejecuciones solo con trabajos que el daemon sabe comprobar

**Estado:** Propuesta · 2026-12-17

## Contexto
Con ADR-0011 cada tarea tiene una ejecución de workflow, pero solo avanza cuando una persona lanza `rad flow advance` y, antes, el agente, el runner o la revisión que toque. F6 pide que la tarea recorra `NEW → READY_FOR_MR` sola, con workers en paralelo, presupuesto, reintentos y fallback de motor (RF-M3-03, RF-M3-05 y RF-M2-07). La política ya fija los límites en `execution`: `max_parallel_workers`, `max_repair_attempts` y `budget`.

## Decisión
1. **`rad flow run` activa el modo automático y `rad flow stop` lo desactiva.** Los dos emiten `workflow.auto`, así que el modo sobrevive a un reinicio de `radomed`. `run` también inicia la ejecución si no existe. `stop` detiene además el agente que esté trabajando.
2. **Decidir es puro y ejecutar es del daemon.** `core/schedule.ts` (`planStep`) recibe el estado, los gates evaluados, los artefactos de la carpeta de la tarea, la MR y los trabajos ya intentados, y devuelve un paso. El orden de decisión es este:
   - **Artefactos:** si la transición declara artefactos y falta alguno, lanza su autor. El Analyst escribe `brief`, `plan` y `task-manifest`; el Architect escribe `adr` y `report`.
   - **Arreglo:** si el último reintento devolvió la ejecución al estado del worker y HEAD no ha cambiado, lanza un worker para que arregle lo que falló.
   - **Avance:** si todos los gates pasan o alguno falla, `advance`, con los mismos reintentos y el mismo BLOCKED de ADR-0011.
   - **Trabajo pendiente:**
     - sin commits → worker;
     - gates del runner sin evidencia del commit → `run verify`;
     - sin revisión del commit → Reviewer, que es de solo lectura y no es el autor;
     - MR atrasada → push con la política de push.
   - **Esperar:** si la CI está en curso, vuelve a mirar cada minuto.
   - **Preguntar a una persona:** gates de persona, abrir la MR (`mr_create` pide aprobación) y cualquier gate que el scheduler no sepa producir.
3. **Un trabajo por estado y visita.** Si el trabajo ya se hizo en esta visita y lo que falta sigue faltando, la ejecución pasa a BLOCKED (`on_missing_precondition`) en vez de repetirlo sin fin. Un reintento cuenta como visita nueva.
4. **El worker no hace commits; los hace RADOME.** El worker edita con permiso de escritura. Al terminar, RADOME hace el commit de lo que ha dejado solo si cae dentro del `scope` del manifiesto. Si toca algo fuera, la ejecución queda BLOCKED y no se hace commit de nada. El mensaje es el título de la MR, así que la política de push lo valida. La revisión no entra en el commit.
5. **Paralelismo.** Como mucho hay `max_parallel_workers` trabajos a la vez entre todas las ejecuciones. El resto espera turno y se recoge cuando termina un trabajo. La verificación y el push corren en segundo plano, como los agentes.
6. **Presupuesto por ventana.**
   - **Límite:** el `budget` del manifiesto, con `execution.budget` de la política como techo: un manifiesto puede pedir menos, nunca más. Sin manifiesto, el techo. Sin política, 1,5 M tokens y 120 min.
   - **Calibración (demo de F6):** una pasada de worker con Codex gasta 150–230 k tokens sin caché, y una tarea sana 0,3–0,7 M. El Analyst propone el `budget` según el riesgo: un tercio del techo para `low`, dos tercios para `medium` y el techo entero para `high`.
   - **Gasto:** los tokens de entrada y salida sin caché de los agentes que trabajaron en el checkout de la tarea, y sus minutos de trabajo. El tiempo esperando a una persona o a la CI no cuenta.
   - **Ventana:** se cuenta desde que se activó el modo automático o desde la última reanudación. Así una persona puede reanudar una ejecución bloqueada por presupuesto.
   - **Al pasarse:** se detiene el agente y la ejecución queda BLOCKED.
7. **Fallback de motor (RF-M2-07).** Si un agente del scheduler falla, se reasigna a otro motor instalado y autenticado que aún no haya probado (`agent.reassigned`), y sigue la conversación con el brief de nuevo. Si se agotan los motores, la ejecución queda BLOCKED con el error y la lista de motores probados.

## Consecuencias
- Con un manifiesto aprobado, una tarea va de `NEW` a `READY_FOR_MR` sin comandos intermedios. Las personas solo intervienen donde la política lo pide: el alcance (autonomía L1) y la apertura de la MR. `rad flow list` muestra qué ejecuciones van en automático y qué esperan.
- El scheduler no tiene permisos propios. Usa los mismos servicios que la CLI (`analyze`, `mr review`, `run verify`), así que el aplicador de políticas (ADR-0010) se aplica igual.
- **Al reiniciar `radomed`:**
  - los agentes en marcha quedan en pausa;
  - el scheduler no reanuda el agente en pausa, sino que lanza un trabajo nuevo para el estado;
  - el agente en pausa se puede reanudar o detener a mano.
- `${manifest.workers}` aún no elige el rol: el worker es `backend` hasta que el manifiesto declare sus workers.
- Si dos trabajos de la misma tarea corrieran a la vez, compartirían checkout. Por eso hay un trabajo por ejecución. El paralelismo es entre tareas, cada una en su worktree.
- La CI se consulta por sondeo, no con webhooks.
