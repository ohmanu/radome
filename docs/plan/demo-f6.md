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
| Presupuesto agotado | El del manifiesto, con el de la política como techo (1,5 M tokens y 120 min de trabajo). Sube `budget` en el manifiesto, hasta ese techo, o reanuda. |
| El worker tocó fuera del alcance | No se hace commit de nada. Corrige el `scope` del manifiesto o deshaz el cambio en el worktree y reanuda. |
| Un motor sin cuota | El scheduler reasigna el agente a otro motor instalado. Si no queda ninguno, `BLOCKED`. |
| Contexto lleno | El daemon compacta solo al 85 %. A mano: `rad compact <agente>`. |
| Parar todo | `rad flow stop <n>` detiene el agente y deja la tarea donde está. |

## Qué anotar para el plan

Para cada tarea: el tiempo de punta a punta, los tokens por agente (`rad agent list --all`), los reintentos, los motores usados y cualquier intervención no prevista. El resultado va en el estado de F6 de [03-plan-por-fases.md](03-plan-por-fases.md), igual que en F0–F5.

## Resultado

Se hizo el 17 y el 18 de diciembre de 2026. **El criterio de salida se cumple**: las dos tareas llegan a `READY_FOR_MR` con la CI de GitHub en verde, y su evidencia (`overall: PASS`) y su revisión independiente (veredicto APTO) son del mismo commit en el que pasa la CI.

| | #7 · aviso de `[skip ci]` | #8 · skills en el brief |
| --- | --- | --- |
| MR | [#9](https://github.com/ohmanu/radome/pull/9), commit `da09cea` | [#10](https://github.com/ohmanu/radome/pull/10), commit `8f6d987` |
| Evidencia | 4 gates y AC1–AC4 en PASS | 4 gates y AC1–AC5 en PASS |
| Revisión (Claude) | APTO: 5 menores, ninguno importante | APTO: 1 importante, 5 menores |
| Agentes | 1 Analyst, 6 workers, 6 revisores | 1 Analyst, 11 workers, 2 revisores |
| Tokens sin caché | ~839 k (workers 808 k) | ~1,56 M (workers 1,55 M) |
| Tokens de caché | ~13,3 M | ~25,4 M |
| Minutos de agente | 36 | 70 |

**Motores.** El Analyst iba a Codex, pero `~/.codex/config.toml` pide un modelo que la cuenta de ChatGPT no admite. El respaldo entre motores (RF-M2-07) lo pasó solo a Claude. Después se fijó `gpt-6-luna` para los roles de Codex: los workers usaron Codex y los revisores Claude.

**Intervenciones de una persona.**
- Las previstas: aprobar el alcance de las dos tareas y abrir cada MR.
- Las no previstas, todas por fallos de RADOME o por presupuestos cortos:
  - reanudar tareas bloqueadas;
  - subir el presupuesto de tokens (de 80 k y 200 k a 400 k);
  - reescribir dos mensajes de commit que llevaban `[skip ci]`;
  - corregir el título de la MR #9;
  - borrar una carpeta temporal que un worker dejó fuera del alcance;
  - fusionar `main` en las ramas para que verificaran con el kit corregido.

**Fallos de RADOME encontrados y corregidos** (en `main`, cada uno con su test):

1. Un worktree nuevo no tenía dependencias y todos los gates fallaban: el runner ejecuta antes el `install` del stack. ESLint ignora `.radome/`.
2. El presupuesto de minutos contaba el tiempo esperando a una persona (`2401f6a`).
3. El runner no comprobaba el formato que sí comprueba la CI: gate `format` en `node-ts` (`c3bf5af`).
4. El título de commits y MR repetía el tipo y conservaba `[skip ci]`, y la política rechazaba el push del propio commit de RADOME (`ef938ba`).
5. Cuando fallaba la CI, el worker solo recibía «fallan node»; ahora recibe el log de los jobs que fallaron (`e0d58c5`).
6. Prettier revisaba los artefactos de `.radome/tasks/`, que ningún worker puede tocar (`81666f2`).
7. El worker solo recibía los fallos de los gates del workflow, no los que añade el stack (`56fe761`). Al reanudar una tarea parecía que el scheduler lanzaba al worker antes de verificar. No era así: el commit no había cambiado y su evidencia seguía en FAIL, así que el worker tenía que volver, pero llegaba sin saber qué fallaba. Lo fija un test de reanudación.
8. El encargo del revisor, con el diff entero, superaba el límite de la línea de comandos de Windows: Claude y Codex lo reciben por stdin (`d4d13f9`).

**Pendientes.**
- ~~Recalibrar los presupuestos~~. Hecho: la política es un techo de 1,5 M tokens y 120 min, y el Analyst propone un tercio, dos tercios o el techo entero según el riesgo (`low`, `medium` o `high`).
- Los hallazgos de las dos revisiones quedan para que los mire una persona antes de fusionar. El importante de #7 está resuelto; queda abierto el de #8 (un test de AC4 que no prueba un kit ilegible).

