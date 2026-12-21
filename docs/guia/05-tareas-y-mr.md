# Tareas, ramas y MR

RADOME lleva una tarea desde la issue hasta una merge request con evidencia. La fusión la hace siempre una persona: RADOME nunca fusiona ni hace push a ramas protegidas.

## Tareas

Las tareas son las issues del proyecto, en GitHub (`gh`) o GitLab (`glab`). Si el repositorio no tiene forja, son tareas locales (`L1`, `L2`…).

```powershell
rad task                                   # abiertas
rad task --label ui --search login
rad task show 12                           # 12, #12 o L1
rad task new "Exportar a CSV" --type feat --label informes
rad task pick 12                           # la sesión pasa a trabajar en ella
```

La pestaña **TAREAS** muestra el tablero con la rama, la sesión y el análisis de cada tarea.

## Rama y worktree

```powershell
rad branch new 12
```

Crea la rama (`feat/12-exportar-a-csv`), un worktree en `.radome/worktrees/` y una sesión que trabaja en él. Así puedes tener varias tareas en marcha sin cambiar de rama en tu carpeta principal.

- `--here` crea la rama en la carpeta actual, sin worktree.
- `rad branch graph` dibuja las ramas en carriles; la pestaña **GIT** también.

## Analizar

```powershell
rad analyze 12
rad analyze 12 --architect
```

El rol `analyst` lee la tarea y el proyecto y deja tres documentos en `.radome/tasks/12/`:

- **El brief:** qué se pide y por qué.
- **El manifiesto:** los ficheros que puede tocar, los criterios de aceptación (cada uno con su comprobación), el riesgo y el presupuesto.
- **El plan.**

Con `--architect`, el rol `architect` revisa además el impacto en la arquitectura.

La carpeta de la tarea guarda en `issue.json` a qué issue pertenece. Si encuentra ficheros de otra issue con el mismo número, por ejemplo porque el repositorio empezó a numerar de nuevo, `rad analyze` los quita antes de empezar y te avisa. Siguen en el historial de git.

Lee el manifiesto antes de seguir: es lo que luego se comprueba. Con la autonomía por defecto (`L1`), tienes que aprobarlo tú (`rad flow approve 12 --gate scope_approved`, ver [Workflows](06-workflows.md)).

## Verificar

```powershell
rad run verify 12
```

Comprueba el último commit con los gates del perfil de stack (compilar, lint, tests…) y con la comprobación de cada criterio del manifiesto aprobado. Deja `evidence.json` y un log por comprobación en `.radome/tasks/12/runs/<commit>/`.

La evidencia va atada al commit: si añades otro, hay que volver a verificar.

Si fallan los tests o las pruebas de punta a punta, el runner los repite una vez. Si pasan al repetirlos, la comprobación queda en verde con un aviso de que son intermitentes y el log del fallo: así no se reenvía al worker por algo que no ha roto él.

## Merge request

```powershell
rad mr create 12          # vista previa: título, cuerpo, rama, avisos
rad mr create 12 --yes    # la abre en borrador
rad mr status
rad mr review             # revisión independiente con otro agente
rad mr review --publish   # la publica como comentario (te la enseña antes)
rad mr validate
```

- **`rad mr create`** rellena la plantilla con el resumen, los criterios y la tabla de evidencia. Antes de abrir nada te enseña una vista previa: abrir una MR o publicar un comentario siempre necesita tu sí. También te avisa si algún commit pide saltarse la CI.
- **`rad mr validate`** recorre los pasos que la MR debe cumplir antes de que una persona la fusione. Si un paso falla, te dice qué hacer:

| Paso | Comprueba |
|---|---|
| conflictos | que la rama se fusiona sin conflictos |
| CI | que la CI pasa en el último commit |
| evidencia | que hay evidencia válida para ese commit |
| revisión | que la revisión independiente no tiene bloqueos |
| alcance | que el diff no sale de los ficheros del manifiesto |
| secretos | que no hay secretos en el diff |
| política | que no toca la política, la CI ni los gates sin que lo apruebe una persona |
| aprobaciones | que tiene las aprobaciones que exige la forja |

La pestaña **MR** muestra lo mismo y deja crear y validar desde la ventana.
