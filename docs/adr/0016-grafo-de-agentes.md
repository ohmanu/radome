# ADR-0016 · El grafo de agentes sale del registro de eventos y se dibuja con React Flow y ELK

- **Estado:** Propuesta
- **Fecha:** 2026-12-18
- **Fase:** F7, entrega 2

## Contexto

RF-M5-03 pide un modo gráfico de los agentes (`rad agents --graphic`): nodos-agente, artefactos y el flujo de traspasos en tiempo real. RF-M5-05 pide ver la memoria compartida y la documentación que consulta cada sesión, y RF-M5-07, ver en el detalle de un agente los documentos que leyó. El análisis técnico eligió React Flow (xyflow) con ELK.js para el dibujo y una proyección `workflowGraph` como fuente.

## Decisión

1. **La proyección `agentGraph` (`core/agent-graph.ts`) se calcula desde el registro de eventos**, sin estado nuevo en el daemon. Por eso sirve también para una sesión terminada. Contiene:
   - **Agentes**, con su rol, motor, modelo y estado actual (`agent.started`, `agent.state` y `agent.reassigned`). Si un agente arrancó en la carpeta de una tarea (su worktree, `workflow.started`), lleva esa tarea.
   - **Artefactos** (`artifact.created`): cada uno es del último agente que arrancó en la carpeta de su tarea antes de crearlo.
   - **Traspasos:** dentro de una tarea, el siguiente agente parte de lo que dejó el anterior. Si el anterior dejó artefactos, la arista sale de ellos; si no, sale del agente. Mientras el agente de destino trabaja, la arista está viva y se anima. Los agentes que alguien encarga a mano en el mismo proyecto son independientes y no se encadenan.
   - **Memoria compartida:** un nodo, con una arista a cada agente que la usó y los tokens que le sirvió (`memory.query`).
   - **Documentos consultados:** los Markdown que el agente leyó con una herramienta (`agent.tool`) o las secciones que la memoria le dio enteras (`read_section`). Los resultados de una búsqueda son candidatos, no lecturas, y no cuentan. Solo se dibujan los 12 más leídos.
2. **`agents.graph`** devuelve el grafo de una sesión (la enfocada si no se dice) o, con `all`, el de todas.
3. **AGENTES tiene dos modos, TABLA y GRAFO.** El modo se guarda por sesión. En GRAFO:
   - ELK coloca el grafo por capas, de izquierda a derecha, y solo vuelve a colocarlo cuando entran o salen nodos o aristas. Un cambio de estado no mueve ninguna caja.
   - React Flow lo dibuja en tinta. Un agente que trabaja lleva doble borde; uno seleccionado, fondo de tinta. Los artefactos tienen fondo de papel; la memoria, borde discontinuo.
   - Se abre con un zoom legible, no con todo encajado; se puede mover y alejar.
   - Al pulsar un agente se elige para el panel de detalle, que ahora también dice qué documentos consultó (RF-M5-07).
   - React Flow y ELK (~1,5 MB) se cargan la primera vez que se muestra un grafo.
4. **`rad agents --graphic`**, con la ventana de RADOME abierta, abre AGENTES en modo grafo: `view.open` acepta `mode` y emite `view.mode`. Sin ventana, imprime las cadenas de traspasos como texto (`analyst → [brief.md] [plan.md] → backend*`), cuántos agentes usaron la memoria y los documentos consultados. `--json` devuelve el grafo.

## Consecuencias

- El grafo de todas las sesiones, con decenas de agentes, es grande: se lee por partes, moviéndose por él. Agrupar por tarea o por sesión es una mejora posible.
- Las lecturas de documentos dependen de que el motor informe la herramienta y su objetivo. Los que no lo hacen solo aparecen por lo que les sirve la memoria.
- La oficina 16 bits (`--cute`) y la galería de skins (`--skins`) siguen en F8.
