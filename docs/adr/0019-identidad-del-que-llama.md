# ADR-0019 · Cada agente tiene su credencial y radomed decide por la conexión qué puede pedir

- **Estado:** Propuesta
- **Fecha:** 2026-12-19
- **Fase:** F9, entrega 1

## Contexto

Todos los clientes de radomed (la app, `rad`, `radome-memory`) se presentaban con el mismo token, el de `~/.radome/daemon.json`. Para saber si llamaba un agente, el daemon miraba el `agentRunId` de los parámetros. Un agente con shell podía ejecutar `rad flow approve`, o llamar sin `agentRunId`, y actuar como la persona. ADR-0011 dejó esta separación para la auditoría de seguridad de F9. La auditoría completa está en [docs/security/01-auditoria-seguridad.md](../security/01-auditoria-seguridad.md).

## Decisión

1. **Una credencial por ejecución de agente.**
   - radomed la genera al lanzar el agente (24 bytes aleatorios) y la guarda solo en memoria.
   - Se la da al motor en `RADOME_AGENT_CREDENTIAL` y a su `radome-memory` con `--credential`.
   - Se revoca cuando su proceso termina. Si un relevo (reanudar, compactar) ya lo sustituyó, la conserva el nuevo.
   - No se llama `*_TOKEN` porque Codex quita de sus shells las variables con TOKEN, KEY o SECRET.
2. **La conexión sabe quién es.** `daemon.hello` acepta el token de la persona o una credencial de agente, y devuelve `caller`: `{ kind: 'person' }` o `{ kind: 'agent', agentRunId }`.
3. **Una lista de lo que puede un agente** (`core/caller.ts`, `AGENT_METHODS`):
   - consultar;
   - usar la memoria;
   - ejecutar las comprobaciones de su tarea.

   Todo lo demás es de la persona. Es una lista de permitidos, así que un método nuevo es de la persona hasta que alguien lo añada. Un test comprueba que la lista solo nombra métodos que existen.
4. **Primero quién y luego qué.** Antes de validar los parámetros, una llamada de agente fuera de la lista se rechaza con `-32013` (`PolicyDenied`) y `data: { kind: 'policy', rule: 'person_only' }`, y queda registrada como `policy.denied`. En la CLI eso es el código de salida 8, como cualquier negativa de la política.
5. **Un agente es quien dice su credencial.** En las llamadas a la memoria, radomed sustituye el `agentRunId` por el de la conexión.
6. **Clientes:**
   - Si existe `RADOME_AGENT`, `rad` usa la credencial del agente; si falta, entra con un token vacío y explica por qué no entra. Nunca recurre al de la persona.
   - `radome-memory` lanzado para un agente hace lo mismo.
7. **El entorno de un agente se limpia de credenciales de forja** (`GH_TOKEN`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, `GLAB_TOKEN`…). Publicar va por radomed y su política.

## Consecuencias

- **Un contenido malicioso que convenza a un agente** de aprobar un gate, abrir una MR, escribir en una terminal o borrar memoria choca con radomed, no con el prompt. Además, queda constancia de cada intento.
- **La comprobación de `memory.forget` y `memory.edit`** (`m.agent`) ya no depende de lo que diga el agente.
- **El token de la persona sigue en `daemon.json`** con el mismo usuario de Windows. Un agente que lo lea a propósito puede conectarse como persona. Cerrarlo exige aislar a los agentes en otro usuario o un AppContainer, igual que el runner de verificación (ADR-0009). Queda abierto en la auditoría.
- **Tras reiniciar radomed**, las credenciales se pierden. Los agentes que siguieran vivos ya no entran, pero el daemon los pausa al apagarse y los relanza con credencial nueva.

## Alternativas

- **Un token de agente por sesión o por rol**, en lugar de por ejecución: sería más simple, pero un agente podría actuar como otro de su sesión y la credencial viviría más que el proceso.
- **Una lista de prohibidos** en lugar de permitidos: cada método nuevo nacería abierto a los agentes.
- **Pedir confirmación en la app** para cada acción de persona que llegue por la CLI: estorba a la persona en su propia terminal y no distingue nada que la credencial no distinga ya.
