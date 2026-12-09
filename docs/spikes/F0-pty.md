# Spike F0 · PTY y terminal

| Campo | Valor |
|---|---|
| Fecha | 2026-12-09 |
| Plan | [F0 · Fundaciones](../plan/03-plan-por-fases.md#f0--fundaciones-y-spikes-2-sem) |
| Decisión afectada | [ADR-0002](../adr/0002-stack-typescript-tauri.md) |
| Resultado | **Viable.** Se mantiene node-pty en el daemon + xterm.js en la webview. |

## Pregunta

¿Funciona `node-pty` en Windows con el Node actual, y puede la ventana Tauri usar una terminal real servida por el daemon sin que la GUI sea dueña del proceso?

## Qué se construyó

- `packages/daemon` (`radomed`): JSON-RPC 2.0 sobre WebSocket en `127.0.0.1`, autenticación por token en `daemon.hello`, métodos `pty.spawn|write|resize|kill` y notificaciones `pty.data|exit`. La salida del PTY se agrupa cada 8 ms (o 32 KB) para no saturar la webview.
- Fichero de conexión `~/.radome/daemon.json` (puerto, token, pid; permisos 0600). La webview lo obtiene con el comando Tauri `daemon_info`; en modo navegador, con un middleware de Vite solo en desarrollo.
- `apps/desktop`: xterm.js 6 con tema e-ink, `FitAddon` + `ResizeObserver` → `pty.resize`.

## Resultados

| Prueba | Resultado |
|---|---|
| `node-pty` 1.1.0 en Windows 11 + Node 26.13 | Funciona con el binario N-API precompilado (`prebuilds/win32-x64`); no hace falta compilar. |
| Test de integración real (ConPTY) | `Write-Output "RADOME_$(6*7)"; exit 3` → salida `RADOME_42`, código 3. |
| Daemon ejecutado sin compilar (`node src/main.ts`) | OK con el *type stripping* de Node; obliga a `erasableSyntaxOnly` (sin *parameter properties* ni `enum`). |
| Interfaz en navegador conectada al daemon | Prompt de PowerShell, entrada, salida y redimensionado correctos. |
| Seguridad | Solo loopback; token por arranque; lista blanca de `Origin` (webview Tauri y localhost); CSP de Tauri limitada a `ws://127.0.0.1:*`. |

## Hallazgos

1. `node-pty` trae binario precompilado para Windows; su script de instalación solo lo comprueba (`allowBuilds` en `pnpm-workspace.yaml`). La app es solo para Windows, así que no hace falta compilar nada.
2. **ConPTY mantiene vivo el proceso** de Node tras terminar la shell si no se llama a `kill()`. El daemon mata los PTY al cerrar la conexión; los scripts sueltos deben salir explícitamente.
3. **`SIGTERM` desde otro proceso en Windows** termina sin ejecutar manejadores: el fichero de conexión queda obsoleto. El siguiente arranque comprueba que el pid está muerto y lo sobrescribe.
4. Los programas que pintan en «blanco» ANSI asumen fondo oscuro; en el tema e-ink `white` se asigna a un gris oscuro legible sobre papel.

## Pendiente (pasa a F1)

- **Sidecar**: hoy `pnpm dev` arranca el daemon junto a la ventana. Falta que Tauri lo lance si no está en marcha y empaquetarlo como binario único (Node SEA) para la versión instalable.
- **Reenganche**: los PTY mueren al cerrar la conexión. Con las sesiones persistentes de F1, la terminal debe sobrevivir a la GUI y reengancharse con su *scrollback*.
- Arranque bajo demanda desde `rad`.
