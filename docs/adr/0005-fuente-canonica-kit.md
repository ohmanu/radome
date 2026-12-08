# ADR-0005 · Fuente canónica de instrucciones y perfiles de stack

**Estado:** Propuesta · 2026-12-08

## Contexto
Cada motor lee instrucciones de ficheros distintos (`CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`, skills). Duplicar reglas genera deriva. El stack debe elegirse por configuración.

## Decisión
`kit/` (y `.radome/` en cada proyecto) es la fuente canónica: `roles.yaml`, `policy.yaml`, `workflows/`, `skills/`, `stacks/`. Los ficheros de cada motor se **generan** (`rad skills sync`) y no se editan a mano. Los packs externos se fijan por commit.

## Consecuencias
+ Una regla, un sitio; cambiar de stack es cambiar una línea.
− Requiere generador y validación de esquema.
