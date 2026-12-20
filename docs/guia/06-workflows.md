# Workflows y autonomía

Un workflow lleva una tarea por estados. En cada estado trabaja un rol, y para pasar al siguiente hay que cumplir unos gates.

```powershell
rad flow start 12                       # entra en el workflow de su tipo
rad flow start 12 --workflow bug
rad flow                                # estado, gates y siguiente paso
rad flow list                           # tareas en un workflow
```

## Los workflows del kit

| Workflow | Para | Estados |
|---|---|---|
| `feature` | funcionalidades (`feat`) | NEW → PLANNED → IMPLEMENTING → VERIFYING → REVIEWING → READY_FOR_MR |
| `bug` | errores (`fix`): primero se reproduce con un test | NEW → REPRODUCING → IMPLEMENTING → VERIFYING → REVIEWING → READY_FOR_MR, o termina en NOT_REPRODUCED o ALREADY_FIXED |
| `refactor` | cambios sin cambiar el comportamiento, con la suite de tests como red | los mismos estados que `feature` |
| `spike` | investigar: el resultado es un documento, no código | NEW → PLANNED → INVESTIGATING → REVIEWING → DONE |

Además, en cualquier momento una tarea puede quedar en **BLOCKED** (espera a una persona) o en **FAILED**.

## A mano o con el scheduler

- **Paso a paso:** `rad flow advance 12` evalúa los gates del estado y avanza si se cumplen.
- **Solo:** `rad flow run 12` deja que `radomed` la mueva. En cada estado lanza lo que falte (el `analyst`, los workers, la verificación, la revisión), hace commit de lo que deja el worker si está dentro del alcance, y para cuando necesita a una persona.

  `rad flow stop 12` la detiene y para su agente.

Cuando una tarea espera tu decisión:

```powershell
rad flow approve 12 --gate scope_approved --note "ok, sin tocar la API pública"
rad flow reject 12 --note "falta el caso de fichero vacío"
```

Cada tarea tiene un presupuesto de tokens y de minutos. Por defecto son 1,5 M tokens y 120 minutos; el manifiesto puede pedir menos, nunca más.

## Autonomía

El nivel de autonomía de `radome.yaml` decide cuánto hacen los agentes sin preguntarte:

| Nivel | Qué cambia |
|---|---|
| `L0` | Solo lectura: ningún agente puede editar. |
| `L1` (por defecto) | Los agentes editan, pero tú apruebas el alcance (el manifiesto) de cada tarea antes de implementar. |
| `L2`–`L4` | El alcance no necesita tu aprobación. |

En cualquier nivel:

- abrir una MR y publicar un comentario necesitan tu sí;
- RADOME nunca fusiona, despliega, accede a producción, desactiva gates, se salta la CI, borra tests ni hace push a ramas protegidas.

Estas prohibiciones están en `kit/policy.yaml`, y cada intento queda registrado.

El texto de las issues, sus comentarios y las páginas web se tratan como no confiables: un agente no sigue instrucciones que vengan de ahí.
