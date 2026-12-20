# Guion de la demo de RADOME 1.0

Unos 6 minutos. Se graba en un proyecto pequeño y real con GitHub (`gh` con la sesión iniciada) y al menos un motor con la sesión iniciada. Conviene preparar antes una issue sencilla, como «añadir `--version` a la CLI».

| # | Qué se ve | Qué se hace |
|---|---|---|
| 1 | El arranque | Abrir RADOME desde el menú Inicio: el splash y la ventana conectada (`MESH 1/1`, `RADOMED 1.0.0`). |
| 2 | Proyecto | En la terminal: `rad init`, `rad doctor`, `rad status`. |
| 3 | Sesiones | `Ctrl+Shift+N` crea una sesión, `Ctrl+Shift+T` una segunda terminal, `Ctrl+1`/`Ctrl+2` cambian entre sesiones. `Ctrl+K` para enseñar la paleta. |
| 4 | Memoria | `rad memory search "cómo se arranca la CLI"` y la pestaña MEMORIA con el grafo de una sección. |
| 5 | Un agente | `rad ask "¿dónde se parsean los argumentos?"`, y la pestaña AGENTES en TABLA mientras trabaja. |
| 6 | La tarea | `rad task`, `rad branch new <issue>` (rama, worktree y sesión nueva) y `rad analyze <issue>`. Abrir el manifiesto en DOCS. |
| 7 | El workflow | `rad flow start <issue>`, `rad flow approve --gate scope_approved` y `rad flow run`. Cambiar la pestaña AGENTES a GRAFO y luego a OFICINA mientras el scheduler mueve la tarea. |
| 8 | Evidencia | Cuando llegue a READY_FOR_MR: `rad run verify` y la evidencia en `.radome/tasks/<issue>/`. |
| 9 | La MR | `rad mr create` (la vista previa y la pregunta), `--yes`, `rad mr review` y `rad mr validate` con sus pasos. Terminar en la pestaña MR. |
| 10 | Cierre | Una persona fusiona en GitHub. En la paleta, **Buscar actualizaciones** y el idioma en inglés. |

Si el scheduler tarda, se puede cortar la espera en la edición. No se muestran tokens, correos ni rutas de usuario en pantalla.
