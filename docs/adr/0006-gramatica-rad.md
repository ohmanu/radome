# ADR-0006 · Gramática del comando `rad`

**Estado:** Propuesta · 2026-12-08

## Contexto
La propuesta inicial mezcla formas (`rad agents`, `rad -agents -graphic`, `rad agents -graphic -cute`).

## Decisión
Forma canónica `rad <recurso> [<acción>] [<args>] [--flags]`, flags largos (`--graphic`) y cortos (`-g`). El parser normaliza las formas con guion simple (`rad -agents -graphic`) a la canónica para no romper la memoria muscular. Todos los comandos admiten `--json` y devuelven códigos de salida documentados.

## Consecuencias
+ Predecible, autocompletable, scriptable.
