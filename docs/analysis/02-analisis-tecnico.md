# RADOME · Análisis técnico

| Campo | Valor |
|---|---|
| Versión | 0.1 (borrador para validación) |
| Fecha | 2026-12-08 |
| Depende de | [Análisis funcional](01-analisis-funcional.md) |
| Decisiones | [ADRs](../adr/README.md) |

---

## 1. Arquitectura general

RADOME sigue una arquitectura **cliente–núcleo**: un daemon local (`radomed`) es la única fuente de verdad. La aplicación de escritorio, la TUI y el CLI `rad` son clientes finos que hablan con él por JSON-RPC.

```mermaid
flowchart TB
  subgraph Clients["Clientes"]
    GUI["RADOME Desktop<br/>Tauri 2 + React"]
    CLI["rad (CLI)"]
    TUI["rad agents (TUI · Ink)"]
  end
  subgraph Daemon["radomed (Node.js · TypeScript)"]
    API["API JSON-RPC 2.0<br/>WebSocket loopback / named pipe"]
    SES["Session Manager"]
    ORC["Orchestrator Engine<br/>(state machines)"]
    PRV["Provider Adapters<br/>Claude · Codex · Copilot"]
    GIT["Git Service<br/>git · gh · glab"]
    MEM["Knowledge Engine<br/>índice híbrido"]
    POL["Policy Enforcer"]
    BUS["Event Store + Bus"]
    PTY["PTY Host"]
  end
  subgraph Local["Almacenamiento local"]
    DB[("SQLite<br/>events · sessions · tasks")]
    KDB[("SQLite<br/>FTS5 + sqlite-vec")]
    FS[".radome/ en el repo"]
  end
  MCP["radome-memory<br/>servidor MCP (stdio)"]
  AG["CLIs de agentes<br/>claude · codex · copilot"]

  GUI & CLI & TUI --> API
  API --> SES & ORC & GIT & MEM
  ORC --> POL --> PRV --> AG
  PRV --> PTY
  SES & ORC & PRV & GIT --> BUS --> DB
  MEM --> KDB
  MEM --> FS
  AG -. "tools MCP" .-> MCP --> MEM
  BUS -. "eventos en vivo" .-> API
```

### Por qué así

- **Los agentes no dependen de la ventana**: cerrar la GUI no mata el trabajo.
- **Un solo modelo de eventos** alimenta los tres modos del visor de agentes, el HUD, el replay y las métricas.
- **El enforcement de políticas vive en el daemon**, fuera del alcance del agente (los prompts orientan; el daemon impide).

---

## 2. Stack tecnológico

| Capa | Elección | Motivo | Alternativas descartadas |
|---|---|---|---|
| Lenguaje principal | **TypeScript 5.x** (estricto) | Un lenguaje para núcleo, CLI, TUI y GUI; SDKs de agentes y MCP de primera clase en TS. | Rust completo (más lento de iterar en UI), Go (sin UI web). |
| Runtime núcleo | **Node.js 24 LTS** (empaquetado como binario único con SEA) | Estable, `node:sqlite`, PTY maduro (`node-pty`). | Bun (compatibilidad nativa en Windows aún irregular para PTY). |
| Shell de escritorio | **Tauri 2** | Binario ligero (~10 MB), webview del SO, sidecars, actualizador, seguridad por capacidades. | Electron (peso, memoria). |
| UI | **React 19 + Vite + TanStack Router/Query + Zustand** | Ecosistema, velocidad de desarrollo, estado simple. | — |
| Terminal | **xterm.js** (WebGL renderer) + `node-pty` en el daemon | Estándar de facto (VS Code). | — |
| Vista esquemática | **React Flow (xyflow) + ELK.js** | Grafos interactivos con layout automático. | Cytoscape. |
| Vista cute 16 bits | **Canvas 2D** + sprites pixel-art + *palette swap* (ADR-0018; se propuso PixiJS 8) | Pixel-perfect, skins por paleta sin multiplicar assets, la misma fuente de píxeles para la terminal, sin WebGL. | PixiJS 8 (sobra para esta escena); Phaser (más pesado de lo necesario). |
| TUI | **Ink 5** (React en terminal) | Reutiliza componentes/estado y conocimiento React. | blessed. |
| CLI | **Commander / clipanion** + `@clack/prompts` | Subcomandos, ayuda, autocompletado, prompts interactivos. | yargs. |
| Markdown | **unified (remark/rehype) + Shiki + Mermaid** | GFM completo, resaltado de calidad, diagramas. | markdown-it. |
| Persistencia | **SQLite** (`node:sqlite` o `better-sqlite3`), WAL | Local, transaccional, rápido, cero ops. | Postgres (excesivo). |
| Búsqueda | **FTS5 (BM25)** + **sqlite-vec** + fusión RRF | Híbrida, en un único fichero, sin servidor. | Qdrant/Chroma (servicio extra). |
| Embeddings | **transformers.js (ONNX)** con `multilingual-e5-small` | Local, offline, multilingüe (docs en español). | APIs remotas (coste, privacidad). |
| Código | **web-tree-sitter** (mapa de símbolos) | Índice de símbolos por lenguaje sin LSP. | ctags. |
| Validación | **Zod** (contratos) → JSON Schema exportado | Un esquema → tipos + validación + docs. | — |
| Protocolo agentes | **MCP** (herramientas) + **ACP** donde exista, *stream-json* como fallback | Estándares abiertos, menos código por proveedor. | Scraping de PTY como vía principal. |
| Splash | **Python 3.11+** solo stdlib | Requisito de producto; sin dependencias. | — |
| Monorepo | **pnpm workspaces + Turborepo** | Caché de builds, límites entre paquetes. | Nx. |
| Calidad | Vitest, Playwright, ESLint (flat) + `eslint-plugin-boundaries`, dependency-cruiser, Prettier, Changesets | Tests rápidos, E2E de la GUI, lint de arquitectura. | — |
| CI | GitHub Actions en `windows-latest` | El repo vive en GitHub; la app es solo para Windows (RNF-08). | Matriz multiplataforma (descartada con macOS y Linux). |

---

## 3. Estructura del repositorio

```text
radome/
  apps/
    desktop/            # Tauri 2 (src-tauri/) + React (src/)
    cli/                # binario `rad` (Commander + Ink)
  packages/
    core/               # dominio puro: sesiones, tareas, workflows, políticas (sin IO)
    daemon/             # radomed: API JSON-RPC, servicios, event store
    protocol/           # contratos Zod: RPC, eventos, artefactos (brief, manifest, evidence)
    providers/          # adaptadores Claude / Codex / Copilot (+ interfaz común)
    git/                # git, gh, glab, worktrees
    knowledge/          # indexador, búsqueda híbrida, memoria de sesión
    mcp-memory/         # servidor MCP radome-memory
    ui/                 # design system (tokens, componentes, iconos)
    viz-graph/          # vista esquemática
    viz-office/         # oficina 16 bits (Canvas 2D) + skins
    md-viewer/          # render Markdown + Mermaid
    config/             # esquema y carga de .radome/, perfiles de stack
  kit/                  # plantillas: perfiles de stack, roles, skills propias, workflows
  splash/               # animación ASCII (Python)
  docs/                 # análisis, plan, ADRs, marca, orquestación
  .github/workflows/    # CI
```

**Reglas de dependencia** (verificadas por lint en CI):

```text
protocol ← core ← (providers, git, knowledge, config) ← daemon
protocol ← ui ← (viz-graph, viz-office, md-viewer) ← desktop
protocol ← cli
```

- `core` no hace IO: solo lógica pura y testeable.
- Los clientes (`desktop`, `cli`) **nunca** importan `daemon`: solo `protocol`.
- Ningún paquete importa el adaptador concreto de un proveedor salvo el `daemon` (inyección por interfaz).

---

## 4. Modelo de dominio

```mermaid
erDiagram
  PROJECT ||--o{ SESSION : contiene
  SESSION ||--o{ VIEW : abre
  SESSION ||--o| TASK : trabaja
  TASK ||--o{ WORKTREE : usa
  TASK ||--o{ ARTIFACT : produce
  SESSION ||--o{ AGENT_RUN : ejecuta
  AGENT_RUN }o--|| ROLE : desempeña
  AGENT_RUN }o--|| ENGINE : usa
  AGENT_RUN ||--o{ EVENT : emite
  SESSION ||--o{ MEMORY_FACT : recuerda
  PROJECT ||--o{ DOC_SECTION : indexa
  TASK ||--o| MERGE_REQUEST : culmina
```

| Entidad | Campos clave |
|---|---|
| `Session` | id, nombre, projectId, taskId?, branch, estado, contextTokens, createdAt |
| `Task` | id, source (`github`/`gitlab`/`local`), ref (#123), título, workflow, estado, riskLevel, autonomía |
| `AgentRun` | id, sessionId, role, engine, model, pid, estado, tokensIn/Out, contextPct, currentAction, startedAt |
| `Artifact` | id, taskId, tipo (`brief`/`manifest`/`adr`/`diff`/`evidence`/`review`), path, sha, autor (agentRunId) |
| `Event` | seq, ts, sessionId, agentRunId?, tipo, payload (validado por esquema) |
| `MemoryFact` | id, scope (`session`/`project`), texto, fuente, sha, ttl, confianza |
| `DocSection` | id, path, anchor, título, hash, tokens, embedding, actualizada |

### Eventos (extracto)

```ts
type RadEvent =
  | { type: 'session.created'; sessionId: string; name: string }
  | { type: 'agent.started'; agentRunId: string; role: Role; engine: Engine; model: string }
  | { type: 'agent.state'; agentRunId: string; state: 'thinking'|'tool'|'waiting'|'blocked'|'done' }
  | { type: 'agent.tool'; agentRunId: string; tool: string; target?: string }
  | { type: 'agent.context'; agentRunId: string; usedTokens: number; windowTokens: number }
  | { type: 'memory.query'; agentRunId: string; query: string; hits: SectionRef[]; tokensServed: number }
  | { type: 'workflow.transition'; taskId: string; from: State; to: State; reason?: string }
  | { type: 'artifact.created'; taskId: string; kind: ArtifactKind; path: string; sha?: string }
  | { type: 'gate.result'; taskId: string; gate: string; status: 'PASS'|'FAIL'|'BLOCKED' }
  | { type: 'approval.requested'; taskId: string; reason: string };
```

Todos los clientes se suscriben a `events.subscribe({ sessionId })`. El estado de cualquier vista es una **proyección** de eventos.

---

## 5. Diseño por módulo

### M0 · Shell y HUD

- Layout: `SessionRail` (vertical, izquierda) · `ViewTabs` (horizontal, arriba) · `ViewHost` · `Hud` (arriba a la derecha).
- Cada vista es un **plugin interno** registrado con `{ id, title, icon, component, commands }`. `rad open <id>` resuelve contra este registro, lo que hace trivial añadir módulos.
- HUD: suscripción a `agent.context` y `agent.state`; contexto de sesión = máx. de los agentes activos (y desglose al pasar el ratón).
- Persistencia del layout por sesión en SQLite.

### M1 · Terminal y lanzador

- `node-pty` en el daemon; la GUI conecta xterm.js por WebSocket con *backpressure*. La terminal sobrevive a la GUI.
- Al crear una terminal de sesión se inyecta `RADOME_SESSION=<id>` y la ruta de `rad`, así `rad` sabe en qué sesión está sin parámetros.
- `rad open <app>` en GUI: pestaña nueva con terminal que ejecuta la app (TUI) o con vista web interna; fuera de la GUI: abre la app en la terminal actual.

### M2 · Adaptadores de proveedores

Interfaz común:

```ts
interface EngineAdapter {
  id: 'claude' | 'codex' | 'copilot';
  detect(): Promise<{ installed: boolean; version?: string; authenticated: boolean }>;
  login(): Promise<void>;                       // delega en el flujo oficial del CLI
  models(): Promise<ModelInfo[]>;
  start(run: AgentRunSpec): AgentHandle;        // cwd=worktree, prompt, mcp config, permisos
}
interface AgentHandle {
  events: AsyncIterable<RadEvent>;              // normalizados
  send(input: string): Promise<void>;
  interrupt(): Promise<void>;
  stop(): Promise<void>;
}
```

| Motor | Invocación prevista | Autenticación | Telemetría de contexto |
|---|---|---|---|
| Claude | Claude Code en modo no interactivo con salida `stream-json` (o Agent SDK sobre el CLI instalado) | Login de suscripción del propio CLI | Uso de tokens en los mensajes de resultado |
| ChatGPT | Codex CLI `exec` con salida JSON | Login con cuenta ChatGPT del propio CLI | Eventos de uso de tokens |
| Copilot | Copilot CLI en modo programático / ACP | Login de GitHub del propio CLI | Según exponga el CLI; si no, estimación |

Notas:
- **Se verifica en la fase 1 (spike)** el modo exacto de cada CLI en sus versiones actuales; la interfaz aísla al resto del sistema de esos cambios.
- Donde un CLI hable **ACP (Agent Client Protocol)**, se usa como vía preferente: un solo adaptador para varios motores.
- Respeto de términos de uso: RADOME **conduce los CLIs oficiales** que el usuario ya tiene instalados y autenticados; no extrae tokens ni reimplementa clientes.
- Cada agente recibe una configuración MCP con `radome-memory` y las herramientas que su rol permite.

### M3 · Motor de orquestación

- Workflows definidos en YAML (`kit/workflows/*.yaml`) y compilados a máquinas de estado tipadas en `core`.
- Transiciones condicionadas por **gates** (funciones puras sobre artefactos y eventos) y por **aprobaciones**.
- Scheduler con límite de workers, cola por prioridad y presupuesto (tokens, minutos, reintentos).
- Worktrees: `git worktree add .radome/worktrees/<task>-<role>`; limpieza al cerrar la tarea.
- Evidencia: validador portado del starter kit (`check_evidence`) a TS, con SHA, criterios obligatorios y entorno. Los artefactos de verificación los genera el runner, no el agente.
- Política: `policy.yaml` → reglas evaluadas antes de cada acción privilegiada (push, comentar en MR, ejecutar comandos fuera del worktree).

### M4 · Git y MR

- `git` vía `simple-git`/spawn; `gh`/`glab` para issues y MR, reutilizando su autenticación (y Git Credential Manager).
- Grafo de ramas: `git log --graph` parseado a DAG y renderizado con layout de carriles propio (canvas) — más rápido que una librería genérica para miles de commits.
- **Validación paso a paso** como workflow `mr-validate`: `conflicts → ci → evidence → review → approvals → ready`. Cada paso es un gate con estado, explicación y acción sugerida.

### M5 · Visualizador de agentes

| Modo | Tecnología | Fuente de datos |
|---|---|---|
| Terminal | Ink: tabla, barras de contexto, log | `events.subscribe` |
| Gráfico | React Flow: nodos rol/artefacto, aristas animadas en handoffs | Proyección `workflowGraph` |
| Cute | PixiJS: oficina en tilemap, agentes con *pathfinding* (A*) entre puestos, archivador (memoria), estantería (docs), pizarra (plan), sala de QA (verifier) | Proyección `officeScene` |

**Skins**: sprite base 32×32 (4 direcciones × 4 frames) con capas: cuerpo, ropa por **rol**, accesorio/insignia por **motor**, color de acento por **tipo** (orquestado, validador, ejecutor). Se generan por *palette swap* → N roles × M motores sin dibujar N×M sprites.

| Rol | Atuendo | Puesto |
|---|---|---|
| Orchestrator | Chaqueta larga, auricular | Mesa central con pantallas |
| Analyst | Camisa, libreta | Junto a la pizarra |
| Architect | Chaleco, planos | Mesa de dibujo |
| Backend | Sudadera oscura | Puesto con 2 monitores |
| Frontend | Cazadora clara | Puesto con tableta gráfica |
| Data/Integration | Mono técnico | Rack de servidores |
| Verifier | Bata de laboratorio | Sala de pruebas |
| Reviewer/Security | Traje, lupa | Despacho acristalado |
| Skill Maintainer | Delantal de taller | Banco de herramientas |

| Motor | Insignia / acento |
|---|---|
| Claude | Insignia naranja-arena, auricular |
| ChatGPT | Insignia verde-azulada |
| Copilot | Insignia violeta |

(Colores e insignias genéricos: no se usan logotipos de terceros.)

### M6 · Memoria compartida — propuesta

**Problema**: cargar toda la documentación en cada agente desperdicia tokens y degrada la calidad (contexto ruidoso).

**Solución**: *progressive disclosure* en tres niveles + memoria con procedencia, servido por MCP.

```mermaid
flowchart LR
  A[Agente arranca] --> L0["Nivel 0 · Mapa<br/>INDEX.md ≤ 2k tokens<br/>(qué existe y para qué)"]
  L0 -->|search| L1["Nivel 1 · Resultados<br/>título + resumen + ref<br/>~50 tokens c/u"]
  L1 -->|read_section| L2["Nivel 2 · Sección exacta<br/>solo lo necesario"]
  L2 -->|related| L1
  A -->|remember| F[(Hechos de sesión<br/>con procedencia)]
  F -->|promote ✓ humano| P[(Memoria de proyecto)]
```

1. **Indexado**: Markdown troceado por encabezados (sección = unidad), con resumen de una línea, palabras clave, enlaces y hash. Código: símbolos y firmas vía tree-sitter (estilo *repo map*), no cuerpos completos.
2. **Búsqueda híbrida**: BM25 (FTS5) + vectores (sqlite-vec) fusionados con **Reciprocal Rank Fusion**; re-ranking ligero por recencia y por "documentos útiles en tareas similares".
3. **Mapa `INDEX.md`** autogenerado: áreas, documentos clave y cuándo consultarlos. Es lo único que el agente recibe "gratis".
4. **Herramientas MCP** (`radome-memory`):
   - `search(query, k=5, scope?)` → refs con resumen y coste en tokens.
   - `read_section(ref)` → contenido de la sección.
   - `related(ref)` → secciones enlazadas / vecinas.
   - `remember(fact, evidence?)` → hecho de sesión con agente, SHA y TTL.
   - `recall(topic)` → hechos de sesión/proyecto relevantes.
5. **Presupuesto**: cada respuesta incluye su coste en tokens; el servidor corta resultados que exceden el presupuesto restante del agente.
6. **Métricas**: tokens servidos vs. tokens totales del corpus → ahorro estimado visible en el HUD y en la vista de memoria.

**Por qué no solo un `.md` gigante**: no escala y se carga entero. **Por qué no un servicio vectorial externo**: añade operación y saca datos de la máquina. SQLite + FTS5 + sqlite-vec da búsqueda híbrida en un único fichero, local y rápido.

### M7 · Visor de docs y tareas

- `md-viewer`: remark-gfm, remark-frontmatter, rehype-shiki, Mermaid renderizado en cliente con tema RADOME, callouts (`> [!NOTE]`), índice lateral.
- Vista de tarea: línea temporal construida desde eventos + artefactos; cada artefacto abre su Markdown/JSON renderizado.
- Diagramas automáticos: el daemon genera Mermaid del workflow recorrido y del grafo de dependencias de tareas.

### M8 · Configuración

`.radome/` en el repo (versionable) + `~/.radome/` (preferencias de usuario, nunca secretos).

```yaml
# .radome/radome.yaml
version: 1
project: radome
stack: [node-ts, react-vite]          # perfiles de kit/stacks/
git: { provider: github, branch_pattern: "{type}/{issue}-{slug}" }
engines:
  default: claude
  roles:
    orchestrator: { engine: claude, model: opus }
    verifier:     { engine: codex }
    frontend:     { engine: copilot }
autonomy: L1
skills:
  packs:
    - { source: github:addyosmani/agent-skills, ref: <commit>, include: [spec-driven-development, planning-and-task-breakdown, test-driven-development, code-review-and-quality, documentation-and-adrs] }
    - { source: github:emilkowalski/skills, ref: <commit>, include: [emil-design-eng, animate, review-animations] }
policy: .radome/policy.yaml
memory: { embeddings: local, model: multilingual-e5-small }
ui: { splash: true, theme: radome-eink, locale: es }
```

Detalle de perfiles y roles en [docs/agentic](../agentic/README.md).

### M9 · Splash

- `splash/radome_splash.py`, solo stdlib: en las terminales de RADOME muestra el águila de tinta (`splash/radome_logo_term.png`, preconvertida de `docs/logos/radome-logo-ink.png`) como imagen a la resolución de la pantalla (OSC 1337), con el lema y las comprobaciones, y un resplandor que late en el ojo; en las demás imprime una línea. Ver [identidad de marca](../brand/04-identidad-marca.md).
- La GUI la ejecuta en la primera terminal al arrancar; si Python no está, muestra un fotograma estático equivalente.

---

## 6. Seguridad

| Amenaza | Control |
|---|---|
| Prompt injection desde issues, webs o docs | Contenido externo marcado como datos; acciones privilegiadas pasan por `Policy Enforcer`; aprobaciones humanas. |
| Agente que se sale del worktree | `cwd` restringido, permisos de herramientas por rol, lista de comandos permitidos por perfil. |
| Fuga de secretos | No se almacenan credenciales; detección de secretos en diffs antes de MR; `.radome/` en `.gitignore` para datos locales. |
| Acceso al daemon por otro proceso | Solo loopback/named pipe + token por arranque con permisos de usuario. |
| Skills de terceros maliciosas o alteradas | Fijadas por commit, hash verificado, diff visible al actualizar. |
| Desactivación de gates por el agente | Ficheros de política y CI fuera del scope de escritura del agente; gates evaluados por el daemon. |

## 7. Calidad y testing

| Nivel | Herramienta | Objetivo |
|---|---|---|
| Unitario | Vitest | `core`, `protocol`, `knowledge` ≥ 90 %; global ≥ 80 %. |
| Contrato | Zod + snapshots de JSON Schema | Compatibilidad RPC/eventos. |
| Integración | Vitest + repos Git temporales + CLIs simulados (*fake engines*) | Workflows completos sin gastar tokens. |
| E2E | Playwright (webview) + `tauri-driver` | Sesiones, vistas, HUD. |
| Arquitectura | dependency-cruiser + eslint-plugin-boundaries | Reglas de dependencia del §3. |
| Rendimiento | Benchmarks de búsqueda e indexado en CI | RNF-01/02. |

**Fake engines**: adaptador que reproduce secuencias de eventos grabadas. Permite tests deterministas del orquestador y de los visores.

## 8. Riesgos técnicos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Cambios en flags/salida de los CLIs de IA | Alto | Capa de adaptadores, tests de contrato por versión, ACP preferente, `rad doctor` avisa. |
| Términos de uso de las suscripciones | Alto | Solo conducir CLIs oficiales en local para el propio usuario; revisar ToS en fase 1. |
| Telemetría de contexto no expuesta por algún CLI | Medio | Estimación por tokenizer aproximado, marcada como "~". |
| `node-pty` y empaquetado nativo en Windows | Medio | Spike en fase 1; binarios precompilados; CI Windows. |
| Rendimiento de embeddings locales en equipos modestos | Medio | Indexado en segundo plano, modelo pequeño, BM25 funciona sin vectores. |
| Complejidad de la vista 16 bits | Medio | Llega en fase 4, tras el modo terminal y el gráfico; assets por palette swap. |
