# ADR-0015 · La pestaña DOCS pinta en el cliente el Markdown que el daemon lee del proyecto

**Estado:** Propuesta · 2026-12-18

## Contexto
F7 empieza por el visor de documentación (M7): RF-M7-01 (Markdown GFM con Mermaid, tablas, callouts, código resaltado y frontmatter) y RF-M7-04 (enlaces internos, búsqueda e índice lateral). `rad docs [ruta]` abre el visor.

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

## Consecuencias
- El visor no añade un índice nuevo: la lista sale de los mismos ficheros que indexa la memoria, y la búsqueda es `memory.search` con `kind: 'doc'`. Si el proyecto no tiene `.radome/`, se ve todo menos la búsqueda.
- `doc.opened` deja constancia de qué documento abrió una persona y cuándo. Es la base para los indicadores de «analizado» (RF-M7-05), que tendrán que añadir lo que leen los agentes.
- Shiki y Mermaid pesan. En el escritorio se cargan solo al abrir DOCS: Mermaid con `import()` y los lenguajes de Shiki a demanda.
- Pendiente para las siguientes entregas de F7: el tablero y la línea temporal de tareas (RF-M7-02), los diagramas generados (RF-M7-03), el grafo de agentes y la exportación (RF-M7-06).

## Alternativas
- **Pintar en el daemon y mandar HTML.** El cliente sería más simple, pero Mermaid necesita un DOM y el tema es del cliente (alto contraste).
- **react-markdown.** Pinta con componentes React, pero el análisis técnico fija unified y rehype, y el HTML saneado es más fácil de probar en Node.
- **Abrir los ficheros desde el escritorio con Tauri.** Rompe la regla de que los clientes solo hablan `protocol` y no funcionaría en el modo web de desarrollo.
