# Reglas del repositorio
- Identifica la feature en `.ai/feature-map.md`. No inventes rutas o selectores.
- Lee `.ai/policy/policy.yaml` y el workflow aplicable antes de modificar código.
- Restituye el objetivo con tus palabras, define acceptance criteria y scope.
- Usa un worktree por tarea; no modifiques archivos fuera de scope sin autorización.
- No desactives tests, gates, protecciones, ni controles de autorización. No expongas secretos o datos reales.
- Verifica en un entorno reproducible; si no puedes ejecutar, informa BLOCKED, no PASS.
- No hagas merge ni deploy. Entrega MR y evidencia asociada al SHA final.
- El coordinador lee `.ai/agents/` y selecciona `.ai/skills/` según `.ai/workflows/`.
