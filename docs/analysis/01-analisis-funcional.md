# RADOME · Análisis funcional

> **RADOME** — la cúpula que protege el radar. Un ecosistema, stack de desarrollo y configurador de código que organiza, observa y controla el trabajo de asistentes de programación con IA dentro de un workspace nativo y gobernado.

| Campo | Valor |
|---|---|
| Versión del documento | 0.1 (borrador para validación) |
| Fecha | 2026-12-08 |
| Estado | Pendiente de revisión por el propietario del producto |
| Documentos relacionados | [Análisis técnico](02-analisis-tecnico.md) · [Plan por fases](../plan/03-plan-por-fases.md) · [Identidad de marca](../brand/04-identidad-marca.md) · [Orquestación agéntica](../agentic/README.md) |

---

## 1. Visión

Hoy un desarrollador que trabaja con agentes de IA salta entre terminales sueltas, pestañas del IDE, el navegador de GitHub y documentos dispersos. No sabe cuánto contexto le queda a cada agente, qué modelo está trabajando, qué ha leído y qué no, ni si el resultado está verificado.

RADOME resuelve eso con **un único entorno de trabajo** donde:

1. Cada **sesión** agrupa una tarea, su rama, sus agentes, su memoria y sus vistas.
2. Los agentes trabajan con **contexto limpio y mínimo**: consultan un índice de conocimiento en vez de cargar toda la documentación.
3. Todo el trabajo es **observable** (terminal, esquema, oficina 16 bits) y **verificable** (evidencia ligada al SHA, gates, MR).
4. El stack tecnológico, los proveedores de IA y las skills se **eligen por configuración**, no se reescriben a mano.

### Principios de producto

| # | Principio | Consecuencia |
|---|---|---|
| P1 | La confianza se gana con evidencia | Ningún agente marca PASS sin evidencia ligada al commit final. |
| P2 | Contexto es dinero | Carga progresiva: índice → sección → fichero. Nunca "todo el repo". |
| P3 | Suscripción, no API | Los motores se conducen mediante sus CLIs oficiales autenticadas con la suscripción del usuario. |
| P4 | Teclado primero | Todo lo que se hace con ratón tiene comando `rad`. |
| P5 | Local primero | Estado, memoria e índice viven en la máquina del usuario. Nada sale sin acción explícita. |
| P6 | Un núcleo, varias caras | CLI, TUI y GUI son clientes del mismo daemon; ninguno tiene lógica propia. |

---

## 2. Usuarios y escenarios

| Perfil | Necesidad principal |
|---|---|
| **Desarrollador individual** (usuario inicial) | Lanzar agentes sobre una tarea, ver qué hacen, revisar y crear el MR sin salir de RADOME. |
| **Tech lead** | Configurar stack, reglas, skills y niveles de autonomía; revisar evidencias. |
| **Equipo** (fase posterior) | Compartir configuración `.radome/` y skills versionadas en el repo. |

### Escenarios clave

- **E1 · Feature de principio a fin.** `rad task pick` → elige issue → `rad branch new` → el Analyst redacta brief y criterios → Backend/Frontend implementan en worktrees → Verifier genera evidencia → Reviewer revisa → `rad mr create` → `rad mr validate`.
- **E2 · Bug.** `rad bug <issue>` → reproducción en la versión afectada → test de regresión → fix → evidencia → MR. Si no se reproduce: `NOT_REPRODUCED`.
- **E3 · Observar.** `rad agents` para ver quién trabaja, con qué motor, cuánto contexto consume y qué documentos ha consultado.
- **E4 · Entender.** `rad docs` abre el visor con tareas, flujos y documentación renderizada con diagramas.
- **E5 · Configurar.** `rad init --stack java-spring,nextjs --engine claude` genera `.radome/` con perfiles, agentes y skills.

---

## 3. Mapa de módulos

```mermaid
flowchart LR
  subgraph Shell["Shell RADOME (GUI + terminal)"]
    S[Sesiones<br/>pestañas verticales]
    V[Vistas<br/>pestañas horizontales]
    HUD[HUD: contexto · agentes · modelo]
  end
  Core[(radomed<br/>núcleo)]
  S --> Core
  V --> Core
  HUD --> Core
  Core --> M1[M1 Terminal y lanzador]
  Core --> M2[M2 Proveedores IA]
  Core --> M3[M3 Orquestación agéntica]
  Core --> M4[M4 Git y MR]
  Core --> M5[M5 Visualizador de agentes]
  Core --> M6[M6 Memoria compartida]
  Core --> M7[M7 Visor de docs y tareas]
  Core --> M8[M8 Configurador de stack y skills]
  Core --> M9[M9 Splash y marca]
```

| ID | Módulo | Resumen |
|---|---|---|
| M0 | Shell y sesiones | Ventana con sesiones (izquierda, vertical) y vistas (arriba, horizontal); HUD permanente. |
| M1 | Terminal y lanzador | Terminal real (PTY) con comandos `rad`; abre aplicaciones/vistas en pestañas de la sesión. |
| M2 | Proveedores IA | Claude (suscripción), GitHub Copilot, ChatGPT (suscripción). Detección, login, modelos, cuotas. |
| M3 | Orquestación agéntica | Roles, workflows, estados, presupuesto, worktrees, evidencia, gates. |
| M4 | Git y MR | Visualizador de ramas, selector de tareas, creación de rama, análisis, MR, validación paso a paso. |
| M5 | Visualizador de agentes | Modos terminal, gráfico esquemático y "cute" 16 bits; galería de skins. |
| M6 | Memoria compartida | Índice semántico de conocimiento por sesión y proyecto; servido por MCP. |
| M7 | Visor de documentación y tareas | Markdown renderizado con diagramas, timelines, ADRs y evidencias. |
| M8 | Configurador | Stack tecnológico, skills (Addy Osmani, Emil Kowalski, propias), políticas, autonomía. |
| M9 | Splash y marca | Insignia del águila impresa en terminal al arrancar; tema visual militar e-ink (tinta sobre papel crema, IBM Plex Mono). |

---

## 4. Requisitos funcionales por módulo

Notación: **RF-Mx-nn**. Prioridad MoSCoW (**M**ust, **S**hould, **C**ould, **W**on't-now).

### M0 · Shell, sesiones y HUD

| ID | Requisito | Prio |
|---|---|---|
| RF-M0-01 | Barra vertical izquierda con una pestaña por **sesión** (nombre, rama, estado, nº agentes activos, indicador de atención requerida). | M |
| RF-M0-02 | Barra horizontal superior con una pestaña por **vista** abierta en la sesión (terminal, agentes, git, docs, memoria, config…). | M |
| RF-M0-03 | Cada sesión conserva sus vistas, scroll e historial al cambiar de sesión. Persisten entre reinicios. | M |
| RF-M0-04 | **HUD** arriba a la derecha cuando la terminal está activa: % de contexto de la sesión, agentes trabajando (nº y roles) y motor/modelo de cada uno. | M |
| RF-M0-05 | El HUD cambia de relleno por umbral de contexto (sólido < 60 %, rayado 60–85 %, `signal` > 85 %) y ofrece `rad compact` al superar el umbral. | S |
| RF-M0-06 | Paleta de comandos (`Ctrl+K`) que indexa todos los comandos `rad`, sesiones y vistas. | S |
| RF-M0-07 | Atajos: `Ctrl+1..9` sesión, `Alt+1..9` vista, `Ctrl+Shift+T` nueva vista, `Ctrl+Shift+N` nueva sesión. Configurables. | S |
| RF-M0-08 | Notificación cuando un agente queda `BLOCKED` o requiere aprobación (badge en la pestaña de sesión + toast + notificación del SO opcional). | M |
| RF-M0-09 | Vistas desacoplables a ventana propia y división en paneles (split horizontal/vertical). | C |

### M1 · Terminal y comandos `rad`

| ID | Requisito | Prio |
|---|---|---|
| RF-M1-01 | Terminal completa (PTY real: PowerShell, bash, zsh) con soporte truecolor, enlaces y Unicode. | M |
| RF-M1-02 | Comando raíz `rad <acción> [subacción] [parámetros] [--flags]`. Ver §5. | M |
| RF-M1-03 | `rad` puede abrir vistas o aplicaciones externas **dentro de una pestaña de la sesión actual** (`rad open <vista|app>`). | M |
| RF-M1-04 | Todo comando admite `--json` para salida estructurada y `--help` con ejemplos. | M |
| RF-M1-05 | Autocompletado en PowerShell, bash, zsh y fish (`rad completion <shell>`). | S |
| RF-M1-06 | Comandos destructivos o de publicación (push, MR, merge, borrado) piden confirmación salvo `--yes` y respetan la política de autonomía. | M |
| RF-M1-07 | Prompts libres a agentes desde la terminal: `rad ask "<prompt>"` (agente por defecto) o `rad ask @backend "<prompt>"`. | M |
| RF-M1-08 | `rad doctor` diagnostica dependencias (git, gh/glab, CLIs de motores, Python, Node), credenciales y configuración. | M |

### M2 · Proveedores de IA

| ID | Requisito | Prio |
|---|---|---|
| RF-M2-01 | Soporte de **Claude** mediante Claude Code autenticado con la **suscripción** (Pro/Max), sin API key. | M |
| RF-M2-02 | Soporte de **ChatGPT** mediante Codex CLI autenticado con la cuenta ChatGPT (Plus/Pro). | M |
| RF-M2-03 | Soporte de **GitHub Copilot** mediante Copilot CLI autenticado con la cuenta de GitHub. | M |
| RF-M2-04 | `rad engine list|login|status|use <engine> [--model]`: detectar CLIs instalados, estado de sesión, modelos disponibles y motor por defecto. | M |
| RF-M2-05 | Asignar motor y modelo **por rol** (p. ej. orquestador en Claude Opus, verificador en GPT, frontend en Copilot). | M |
| RF-M2-06 | Mostrar consumo: tokens/contexto por agente; cuotas o límites de uso de la suscripción cuando el CLI los exponga. | S |
| RF-M2-07 | Fallback configurable si un motor está sin cuota o no disponible (otro motor o pausa). | S |
| RF-M2-08 | Las credenciales nunca se almacenan en RADOME: se delega en el login de cada CLI y en el gestor de credenciales del SO. | M |

### M3 · Orquestación agéntica

Basada en la guía optimizada de [docs/agentic](../agentic/README.md).

| ID | Requisito | Prio |
|---|---|---|
| RF-M3-01 | Roles configurables: Orchestrator, Analyst, Architect, Frontend, Backend, Data/Integration, Verifier, Reviewer/Security, Skill Maintainer. | M |
| RF-M3-02 | Workflows declarativos (feature, bug, spike, refactor) como máquinas de estado: `NEW → PLANNED → IMPLEMENTING → VERIFYING → REVIEWING → READY_FOR_MR` + `BLOCKED`/`FAILED`. | M |
| RF-M3-03 | Cada tarea corre en su **git worktree** aislado; máximo de workers paralelos configurable (por defecto 2). | M |
| RF-M3-04 | Los agentes intercambian **artefactos versionados** (brief, manifest, ADR, diff, evidencia), no conversación libre. | M |
| RF-M3-05 | Presupuesto por tarea (tokens/tiempo/reintentos) con corte y escalado a humano. | M |
| RF-M3-06 | Evidencia JSON validada contra el SHA final; gate bloquea `READY_FOR_MR` si un criterio obligatorio no es PASS. | M |
| RF-M3-07 | Niveles de autonomía L0–L4 por clase de tarea; el usuario puede subir/bajar nivel por sesión. | S |
| RF-M3-08 | Evals de skills (baseline vs candidate, ciegas) con `rad eval run`. | C |
| RF-M3-09 | Bucle de mejora: un hallazgo recurrente se convierte en check, regla o propuesta de skill (`rad reflect`). | S |

### M4 · Git, tareas y MR

| ID | Requisito | Prio |
|---|---|---|
| RF-M4-01 | Conexión a GitHub (gh) y GitLab (glab) con la autenticación existente del usuario. | M |
| RF-M4-02 | **Visualizador de ramas**: grafo de commits, ramas locales/remotas, ahead/behind, worktrees y MR asociados. | M |
| RF-M4-03 | **Selector de tareas**: issues (GitHub/GitLab) filtrables por etiqueta, milestone o asignado; tareas locales en `.radome/tasks/`. | M |
| RF-M4-04 | Crear rama desde tarea con convención configurable (`feat/123-slug`) y abrir sesión vinculada. | M |
| RF-M4-05 | **Asignar el análisis**: lanzar Analyst (+Architect si procede) que produce brief, criterios y plan en `.radome/tasks/<id>/`. | M |
| RF-M4-06 | **Crear MR/PR** con plantilla: resumen, criterios, evidencia, riesgos, rollback, checklist. | M |
| RF-M4-07 | **Validar MR paso a paso**: asistente guiado que recorre checks de CI, evidencia, revisión independiente, conflictos y aprobaciones; cada paso muestra estado y acción siguiente. | M |
| RF-M4-08 | Revisión de MR ajenos: `rad mr review <n>` con hallazgos priorizados y opción de publicar comentarios (con confirmación). | S |
| RF-M4-09 | Nunca hace merge ni push a ramas protegidas sin aprobación explícita del humano. | M |

### M5 · Visualizador de agentes

| ID | Requisito | Prio |
|---|---|---|
| RF-M5-01 | Lista de agentes por **sesión / tarea**: nombre, rol, motor, modelo, estado, contexto usado, fichero/acción actual, duración. | M |
| RF-M5-02 | **Modo terminal** (`rad agents`): TUI en vivo con tabla, barras de contexto y log de eventos. | M |
| RF-M5-03 | **Modo gráfico esquemático** (`rad agents --graphic`): grafo del workflow con nodos-agente, artefactos y flujo de handoffs en tiempo real. | M |
| RF-M5-04 | **Modo cute** (`rad agents --graphic --cute`): oficina pixel-art 16 bits, vista cenital (desde arriba, ligeramente oblicua), estética seria; cada agente es una persona con skin según rol y motor. | S |
| RF-M5-05 | Representación de **memoria compartida, contexto y documentación consultada** por sesión en los tres modos (en la oficina: archivador = memoria, pizarra = plan, estantería = docs; el agente camina al mueble cuando lo consulta). | S |
| RF-M5-06 | **Galería de skins** (`rad agents --skins`): plantilla completa de skins por rol × motor, con leyenda. | S |
| RF-M5-07 | Clic/selección sobre un agente → panel de detalle: prompt actual, últimas herramientas usadas, documentos consultados, coste. | S |
| RF-M5-08 | Acciones sobre un agente: pausar, reanudar, detener, reasignar motor, abrir su terminal. | S |
| RF-M5-09 | Reproducción (replay) de una sesión terminada a partir del log de eventos. | C |

### M6 · Memoria compartida e índice de conocimiento

| ID | Requisito | Prio |
|---|---|---|
| RF-M6-01 | Indexar documentación Markdown, ADRs, briefs, evidencias y código (símbolos) del proyecto. | M |
| RF-M6-02 | Búsqueda **híbrida** (léxica BM25 + semántica por embeddings locales) con resultados a nivel de **sección**, no de fichero. | M |
| RF-M6-03 | Un **mapa de conocimiento** ligero (`.radome/memory/INDEX.md`, < 2 k tokens) que el agente recibe al empezar, con punteros a secciones. | M |
| RF-M6-04 | Exposición vía **servidor MCP** (`radome-memory`) con herramientas `search`, `read_section`, `related`, `remember`, `recall`. | M |
| RF-M6-05 | Memoria de **sesión** (hechos, decisiones, bloqueos) con procedencia (agente, commit, fecha) y caducidad; promoción a memoria de **proyecto** con aprobación. | M |
| RF-M6-06 | Reindexado incremental al cambiar ficheros (watcher + hash de contenido). | M |
| RF-M6-07 | Métricas: tokens ahorrados estimados, documentos más consultados, consultas sin resultado (huecos de documentación). | S |
| RF-M6-08 | Vista de memoria: explorar hechos, secciones, grafo de relaciones; editar/olvidar entradas. | S |

### M7 · Visor de documentación y tareas

| ID | Requisito | Prio |
|---|---|---|
| RF-M7-01 | Render de Markdown (GFM) con **Mermaid**, tablas, callouts, código resaltado y frontmatter. | M |
| RF-M7-02 | Vista de **tareas**: tablero por estado, timeline por sesión, detalle con brief → plan → diff → evidencia → MR. | M |
| RF-M7-03 | Diagramas generados automáticamente: flujo del workflow seguido, dependencias entre tareas, mapa de features. | S |
| RF-M7-04 | Navegación por enlaces internos, búsqueda (usa M6) e índice lateral. | M |
| RF-M7-05 | Indicadores de "analizado": qué documentos ha consultado/validado cada agente y cuándo. | S |
| RF-M7-06 | Exportar una tarea o documento a HTML/PDF. | C |

### M8 · Configurador de stack y skills

| ID | Requisito | Prio |
|---|---|---|
| RF-M8-01 | `rad init` interactivo: stack(s), motores, roles activos, autonomía, proveedor Git. Genera `.radome/`. | M |
| RF-M8-02 | **Perfiles de stack** seleccionables y combinables (`java-spring`, `nextjs`, `react-vite`, `node-ts`, `python-fastapi`, `swift-ios`, `expo-rn`…) que aportan comandos de build/test/lint, reglas de arquitectura y skills. | M |
| RF-M8-03 | **Packs de skills**: `addyosmani/agent-skills` (spec-driven-development, planning-and-task-breakdown, test-driven-development, code-review-and-quality, documentation-and-adrs…), `emilkowalski/skills` (emil-design-eng, animate, animate-expo, apple-design, write-swift, gestures, choreograph, review-animations…) y las propias de RADOME. | M |
| RF-M8-04 | `rad skills list|add|sync|pin|remove`: instalar desde Git con versión fijada (commit), verificar integridad, mostrar a qué roles aplica. | M |
| RF-M8-05 | Generar adaptadores para cada motor (`CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`, `.claude/skills/`, etc.) desde **una única fuente canónica**. | M |
| RF-M8-06 | Validación de configuración con esquema y mensajes claros (`rad config check`). | M |

### M9 · Splash y marca

| ID | Requisito | Prio |
|---|---|---|
| RF-M9-01 | Al arrancar, animación ASCII (programa Python) de un águila alzando el vuelo hasta planear; queda estática con **RADOME** debajo. | M |
| RF-M9-02 | Saltable con cualquier tecla; desactivable (`splash: false`); se adapta al tamaño de la terminal; respeta `NO_COLOR`. | M |
| RF-M9-03 | `rad splash` la reproduce bajo demanda. | S |

---

## 5. Gramática de comandos `rad`

Forma canónica: `rad <recurso> [<acción>] [<args>] [--flags]`. Se aceptan flags largos (`--graphic`) y cortos (`-g`). Por compatibilidad con la forma propuesta, `rad -agents -graphic` se normaliza a `rad agents --graphic`.

| Comando | Descripción |
|---|---|
| `rad` | Abre RADOME (splash + shell) o, dentro de RADOME, muestra la ayuda rápida. |
| `rad init [--stack a,b] [--engine x]` | Inicializa `.radome/` en el repo actual. |
| `rad doctor` | Diagnóstico de entorno. |
| `rad session new|list|switch|close|rename [nombre]` | Gestión de sesiones. |
| `rad open <vista|app> [args]` | Abre vista o app en una pestaña de la sesión. |
| `rad ask [--role rol] "<prompt>"` | Prompt a un agente (también `'@rol'`, entre comillas en PowerShell). |
| `rad run <workflow> <tarea>` | Lanza un workflow (feature, bug, spike, refactor). |
| `rad status` | Estado de la sesión: tarea, estado del workflow, contexto, agentes. |
| `rad agents` | Visor de agentes en modo terminal. |
| `rad agents --graphic` (`-g`) | Visor gráfico esquemático. |
| `rad agents --graphic --cute` (`-g -c`) | Oficina 16 bits. |
| `rad agents --skins` | Galería de skins. |
| `rad agent pause|resume|stop|reassign <agente> [--engine]` | Control de agentes. |
| `rad engine list|login|status|use` | Proveedores de IA. |
| `rad task list|pick|show|new` | Tareas (issues o locales). |
| `rad branch list|graph|new <tarea>` | Ramas y grafo. |
| `rad analyze <tarea>` | Lanza el análisis (Analyst/Architect). |
| `rad mr create|validate|review|status [n]` | Merge/Pull requests. |
| `rad bug <issue>` | Workflow de bug. |
| `rad memory search|show|remember|forget|reindex|stats` | Memoria e índice. |
| `rad docs [ruta]` | Visor de documentación y tareas. |
| `rad skills list|add|sync|pin|remove` | Skills. |
| `rad stack list|add|remove|show` | Perfiles de stack. |
| `rad config get|set|check|edit` | Configuración. |
| `rad compact` | Compacta el contexto de la sesión (resumen a memoria + reinicio limpio). |
| `rad eval run|report` | Evals de skills. |
| `rad reflect` | Convierte hallazgos recurrentes en checks/skills. |
| `rad splash` | Reproduce la animación de arranque. |
| `rad completion <shell>` | Script de autocompletado. |

Códigos de salida: `0` OK, `1` error de uso, `2` BLOCKED, `3` FAIL de gate, `4` requiere aprobación, `10+` errores internos.

---

## 6. Flujo principal: de tarea a MR

```mermaid
sequenceDiagram
  actor U as Usuario
  participant R as rad / RADOME
  participant O as Orchestrator
  participant A as Analyst
  participant W as Workers (BE/FE)
  participant V as Verifier
  participant Rv as Reviewer
  participant G as GitHub/GitLab
  U->>R: rad task pick
  R->>G: lista issues
  U->>R: elige #123 → rad branch new 123
  R->>R: crea rama + worktree + sesión
  U->>R: rad analyze 123
  R->>O: workflow feature
  O->>A: intake (memoria: search)
  A-->>O: brief + AC + plan
  O-->>U: aprobar alcance (L1/L2)
  U->>O: aprobado
  O->>W: implementar en worktrees
  W-->>O: diff + tests
  O->>V: verificar en entorno aislado
  V-->>O: evidence.json (SHA)
  O->>Rv: revisión independiente
  Rv-->>O: hallazgos
  O-->>U: READY_FOR_MR
  U->>R: rad mr create → rad mr validate
  R->>G: crea MR con evidencia
```

---

## 7. Requisitos no funcionales

| ID | Categoría | Requisito |
|---|---|---|
| RNF-01 | Rendimiento | Arranque del shell < 1,5 s (sin contar splash). Cambio de sesión < 100 ms. HUD actualizado ≤ 500 ms. |
| RNF-02 | Rendimiento | Búsqueda en memoria p95 < 150 ms sobre 10 000 secciones. Reindexado incremental < 2 s por fichero. |
| RNF-03 | Eficiencia | Contexto inicial de un agente (reglas + INDEX + brief) ≤ 6 k tokens. |
| RNF-04 | Fiabilidad | El daemon sobrevive a la caída de un agente; los agentes sobreviven a un reinicio de la GUI. Log de eventos append-only para reconstruir estado. |
| RNF-05 | Fiabilidad | Operaciones Git idempotentes; ningún comando deja el repo en estado intermedio sin informar cómo recuperarlo. |
| RNF-06 | Seguridad | Sin secretos en disco propio; daemon solo en loopback/pipe con token por sesión; contenido de issues/webs tratado como datos (anti prompt-injection). |
| RNF-07 | Seguridad | Política de permisos por rol aplicada por el daemon, no por el prompt. |
| RNF-08 | Plataforma | Solo Windows 11 (x64). macOS y Linux quedan fuera de alcance (decisión 2026-12-09). |
| RNF-09 | Mantenibilidad | Cobertura ≥ 80 % en núcleo; contratos tipados; ADR por decisión transversal; lint de arquitectura en CI. |
| RNF-10 | Observabilidad | Logs estructurados, trazas por tarea, `rad doctor`, export de diagnóstico sin datos sensibles. |
| RNF-11 | Accesibilidad | Modo alto contraste, sin dependencia exclusiva del color, `prefers-reduced-motion` desactiva animaciones. |
| RNF-12 | i18n | Interfaz en español e inglés desde el inicio (claves de traducción). |

---

## 8. Mejoras propuestas sobre la idea original

1. **Daemon único (`radomed`)**: la GUI, la TUI y el CLI son clientes. Permite cerrar la ventana sin matar a los agentes y usar `rad` desde cualquier terminal.
2. **Event sourcing**: todo lo que hacen los agentes es un evento. Habilita los tres modos del visor, el replay, la auditoría y métricas sin coste extra.
3. **`rad compact`**: cuando el contexto se llena, resume a memoria y reinicia el agente con contexto limpio.
4. **Detector de huecos de documentación**: consultas a la memoria sin resultado → propuesta de documentación.
5. **Modo "aprobación"**: cola de decisiones pendientes del humano en una vista única, en vez de interrupciones dispersas.
6. **Plantillas de MR con evidencia** y validación paso a paso reutilizable también para MR de humanos.
7. **Fuente canónica de instrucciones** con adaptadores generados para cada motor: sin duplicar reglas en `CLAUDE.md`, `AGENTS.md` y `copilot-instructions.md`.
8. **Coste visible**: tokens/tiempo por tarea y por MR aceptado como métrica de primera clase.
9. **Skills fijadas por commit** con verificación de integridad: una actualización de un repo de terceros no cambia el comportamiento sin revisión.
10. **Vista de aprobación de alcance** antes de implementar (barata de revisar, cara de no revisar).

---

## 9. Fuera de alcance (por ahora)

- Despliegue a producción y automerge.
- Uso de APIs de pago por token (se podrá añadir como proveedor más adelante).
- Colaboración multiusuario en tiempo real.
- Editor de código propio (se integra con el editor del usuario: `rad open editor`).

## 10. Glosario

| Término | Definición |
|---|---|
| Sesión | Unidad de trabajo: tarea + rama + worktree(s) + agentes + memoria de sesión + vistas. |
| Vista | Pestaña horizontal dentro de una sesión (terminal, agentes, git, docs…). |
| Motor | Proveedor de IA y su CLI (Claude Code, Codex, Copilot CLI). |
| Rol | Responsabilidad de un agente (Analyst, Backend…). |
| Skill | Procedimiento reutilizable (`SKILL.md`) que un rol puede invocar. |
| Evidencia | Informe JSON de verificación ligado a un SHA. |
| Gate | Comprobación que bloquea el avance del workflow. |
| Perfil de stack | Conjunto de comandos, reglas y skills para una tecnología. |
