# Issue #5 · Los errores de las vistas muestran el código JSON-RPC

## Problema

En el escritorio, las vistas TAREAS, GIT, MR y MEMORIA (y también AGENTES, los toasts y el terminal) muestran los errores del daemon con el código JSON-RPC pegado al final, p. ej. «estás en main: valida desde la rama de la tarea o indica la MR (-32012)». Venía de `DaemonClient.receive`, que rechazaba con `new Error(\`${message} (${code})\`)`. Todas las vistas pintan `e.message` (`apps/desktop/src/hooks.ts:32`, `WorkViews.tsx:64…517`, `MemoryView.tsx:30…74`, `AgentsView.tsx:49`, `App.tsx:61/132/268`, `Terminal.tsx:173`), así que el sufijo llegaba a la persona. Lo que se pide: que el mensaje salga limpio y que el código siga disponible en el objeto de error.

**Estado en `base_sha` (03ed9b2):** ese commit ya trae el arreglo. Añade `DaemonError` (`apps/desktop/src/daemon-client.ts#DaemonError`), con `message` sin sufijo y `code` numérico, y `receive` rechaza con él. **No trae ningún test**: `apps/desktop/src/desktop.test.ts` solo cubre atajos y alertas. Lo que queda es fijar el comportamiento con un test de regresión y comprobar que ninguna otra ruta vuelve a meter el código en el texto.

## Alcance

**Dentro**
- Test de regresión de `DaemonClient` con un WebSocket falso (Node, sin jsdom). Debe cubrir que una respuesta `error` rechaza con un `DaemonError` cuyo `message` es exactamente el del daemon y cuyo `code` es el numérico, y que una respuesta `result` sigue resolviendo.
- Ajustes mínimos en `daemon-client.ts` solo si el test los pide (p. ej. exportar algo o mantener el `data` del error, ver preguntas).
- Revisar que ninguna vista arma el texto con `String(e)` o `${e}`: saldría «DaemonError: …» por el `name`. Hoy todas usan `e.message`.

**Fuera**
- Los mensajes del daemon (`packages/daemon/src/rpc-server.ts#toFailure`) y su redacción.
- El CLI (`apps/cli`): no aparece en la issue y la búsqueda no encontró sufijos `(${code})`.
- Mostrar el código en la UI (tooltip, detalle) o reaccionar a él por código.
- Errores que no vienen del daemon («sin conexión con radomed», «conexión cerrada»): siguen siendo `Error` normales.

## Supuestos
- Desde el punto de vista funcional, el arreglo de 03ed9b2 basta: ninguna vista añade el código por su cuenta.
- El entorno de test del escritorio es Node (`apps/desktop/vitest.config.ts`, sin `environment`). Se puede sustituir `globalThis.WebSocket` por un falso en el test sin tocar la configuración.
- «Código disponible para quien lo necesite» = `err.code` en `DaemonError`, con `err instanceof DaemonError` para distinguirlo.

## Riesgos
- **Bajo.** El cambio de producción ya está hecho y solo toca el texto. El riesgo está en el test: el WebSocket falso tiene que imitar bien `readyState`/`OPEN`, `onopen` y `onmessage` para que `connect` + `call` funcionen.
- Si alguien pinta `String(e)` en el futuro, saldría «DaemonError: …». El test no lo evita; queda señalado en la revisión.

## Preguntas abiertas
1. El arreglo ya está en `base_sha`, en la misma rama. ¿La tarea se limita a añadir el test y abrir la MR, o se esperaba partir de un base anterior a 03ed9b2?
2. ¿`DaemonError` debe conservar también `data` (p. ej. `{ kind }`, que `toFailure` envía en sesiones, proyectos, agentes y forja)? Hoy se descarta. Es útil para reaccionar por tipo, pero amplía el alcance. **Propuesta:** sí (ADR-0008 punto 4, plan paso 4, AC7 no obligatorio). Está pendiente de aprobación y se puede quitar sin afectar al resto.
3. ¿Se quiere el mismo trato en el CLI si algún día formatea errores RPC, o se deja para otra issue?
