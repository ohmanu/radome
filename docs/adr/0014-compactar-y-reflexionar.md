# ADR-0014 · `rad compact` reinicia al agente con su propio resumen y `rad reflect` convierte fallos repetidos en reglas y tareas

**Estado:** Propuesta · 2026-12-17

## Contexto
Hay dos bucles pendientes de F6:
- **RF-M0-05:** cuando el contexto de un agente pasa del umbral (`compact_at_context_pct: 85` en la política), resumirlo a memoria y reiniciarlo limpio. El HUD hasta ahora solo recomendaba pausar y reanudar.
- **RF-M3-09:** que un hallazgo recurrente se convierta en un check, una regla o una propuesta de skill.

Desde las entregas anteriores, RADOME ya registra como eventos los gates del runner, las denegaciones de la política, las ejecuciones BLOCKED y las revisiones.

## Decisión

### `rad compact`
1. **Resumen.** El agente escribe su propio resumen en su sesión del motor (`--resume`), en solo lectura y sin herramientas. Mientras tanto está en el estado `compacting`.
   - Lo que responde no se emite como `agent.message`. Así no sustituye su última respuesta, ni la revisión que está siguiendo `WorkService`, ni lo toma el scheduler por el final de su trabajo.
   - El coste sí se registra.
2. **Memoria.** El resumen se guarda como hecho de sesión en la memoria compartida (`memory.fact`) y en `agent.compacted`, junto con el contexto que tenía y si la compactación fue automática.
3. **Reinicio limpio.** El agente arranca de nuevo sin sesión del motor, con un brief nuevo: rol, mapa de conocimiento y su prompt original más el resumen. La proyección borra la sesión y el contexto y cuenta las compactaciones.
4. **Si el agente no puede resumir** (no tiene sesión del motor, el motor no está o el resumen falla), RADOME escribe el resumen con lo que sabe: la última respuesta, la última herramienta y el último error. Compactar nunca deja al agente parado.
5. **Automática.** Cuando el motor informa de un contexto igual o superior a `compact_at_context_pct`, el daemon compacta solo. Desde la CLI, `rad compact [agente]` lo hace a mano; sin agente, elige el de la sesión con más contexto. El HUD lo sugiere.

### `rad reflect`
1. **Señales del repositorio**, con `repo` = el checkout principal. Por eso `gate.result` y `policy.denied` llevan ahora `repo`:
   - los FAIL de los gates del stack en el runner (`verify.gate:*`; los criterios son de cada tarea y no se agrupan);
   - las denegaciones de la política, por regla;
   - las ejecuciones que pasan a BLOCKED, por estado y causa. La causa se normaliza: se quitan ids, números y comentarios, y lo que sigue a «:» solo se conserva si nombra gates;
   - los hallazgos BLOQUEANTE e IMPORTANTE de cada `review.md`, clasificados con un léxico pequeño y explicable: tests, seguridad, errores, contratos y datos.
2. **Patrón.** Lo que se repite al menos `--min` veces (3 por defecto) en al menos dos tareas, dentro de los últimos `--days` días (30). Una sola tarea con problemas no es un patrón del proyecto.
3. **Propuestas** con un id estable para cada patrón:
   - **Regla:** para un gate que falla a menudo («ejecuta `pnpm lint` antes de entregar») o una política que se choca una y otra vez.
   - **Check:** para un tema de revisión cuyo gate no tiene el stack, por ejemplo seguridad sin el gate `security`.
   - **Skill:** para BLOCKED repetidos en un estado (su skill) o un tema de revisión que el stack ya comprueba.
4. **`--apply`.**
   - Las reglas se añaden a `.radome/rules.md`, y `rad skills sync` las incluye en el bloque de instrucciones de todos los motores («Reglas aprendidas»). Solo añaden instrucciones, por eso se aplican directamente.
   - Los checks y las propuestas de skill tocan el stack o el kit, así que se abren como tareas locales (`chore`, etiqueta `reflect`) para una persona o para el Skill Maintainer.
   - `.radome/reflect.json` apunta lo aplicado para no volver a proponerlo.

## Consecuencias
- El contexto lleno deja de ser un punto muerto. El resumen queda en la memoria de la sesión, que otros agentes pueden consultar con `recall`.
- Si se compacta a mitad de una herramienta, el agente pierde ese paso. El prompt del reinicio le pide comprobar el estado del repositorio antes de seguir.
- `rad reflect` solo ve lo que se registró con `repo`. Quedan fuera los eventos anteriores a esta entrega y las denegaciones de `agent_write` (`rad ask`), que no tienen repositorio. El léxico de temas es deliberadamente corto: es mejor no agrupar que agrupar mal.
- Las reglas aprendidas se pueden editar o borrar a mano en `rules.md`; RADOME no vuelve a añadir una que ya aplicó.
