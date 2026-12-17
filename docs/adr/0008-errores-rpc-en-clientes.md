# ADR-0008 · Errores RPC en los clientes: el mensaje es para personas, `code` y `data` para el código

**Estado:** Propuesta · 2026-12-10 · aplicada en el escritorio el 2026-12-17 (issue #5)

## Contexto
El contrato de errores del daemon ya existe en `packages/protocol/src/rpc.ts#RpcError` (`code`, `message`, `data?`) y en `#RpcErrorCode`. El daemon lo rellena en `packages/daemon/src/rpc-server.ts#toFailure`: `message` es el texto del error de dominio, `code` sale del tipo de error y en sesiones, proyectos, agentes y forja `data` lleva `{ kind }`. Lo que no está escrito en ningún sitio es qué hace un cliente con ese objeto.

Hoy cada cliente tiene su propia clase:
- CLI: `apps/cli/src/client.ts#RpcCallError` guarda `message`, `code` y `data`. `commands.ts` traduce `code` a códigos de salida y `main.ts` lo saca como `rpc` en `--json`.
- Escritorio: hasta 03ed9b2 rechazaba con `new Error(\`${message} (${code})\`)`, y el código acababa en pantalla (issue #5). 03ed9b2 añade `apps/desktop/src/daemon-client.ts#DaemonError`, con `message` y `code` pero sin `data`.

Las dos clases cumplen la misma función con formas distintas. Como nadie ha fijado la regla, el escritorio la rompió sin que nada lo detectara.

## Decisión
1. **`RpcError.message` es texto final para la persona.** Los clientes lo muestran tal cual: sin añadirle `code`, sin prefijos y sin `String(e)` (que antepone el `name`). Si hay que redactarlo de otra forma, se hace en el daemon (`toFailure` o el error de dominio), nunca en el cliente.
2. **`code` y `data` son para el código.** Todo cliente rechaza las respuestas `error` con una subclase de `Error` que expone `message`, `code: number` y `data: unknown` tal como llegan. Para reaccionar a un error se mira `code` o `data.kind`, nunca el texto.
3. **Los errores locales del cliente** («sin conexión con radomed», «conexión cerrada», `DaemonUnavailable`) siguen siendo `Error` normales o clases propias, distintas de la del error RPC, para que `instanceof` los separe.
4. **Alcance en #5:** `DaemonError` gana `readonly data?: unknown`, igual que `RpcCallError`. Así se responde la pregunta abierta 2 del brief. Hecho, con su test de regresión en `apps/desktop/src/daemon-client.test.ts`. Cada clase sigue en su app. Unificarlas en una sola clase compartida se deja para otra issue (ver Alternativas).

## Consecuencias
+ El escritorio y el CLI tratan los errores igual: la persona lee el mismo texto en las dos superficies (ADR-0001: clientes finos e intercambiables).
+ Las vistas podrán reaccionar por `kind` (p. ej. `ForgeErrorKind` `'auth'` o `'missing'` para pedir que se inicie sesión en `gh`/`glab`) sin analizar texto, sin tocar el protocolo.
+ El cambio de #5 se queda en `apps/desktop`. No cambia `packages/protocol` ni el daemon, y respeta la regla «los clientes solo importan `protocol`».
− Siguen existiendo dos clases casi iguales (`DaemonError`, `RpcCallError`) que pueden volver a separarse. El test de regresión de #5 fija el comportamiento del escritorio y los tests del CLI fijan el suyo.
− Nada obliga a cumplir el punto 1 en las vistas. Un `String(e)` nuevo volvería a mostrar «DaemonError: …». Queda en la revisión (paso 5 del plan) y, si se repite, se puede añadir una regla de lint.

## Alternativas
- **Clase compartida en `packages/protocol`** (p. ej. `RpcCallError` junto a `RpcError`): elimina el duplicado y ambos clientes ya pueden importarla. Se pospone porque `protocol` hoy solo tiene contratos Zod y tipos, porque tocaría `cli`, `desktop` y `protocol` en un arreglo de riesgo bajo, y porque abre el debate de qué clases de ejecución entran en `protocol`. Es la candidata natural si aparece un tercer cliente (TUI).
- **Dejar `DaemonError` sin `data`:** alcance mínimo, pero mantiene la divergencia con el CLI y con el contrato y obliga a reabrirlo en cuanto una vista quiera reaccionar por `kind`.
- **Formatear el código en el cliente solo para depurar** (tooltip o consola): fuera de alcance según el brief. Es compatible con esta decisión siempre que no forme parte de `message`.
