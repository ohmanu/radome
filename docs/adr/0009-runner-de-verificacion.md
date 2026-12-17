# ADR-0009 · El runner de verificación escribe la evidencia, no los agentes

**Estado:** Propuesta · 2026-12-17

## Contexto
El gate de evidencia de `rad mr validate` (F5) ya comprobaba `evidence.json` contra el SHA de HEAD con el validador portado de `check_evidence.py`. Pero nadie generaba ese fichero: en los tests se escribía a mano. El contrato del kit (`kit/contracts/evidence.md`) dice que los artefactos los genera un runner independiente y no el agente que hizo el cambio. F6 necesita resultados reales de los gates para mover los workflows.

## Decisión
1. **`rad run verify [tarea]` (RPC `run.verify`) es el único que escribe `evidence.json`.** Lo hace el daemon y no un agente. El fichero queda en `.radome/tasks/<id>/evidence.json` del checkout de la tarea, junto a los logs en `runs/<sha>/`. Los dos están en `.radome/.gitignore`: si se commitearan, HEAD cambiaría y la evidencia dejaría de valer.
2. **Solo se verifica un commit.** Si hay cambios fuera de `.radome/tasks/`, el runner se niega a verificar: la evidencia diría que el SHA pasa cuando lo que pasó fue el árbol de trabajo.
3. **Los comandos solo salen de dos fuentes de confianza:**
   - **Gates del stack** (`kit/stacks/*.yaml`). Cada gate se prueba con un comando del perfil: `compile` con `typecheck` o, si no hay, `build`; `lint` con `lint`; `tests` con `test`; `architecture` con `arch`; `runtime` con `e2e`; `security` con `security` o `audit`. Un gate sin comando queda `BLOCKED`, nunca se da por bueno. Con varios stacks, cada uno corre el suyo (`gate:tests:<stack>`).
   - **Criterios del manifiesto.** Cada criterio puede llevar `verify`: un comando que sale con 0 solo si el criterio se cumple. Solo se ejecuta si el manifiesto está `approval: approved`. Lo escribe el Analyst, que lee contenido no fiable (issues), así que una persona tiene que aprobarlo antes de que RADOME lo ejecute.
4. **Estados.** Código 0 es `PASS`. Otro código es `FAIL`. Un timeout (15 min por comando) o un comando que no existe son `BLOCKED`. `overall` es `PASS` solo si pasan todas las filas del informe. Los criterios opcionales que no se pudieron ejecutar no se incluyen en el informe. Los obligatorios sí, como `BLOCKED`.
5. **Cada comprobación emite un `gate.result` (`verify.<id>`) al terminar**, y el informe emite un `artifact.created` de tipo `evidence` con el SHA. Así el orquestador de F6 puede mover los workflows con ellos.

## Consecuencias
+ El gate de evidencia de `rad mr validate` ya se puede cumplir sin escribir JSON a mano, y `rad run verify` es la acción que ya sugería.
+ Lo que comprueba el runner se puede reproducir: el log de cada comando es el artefacto de su fila.
+ Un manifiesto que no ha aprobado una persona no ejecuta nada: un texto de una issue no puede colarse como comando.
− Los comandos se ejecutan con shell (los `.cmd` de pnpm y npm lo necesitan) y con los permisos de la persona: no hay aislamiento real. El entorno se llama `isolated-test` porque la política lo pide, pero hoy es el worktree de la tarea. El aislamiento de verdad (contenedor o usuario aparte) queda para F9.
− Las comprobaciones se ejecutan una detrás de otra. La ejecución en paralelo la hará el scheduler.

## Alternativas
- **Que el Verifier (un agente) escriba la evidencia:** lo descarta el propio contrato. Un agente puede equivocarse o ser inducido a escribir `PASS`.
- **Usar `pnpm check` como un único gate:** es más simple, pero no es portable entre stacks y no dice qué gate falla.
- **Ejecutar sin shell, como hace `Exec`:** obligaría a resolver los `.cmd` de Windows comando a comando. Como los comandos solo salen del kit o de un manifiesto aprobado, el shell es aceptable.
