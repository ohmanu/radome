<p align="center"><img src="docs/logos/radome-logo.png" width="360" alt="RADOME"></p>

# RADOME

Ecosistema, stack de desarrollo y configurador de código para organizar y potenciar el trabajo de agentes de IA de programación: un workspace nativo con sesiones, terminal, visualizador de agentes, memoria compartida eficiente, flujo Git → MR verificado y orquestación configurable por stack.

> Estado: **F0 · Fundaciones**. Monorepo, contratos, validador de evidencia, kit validado, daemon con PTY y ventana de escritorio con terminal. Ver [plan por fases](docs/plan/03-plan-por-fases.md).

- Documentación: [docs/](docs/README.md)
- Kit de orquestación (fuente canónica): [kit/](kit/README.md)
- Arranque en terminal: `py splash/radome_splash.py` (`--static`), o `rad splash` en una terminal de RADOME
- Propuesta de interfaz y marca: [docs/design/radome-propuesta.html](docs/design/radome-propuesta.html)
- Logotipo: [docs/logos/radome-logo.png](docs/logos/radome-logo.png); `docs/logos/logo.png` es el águila sin letras (esquina de la app e iconos de Windows, `py splash/make_app_icons.py`); `py splash/make_logos.py` genera la versión de tinta y `py splash/make_terminal_logo.py` los logos del splash

## Instalar

Descarga `RADOME_x.y.z_x64-setup.exe` de las [Releases](https://github.com/ohmanu/radome/releases) y ejecútalo. Se instala para tu usuario, sin permisos de administrador. El instalador aún no está firmado: Windows avisará («Más información → Ejecutar de todas formas»).

- La app arranca `radomed` sola y avisa cuando hay una versión nueva.
- `rad` queda en el PATH de tu usuario: abre una terminal nueva para usarlo.

## Publicar una versión

```powershell
node scripts/version.ts 0.2.0
```

Haz commit, crea la etiqueta `v0.2.0` y súbela. El workflow `Release` deja un borrador con el instalador; la app ve la versión nueva cuando publicas el borrador. Lo necesita el secreto `TAURI_SIGNING_PRIVATE_KEY` del repositorio, con el contenido de `~/.tauri/radome-updater.key` ([ADR-0022](docs/adr/0022-instalador-y-actualizaciones.md)).

Para probar el instalador en local:

```powershell
pnpm sidecar; pnpm --filter @radome/desktop tauri build --config src-tauri/tauri.release.conf.json
```

## Desarrollo

Plataforma: **solo Windows 11**. Requisitos: Node 24+, pnpm 12, Rust estable (para la ventana de escritorio), Python 3.11+ (splash).

```powershell
pnpm install
```

```powershell
pnpm dev
```

`pnpm dev` arranca `radomed` y la ventana de RADOME (Tauri) con una terminal real. Sin Rust, `pnpm dev:web` sirve la misma interfaz en http://127.0.0.1:1420.

```powershell
pnpm check
```

`pnpm check` ejecuta formato, lint, tipos, reglas de arquitectura, validación del kit y tests (lo mismo que la CI). `pnpm e2e` prueba de punta a punta radomed, `rad`, una terminal real y la interfaz en Edge.

| Ruta | Contenido |
|---|---|
| `packages/protocol` | Contratos Zod: RPC, eventos, evidencia, kit → tipos y JSON Schema (`schemas/`) |
| `packages/core` | Dominio puro: validador de evidencia, máquina de estados de workflows, `mr-validate` |
| `packages/config` | Carga y validación del kit y de `.radome/` (`pnpm kit:check`) |
| `packages/daemon` | `radomed`: JSON-RPC sobre WebSocket loopback con token, host de PTY |
| `apps/desktop` | Tauri 2 + React: rail de sesiones, vistas, HUD y terminal xterm.js en tema e-ink |

## Comandos previstos

```text
rad agents                    # agentes en modo terminal
rad agents --graphic          # vista esquemática
rad agents --graphic --cute   # oficina 16 bits
```
