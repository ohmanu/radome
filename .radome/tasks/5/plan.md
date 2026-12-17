# Plan · issue #5

Base: `03ed9b2`, que ya incluye `DaemonError`. El plan fija el comportamiento con tests y lo verifica. El único cambio de lógica es el del paso 4.

**Impacto arquitectónico (revisión del architect):** el cambio se queda en `apps/desktop`. No cambia `packages/protocol` (`RpcError` ya tiene `code`/`message`/`data?`) ni el daemon (`toFailure`), y respeta la regla de dependencias «los clientes solo importan `protocol`» (02-analisis-tecnico §3). Sí toca un contrato implícito que comparten los dos clientes, cómo se presenta un `RpcError`, que no estaba escrito y que el CLI ya cumple con `apps/cli/src/client.ts#RpcCallError`. Queda propuesto en `adr-draft.md` (ADR-0008). Unificar las dos clases en `protocol` queda fuera de esta issue.

## 1. WebSocket falso para los tests
- **Ficheros:** `apps/desktop/src/daemon-client.test.ts` (nuevo).
- **Qué:** clase `FakeWebSocket` con `static OPEN = 1`, `readyState`, `send` (guarda los frames), `close`, y los manejadores `onopen`, `onmessage`, `onerror` y `onclose`. También un helper `reply(obj)` que llama a `onmessage({ data: JSON.stringify(obj) })`. Se instala con `vi.stubGlobal('WebSocket', FakeWebSocket)` y se quita en `afterEach` (`vi.unstubAllGlobals`).
- **Helper:** `connected()`, que crea el `DaemonClient`, llama a `connect({port, token})`, dispara `onopen` y responde al `daemon.hello`.
- **Verifica:** el test de humo de `connect` resuelve el `hello`.

## 2. Error del daemon → mensaje limpio y código aparte (AC1, AC2)
- **Ficheros:** `apps/desktop/src/daemon-client.test.ts`.
- **Tests:**
  - `call('git.status', …)` + `reply({ id, error: { code: -32012, message: 'estás en main: …' } })`, y luego `rejects` con `message === 'estás en main: …'`, `not.toMatch(/\(-?\d+\)$/)`, `instanceof DaemonError`, `instanceof Error`, `code === -32012` y `name === 'DaemonError'`.
  - Otro código (p. ej. -32602) para no depender de un solo valor.

## 3. Rutas que no deben cambiar (AC3, AC4)
- **Ficheros:** `apps/desktop/src/daemon-client.test.ts`.
- **Tests:**
  - `reply({ id, result: {...} })` resuelve con ese resultado.
  - Una notificación `{ method, params }` llega al callback de `on()` y la función que devuelve `on()` lo desuscribe.
  - `call` sin conexión rechaza con `Error('sin conexión con radomed')`, que no es `DaemonError`.
  - `onclose` rechaza las pendientes con `'conexión cerrada'`.

## 4. Conservar `data` (AC7; pregunta abierta 2, propuesta en ADR-0008 punto 4)
- **Ficheros:** `apps/desktop/src/daemon-client.ts`, `apps/desktop/src/daemon-client.test.ts`.
- **Qué:** añadir `readonly data?: unknown` a `DaemonError` (`this.data = e.data`), con la misma forma que `RpcCallError` del CLI. Tests: uno con `error: { code: -32012, message, data: { kind: 'auth' } }` que comprueba `err.data` con `toEqual`, y otro sin `data` que da `undefined`. `message` y `code` no cambian.
- **Fuera:** mover la clase a `packages/protocol` o compartirla con el CLI. Si se quiere, va en otra issue (ver Alternativas del ADR).
- **Si la persona lo rechaza en la revisión:** se quitan el campo y su test. Los pasos 1–3 y 5–6 no dependen de esto.

## 5. Revisión de las vistas (AC5)
- **Ficheros:** solo lectura de `apps/desktop/src/**/*.tsx` y `hooks.ts`.
- **Verifica:** `grep -rnE "String\((e|err)\)|\\$\{(e|err)\}" apps/desktop/src` no devuelve nada, y todas las `.catch` usan `e.message`. El resultado se anota en la evidencia.

## 6. Verificación final (AC6)
- `pnpm typecheck && pnpm lint && pnpm test` (o `pnpm vitest run --project desktop` para iterar).
- Si se quiere comprobar a mano, el reproductor es: vista GIT en `main` → «validar» → el error sale sin «(-32012)».
- Evidencia según `kit/contracts/evidence.md`.
- Al cerrar la MR: decidir si `adr-draft.md` pasa a `docs/adr/0008-errores-rpc-en-clientes.md` (y se añade a `docs/adr/README.md`) o se queda solo como nota de la tarea. Mientras tanto no se toca `docs/adr/`.
