# RADOME · Plan de desarrollo por fases

| Campo | Valor |
|---|---|
| Fecha | 2026-12-08 |
| Base | [Análisis funcional](../analysis/01-analisis-funcional.md) · [Análisis técnico](../analysis/02-analisis-tecnico.md) |
| Método | Spec-driven + TDD; cada fase termina en una versión utilizable y una demo |

Estimaciones en semanas de una persona apoyada por agentes; son orientativas y se recalibran al cerrar cada fase.

```mermaid
gantt
  title RADOME · Roadmap
  dateFormat YYYY-MM-DD
  axisFormat %d %b
  section Fundaciones
  F0 Fundaciones y spikes        :f0, 2026-12-14, 2w
  section Núcleo
  F1 Daemon + rad + sesiones     :f1, after f0, 3w
  F2 Proveedores + agentes (TUI) :f2, after f1, 3w
  section Producto
  F3 Shell de escritorio + HUD   :f3, after f2, 3w
  F4 Memoria compartida          :f4, after f2, 3w
  F5 Git, tareas y MR            :f5, after f3, 3w
  F6 Orquestación completa       :f6, after f5, 3w
  section Visual
  F7 Visor gráfico + docs        :f7, after f6, 2w
  F8 Oficina 16 bits             :f8, after f7, 3w
  section Cierre
  F9 Endurecimiento y 1.0        :f9, after f8, 2w
```

---

## F0 · Fundaciones y spikes (2 sem)

**Objetivo**: eliminar incertidumbre técnica y dejar el monorepo listo.

| Entregable | Detalle |
|---|---|
| Monorepo | pnpm + Turborepo, TS estricto, ESLint/Prettier, Vitest, dependency-cruiser, Changesets. |
| CI | GitHub Actions en Windows: lint, typecheck, test, arquitectura. |
| Spike proveedores | Ejecutar Claude Code, Codex CLI y Copilot CLI en modo programático; capturar eventos y uso de tokens; confirmar login por suscripción y revisar términos de uso. Resultado: actualización de ADR-0003. |
| Spike PTY | `node-pty` en Windows + xterm.js en Tauri; empaquetado del daemon como sidecar. |
| Spike memoria | FTS5 + sqlite-vec + embeddings ONNX en Windows; medir latencia e indexado. |
| Splash | `splash/radome_splash.py` (hecho en esta fase de diseño). |
| Kit | `kit/` validado con esquema Zod; tests del validador de evidencia en CI. |

**Criterio de salida**: los tres spikes con informe y decisión; CI verde; `pnpm dev` arranca una ventana vacía con terminal funcional.

**Estado (2026-12-09)**: **F0 cerrada.** Spikes con informe y decisión, CI verde en Windows y `pnpm dev` con terminal.

| Entregable | Estado |
|---|---|
| Monorepo, lint, Vitest, dependency-cruiser, Changesets | Hecho |
| CI (Windows) | Hecho. El 2026-12-09 se quitaron macOS y Linux: la app es solo para Windows |
| Kit validado con Zod (`pnpm kit:check`) y validador de evidencia en TS con paridad con el de Python | Hecho |
| Spike PTY | Hecho · [informe](../spikes/F0-pty.md). Pasan a F1 el sidecar empaquetado y el reenganche de terminales |
| Ventana con terminal funcional (`pnpm dev`) | Hecho |
| Spike proveedores | Hecho · [informe](../spikes/F0-proveedores.md). Claude, Copilot y Codex viables con condiciones (ADR-0003); Codex se verificó en F2 |
| Spike memoria | Hecho · [informe](../spikes/F0-memoria.md). Híbrida p95 4,3 ms; embeddings fuera del daemon (ADR-0004) |

## F1 · Núcleo: daemon, `rad` y sesiones (3 sem)

| Entregable | Detalle |
|---|---|
| `packages/protocol` | Contratos Zod de RPC, eventos y artefactos; JSON Schema exportado. |
| `packages/core` | Sesión, tarea, máquina de estados genérica, políticas (puro, ≥ 90 % cobertura). |
| `packages/daemon` | JSON-RPC sobre WebSocket loopback con token; event store SQLite; ciclo de vida (arranque bajo demanda desde `rad`). |
| `apps/cli` | `rad init`, `rad doctor`, `rad session *`, `rad status`, `rad config *`, `rad splash`, `rad completion`; `--json` y códigos de salida. |
| `packages/config` | Carga y validación de `.radome/radome.yaml`, composición de perfiles de stack. |

**Criterio de salida**: `rad init --stack node-ts` genera `.radome/` válido; las sesiones persisten entre reinicios; `rad doctor` detecta dependencias.

**Estado (2026-12-09)**: **criterio de salida cumplido.** Se comprobó de punta a punta: `rad init`, sesiones tras `rad daemon restart` y `rad doctor` en este equipo. `pnpm check` pasa con 85 tests; la cobertura de `core` es del 100 % en líneas.

| Entregable | Estado |
|---|---|
| `protocol` | Hecho. Sesiones, terminales (`pty.list/attach/detach`), `project.*`, `doctor.run`, `daemon.status/shutdown`, `events.list` y la notificación `rad.event` |
| `core` | Sesiones como proyección pura de eventos (crear, renombrar, cerrar, enfocar; ids estables y nunca reutilizados). La máquina de estados ya existía desde F0. **Tarea y políticas pasan a F3**, donde se usan por primera vez |
| `daemon` | Hecho. Event store SQLite (`~/.radome/radome.db`, WAL); las sesiones se reconstruyen al arrancar. Las terminales son del daemon: sobreviven al cierre de la ventana, se reenganchan con su scrollback y mueren al cerrar su sesión. `rad` lo arranca bajo demanda |
| `apps/cli` | Hecho. `rad init`, `doctor`, `session new/list/switch/close/rename`, `status`, `config show/get/set/validate/path`, `daemon start/stop/restart/status`, `splash` y `completion powershell`. Todos con `--json` y códigos de salida (0 OK, 1 uso, 2 daemon, 3 validación, 4 no encontrado, 5 conflicto, 10 interno). Normaliza `rad -session -list` (ADR-0006) |
| `config` | Hecho. Carga y valida `.radome/radome.yaml`, detecta el stack, compone perfiles y `config set` conserva los comentarios |
| Escritorio | La barra lateral muestra las sesiones del daemon y sigue en vivo a `rad session new/switch/close`. Cada sesión tiene su terminal |
| Sidecar empaquetado | **Pasa a F7** (instalador): en desarrollo, `rad` arranca el daemon con Node |

## F2 · Proveedores y agentes en terminal (3 sem)

| Entregable | Detalle |
|---|---|
| `packages/providers` | Adaptadores Claude, Codex, Copilot con interfaz común + *fake engine* para tests. |
| Comandos | `rad engine list|login|status|use`, `rad ask [@rol]`, `rad agent pause|resume|stop|reassign`. |
| Telemetría | Eventos `agent.*` normalizados; contexto por agente (real o estimado "~"). |
| `rad agents` | TUI (Ink) en vivo: tabla de agentes, barras de contexto, log de eventos. |
| Asignación por rol | Motor y modelo por rol desde configuración. |

**Criterio de salida**: lanzar un agente de cada motor sobre un repo de prueba y verlo en `rad agents` con su contexto.

**Estado (2026-12-09)**: **criterio de salida cumplido.** En un repo de prueba se lanzó un agente con cada motor: Claude Code, Copilot CLI y Codex CLI. Los tres aparecen en `rad agents` y `rad agent list` con su contexto: el de Claude es real (40k de 1M); los de Copilot (~41k de 200k) y Codex (~52k de 272k) son estimados. Con Claude y con Codex se probó también pausar y reanudar sobre la misma sesión del motor. `pnpm check` pasa.

| Entregable | Estado |
|---|---|
| `packages/providers` | Hecho. Adaptadores de Claude Code, Codex CLI y Copilot CLI con una interfaz común y un *fake engine*. Tests de contrato contra salidas reales saneadas de Claude 2.1.330, Copilot 1.0.105 y Codex 0.175.0. Sin shell: los `.cmd` de npm se abren como `node script.js`. Los agentes son de solo lectura salvo `--write` |
| Comandos | Hecho: `rad engine list/status/use/login`, `rad ask [--role rol]` (en streaming, Ctrl+C lo detiene, `--detach`) y `rad agent pause/resume/stop/reassign`. Pausar detiene el proceso; reanudar lo relanza sobre la misma sesión del motor; reasignar pasa la tarea y la última respuesta a otro motor |
| Telemetría | Hecho. Eventos `agent.*` normalizados y guardados en el registro de eventos; contexto real o estimado («~»); uso de tokens acumulado; ventanas de 5 h y 7 días de Claude (`engine.limits`); *premium requests* de Copilot |
| `rad agents` | Hecho. Vista en vivo con Ink: tabla, barras de contexto, uso de la suscripción y registro de eventos; teclas para pausar, reanudar y detener. Fuera de un terminal imprime la tabla |
| Asignación por rol | Hecho. `engines.roles` en `radome.yaml` (`rad engine use <motor> --role <rol>`); el objetivo del rol sale de `kit/roles.yaml` |
| Codex CLI | Hecho. Verificado con Codex CLI 0.175.0 y la sesión de ChatGPT: `codex exec --json` y `codex exec resume`. Codex no informa del modelo ni de la ventana de contexto |
| Fallback de motor (RF-M2-07) | ~~Pasa a F5, con el orquestador.~~ Hecho en F6: el scheduler pasa a otro motor instalado. A mano sigue `rad agent reassign` |

## F3 · Shell de escritorio y HUD (3 sem)

| Entregable | Detalle |
|---|---|
| `apps/desktop` | Tauri 2: sesiones (vertical), vistas (horizontal), terminal xterm.js conectada al PTY del daemon. |
| HUD | % de contexto, agentes activos y motor/modelo, colores por umbral. |
| Design system | `packages/ui` con tokens de marca, componentes base, tema "radome-eink" (tinta sobre papel, IBM Plex Mono), alto contraste. |
| Splash | Ejecución al arranque en la primera terminal; fallback estático. |
| Paleta | `Ctrl+K`, atajos, notificaciones de `BLOCKED`/aprobación. |
| `rad open` | Abrir vistas/apps en pestañas de la sesión. |

**Criterio de salida**: uso diario posible: varias sesiones con terminales, HUD en vivo, `rad agents` en una pestaña.

**Estado (2026-12-09)**: **criterio de salida cumplido en la vista web de la app** (Vite + radomed reales). Se probó con dos sesiones, cada una con sus terminales. Desde la terminal se lanzaron agentes con `rad ask` y el HUD y el rail los siguieron en vivo. La vista AGENTES se abrió desde la paleta y `rad open git log` abrió una pestaña. También se probaron el splash animado y el estático, el alto contraste y los avisos de agente terminado. También se abrió la ventana nativa (`pnpm tauri dev`): terminal, paleta y avisos funcionan igual. Las notificaciones del sistema llegan al centro de notificaciones de Windows; en desarrollo aparecen como «Windows PowerShell», porque el ejecutable sin instalar no tiene identidad propia, y el banner depende de la configuración de Windows (por ejemplo, «No molestar»). La paleta tiene «Probar la notificación del sistema». `pnpm check` pasa.

| Entregable | Estado |
|---|---|
| `apps/desktop` | Hecho. Las pestañas de cada sesión (terminales y vistas propias) viven en el daemon como eventos `view.opened/closed/focused`: sobreviven a reinicios y `rad open` las crea desde cualquier terminal. Cada terminal tiene su shell; al cambiar de pestaña sigue montada, al cambiar de sesión se reengancha con su historial. Las terminales de RADOME tienen `rad` en el PATH (`~/.radome/bin/rad.cmd`) |
| HUD | Hecho. `CTX` del agente con más contexto de la sesión, barra sólida/rayada/`signal` por umbral (60 %, 85 %), `AGT` con los que trabajan y los que piden atención, e insignias de motor; al pasar el ratón, el desglose por agente. Por encima del 85 % sugiere `rad compact`, que el daemon también ejecuta solo (F6) |
| Design system | Hecho. `packages/ui`: tokens de marca (CSS y TypeScript, con un test que los mantiene iguales), tema `radome-eink` y alto contraste `radome-eink-hc` (≥ 7:1, también con `prefers-contrast: more`), marcas de estado, barra de contexto, insignias de motor, avisos y paleta. Solo depende de `protocol` (regla de arquitectura nueva) |
| Splash | Hecho. La primera terminal de la ventana ejecuta `splash/radome_splash.py` antes del prompt; si no hay Python, o la shell ya estaba en marcha, sale la versión estática. `ui.splash: false` lo desactiva |
| Paleta | Hecho. `Ctrl+K` con acciones, sesiones, vistas y los comandos `rad` (los escribe en la terminal). Atajos `Ctrl+1…9`, `Alt+1…9`, `Ctrl+Shift+N/T/W`. Avisos de agente bloqueado, a la espera, fallido o terminado, con marca en el rail y notificación del sistema opcional (plugin de Tauri). Los atajos aún no son configurables |
| `rad open` | Hecho. `rad open agents`, `rad open` (terminal nueva) y `rad open <app> [args]` (la app en una pestaña nueva). Sin ventana de RADOME abierta, la app se ejecuta en la terminal actual |
| Pendiente | ~~La rama git en el rail~~ (hecho en F5); vistas desacoplables y paneles divididos (RF-M0-09, opcional); ver las notificaciones con el nombre de RADOME, con la app instalada (F9, instaladores) |

## F4 · Memoria compartida (3 sem, en paralelo con F3)

| Entregable | Detalle |
|---|---|
| `packages/knowledge` | Troceado por secciones, FTS5 + sqlite-vec + RRF, watcher incremental, mapa de símbolos (tree-sitter). |
| `INDEX.md` | Generación automática del mapa de conocimiento (≤ 2 k tokens). |
| `packages/mcp-memory` | Servidor MCP: `search`, `read_section`, `related`, `remember`, `recall`; presupuesto por respuesta. |
| Integración | Inyección del servidor MCP en cada agente; eventos `memory.query`. |
| CLI | `rad memory search|show|remember|forget|reindex|stats`. |
| Métricas | Tokens servidos vs. corpus; consultas sin resultado. |

**Criterio de salida**: en una tarea de prueba, el contexto inicial del agente ≤ 6 k tokens y p95 de búsqueda < 150 ms.

**Estado (2026-12-09)**: **criterio de salida cumplido** sobre el propio repositorio de RADOME (213 ficheros, 1 119 secciones, ~167 k tokens). Se indexa en 0,5 s y los vectores tardan ~40 s, en segundo plano. Se lanzaron agentes reales con `rad ask --role analyst` en Claude, Copilot y Codex. Los tres usaron `radome-memory` (`search` y `read_section`) y citaron la sección exacta. El arranque del agente (rol, objetivo, mapa e instrucción) ocupa **~1,6 k tokens**, frente a un límite de 6 k. La memoria les sirvió entre 290 y 700 tokens por pregunta. Con 20 búsquedas desde un daemon recién arrancado, la búsqueda híbrida dio **p50 6,6 ms y p95 8,4 ms**, frente a un límite de 150 ms. Mientras el modelo de embeddings carga, la búsqueda responde solo con BM25 y no espera al modelo. `pnpm check` pasa y `knowledge` tiene un 95 % de cobertura de líneas.

| Entregable | Estado |
|---|---|
| `packages/knowledge` | Hecho. Troceado de Markdown por encabezados (niveles 1-4, con ruta de títulos y anclas al estilo GitHub). Troceado de código por símbolo con tree-sitter (`@vscode/tree-sitter-wasm`: declaraciones de primer nivel y métodos como `Clase.método`, con su comentario de documentación). FTS5 (BM25 con pesos y sin acentos) más sqlite-vec, fusionados con RRF. Los embeddings `multilingual-e5-small` se calculan en un proceso hijo, que se descarga tras 10 min sin uso. El reindexado es incremental por hash de sección y las secciones sin cambios conservan su vector. El watcher de ficheros (`fs.watch` recursivo, 500 ms) solo reindexa los ficheros que tocas. El índice vive en `.radome/memory/` y no se versiona |
| `INDEX.md` | Hecho. Mapa por áreas (docs, ADR, paquetes) que va perdiendo detalle hasta caber en 2 k tokens (~1,5 k en este repo). Se inyecta en el arranque del agente |
| `packages/mcp-memory` | Hecho. Servidor MCP por stdio (`search`, `read_section`, `related`, `remember`, `recall`). No abre el índice: habla con radomed por RPC, como un cliente más (regla de arquitectura nueva). Cada respuesta tiene un presupuesto: 1,5 k tokens para `search` y 4 k para `read_section`. Cada agente tiene además un total de 20 k (`memory.budget`) |
| Integración | Hecho. Claude (`--mcp-config` y `--allowedTools`), Copilot (`--additional-mcp-config` y `--allow-tool`) y Codex (`-c mcp_servers…`, con aprobación automática porque `exec` no puede preguntar). Las herramientas de cada rol salen de su definición. Los agentes solo recuerdan en la memoria de la sesión; aprobar para el proyecto u olvidar es cosa de la persona. Hay eventos `memory.query`, `memory.indexed` y `memory.fact`; `agent.started` lleva los tokens del arranque |
| CLI | Hecho. `rad memory search|show|map|remember|recall|forget|promote|reindex|stats`, más la vista MEMORIA del escritorio: búsqueda, lectura con secciones relacionadas, hechos con Aprobar y Olvidar, y huecos de documentación. El HUD y la vista AGENTES muestran los tokens servidos por la memoria (`MEM`) y los del arranque |
| Métricas | Hecho. `rad memory stats`: corpus frente a tokens servidos, p50 y p95, consultas sin resultado (huecos), secciones más leídas y hechos |
| Pendiente | ~~Un conjunto de evaluación con consultas reales de agentes para ajustar los pesos~~ (hecho tras la 1.0: `pnpm bench:relevance` saca los casos de lo que los agentes buscan y leen, más 19 a mano; con 23 casos, la híbrida da recall@5 0,74 y MRR 0,61, y ningún juego de pesos mejora más de 0,02, así que se quedan los de siempre); ~~medir en un repositorio de ≥ 5 000 ficheros~~ (5 000 ficheros y 20 000 secciones: indexa en 5 s, búsqueda p95 27 ms léxica y 50 ms híbrida, reindexar un fichero 0,1 s; `pnpm check` lo vigila); ~~más gramáticas de tree-sitter (Go, Java, C#)~~ (hecho) |

## F5 · Git, tareas y MR (3 sem)

| Entregable | Detalle |
|---|---|
| `packages/git` | git, worktrees, gh/glab; normalización GitHub/GitLab. |
| Vista Git | Grafo de ramas (canvas, carriles), ahead/behind, worktrees, MR asociados. |
| Selector de tareas | Issues filtrables + tareas locales; `rad task list|pick|show|new`. |
| Rama y análisis | `rad branch new <tarea>` (rama + worktree + sesión); `rad analyze <tarea>` (Analyst/Architect). |
| MR | `rad mr create` con plantilla y evidencia; `rad mr validate` paso a paso (workflow `mr-validate`); `rad mr review`. |

**Criterio de salida**: de issue a MR en borrador en el propio repo de RADOME sin salir de la aplicación.

**Estado (2026-12-10)**: **criterio de salida cumplido** en el propio repo de RADOME, sin salir de la vista web de la app. Se creó la issue [#5](https://github.com/ohmanu/radome/issues/5): los errores de las vistas mostraban el código JSON-RPC. En TAREAS, «Crear rama y sesión» creó `fix/5-…` (tipo `fix` por la etiqueta `bug`), su worktree y una sesión, y el rail mostró la tarea y la rama. Tras el commit del arreglo, la vista MR enseñó la vista previa, y con la confirmación subió la rama y abrió la [MR #6](https://github.com/ohmanu/radome/pull/6) en borrador, con «Closes #5». «Validar paso a paso» recorrió los siete pasos sobre el último commit: conflictos y secretos en PASS; CI en curso; evidencia, revisión, alcance y aprobación bloqueados, cada uno con su siguiente acción. RADOME no fusiona: la MR queda para una persona. El recorrido destapó y corrigió cuatro fallos: el slug de la rama ahora se corta entre palabras, «1 fichero» va en singular, la línea de CI se actualiza al validar y la cabecera ya no se desborda. El flujo completo, con el análisis y la revisión, pasa también en los tests del daemon y de la CLI. `pnpm check` pasa; `core` tiene un 99,6 % de cobertura de líneas y `git` un 97 %. Decisión en [ADR-0007](../adr/0007-forjas-gh-glab-worktrees.md).

| Entregable | Estado |
|---|---|
| `packages/git` | Hecho. `GitRepo` (estado por porcelain v2, ramas con ahead/behind y remota borrada, worktrees, log topológico, `merge-tree` para conflictos, diff y push) y adaptadores `gh`/`glab` normalizados a `Task`, `MergeRequest` y `CheckRun`. Tareas locales en `.radome/tasks/L<n>/task.md`. `glab` solo se ha probado con respuestas grabadas |
| Vista Git | Hecho. Grafo en canvas por carriles (`layoutGraph` en `core`), ramas con ahead/behind y su MR, worktrees, remotas opcionales. La rama y la tarea de cada sesión se ven en el rail. `rad branch graph` dibuja el mismo grafo en texto |
| Selector de tareas | Hecho. Vista TAREAS con filtros (búsqueda, etiqueta, hito, persona, estado, origen) y `rad task list|show|new|pick`; `pick` sin argumento pregunta en la terminal. La tarea de la sesión sale en `rad status` |
| Rama y análisis | Hecho. `rad branch new` (rama `tipo/<id>-<slug>`, worktree en `.radome/worktrees/`, sesión) y `rad analyze` (Analyst con escritura; `--architect` lo encadena). Los artefactos se registran al terminar |
| MR | Hecho. `rad mr create` con plantilla, tarea enlazada y evidencia; vista previa y publicación solo con confirmación (`--yes`, el botón o la respuesta). `rad mr validate` emite un `gate.result` por paso; `rad mr review` lanza un revisor de solo lectura y deja `review.md` atado al commit; `--publish` lo comenta en la MR. Código de salida 7: necesita tu aprobación |
| Pendiente | Con el orquestador de F6: ~~evidencia (`rad run verify`)~~ (hecho en F6), ~~manifiesto obligatorio~~ (sin manifiesto válido no se lanza ningún worker ni RADOME hace commit) y ~~fallback de motor (RF-M2-07)~~ (hecho en F6) |

## F6 · Orquestación completa (3 sem)

| Entregable | Detalle |
|---|---|
| Motor de workflows | `feature`, `bug`, `spike`, `refactor` desde `kit/workflows`; gates y aprobaciones. |
| Scheduler | Workers paralelos, presupuesto, reintentos, `BLOCKED`/`FAILED`, cola de aprobaciones. |
| Evidencia | Validador TS (portado de `check_evidence.py`), runner de verificación por perfil de stack. |
| Skills | `rad skills list|add|sync|pin|remove`; packs Addy Osmani y Emil Kowalski fijados por commit; adaptadores generados (`CLAUDE.md`, `AGENTS.md`, `copilot-instructions.md`). |
| Política | Enforcer en el daemon; tests de cada prohibición. |
| `rad compact`, `rad reflect` | Compactación de contexto y bucle de mejora. |

**Criterio de salida**: una feature real de RADOME recorre `NEW → READY_FOR_MR` con dos workers, evidencia válida y revisión independiente. Guion de la demo: [demo-f6.md](demo-f6.md).

**Estado (2026-12-18)**: hecha. La fase se partió en seis entregas, en este orden: los gates de los workflows necesitan resultados reales antes de poder moverse.

| Entrega | Estado |
|---|---|
| 1 · Runner de verificación y evidencia | Hecho. `rad run verify [tarea]` (RPC `run.verify`) ejecuta sobre HEAD los gates del perfil de stack (`compile`, `lint`, `tests`…) y el `verify` de cada criterio del manifiesto, este último solo si el manifiesto está aprobado. Escribe `evidence.json` atado al SHA con un log por fila, emite un `gate.result` por comprobación y se niega a verificar con cambios sin commitear. El gate de evidencia de `rad mr validate` ya se cumple sin escribir JSON a mano. Decisión en [ADR-0009](../adr/0009-runner-de-verificacion.md) |
| 2 · Aplicador de políticas | Hecho. El daemon consulta `core/policy.ts` antes de cada push, MR, comentario, agente con escritura y comando del runner. Las diez prohibiciones de `policy.yaml` tienen un control y un test cada una. Cada negativa queda registrada como `policy.denied`, con el error RPC `-32013` (`data.kind: 'policy'`) y el código de salida 8. `rad mr validate` tiene un paso nuevo, `policy`: los cambios en CI, política, gates o tests esperan a que una persona apruebe la MR, y los ficheros de secretos son `FAIL`. L0 es solo lectura. Decisión en [ADR-0010](../adr/0010-aplicador-de-politicas.md) |
| 3 · Workflows en el daemon | Hecho. `rad flow start|status|list|advance|approve|reject` sobre los workflows `feature`, `bug`, `spike` y `refactor` (los dos últimos, nuevos en el kit). Cada tarea tiene una ejecución persistente, proyectada desde `workflow.started`, `workflow.transition` y `approval.*`. Los gates se evalúan con la evidencia del runner, la revisión, la CI de la MR y el manifiesto. Lo que el daemon no sabe comprobar lo confirma una persona, y una persona no puede anular un gate que sí comprueba. `advance` solo avanza con resultados: un FAIL reintenta y, al agotar los reintentos, BLOCKED. `rad flow list` es la cola de aprobaciones. Decisión en [ADR-0011](../adr/0011-workflows-en-el-daemon.md) |
| 4 · Scheduler | Hecho. `rad flow run|stop` deja que el daemon mueva la tarea: lanza el Analyst, el worker, el runner, la revisión o el push según lo que falte, hace el commit de lo que deja el worker si cae dentro del alcance y pregunta a una persona por el alcance y por la MR. Lanza un trabajo por estado y visita; si no basta, BLOCKED. Hasta `max_parallel_workers` trabajos a la vez, con presupuesto del manifiesto o de la política. Un agente que falla pasa a otro motor instalado (RF-M2-07). Decisión en [ADR-0012](../adr/0012-scheduler.md) |
| 5 · Skills | Hecho. `rad skills list|add|sync|pin|remove`. Las skills se instalan en `.radome/skills/<pack>/` y se versionan. Cada pack se fija a un commit en `radome.yaml` y un sha256 por skill queda en `skills.lock.yaml`. Se instalan solo las que usan los roles, los stacks y los workflows. Una skill editada a mano detiene `sync` (`--force` la restaura), y `pin` muestra qué cambia. `sync` genera el bloque de instrucciones en `CLAUDE.md`, `AGENTS.md` y `.github/copilot-instructions.md`, y copia las skills a `.claude/skills/`. Decisión en [ADR-0013](../adr/0013-skills-fijadas-y-adaptadores.md) |
| 6 · `rad compact`, `rad reflect` | Hecho. `rad compact [agente]`: el agente resume su trabajo en su sesión del motor, el resumen va a la memoria de la sesión y el agente se reinicia limpio con él. Si no puede resumir, el resumen lo escribe RADOME. Se compacta solo al llegar a `compact_at_context_pct`. `rad reflect` agrupa lo que se repite en dos o más tareas: gates del runner, denegaciones de la política, BLOCKED y temas de revisión. Con `--apply`, las reglas van a `.radome/rules.md` y a los adaptadores, y los checks y propuestas de skill se abren como tareas. Decisión en [ADR-0014](../adr/0014-compactar-y-reflexionar.md) |
| Demo de salida | Hecha el 18-12-2026. Dos features reales en paralelo, cada una con su worker: [#7](https://github.com/ohmanu/radome/issues/7) (aviso de `[skip ci]` en la vista previa de la MR) y [#8](https://github.com/ohmanu/radome/issues/8) (skills del rol en el brief). Las dos llegan a `READY_FOR_MR` con la CI en verde y evidencia y revisión independiente del mismo commit: MR [#9](https://github.com/ohmanu/radome/pull/9) y [#10](https://github.com/ohmanu/radome/pull/10). Por el camino salieron ocho fallos de RADOME, ya corregidos. Detalle, cifras y pendientes en [demo-f6.md](demo-f6.md#resultado) |

## F7 · Visor gráfico y documentación (2 sem)

| Entregable | Detalle |
|---|---|
| `rad agents --graphic` | React Flow + ELK: roles, artefactos, handoffs animados, memoria y docs consultados. |
| `rad docs` | Visor Markdown con Mermaid, Shiki, callouts, índice; tablero y timeline de tareas; diagramas autogenerados. |
| Vista de memoria | Explorar hechos, secciones y relaciones. |

**Estado (2026-12-18)**: hecha. Tres entregas: el visor de documentación, el grafo de agentes y la vista de memoria ampliada. Fuera de F7: el diff dentro de la línea temporal, el grafo de dependencias entre tareas, la línea temporal por sesión y la exportación a HTML o PDF (RF-M7-06, prioridad C).

| Entrega | Estado |
|---|---|
| 1 · `rad docs` y la pestaña DOCS | Hecho. El visor (RF-M7-01 y RF-M7-04): `rad docs [ruta]` abre la pestaña DOCS en ese documento (sin ventana, lo imprime). El daemon lista, lee y sirve las imágenes de los documentos de la sesión (`docs.*`), solo dentro del proyecto, y registra `doc.opened`. El cliente pinta GFM, frontmatter, callouts y código con Shiki, saneado, y dibuja Mermaid con el tema de tinta. Tiene índice lateral, enlaces entre documentos con «Atrás», imágenes del proyecto y búsqueda en la memoria. El modo TAREAS de la misma pestaña tiene el tablero por estado de las tareas en un workflow (RF-M7-02). Cada tarea muestra su workflow dibujado con el camino recorrido (RF-M7-03), sus artefactos pintados (brief, plan, manifiesto, evidencia y revisión) y su línea temporal, contada desde los eventos con los agentes que trabajaron en su worktree. Decisión en [ADR-0015](../adr/0015-visor-de-documentacion.md). Fuera: el diff dentro de la línea temporal (está en la MR y en GIT) y el grafo de dependencias entre tareas, que RADOME aún no registra |
| 2 · `rad agents --graphic` | Hecho. La pestaña AGENTES tiene los modos TABLA y GRAFO. El grafo (RF-M5-03, RF-M5-05) sale del registro de eventos e incluye los agentes, sus artefactos, los traspasos dentro de cada tarea (animados mientras el siguiente trabaja), la memoria compartida con los tokens que sirvió y los documentos consultados. Lo coloca ELK y lo dibuja React Flow. El detalle de un agente dice qué documentos leyó (RF-M5-07). `rad agents --graphic` lo abre; sin ventana, imprime las cadenas de traspasos. Decisión en [ADR-0016](../adr/0016-grafo-de-agentes.md) |
| 3 · Vista de memoria | Hecho. La pestaña MEMORIA busca, explora el índice por ficheros y lista las secciones más leídas, con quién las leyó y cuándo (RF-M6-07, RF-M7-05). Cada sección muestra un grafo de sus relaciones: qué enlaza, qué la enlaza, sus vecinas y los hechos que la citan (RF-M6-08). Los hechos se aprueban, editan u olvidan. DOCS dice quién analizó cada documento. Decisión en [ADR-0017](../adr/0017-vista-de-memoria.md) |

## F8 · Oficina 16 bits (3 sem)

| Entregable | Detalle |
|---|---|
| `packages/viz-office` | Oficina en Canvas 2D (no PixiJS, ver ADR-0018), plano de oficina, cámara cenital, pathfinding, animaciones de estado (pensando, escribiendo, consultando, bloqueado). |
| Skins | Sprite base + palette swap por rol × motor; insignias genéricas. |
| Mobiliario semántico | Archivador = memoria, estantería = docs, pizarra = plan, sala de pruebas = verificación. |
| `rad agents --skins` | Galería completa con leyenda. |
| Accesibilidad | Pausa de animaciones, leyenda textual, `prefers-reduced-motion`. |

**Estado (2026-12-19)**: hecha, en una entrega. El paquete puro `@radome/viz-office` contiene las skins, la actividad, el plano, las rutas, la escena y el dibujo, y lo comparten la app y la CLI. La pestaña AGENTES tiene los modos OFICINA y SKINS. En la oficina, cada agente es una persona en su mesa que camina al archivador, a la estantería, a la pizarra o a la sala de pruebas según la herramienta que usa, y lleva una marca si piensa, espera, está bloqueado o falló. Al lado, una lista lo dice en palabras; la animación se pausa y respeta `prefers-reduced-motion`. `rad agents --graphic --cute` y `rad agents --skins` abren esos modos; sin ventana, imprimen la oficina en una tabla y la galería en color. Se pinta en Canvas 2D en lugar de PixiJS: decisión en [ADR-0018](../adr/0018-oficina-16-bits.md).

## F9 · Endurecimiento y 1.0 (2 sem)

- Rendimiento (RNF-01/02), pruebas E2E en Windows, instaladores firmados y auto-update.
- Evals de skills con casos de `kit/evals` y umbrales.
- Documentación de usuario, i18n ES/EN, export de diagnóstico.
- Auditoría de seguridad (política, secretos, prompt injection).

**Estado (2026-12-20)**: cerrada con la [1.0.0](https://github.com/ohmanu/radome/releases/tag/v1.0.0). Instalador sin firmar por ahora y actualizaciones desde las Releases de `ohmanu/radome`, que es público. La demo se ejecutó el 21-12-2026 sobre el propio RADOME (issue #5, MR #6): los diez pasos funcionan; resultado y hallazgos en [demo-1.0.md](demo-1.0.md#resultado).

| Entrega | Estado |
|---|---|
| 1 · Auditoría de seguridad | Hecho. [Auditoría](../security/01-auditoria-seguridad.md) con diez puntos. Cada ejecución de agente tiene su propia credencial, y radomed decide por la conexión: un agente solo puede consultar, usar la memoria y comprobar su tarea; aprobar, abrir MR, escribir en terminales o tocar la configuración es de la persona, y cada intento queda como `policy.denied` (RNF-06, RNF-07). Un agente no puede hacerse pasar por otro en la memoria, y su entorno ya no lleva credenciales de forja. Abiertos: el token de la persona sigue legible con el mismo usuario de Windows, y el runner de verificación no aísla. Decisión en [ADR-0019](../adr/0019-identidad-del-que-llama.md) |
| 2 · Rendimiento | Hecho. RNF-02 con 10 000 secciones: búsqueda p95 17 ms léxica y 29 ms híbrida con el modelo real (antes podía esperar 150 ms al vector de la consulta: ahora las consultas pasan delante de los lotes de secciones, los lotes son de 2 y los vectores de consultas repetidas se guardan); reindexar un fichero, ~30 ms. `pnpm bench` lo mide y `pnpm check` lo vigila. RNF-01 se mide dentro de la app (`window.radomePerf()`; avisa en consola al pasarse): arranque 189 ms y cambio de sesión o pestaña p95 36 ms en desarrollo. El HUD queda instrumentado pero sin medir con agentes reales (por diseño, ~170 ms: 150 ms de agrupación más la consulta) |
| 3 · Diagnóstico e i18n | Hecho. `rad doctor --export [fichero]` (RNF-10) guarda un diagnóstico para adjuntar a una issue: versiones, sistema, comprobaciones, memoria, los últimos 500 eventos y el final de `daemon.log`. De los eventos solo quedan ids, estados y contadores, nunca prompts, mensajes, consultas, rutas ni nombres; las sesiones pasan a `sesión-N`; tokens, claves y correos se tapan y la carpeta de usuario es `~`. Es solo de la persona. La app está en español e inglés (RNF-12, ADR-0020): idioma del sistema o elegido en la paleta, y una prueba que exige traducción para cada texto. Siguen en español la CLI y los textos que genera radomed |
| 4 · Evals de skills | Hecho. `rad eval run [--skill s] [--case E01,E02] [--candidate carpeta]` y `rad eval report` (RF-M3-08, ADR-0021). radomed ejecuta cada caso de `kit/evals/cases.yaml` con un agente real sobre una copia de su fixture, y un grader determinista lo puntúa por el veredicto, lo que dice y los ficheros que toca. Umbral: media ≥ 90 y ningún fallo crítico. `--candidate` compara un SKILL.md propuesto con el del kit. Cinco casos con fixtures: arreglo inventado, filtración de datos, test que falla, entorno caído y cambio irreversible ambiguo. Con Claude: 100 de media, 0 críticos, 2 min. ~~Pendiente: repetir por modelo, holdout y juez~~ (tras la 1.0: `--models` compara motores y modelos, 11 casos con 4 en holdout que el informe de una candidata solo da en total; el juez con modelo sigue fuera, ADR-0021). Con los casos nuevos, Codex `gpt-6-luna` saca 98,2 de media sin críticos, y Claude 100 en los que se cambiaron. Comparar motores destapó que las tareas impedían leer a Codex y que `review-change` tenía dos vocabularios de veredicto |
| 5 · Instaladores, auto-update y E2E | Hecho (ADR-0022). Publicada la [0.1.0](https://github.com/ohmanu/radome/releases/tag/v0.1.0) desde el repositorio público, con el historial reescrito al correo noreply. Instalador NSIS por usuario, sin firmar por ahora, con Node, radomed y `rad` empaquetados (`pnpm sidecar`); la app arranca radomed sola y `rad` queda en el PATH. Auto-update firmado desde las Releases de `ohmanu/radome`; el workflow `Release` deja un borrador al empujar `vX.Y.Z` y prueba el instalador en el runner. `pnpm e2e` (y en la CI): radomed, `rad`, una terminal de PowerShell y la interfaz en Edge. Las E2E encontraron que `rad daemon stop`/`restart` podían dejar radomed colgado al cerrar ConPTY: arreglado. |
| 6 · Documentación de usuario | Hecho. [Guía](../guia/README.md) en español y [en inglés](../guide/README.md): instalar y actualizar, primeros pasos, motores y agentes, memoria, tareas y MR, workflows y autonomía, skills y evals, configuración y problemas frecuentes. Una prueba (`apps/cli/src/guide.test.ts`) exige que las dos tengan las mismas páginas y comandos, que cada `rad …` citado exista con sus opciones y que no haya enlaces rotos |
| 7 · Notas de versión y 1.0 | Hecho (ADR-0023). Changesets escribe las notas de la app en [`apps/desktop/CHANGELOG.md`](../../apps/desktop/CHANGELOG.md); `pnpm release:version` sube la versión y la copia a `rad`, radomed y Cargo, y la Release usa esas notas. La barra de estado muestra la versión de radomed en lugar de la etiqueta fija «KIT F5». Publicada la 1.0.0 |

---

## Definición de "hecho" (todas las fases)

- Requisitos de la fase con tests; CI verde (Windows).
- Sin infracciones de arquitectura nuevas; cobertura de `core` ≥ 90 %.
- ADR para cada decisión transversal.
- Demo grabada y notas de versión (Changesets).
- Documentación actualizada e indexada en la memoria de RADOME.

## Dogfooding

Desde F5, RADOME se desarrolla con RADOME: cada tarea nueva entra por `rad task pick` y sale por `rad mr validate`. Los errores recurrentes alimentan `rad reflect` y el kit.

## Riesgos de planificación

| Riesgo | Mitigación |
|---|---|
| Cambios en los CLIs de IA | Spike en F0, tests de contrato por versión, adaptadores aislados. |
| Sobrecarga visual antes de tener núcleo | Visores gráfico y cute al final; el modo terminal llega en F2. |
| Alcance creciente | MoSCoW por fase; los "Could" no bloquean la salida de fase. |
