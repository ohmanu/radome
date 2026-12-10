# ADR-0007 · Forjas vía `gh`/`glab`, una tarea por worktree y publicar solo con confirmación

**Estado:** Propuesta · 2026-12-10

## Contexto
F5 lleva RADOME de la tarea a la MR: listar issues, crear la rama de una tarea, analizarla, abrir la MR y validarla. Hay que hablar con GitHub y GitLab, aislar el trabajo de cada tarea y decidir qué puede hacer RADOME por su cuenta en la forja.

## Decisión
- **Forjas mediante sus CLIs oficiales** (`gh`, `glab`), con la sesión que la persona ya tiene iniciada, igual que los motores (ADR-0003). RADOME no guarda tokens. `packages/git` normaliza las respuestas JSON de ambas a un mismo modelo (`Task`, `MergeRequest`, `CheckRun`). Sin CLI o sin sesión, las tareas locales y la vista Git siguen funcionando y la forja se marca como no disponible.
- **Una tarea, una rama, un worktree, una sesión.** `rad branch new <tarea>` crea `tipo/<id>-<slug>` desde la rama por defecto, el worktree en `.radome/worktrees/<rama>` (excluido en `.git/info/exclude`) y una sesión en él. Los artefactos de la tarea (brief, manifiesto, plan, evidencia, revisión) viven en `.radome/tasks/<id>/` de ese worktree y viajan con la rama.
- **Publicar exige confirmación.** `mr create` y `mr comment` devuelven primero una vista previa; solo con `confirm` (el botón de la app, `--yes` o la respuesta en la terminal) se sube la rama y se publica (política `mr_create`, `mr_comment_publish`). Nunca desde una rama protegida.
- **RADOME no fusiona.** `rad mr validate` recorre el workflow `mr-validate` sobre el último commit (conflictos, CI, evidencia, revisión independiente, alcance del manifiesto, secretos, aprobaciones) y como mucho concluye `READY_TO_MERGE_BY_HUMAN`.
- El texto de issues y diffs que llega a un agente se trata como no confiable: va cercado y se neutralizan los delimitadores.

## Consecuencias
+ Sin credenciales propias ni API que mantener; los permisos son los de la persona.
+ Trabajar en paralelo en varias tareas no ensucia el checkout principal.
− Depende de versiones de `gh`/`glab` y de sus campos JSON; los adaptadores se prueban con respuestas grabadas.
− Los worktrees ocupan disco; `git worktree prune` limpia los huérfanos.

## Alternativas
- API REST/GraphQL con token propio: más control, pero guarda secretos y duplica la autenticación.
- `git switch` en el checkout principal: más simple, pero bloquea el trabajo en paralelo y mezcla cambios.
