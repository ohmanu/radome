# Motores y agentes

## Motores

RADOME no habla con los modelos directamente: lanza las CLIs oficiales de **Claude Code**, **Codex** y **Copilot** con tu sesión. Así usas tu suscripción y RADOME nunca ve tus credenciales.

```powershell
rad engine                   # motores instalados y si tienen la sesión iniciada
rad engine login claude      # abre el inicio de sesión oficial de ese motor
rad engine use codex         # motor por defecto del proyecto
rad engine use claude --role reviewer --model opus
```

Cada rol puede usar un motor y un modelo distintos. Por ejemplo, Codex para implementar y Claude para revisar. Esto se guarda en `engines.roles` de [`radome.yaml`](08-configuracion.md).

## Pedir algo a un agente

```powershell
rad ask "explica cómo se valida una MR en este repositorio"
rad ask --role backend --write "añade el endpoint /health con su test"
rad ask '@reviewer' "revisa el último commit"
```

- **Solo lectura por defecto.** Un agente lee el proyecto y responde. Con `--write` puede editar ficheros, salvo con [autonomía L0](06-workflows.md#autonomía).
- **`--role`** elige el rol del kit: `analyst`, `architect`, `frontend`, `backend`, `data-integration`, `verifier`, `reviewer`… Cada rol trae sus instrucciones y sus [skills](07-skills-y-evals.md).
- **`--detach`** deja el agente trabajando y te devuelve la terminal.
- **En PowerShell,** escribe `'@rol'` entre comillas: sin ellas, `@rol` no llega a `rad`.

Cada agente recibe un brief con su rol, sus skills, el mapa de la [memoria del proyecto](04-memoria.md) y las reglas de la política. Además tiene su propia credencial para consultar la memoria: puede leer y recordar, pero no puede, por ejemplo, abrir una MR ni cambiar la configuración.

## Seguir a los agentes

```powershell
rad agents                   # visor en vivo: contexto, límites y registro (q para salir)
rad agent list
rad agent pause|resume|stop <agente>
rad agent reassign <agente> --engine codex
```

En la ventana, la pestaña **AGENTES** muestra lo mismo de tres maneras:

- **TABLA:** cada agente con su contexto, su gasto y su registro. La columna TOKENS cuenta lo que no viene de la caché; al pasar el ratón por encima ves también los tokens de caché, que cuestan mucho menos.
- **GRAFO:** agentes, artefactos, traspasos entre ellos, memoria y documentos (`rad agents --graphic`).
- **OFICINA:** cada agente es una persona en su mesa; trabaja, espera o pide ayuda según su estado (`rad agents --graphic --cute`). `rad agents --skins` enseña la leyenda de cada rol y motor.

Si un agente se queda bloqueado, falla o espera tu respuesta, la ventana te avisa. Si eliges **Activar las notificaciones del sistema** en la paleta, también lo hace Windows.

## Contexto lleno

Cuando un agente acerca su contexto al límite (por defecto, al 85 %), conviene compactarlo:

```powershell
rad compact            # el agente con más contexto
rad compact <agente>
```

El agente resume su trabajo en la memoria de la sesión y vuelve a empezar limpio con ese resumen.

RADOME lo hace solo cuando el motor informa del contexto real, como Claude. Con Codex y Copilot el contexto es una estimación (se ve con `~`) y la compactación queda en tus manos: una estimación que se pasa haría que el agente repitiera su trabajo.
