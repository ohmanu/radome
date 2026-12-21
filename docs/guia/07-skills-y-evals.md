# Skills, evals y `rad reflect`

## Skills

Una skill es una instrucción reutilizable para un rol. Por ejemplo: cómo implementar una funcionalidad, cómo reproducir un error o cómo revisar un cambio.

- **Las del kit:** `intake`, `implement-feature`, `reproduce-bug`, `verify-feature`, `review-change`, `security-review`, `prepare-mr`, `validate-mr`…
- **Packs:** puedes añadir packs de skills de otros repositorios. Cada pack se fija a un commit para que no cambie sin que lo sepas.

```powershell
rad skills                                   # packs, skills, roles a los que aplican y si están intactas
rad skills add github:dueño/repo --include test-driven-development
rad skills pin <pack>                        # lo mueve al último commit y enseña qué cambia
rad skills remove <pack>
rad skills sync
```

`rad skills sync` instala lo que falte y comprueba que ninguna skill se ha tocado: cada una tiene su sha256 en `skills.lock.yaml`. También genera las instrucciones que lee cada motor: `CLAUDE.md`, `AGENTS.md`, las de Copilot y `.claude/skills`.

## Evals

Los evals comprueban que una skill hace lo que dice. Cada caso de `kit/evals/cases.yaml` se ejecuta así:

1. Un agente real trabaja sobre una copia de un proyecto de ejemplo.
2. Unos checks deterministas lo puntúan: qué respondió, qué ficheros cambió y cuáles no debía tocar.

```powershell
rad eval run                                 # todos los casos
rad eval run --skill review-change --engine codex
rad eval run --models claude,codex/gpt-6-luna   # los mismos casos con cada motor y modelo
rad eval run --candidate C:\borradores\review-change
rad eval report
```

`--models` compara motores y modelos: el informe da una línea por cada uno, y la ejecución solo pasa si pasan todos.

`--candidate` compara un `SKILL.md` propuesto con el del kit, caso a caso, antes de cambiarlo. Se puede proponer si mejora o iguala al kit sin fallos críticos nuevos.

Algunos casos son **holdout** (`holdout: true` en `cases.yaml`). Con una candidata, de ellos solo se ve el total, no qué checks fallan. Así quien escribe la skill no puede ajustarla a esos casos. La candidata tampoco puede empeorar en el holdout ni sumar fallos críticos con ningún motor.

Los evals usan agentes de verdad, así que gastan tokens: una pasada completa son unos minutos y varios cientos de miles de tokens.

## `rad reflect`

```powershell
rad reflect                  # fallos que se repiten en los últimos 30 días
rad reflect --apply <id>
```

Busca en el historial los fallos que se repiten, como gates que caen una y otra vez o revisiones con el mismo hallazgo. Propone una regla, un check o una mejora de skill para cada uno.

Al aplicarlas, las reglas van a `.radome/rules.md`, que reciben todos los agentes. El resto se convierte en tareas.
