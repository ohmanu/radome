# ADR-0013 · Skills instaladas en el repositorio, fijadas por commit, y adaptadores generados

**Estado:** Propuesta · 2026-12-17

## Contexto
ADR-0005 decide que `.radome/` y el kit son la fuente canónica, y que los ficheros de cada motor (`CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`, `.claude/skills/`) se generan. Falta lo que lo hace realidad. Los roles del kit ya nombran skills de packs externos (`addy:…`, `emil:…`), pero nada los instalaba. Los requisitos son RF-M8-03/04/05: instalar desde git con el commit fijado, verificar la integridad y mostrar a qué roles aplica cada skill. El análisis técnico añade una amenaza: un pack de terceros alterado no debe cambiar el comportamiento sin revisión.

## Decisión
1. **Las skills se instalan en el repositorio**, en `.radome/skills/<pack>/<skill>/`, y se versionan.
   - Así cualquier motor las lee sin red.
   - Una actualización llega como diff en la MR y la revisa una persona.
   - Las skills del kit forman el pack `radome` y se instalan igual, desde el RADOME que ejecuta el daemon (`radome@<versión>`).
2. **Cada pack se fija a un commit en `radome.yaml`** (`skills.packs[].ref`).
   - `rad skills add` resuelve la rama por defecto, o `--ref`, a un commit y lo guarda.
   - `rad skills pin` mueve el pack a otro commit y lista qué skills se añaden, cambian o desaparecen.
   - Nunca se sigue una rama.
   - Se admiten `github:dueño/repo` y cualquier `git:<url o ruta>`.
   - Los clones viven en una caché de `~/.radome/cache/skills/`.
3. **Integridad.** `.radome/skills.lock.yaml` guarda, por pack, la fuente, el commit, la licencia y un sha256 de cada skill (rutas y contenido, sin contar los finales de línea).
   - `rad skills list` compara lo instalado con el lockfile y marca las skills modificadas o que faltan; si hay alguna, sale con código 3.
   - `rad skills sync` se niega a continuar si alguna está modificada. `--force` las restaura al commit fijado.
4. **Se instalan solo las skills que se usan.** Por defecto, de cada pack se instalan las que nombran los roles, los stacks del proyecto y los estados de los workflows. `include` lo cambia. Las que se piden pero el pack no tiene se avisan.
5. **Licencia.** Se lee la primera línea del LICENSE del repositorio y se guarda en el lockfile. Un pack sin LICENSE se instala con un aviso.
6. **Adaptadores.**
   - `sync` escribe el mismo bloque de instrucciones en `CLAUDE.md`, `AGENTS.md` y `.github/copilot-instructions.md`: stack y comandos, reglas de la política, y una tabla de skills con quién las usa y un enlace a su `SKILL.md`.
   - El bloque va entre marcas `<!-- radome:begin … -->` y `<!-- radome:end -->`. Lo que una persona escriba fuera se conserva.
   - Cada skill instalada se copia también a `.claude/skills/`. Si dos skills tienen el mismo nombre, se usa `<pack>-<skill>`.
   - El lockfile apunta lo generado para borrar lo que sobre.
7. `add`, `pin` y `remove` editan `radome.yaml` y terminan con un `sync`, así que los adaptadores nunca quedan atrasados.

## Consecuencias
- Cambiar de skills es cambiar `radome.yaml` y revisar el diff. Una skill alterada a mano se detecta antes de que un agente la lea a través de los adaptadores.
- El repositorio crece con el texto de las skills que usa. Son Markdown pequeños.
- El brief de un agente todavía no incluye sus skills: las encuentra a través de las instrucciones del motor. Inyectarlas por rol en el brief queda para más adelante, junto al presupuesto de contexto del rol.
- La licencia solo se detecta, no se interpreta. Aceptarla es de una persona (`license_check: required` en `PACKS.yaml`).
- El commit del pack `radome` cambia con cada versión de RADOME, aunque las skills no cambien. El hash es lo que cuenta.
