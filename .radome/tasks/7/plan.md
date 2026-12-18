# Plan · issue #7

Cada paso deja la suite en verde. Los nombres de test llevan el id del criterio (`AC1`, `AC2`, `AC3`) porque el manifiesto los filtra con `-t`.

## 1. Criterio único en core

- **Fichero:** `packages/core/src/policy.ts`
  - Exportar `skipCiCommits(messages: readonly string[]): string[]`: el asunto (primera línea) de cada mensaje que casa con `SKIP_CI`, en orden.
  - `decide` (caso `push`) la usa en lugar de su `find` propio; el texto de la denegación no cambia.
- **Tests:** `packages/core/src/policy.test.ts`
  - `AC1 · skipCiCommits detecta cada variante`: una tabla con `[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`, `[actions skip]` (también en mayúsculas y en el cuerpo) y `skip-checks: true` como trailer → devuelve el asunto.
  - `AC2 · skipCiCommits sin marcas devuelve []`: mensajes normales, `skip ci` sin corchetes y `skip-checks: false` → `[]`.
  - Los tests de `decide` que ya existen (p. ej. `skip-checks: true`, línea ~117) siguen pasando.

## 2. Contrato RPC

- **Fichero:** `packages/protocol/src/rpc.ts`, resultado de `mr.create`: `warnings: z.array(z.string()).optional()`, con un comentario JSDoc («avisos de la vista previa, p. ej. commits que piden saltarse CI»).
- **Tests:** ninguno nuevo; lo cubre `pnpm typecheck`. No hay esquema JSON exportado para RPC (`packages/protocol/schemas/` solo tiene eventos y ficheros del kit), así que no hay que regenerar nada.

## 3. Daemon: avisos en la vista previa

- **Fichero:** `packages/daemon/src/work.ts`, `WorkService.mrCreate`
  - Leer `messages = await repo.messages(baseRef)` una sola vez, junto a `subjects`, y reutilizarlo en el `guard` del push.
  - `warnings = skipCiCommits(messages).map(s => \`el commit «${s}» pide saltarse CI: la política skip_ci denegará el push\`)`. El texto exacto depende de las preguntas abiertas 2 y 3 del brief.
  - Añadir `warnings` a `preview` solo si no está vacío (así AC2 = campo ausente), de modo que también lo lleven el resultado `approval` y el confirmado.
- **Tests:** `packages/daemon/src/work.test.ts`, en `describe('policy enforcer …')` o en un `it` nuevo:
  - `AC1 · la vista previa de mr.create nombra los commits con [skip ci]`: un commit `feat: cuatro\n\n[skip ci]` y otro con `skip-checks: true` → `mr.create` sin `confirm` responde con `created: false` y `warnings` que contienen `feat: cuatro` y el otro asunto; no hay push (`ls-remote` vacío) ni `policy.denied`.
  - `AC2 · sin marcas no hay aviso`: una rama con commits normales → `warnings` es `undefined` o está vacío.
  - El test que ya existe para la denegación `skip_ci` con `confirm` sigue pasando.

## 4. CLI: mostrarlo antes de preguntar

- **Fichero:** `apps/cli/src/work-commands.ts`, `mrCmd` / `create`: tras el cuerpo y antes de `confirmed(...)`, escribir cada aviso con `mark('warn', env.style)`. En `--json` no se imprime nada, porque los avisos ya van en `data: preview`.
- **Tests:** `apps/cli/src/work-commands.test.ts`
  - `AC3 · rad mr create avisa del [skip ci] antes de pedir confirmación`: un commit con `[skip ci]`, la respuesta `n` → `written` contiene el aviso con el asunto, y el aviso aparece antes de la pregunta (comparar índices en `written`/`asked`); `forge.prs` sigue vacío. En `--json`, `data.warnings` lo contiene.

## 5. Cierre

- `pnpm check` (formato, lint, typecheck, arch, kit, tests).
- Commit `feat(mr): la vista previa de rad mr create avisa de los commits con [skip ci] (#7)`.
