# ADR-0024 · El registro de eventos se limpia una vez, con copia previa, y no se relee en cada consulta

- **Estado:** Propuesta
- **Fecha:** 2026-12-27
- **Fase:** después de F9, rendimiento

## Contexto

El registro de eventos es append-only ([ADR-0001](0001-arquitectura-cliente-daemon.md)). Hasta la 1.1.0, la vista MEMORIA anotaba un `memory.query` cada vez que listaba los hechos y se refrescaba con cada `memory.query`: un bucle de uno cada 400 ms. En un registro real, 63 863 de 68 180 eventos eran eso. No aportan nada: son un `recall` sin agente, sin tema y sin resultados, y ninguna proyección los usa.

Además, el grafo de agentes, el uso de la memoria y el tablero releían el registro entero en cada petición. radomed tiene un solo hilo, así que las terminales esperaban mientras tanto (unos 100 ms con ese registro).

## Decisión

1. **Una limpieza, una sola vez por base de datos.** Al abrirla con `user_version = 0`, `SqliteEventStore` borra los eventos que cumplen **todas** estas condiciones: `memory.query`, `tool: recall`, consulta vacía, sin `agentRunId` y sin resultados. Después pone `user_version = 1` y compacta el fichero.
2. **Antes, una copia completa** al lado: `radome-antes-de-limpiar-<fecha>.db` (`VACUUM INTO`). RADOME no la borra. Para volver atrás: parar radomed, borrar `radome.db-wal` y `radome.db-shm`, y sustituir `radome.db` por la copia.
3. **Si algo falla, el registro se queda como estaba,** radomed arranca igual y lo intenta la próxima vez.
4. **Ninguna consulta que se repita sola lee el registro entero.** El grafo de agentes y el uso de la memoria se pliegan evento a evento; el tablero y la línea de tiempo piden solo sus tipos (`ofTypes`, con índice).

## Consecuencias

- Append-only sigue siendo la regla. Esta es la única excepción, y otra limpieza necesitaría su propio ADR.
- Los números de secuencia no se reutilizan: quedan huecos.
- radomed guarda en memoria lo que necesitan el grafo y el uso de la memoria: identificadores, rutas y contadores, no textos.
- `rad reflect` sí lee el registro entero: lo pide una persona y no se repite solo.

## Alternativas

- **Dejar los restos:** con el punto 4 ya no se releen en cada consulta, pero seguirían costando en cada arranque y 14 MB de disco.
- **Un comando para limpiar a mano:** nadie sabría que tiene que ejecutarlo.
- **Borrar por antigüedad:** perdería historia que sí se usa.
