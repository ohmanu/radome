<p align="center"><img src="docs/logos/radome-app-alpha.png" width="360" alt="RADOME"></p>

# RADOME

Ecosistema, stack de desarrollo y configurador de código para organizar y potenciar el trabajo de agentes de IA de programación: un workspace nativo con sesiones, terminal, visualizador de agentes, memoria compartida eficiente, flujo Git → MR verificado y orquestación configurable por stack.

> Estado: **fase de diseño**. Análisis, plan y marca listos para revisión; el desarrollo empieza en la fase F0.

- Documentación: [docs/](docs/README.md)
- Kit de orquestación (fuente canónica): [kit/](kit/README.md)
- Arranque en terminal: `py splash/radome_splash.py` (`--static`, `--fast`, `--braille`, `--no-color`, `--ascii`, `--size`)
- Propuesta de interfaz y marca: [docs/design/radome-propuesta.html](docs/design/radome-propuesta.html)
- Logotipos: [docs/logos/](docs/logos/) (app y terminal); `py splash/make_transparent_logos.py` genera las versiones sin fondo y `py splash/make_terminal_logo.py` el mapa del splash

```text
rad agents                    # agentes en modo terminal
rad agents --graphic          # vista esquemática
rad agents --graphic --cute   # oficina 16 bits
```
