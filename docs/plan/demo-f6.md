# Demo de salida de F6

**Criterio de salida** ([plan](03-plan-por-fases.md)): una feature real de RADOME recorre `NEW → READY_FOR_MR` con dos workers, evidencia válida y revisión independiente.

**Formato.** Dos features reales en paralelo. Cada una tiene su worktree, su ejecución de workflow y su worker, hasta `max_parallel_workers: 2`. El scheduler las mueve solo (`rad flow run`). Una persona interviene únicamente donde la política lo exige: aprobar el alcance (autonomía L1) y abrir la MR. El merge sigue siendo de una persona.

Los comandos se lanzan desde la raíz del repositorio con `pnpm rad …`, o con `rad …` si la CLI está en el PATH.

## Las dos features

Las dos son huecos reales anotados en ADRs anteriores. Tocan ficheros distintos, así que los workers no se pisan.

### A · La vista previa de `rad mr create` avisa si un commit lleva `[skip ci]`

Tipo `feat`, etiqueta `enhancement`.

> Hoy la vista previa de `rad mr create` no dice nada si un commit de la rama lleva `[skip ci]` o una de sus variantes. Al confirmar, la política deniega el push (`skip_ci`, ADR-0010) y la persona se entera tarde.
>
> - AC1: la vista previa (`mr.create` sin confirmar) incluye un aviso que nombra los commits con `[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`, `[actions skip]` o `skip-checks: true`.
> - AC2: si la rama no tiene esos commits, no hay aviso.
> - AC3: `rad mr create` muestra el aviso en la vista previa, antes de pedir confirmación.

Zona probable: `packages/core/src/policy.ts`, `packages/daemon/src/work.ts` (`mrCreate`), `packages/protocol/src/rpc.ts` y `apps/cli/src/work-commands.ts`.

### B · El brief de un agente incluye las skills de su rol

Tipo `feat`, etiqueta `enhancement`.

> Los roles nombran sus skills en `kit/roles.yaml` y `rad skills sync` las instala en `.radome/skills/`. Aun así, el brief de un agente solo lleva rol, objetivo, mapa de conocimiento y tarea, y el agente tiene que encontrar sus skills por su cuenta (ADR-0013).
>
> - AC1: el brief lista las skills del rol instaladas en el proyecto, con la ruta de su `SKILL.md`.
> - AC2: las skills del rol que no están instaladas no aparecen.
> - AC3: el brief sigue por debajo del `context_budget` del rol (6 k tokens).

Zona probable: `packages/core/src/agents.ts` (`composeBrief`), `packages/daemon/src/agents.ts` y `packages/daemon/src/rpc-server.ts`.

## Antes de empezar

1. **radomed con el código de F6.**
   - `rad daemon restart`
   - `rad daemon status` debe mostrar un pid nuevo.
2. **Motores.**
   - `rad engine list`. El 17-12, Claude estaba al 80 % del límite de 5 h y al 86 % del semanal, y Codex tenía la sesión iniciada.
   - Para no quedarse a mitad, los workers y el Analyst van a Codex y la revisión a Claude. Un motor distinto del autor hace la revisión más independiente:
     - `rad engine use codex --role backend`
     - `rad engine use codex --role analyst`
     - `rad engine use claude --role reviewer`
   - Esto cambia `.radome/radome.yaml`: haz commit en `main` antes de crear las ramas, para que los worktrees lo hereden.
   - Si un motor falla a mitad, el scheduler pasa al siguiente instalado (RF-M2-07).
3. **Forja.** `gh auth status` debe mostrar la sesión con permiso de `repo`.
4. **Repositorio.** `git status` limpio en `main` y al día con `origin`.

## Recorrido

1. **Issues.** Crea A y B en GitHub con los textos de arriba, desde la vista TAREAS o con `gh issue create`. En adelante, `<A>` y `<B>` son sus números.
2. **Ramas y worktrees.**
   - `rad branch new <A>`
   - `rad branch new <B>`

   El scheduler trabaja en el worktree de la tarea. Sin rama, trabajaría en el checkout principal.
3. **Arranque.**
   - `rad flow run <A>`
   - `rad flow run <B>`

   El Analyst de cada tarea escribe `brief.md`, `plan.md` y `manifest.yaml` en `.radome/tasks/<n>/` de su worktree.
4. **Seguimiento.** `rad flow list` muestra el estado y la columna AUTO, y `rad flow status <n>` el trabajo en curso. En la app, el HUD y la vista AGENTES muestran los dos workers en vivo.
5. **Alcance (persona).** En `PLANNED` la ejecución espera a `scope_approved`.
   - Lee el manifiesto. Comprueba que cada criterio tiene un comando `verify` y que `scope` solo cubre la zona de la feature.
   - Aprueba con `rad flow approve <n> --gate scope_approved`. Si no está bien, usa `rad flow reject <n> --gate scope_approved --note "…"`.
6. **Sin intervención.**
   - El worker implementa y RADOME hace el commit si respeta el alcance.
   - El runner prepara el worktree (`pnpm install`) y ejecuta `typecheck`, `lint`, `test` y los criterios. Un FAIL devuelve la tarea al worker con los fallos, hasta 2 reintentos.
   - En `REVIEWING`, el Reviewer revisa el último commit en solo lectura y deja `review.md`.
7. **MR (persona).** Cuando `rad flow status <n>` pide abrir la MR, ejecútalo desde el worktree:
   - `rad mr create` muestra la vista previa;
   - `rad mr create --yes` sube la rama y abre la MR en borrador.

   La CI corre en GitHub. El scheduler la consulta cada minuto y, cuando pasa sobre el último commit, la tarea llega a `READY_FOR_MR`.
8. **Pruebas de que se cumple el criterio**, para cada tarea:
   - `rad flow status <n>`: `READY_FOR_MR`, historial de transiciones y reintentos.
   - `.radome/tasks/<n>/evidence.json` del worktree: `overall: PASS`, atado al SHA final.
   - `.radome/tasks/<n>/review.md`: el veredicto del revisor y su commit.
   - `rad mr validate`: los pasos de la MR.
   - `rad agent list --all`: qué agente hizo cada cosa, con qué motor y qué gastó.
9. **Cierre.** Una persona revisa y fusiona las MR. Después, `rad reflect` muestra si algo se repitió durante la demo.

## Si algo se tuerce

| Síntoma | Qué hacer |
| --- | --- |
| `BLOCKED` | `rad flow status <n>` dice por qué. `rad flow approve <n>` la reanuda con los reintentos y el presupuesto a cero; `rad flow reject <n>` la da por fallida. |
| Presupuesto agotado | El del manifiesto o el de la política (400 k tokens, 60 min). Sube `budget` en el manifiesto o reanuda. |
| El worker tocó fuera del alcance | No se hace commit de nada. Corrige el `scope` del manifiesto o deshaz el cambio en el worktree y reanuda. |
| Un motor sin cuota | El scheduler reasigna el agente a otro motor instalado. Si no queda ninguno, `BLOCKED`. |
| Contexto lleno | El daemon compacta solo al 85 %. A mano: `rad compact <agente>`. |
| Parar todo | `rad flow stop <n>` detiene el agente y deja la tarea donde está. |

## Qué anotar para el plan

Para cada tarea: el tiempo de punta a punta, los tokens por agente (`rad agent list --all`), los reintentos, los motores usados y cualquier intervención no prevista. El resultado va en el estado de F6 de [03-plan-por-fases.md](03-plan-por-fases.md), igual que en F0–F5.
