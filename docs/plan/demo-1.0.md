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
| 7 | El workflow | `rad flow start <issue>` y `rad flow run`; cuando la tarea espere en PLANNED, `rad flow approve <issue> --gate scope_approved`. Cambiar la pestaña AGENTES a GRAFO y luego a OFICINA mientras el scheduler mueve la tarea. |
| 8 | Evidencia | Cuando llegue a READY_FOR_MR: `rad run verify` y la evidencia en `.radome/tasks/<issue>/`. |
| 9 | La MR | `rad mr create` (la vista previa y la pregunta), `--yes`, `rad mr review` y `rad mr validate` con sus pasos. Terminar en la pestaña MR. |
| 10 | Cierre | Una persona fusiona en GitHub. En la paleta, **Buscar actualizaciones** y el idioma en inglés. |

Si el scheduler tarda, se puede cortar la espera en la edición. No se muestran tokens, correos ni rutas de usuario en pantalla.

## Resultado

Se ejecutó el 21 de diciembre de 2026, sin grabar, como prueba final de la 1.0.0 sobre el propio RADOME: issue [#5](https://github.com/ohmanu/radome/issues/5) («`rad status` avisa si radomed es de otra versión que `rad`») y MR [#6](https://github.com/ohmanu/radome/pull/6). **Los diez pasos funcionan.**

| # | Resultado |
| --- | --- |
| 1 | El instalador de la Release (`/S`, por usuario) deja la app, el acceso del menú Inicio y `~/.radome/bin` en el PATH. La app abre conectada (`MESH 1/1`). Mostraba `RADOMED 0.1.0` porque seguía en marcha el radomed de antes: es justo lo que avisa la issue #5. |
| 2 | El `rad` instalado da 1.0.0; `init` (ya existía), `doctor` y `status` correctos. |
| 3 | Nueva sesión, segunda terminal, `Ctrl+1`/`Ctrl+4` y la paleta. |
| 4 | `rad memory search` y el grafo de una sección en MEMORIA. |
| 5 | `rad ask` responde en unos 40 s; AGENTES lo sigue hasta HECHO. |
| 6 | `rad branch new 5` y `rad analyze 5`: brief, manifiesto con tres criterios y plan. |
| 7 | El worker (Codex) implementa; GRAFO y OFICINA lo siguen. Dos reintentos: el primer commit fallaba el formato y el segundo cayó en un fallo intermitente de `work.test.ts`, ajeno al cambio. Una persona desbloquea tras `rad run verify` en verde. |
| 8 | Evidencia: 4 gates, formato y AC1–AC3 en PASS sobre `ade9d77`. Revisión independiente (Claude): APTO, 5 menores. |
| 9 | `rad mr create` (vista previa y `--yes`), `rad mr review` (APTO) y `rad mr validate`; la pestaña MR valida paso a paso. |
| 10 | **Buscar actualizaciones** responde «RADOME está al día»; la interfaz cambia a inglés y vuelve. |

Agentes: 1 Analyst, 3 workers, 2 revisores en el workflow y 1 revisor de `rad mr review`.

**Hallazgos.** Los tres primeros, corregidos en `985b870`; los demás, en el commit siguiente.

1. La carpeta `.radome/tasks/<n>/` es del número de la issue, y este repositorio reinició la numeración al hacerse público: la tarea #5 encontró en git el brief, el plan y un borrador de ADR de la antigua #5, y la memoria se los dio al Analyst. Se dio cuenta y no los usó; el borrador se quitó a mano en la MR. Ahora `rad analyze` los quita y la carpeta guarda su dueño en `issue.json`.
2. Un test intermitente ajeno al cambio gasta los reintentos del worker y bloquea la tarea. Ahora el runner repite una vez los tests que fallan y, si pasan, los marca como intermitentes; el test (`work.test.ts`) esperaba 1 s al scheduler y ahora espera hasta 20 s.
3. `rad flow status` muestra `${manifest.workers}` sin sustituir en IMPLEMENTING. Ahora dice «los workers de la tarea».
4. Consumo alto: `rad ask` con una pregunta, ~323 k tokens; `rad analyze`, 1,2 M de entrada (repasa su propio trabajo dos veces). Causa: Codex informa al final del turno de la entrada acumulada de todas sus llamadas, RADOME la tomaba por el contexto, veía más del 85 % y compactaba al agente ya terminado, que repetía el trabajo. Ahora Codex no informa un contexto imposible, la compactación automática solo usa contextos medidos y la columna TOKENS cuenta lo que no viene de la caché (los 323 k de `rad ask` eran casi todo caché).
5. La primera `rad memory search` tras arrancar es solo léxica porque el modelo de embeddings aún carga; las siguientes son híbridas. Ahora la búsqueda espera hasta 2 s a que cargue el modelo (~1 s si ya está en disco).
6. Cambiar de idioma recarga la vista: se ve el splash unos segundos y se pierde la validación mostrada en MR. Ahora la recarga por idioma no enseña el splash; recargar sigue siendo necesario para traducir también los textos de los módulos.
7. El rail sigue mostrando sesiones de worktrees ya borrados (#7 y #8). Ahora radomed cierra solo las sesiones de un worktree de tarea cuya carpeta ya no existe.
8. La paleta no busca pestañas por nombre («terminal 2» no da resultados). Ahora cada pestaña sale con su número, como en la barra.
9. Instalar desde un proceso de la app de escritorio de Claude deja la instalación en su carpeta virtualizada; hay que lanzar el instalador desde una terminal normal. No es un fallo de RADOME.
10. radomed deja abierto el índice de memoria de un worktree aunque se cierre su sesión y se borre la rama: `.radome/memory/index.db` no se puede borrar hasta que radomed se reinicia. Ahora, al cerrar la sesión de una tarea, radomed suelta el índice de su worktree.
