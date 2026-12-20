# ADR-0017 · La vista de memoria explora el índice, las relaciones de cada sección y quién la leyó

- **Estado:** Propuesta
- **Fecha:** 2026-12-18
- **Fase:** F7, entrega 3

## Contexto

Desde F4, la pestaña MEMORIA busca como lo haría un agente, lee una sección con sus relacionadas en forma de etiquetas y deja aprobar u olvidar hechos. Quedaba pendiente:
- RF-M6-08: explorar hechos, secciones y el grafo de relaciones, y editar entradas.
- RF-M6-07: ver los documentos más consultados.
- RF-M7-05: las marcas de «analizado», es decir, qué documentos consultó cada agente y cuándo.

## Decisión

1. **El índice da su vecindario** (`Knowledge.neighbours`). Ya calculaba las relacionadas, sin decir por qué. Ahora cada relación lleva su tipo:
   - `links`: la sección enlaza a esa otra;
   - `linked_by`: esa otra la enlaza;
   - `near`: está en el mismo fichero.

   Además devuelve los hechos vivos que citan su fichero, en el texto o en la evidencia. `related` es ahora la lista de esas secciones, sin cambios para el servidor MCP.
2. **Explorar sin buscar** (`Knowledge.outline`): los ficheros del índice con sus secciones y tokens y, para un fichero, sus secciones en orden.
3. **Quién leyó qué sale del registro de eventos** (`core/memory-usage.ts`), no del `query_log` del índice. Así se sabe quién leyó y cuándo, en todas las sesiones.
   - Una sección está **leída** cuando la memoria la sirvió entera (`read_section`).
   - Está **vista** cuando apareció en una búsqueda o entre las relacionadas.
   - Los lectores van de más reciente a más antiguo. Una persona, sin agente, figura como `persona`.
4. **Métodos nuevos:**
   - `memory.outline`;
   - `memory.graph`: el vecindario de una sección más sus lecturas. No se carga al presupuesto de nadie ni se registra como consulta;
   - `memory.usage`: las más leídas, o las de un fichero;
   - `memory.edit`: solo para personas. Reescribe el texto o la evidencia de un hecho, conserva su procedencia, actualiza la búsqueda de hechos y, si es de proyecto, el mapa. Emite `memory.fact` con la acción `edited`.
5. **La pestaña MEMORIA:**
   - **A la izquierda, tres modos:** BUSCAR, como hasta ahora; ÍNDICE (ficheros con filtro, luego sus secciones); y MÁS LEÍDAS (veces leída y vista, y quién la leyó y cuándo).
   - **A la derecha, la sección:** primero «Analizada por …», después un grafo de sus relaciones y por último el texto. El grafo lo coloca ELK, lo dibuja React Flow y se carga bajo demanda. La sección va en tinta, las que la enlazan a la izquierda y el resto a la derecha; los hechos que la citan, con borde discontinuo. Al pulsar una sección se abre.
   - **Los hechos** se pueden editar en línea: texto y evidencia, con Intro para guardar y Escape para cancelar.
6. **En DOCS**, cada documento dice quién lo analizó a través de la memoria: suma los lectores de sus secciones y muestra la fecha de la última lectura.

## Consecuencias

- **Lo que una persona lee en MEMORIA también cuenta como lectura de `persona`**, porque `memory.read` lo registra. Es fiel a lo que pasó, pero mezcla la revisión humana con el uso de los agentes. Por eso cada lector va con su nombre.
- **Los documentos que un agente abre con sus propias herramientas**, sin pasar por la memoria, no cuentan como analizados aquí. Sí salen en el grafo de agentes (ADR-0016), porque ahí se leen de `agent.tool`.
- **Con F7 terminada** quedan fuera: el diff en la línea temporal, el grafo de dependencias entre tareas, la línea temporal por sesión y la exportación a HTML o PDF (RF-M7-06).
