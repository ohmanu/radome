# Plan · issue #8

Cada test que respalda un criterio lleva el prefijo `ACn:` en su nombre, para que el `verify` del manifiesto lo seleccione con `-t` y no pase en vacío.

## 1. Selección pura de las skills instaladas de un rol (config)

- `packages/config/src/skills.ts`: `roleSkills(roles, lock, role, opts: { root, hasUi, exists? })` → `{ ref, pack, name, path }[]`.
  - Recorre `roles.roles[role].skills` (+ `skills_if_stack_has_ui` si `hasUi`), normaliza la ref con `KIT_PACK` como hace `skillUsers`, quita duplicados y conserva el orden de `roles.yaml`.
  - Se queda con las que están en `lock.packs[pack].skills[name]` y cuyo `SKILL.md` existe (`exists` inyectable para tests, por defecto `existsSync`).
  - `path` relativa con barras `/`: `.radome/skills/<pack>/<name>/SKILL.md` (usa `RADOME_DIR` y `SKILLS_DIR`).
- No hace falta tocar `packages/config/src/index.ts`: ya reexporta `./skills.ts` entero.
- Test nuevo `packages/config/src/role-skills.test.ts`:
  - `AC1:` lock con `radome:intake` y `addy:spec-driven-development` y sus `SKILL.md` en un directorio temporal → ambas, con su ruta.
  - `AC2:` skill del rol ausente del lock; skill en el lock sin `SKILL.md`; skill instalada de otro rol; `skills_if_stack_has_ui` con `hasUi: false` → ninguna aparece. Rol sin definición → `[]`.
- Verifica: `pnpm vitest run packages/config/src/role-skills.test.ts`.

## 2. El brief muestra las skills (core)

- `packages/core/src/agents.ts`: `BriefInput.skills?: readonly { name: string; path: string }[]`. En `composeBrief`, si hay skills, una parte entre el mapa y la tarea:
  `Skills de tu rol (léelas cuando la tarea lo pida):\n- intake: .radome/skills/radome/intake/SKILL.md\n…`. Cuenta como parte para que un brief solo con skills tampoco sea solo la tarea.
- `packages/core/src/agents.test.ts`:
  - El test actual de `composeBrief` sigue igual (sin skills → mismo texto).
  - `AC2:` `skills: []` produce exactamente el mismo brief que sin el campo.
  - `AC3:` lee `kit/roles.yaml` real (o usa sus 10 refs de frontend con UI y `context_budget`), compone con un mapa de ~2 000 tokens y una tarea de ~1 000 y comprueba `estimateTokens(brief) < context_budget` y que la sección de skills ocupa ≤ 400 tokens.
- Verifica: `pnpm vitest run packages/core/src/agents.test.ts`.

## 3. El daemon pasa las skills al brief

- `packages/daemon/src/agents.ts`: `AgentHost.roleSkills?(a: Pick<AgentRun, 'role' | 'cwd'>): { name; path }[]`; `AgentManager.brief` recibe el agente (o su `cwd`) y pasa `skills` a `composeBrief`. Si `roleSkills` lanza, se usa `[]`.
- `packages/daemon/src/rpc-server.ts`: implementación junto a `roleGoal` (línea ~267): raíz con `this.memory.rootFor(a.cwd)`, `readLock(root)`, `this.kit().roles`, `hasUi` de los stacks compuestos del proyecto (lo mismo que usa `SkillsService.sync`), y `roleSkills(...)`. Todo en `try/catch` → `[]`.
- `packages/daemon/src/agents.test.ts`:
  - `AC1:` el proyecto de prueba tiene `.radome/skills.lock.yaml` con `radome:implement-feature` y su `SKILL.md`; `agent.ask` con rol `backend` → el prompt contiene `implement-feature: .radome/skills/radome/implement-feature/SKILL.md` antes de `Tarea:`, y no contiene skills del lock que el rol no nombra.
  - `AC4:` lockfile inválido (YAML que no cumple `SkillsLock`) → `agent.ask` responde con éxito y el prompt no tiene la sección de skills.
- Verifica: `pnpm vitest run packages/daemon/src/agents.test.ts`.

## 4. Documentación

- `docs/agentic/README.md`, sección «Contexto limpio: cómo arranca un agente»: añadir que el brief lista las skills instaladas del rol con su ruta.
- Sin test; se revisa en la MR.

## 5. Cierre

- `pnpm typecheck && pnpm lint && pnpm test` (AC5).
- Comprobar a mano en la revisión que cada `verify` con `-t "ACn"` ejecuta al menos un test (la salida de vitest no debe decir que todos se saltaron).
