# Configuración

## `.radome/radome.yaml`

```yaml
version: 1
project: mi-api
stack: [node-ts]                 # perfiles de kit/stacks, se combinan
git:
  provider: github               # github · gitlab · none
  branch_pattern: '{type}/{issue}-{slug}'
engines:
  default: claude                # claude · codex · copilot
  roles:
    backend: { engine: codex, model: gpt-6-luna }
    reviewer: { engine: claude }
autonomy: L1                     # L0 … L4, ver Workflows y autonomía
skills:
  packs:
    - name: addy
      source: github:addyosmani/agent-skills
      ref: <commit>
      include: [test-driven-development]
memory:
  embeddings: local              # local · off
  budget: 20000                  # tokens de memoria por agente
  fact_ttl_days: 30              # vida de un hecho de sesión
ui:
  splash: true
  theme: radome-eink             # radome-eink · radome-eink-hc
  locale: es                     # es · en
```

Sin `git.provider`, RADOME lo deduce de la URL del remoto `origin` (GitHub, GitLab o ninguno).

```powershell
rad config                       # la configuración y los stacks combinados
rad config get autonomy
rad config set autonomy L2
rad config validate
rad config path
```

Cambiar `radome.yaml` en una rama se considera tocar la política: la MR necesitará la aprobación de una persona.

## Los perfiles de stack

Cada perfil de `kit/stacks/` define:

- cómo instalar, compilar, pasar el lint, los tests y el formato del proyecto;
- los gates que exige el workflow.

`rad config` enseña los comandos que resultan de combinar tus perfiles.

## Tus datos

| Dónde | Qué |
|---|---|
| `%USERPROFILE%\.radome\` | Sesiones, eventos, registro de agentes, modelos de embeddings, `daemon.log` y `daemon.json` (puerto y token de `radomed`). |
| `<proyecto>\.radome\` | `radome.yaml` (se versiona), el índice de memoria, los worktrees y el trabajo de cada tarea. |

## Variables de entorno

| Variable | Para |
|---|---|
| `RADOME_HOME` | Otra carpeta de datos en lugar de `%USERPROFILE%\.radome`. |
| `RADOME_DAEMON_PORT` | El puerto que prefiere `radomed` (por defecto 47321; si está ocupado, usa otro). |

Con las dos puedes tener un `radomed` aparte para pruebas sin tocar el tuyo.
