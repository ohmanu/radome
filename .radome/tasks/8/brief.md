# Brief · issue #8 · El brief de un agente incluye las skills de su rol

## Problema

Cada rol nombra sus skills en `kit/roles.yaml` (`roles.<rol>.skills` y, si el stack tiene UI, `skills_if_stack_has_ui`), y `rad skills sync` las instala en `.radome/skills/<pack>/<skill>/` y las registra en `.radome/skills.lock.yaml` (ADR-0013, decisión 1–4). Pero el brief con el que arranca un agente (`composeBrief`, `packages/core/src/agents.ts:266`, llamado desde `AgentManager.brief`, `packages/daemon/src/agents.ts:282`) solo lleva rol, objetivo, mapa de conocimiento y tarea. El agente no sabe qué skills le tocan ni dónde están, y tiene que buscarlas (o no las usa). La issue pide que el brief liste las skills del rol **instaladas**, con la ruta de su `SKILL.md`, sin pasarse del `context_budget` del rol (6 000 tokens, `kit/roles.yaml` `defaults.context_budget`).

## Alcance

Dentro:
- Una función pura que, a partir de los roles del kit, el lockfile del proyecto y el rol, devuelve las skills del rol que están instaladas: `{ ref, pack, name, path }`, con `path` = `.radome/skills/<pack>/<skill>/SKILL.md` (relativa a la raíz del proyecto). Las refs sin pack (`intake`) son del pack `radome` (`KIT_PACK`), igual que en `skillUsers` (`packages/config/src/skills.ts:70`).
- `BriefInput` gana un campo `skills` y `composeBrief` añade una sección corta («Skills de tu rol: …», una línea por skill con nombre y ruta) entre el mapa y la tarea. Sin skills, el brief queda exactamente como hoy (los tests actuales de `composeBrief` no cambian).
- `AgentHost` gana una forma de obtener esas skills por agente (p. ej. `roleSkills?(a)`), implementada en `rpc-server.ts` con `readLock(root)` y `this.kit().roles`; `AgentManager.brief` la pasa a `composeBrief`. Un error al leer el kit o el lockfile deja el brief sin skills, no impide arrancar el agente (mismo patrón que `roleGoal`).
- Tests: función pura (config), composición (core) e integración `agent.ask` (daemon).

Fuera:
- Cambiar `rad skills sync`, el lockfile, los adaptadores (`CLAUDE.md`, `AGENTS.md`, `.claude/skills/`) o `kit/roles.yaml`.
- Incluir el contenido de los `SKILL.md` en el brief (solo la ruta; el agente los lee si los necesita).
- Skills que vienen de stacks o de estados de workflow (solo las del rol).
- Instalar skills en este repositorio.

## Supuestos

- «Instalada» = presente en `.radome/skills.lock.yaml` (`packs[pack].skills[name]`) **y** con `SKILL.md` en disco. Una skill del lock cuyo directorio falta no se lista (es la que `rad skills list` marcaría como que falta).
- La raíz del proyecto es la que ya usa la memoria (`this.memory.rootFor(a.cwd)`); en un worktree, la ruta relativa sigue siendo válida porque `.radome/skills/` está versionado.
- `skills_if_stack_has_ui` cuenta solo si el proyecto tiene UI según sus stacks (`composed.hasUi`), igual que al instalar.
- El brief también aplica a `continue`/`compact` solo si hoy pasan por `brief()`; no se añaden skills a los prompts de continuación.
- Lo que mide AC3 es `estimateTokens` (el mismo estimador que `briefTokens`).

## Riesgos

- **Demo vacía:** este repositorio no tiene `.radome/skills.lock.yaml` ni `.radome/skills/`; sin un `rad skills sync` previo la demo no mostrará ninguna skill en el brief. Hay que decidir si la demo hace sync antes (pregunta 1).
- **Presupuesto:** el rol con más skills (frontend con UI) tiene 10; con nombre + ruta son ~25 tokens por línea (~250 en total). Con un mapa de ~2 k tokens sigue holgado, pero si se añadieran descripciones crecería.
- **Paso vacuo de los `verify`:** los comandos filtran con `-t "ACn"`; si el test no lleva ese prefijo en su nombre, vitest puede salir con 0 sin ejecutar nada. El plan obliga a nombrar los tests con `ACn:` y la revisión debe comprobarlo.
- Leer el kit y el lockfile en cada arranque de agente añade E/S síncrona; es pequeña, pero si molesta se puede cachear con la del kit.

## Preguntas abiertas

1. ¿La demo de F6 debe ejecutar `rad skills sync` antes de lanzar la tarea B para que se vea el efecto, o basta con los tests?
2. ¿Se incluye la descripción de cada skill (del frontmatter de `SKILL.md`) junto a la ruta? Ayuda al agente a elegir pero cuesta tokens y una lectura por skill. Propuesta: no, solo nombre y ruta.
3. ¿El `context_budget` cuenta la tarea? `roles.yaml` lo define como «instrucciones fijas que recibe el rol al arrancar». AC3 se plantea con la tarea incluida (más estricto); confirmar.
4. ¿Ruta relativa a la raíz del proyecto o a `cwd` del agente (que en worktrees es la raíz del worktree)? Propuesta: relativa, y el agente la resuelve desde su `cwd`.
5. Si una skill del rol está también copiada en `.claude/skills/`, ¿se menciona? Propuesta: no; la fuente canónica es `.radome/skills/`.
