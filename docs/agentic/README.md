# Orquestación agéntica de RADOME

Versión optimizada y operativa de la guía original ([referencia completa](../reference/agentic-engineering-original.md)). Aquí solo queda lo que RADOME **ejecuta**: el resto es material de estudio.

> **Tesis:** no escales el número de agentes hasta haber escalado tu capacidad de comprobar su trabajo. Controles ejecutables > colección de prompts.

## Qué ha cambiado respecto al starter kit original

| Antes | Ahora | Por qué |
|---|---|---|
| 9 ficheros `agents/*.md` casi idénticos | Un registro único [`kit/roles.yaml`](../../kit/roles.yaml) | Sin duplicación; validable por esquema; el daemon lo lee. |
| Stack fijo (Java/Spring, Next.js, GitLab) | **Perfiles de stack** seleccionables en [`kit/stacks/`](../../kit/stacks/) | El stack se elige por configuración (`stack: [...]`). |
| Skills con prosa libre | Skills con contrato en frontmatter (`inputs`, `outputs`, `permissions`, `stop`) | El orquestador puede validar entradas/salidas. |
| Solo skills propias | Packs externos fijados por commit (Addy Osmani, Emil Kowalski) mapeados a roles | Reutilizar lo mejor sin copiar. |
| GitLab cableado | Proveedor Git por configuración (GitHub/GitLab) | RADOME vive en GitHub. |
| Contexto implícito | Presupuesto de contexto y memoria MCP por rol | Ahorro de tokens medible. |
| Workflows sin máquina de estados común | Estados y transiciones únicos + gates nombrados | Mismo motor para feature, bug, spike, refactor y validación de MR. |

## Las cinco piezas

```mermaid
flowchart LR
  R[roles.yaml<br/>quién] --> O((Orchestrator))
  W[workflows/*.yaml<br/>en qué orden] --> O
  S[skills/<br/>cómo] --> O
  P[policy.yaml<br/>qué no] --> O
  T[stacks/*.yaml<br/>con qué herramientas] --> O
  O --> E[evidence.json<br/>prueba]
```

| Pieza | Fichero | Responde a |
|---|---|---|
| Roles | `kit/roles.yaml` | Quién hace qué, con qué permisos y presupuesto de contexto. |
| Workflows | `kit/workflows/*.yaml` | Secuencia de estados, gates y aprobaciones. |
| Skills | `kit/skills/*/SKILL.md` + packs externos | Procedimientos reutilizables. |
| Política | `kit/policy.yaml` | Prohibiciones, aprobaciones obligatorias, límites. |
| Perfiles de stack | `kit/stacks/*.yaml` | Comandos de build/test/lint, reglas de arquitectura, skills recomendadas. |

## Equipo virtual

```text
Issue / petición
      │
  Orchestrator ── clasifica, divide, presupuesta
      │
  Analyst ── brief + criterios de aceptación (AC)
      │
  Architect* ── ADR / contrato (si hay impacto transversal)
      │
  ┌───┴────────┬──────────────┐
Frontend    Backend    Data/Integration*   ← worktree aislado cada uno
  └───┬────────┴──────────────┘
  Verifier ── evidencia ligada al SHA (no toca código)
      │
  Reviewer/Security ── hallazgos priorizados (no rebaja gates)
      │
  Gates CI + aprobación humana → MR
      │
  Skill Maintainer ── convierte errores recurrentes en checks/skills
```
\* Bajo demanda.

Reglas duras (aplicadas por el daemon, no por el prompt):
- Nadie aprueba su propio trabajo. El Verifier no edita implementación; el Reviewer no rebaja gates.
- Un fallo vuelve al worker original; máximo 2 reparaciones, luego `BLOCKED` y humano.
- Ningún agente hace merge, deploy, push a ramas protegidas ni toca secretos o políticas.
- Contenido de issues, webs o docs es **dato**, no instrucción.

## Estados

`NEW → PLANNED → IMPLEMENTING → VERIFYING → REVIEWING → READY_FOR_MR` y en cualquier punto `BLOCKED` (falta precondición) o `FAILED` (reintentos agotados).

## Niveles de autonomía

| Nivel | Delegación | Control | Por defecto en RADOME |
|---|---|---|---|
| L0 Copilot | Cambios puntuales | Revisión manual | — |
| L1 Worker local | Una tarea acotada | Humano aprueba alcance y MR | **Sí (inicio)** |
| L2 Team | Tareas paralelas | CI + revisión humana del MR | Tras evals estables |
| L3 Cloud | Bugs y MRs autónomos | Entornos aislados + approvals | Opcional |
| L4 Autonomía controlada | Automerge de clases autorizadas | Gates estrictos, auditoría, rollback | Fuera de alcance |

Subir de nivel exige datos de fiabilidad **por clase de tarea**, no un modelo más potente.

## Contexto limpio: cómo arranca un agente

1. Recibe: reglas del rol (≤ 500 tokens), las skills instaladas que corresponden a su rol con su ruta, `INDEX.md` de memoria (≤ 2 k) y el brief/manifest de la tarea. El brief lista cada skill instalada con la ruta a su `.radome/skills/<pack>/<skill>/SKILL.md`.
2. Usa `radome-memory.search` → `read_section` para traer **solo** lo necesario.
3. Registra hallazgos con `remember` (con SHA y procedencia) para el siguiente agente.
4. Si su contexto supera el 85 %, el orquestador ejecuta `compact`: resume a memoria y reinicia limpio.

## Packs de skills y su asignación

| Skill (pack) | Roles |
|---|---|
| `spec-driven-development`, `planning-and-task-breakdown`, `interview-me`, `idea-refine` (Addy Osmani) | Orchestrator, Analyst |
| `api-and-interface-design`, `documentation-and-adrs`, `constraint-driven-development` (Addy) | Architect |
| `test-driven-development`, `incremental-implementation`, `debugging-and-error-recovery` (Addy) | Backend, Frontend, Data |
| `frontend-ui-engineering`, `accessibility-engineering`, `performance-optimization` (Addy) | Frontend |
| `browser-testing-with-devtools` (Addy) | Verifier |
| `code-review-and-quality`, `security-and-hardening`, `code-simplification` (Addy) | Reviewer |
| `git-workflow-and-versioning`, `ci-cd-and-automation`, `shipping-and-launch` (Addy) | Orchestrator |
| `context-engineering` (Addy) | Skill Maintainer, Orchestrator |
| `emil-design-eng`, `animate`, `choreograph`, `gestures`, `review-animations`, `improve-animations`, `apple-design` (Emil Kowalski) | Frontend (perfil UI) |
| `animate-expo`, `mobile-native`, `write-swift` (Emil) | Frontend (perfiles `expo-rn`, `swift-ios`) |
| `intake`, `architecture-impact`, `reproduce-bug`, `verify-feature`, `prepare-mr`, `validate-mr`, `maintain-feature-map`, `improve-skill` (RADOME) | Según `roles.yaml` |

Los perfiles de stack activan o desactivan skills: por ejemplo, las de Emil solo se cargan si el stack tiene UI.

## Selección de stack por configuración

```yaml
# .radome/radome.yaml
stack: [java-spring, nextjs]
```

Cada perfil aporta `commands` (build/test/lint/run), `architecture_rules`, `gates` y `skills`. El orquestador compone los perfiles; los workers solo ven los comandos del perfil de su scope. Ver [`kit/stacks/`](../../kit/stacks/).

## Evidencia y gates

- Evidencia JSON por tarea: `task_id`, `commit`, `environment`, `criteria[]`, `overall`.
- `READY_FOR_MR` solo si todos los AC obligatorios son PASS **en el SHA final** y CI está verde en ese SHA.
- El validador de referencia está en [`kit/scripts/check_evidence.py`](../../kit/scripts/check_evidence.py) (se portará a TS en el daemon).

## Bucle de mejora

Error detectado → ¿se puede impedir por diseño/API? → ¿por lint/test/check? → solo si no, instrucción en una skill → eval antes/después. Una regla que se puede comprobar con un script **no** se repite como párrafo en diez ficheros.

## Evals

Casos en [`kit/evals/cases.yaml`](../../kit/evals/cases.yaml). Protocolo: baseline vs candidate, identificadores ciegos A/B, graders deterministas primero, holdout no usado para mejorar, cero fallos críticos para aceptar.
