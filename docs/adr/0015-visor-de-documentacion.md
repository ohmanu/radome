# ADR-0015 · La pestaña DOCS pinta en el cliente el Markdown que el daemon lee del proyecto, y cuenta las tareas desde sus eventos

**Estado:** Propuesta · 2026-12-18

## Contexto
F7 empieza por el visor de documentación y tareas (M7):
- RF-M7-01: Markdown GFM con Mermaid, tablas, callouts, código resaltado y frontmatter.
- RF-M7-04: enlaces internos, búsqueda e índice lateral.
- RF-M7-02: tablero de tareas por estado, línea temporal y el detalle brief → plan → diff → evidencia → MR.
- RF-M7-03: diagramas generados, como el flujo del workflow seguido.

`rad docs [ruta]` abre el visor.

Hay tres límites que vienen de antes:
- El escritorio y la CLI solo hablan `protocol` (y `ui`): no leen ficheros del proyecto ni importan servicios (`clients-only-talk-protocol`).
- La memoria (M6) ya indexa los documentos por secciones, con anclas como las de GitHub.
- Un documento es contenido del proyecto, a veces escrito por un agente o copiado de fuera: se trata como datos, nunca como código (análisis técnico §10, prompt injection).

## Decisión
1. **El daemon lee; el cliente pinta.** Cuatro métodos sobre la carpeta de la sesión (o `dir`):
   - `docs.list`: los ficheros Markdown que ve el índice de memoria (los de git, respetando `.gitignore`), sin `.radome/worktrees/`. Cada uno con su primer `# ` como título.
   - `docs.read`: un documento entero (hasta 400 kB).
   - `docs.asset`: una imagen que muestra un documento (png, jpg, gif, webp, svg; hasta 4 MB), como URL `data:`.
   - `docs.open`: abre o enfoca la pestaña DOCS y registra `doc.opened` con la ruta. Antes comprueba que el documento existe.

   Las rutas son relativas al proyecto. Una ruta absoluta, con `..` o que sale por un enlace simbólico se rechaza (`InvalidParams`); una que no existe es `NotFound`.
2. **Render en `@radome/ui/markdown`.** Es unified (remark-parse, remark-gfm, remark-frontmatter, remark-rehype), con:
   - anclas como las del índice de memoria, para que un resultado de búsqueda caiga en su sección;
   - callouts con la sintaxis de GitHub (`> [!NOTE]` y los otros cuatro);
   - Shiki para el código (temas `min-light` y, en alto contraste, `github-light-high-contrast`), con los lenguajes cargados a demanda;
   - el frontmatter, que se devuelve aparte como objeto.

   El HTML crudo se descarta y el resultado pasa por rehype-sanitize antes del resaltado, así que no sobreviven `<script>`, `on*=` ni enlaces `javascript:`. Va en una ruta propia del paquete (`@radome/ui/markdown`) para que quien importe `@radome/ui` no cargue unified ni Shiki.
3. **Mermaid se dibuja en el cliente**, con `securityLevel: 'strict'` y los colores del tema (tinta y papel). Un diagrama roto enseña su código y el error, no rompe la página.
4. **La pestaña.** A la izquierda, los documentos por carpeta (primero la raíz, `.radome/` al final), un filtro y la búsqueda en la memoria (Intro). En el centro, el documento; a la derecha, su índice (h2 y h3), que se oculta si la ventana es estrecha.
   - Los enlaces a otro `.md` se abren en la pestaña y el botón «Atrás» deshace el salto. Los web van al navegador. Los demás avisan.
   - El documento anterior sigue en pantalla hasta que el nuevo está pintado: sin fotogramas en blanco.
   - Se recuerda el último documento de cada sesión.
5. **`rad docs [ruta]`.** La ruta es relativa a donde estás.
   - Con una ventana de RADOME abierta, abre la pestaña DOCS de la sesión de la terminal (o de la enfocada) en ese documento, también si la pestaña ya estaba abierta.
   - Sin ventana, imprime la lista de documentos o el Markdown del que pides.

6. **Tareas: el tablero y la línea temporal salen del registro de eventos.** La pestaña DOCS tiene dos modos, DOCUMENTOS y TAREAS. No hay un índice nuevo de tareas: todo se proyecta desde lo que ya guarda el daemon.
   - `task.board`: las ejecuciones de workflow del repositorio, terminadas incluidas, y los estados de cada workflow en orden, para las columnas. BLOCKED y FAILED van al final. El título sale de `task.created` o de la tarea de una sesión (`session.task`); si no hay, el id.
   - `task.timeline`: la tarea contada con sus eventos (`core/timeline.ts`). Entran la tarea, la rama, las entradas y transiciones del workflow, el scheduler, las aprobaciones, los gates, la política, los artefactos y la MR. Como `agent.started` no lleva tarea, los agentes son los que arrancaron en la carpeta de la tarea (su worktree), con su inicio y su final. Devuelve además los ficheros de `.radome/tasks/<id>/` en su worktree, en el orden brief, plan, manifiesto, evidencia y revisión.
   - **El workflow dibujado** (`workflowMermaid`) es un `stateDiagram-v2`, en vertical para que quepa en un panel lateral. Incluye las salidas, las alternativas, los reintentos («fallo») y la salida sin reintentos. Los estados recorridos van en gris y el actual en tinta.
   - **La vista de una tarea:** a la izquierda, el diagrama en miniatura, los artefactos y la línea temporal (lo último arriba). A la derecha, el artefacto elegido pintado con el mismo lector que los documentos, o el workflow en grande. `docs.read` acepta también YAML y JSON, que se muestran como código. El tablero y la tarea se refrescan con los eventos del daemon.

## Consecuencias
- El visor no añade un índice nuevo: la lista sale de los mismos ficheros que indexa la memoria, y la búsqueda es `memory.search` con `kind: 'doc'`. Si el proyecto no tiene `.radome/`, se ve todo menos la búsqueda.
- `doc.opened` deja constancia de qué documento abrió una persona y cuándo. Es la base para los indicadores de «analizado» (RF-M7-05), que tendrán que añadir lo que leen los agentes.
- Shiki y Mermaid pesan. En el escritorio se cargan solo al abrir DOCS: Mermaid con `import()` y los lenguajes de Shiki a demanda.
- Las tareas que no han entrado en un workflow no están en el tablero. Están en la pestaña TAREAS de F5, que pregunta a la forja.
- El diff de una tarea no está en su línea temporal: se ve en su MR, enlazada, o en la pestaña GIT. Tampoco hay línea temporal por sesión ni grafo de dependencias entre tareas, porque RADOME aún no registra dependencias.
- Pendiente en las siguientes entregas de F7: el grafo de agentes, la vista de memoria ampliada, los indicadores de «analizado» (RF-M7-05) y la exportación (RF-M7-06).

## Alternativas
- **Pintar en el daemon y mandar HTML.** El cliente sería más simple, pero Mermaid necesita un DOM y el tema es del cliente (alto contraste).
- **react-markdown.** Pinta con componentes React, pero el análisis técnico fija unified y rehype, y el HTML saneado es más fácil de probar en Node.
- **Abrir los ficheros desde el escritorio con Tauri.** Rompe la regla de que los clientes solo hablan `protocol` y no funcionaría en el modo web de desarrollo.
