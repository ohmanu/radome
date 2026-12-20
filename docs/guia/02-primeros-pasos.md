# Primeros pasos

## Preparar un proyecto

En la carpeta del repositorio:

```powershell
rad init --stack node-ts
```

Crea `.radome/radome.yaml` con el nombre del proyecto, el perfil de stack, el motor por defecto y el nivel de autonomía.

- **Stack:** si no lo indicas, RADOME intenta reconocerlo por los ficheros del proyecto. Los perfiles del kit son `node-ts`, `react-vite`, `nextjs`, `python-fastapi`, `java-spring`, `expo-rn` y `swift-ios`. Puedes combinar varios: `--stack node-ts,python-fastapi`.
- **Motor:** `--engine` elige el motor por defecto (`claude`, `codex` o `copilot`).

Después comprueba que todo está en orden:

```powershell
rad doctor
rad status
```

`rad status` muestra `radomed`, la sesión en la que estás, el proyecto, el estado de Git y la tarea activa.

`.radome/radome.yaml` es para versionarlo con el proyecto. El `.gitignore` que crea `rad init` deja fuera el índice de memoria y los worktrees.

## La ventana

- **A la izquierda, las sesiones.** Una sesión es un espacio de trabajo con su carpeta, sus pestañas, sus terminales y sus agentes. Sobrevive a cerrar la ventana: mientras `radomed` siga en marcha, al volver encuentras las terminales como las dejaste.
- **Arriba, las pestañas de la sesión activa:**

  | Pestaña | Para qué |
  |---|---|
  | TERMINAL | Una terminal real de PowerShell en la carpeta de la sesión. Puedes abrir varias. |
  | AGENTES | Los agentes de la sesión, con su contexto, su gasto y su registro. Se ven como tabla, como grafo o como la oficina de 16 bits. |
  | TAREAS | Issues y tareas locales, con su rama, su sesión y su análisis. |
  | GIT | El grafo de ramas, los worktrees y las MR. |
  | MR | Crear y validar la merge request de la rama. |
  | DOCS | La documentación del proyecto. |
  | MEMORIA | Buscar en la memoria del proyecto y ver qué leen los agentes. |
  | CONFIG | La configuración del proyecto. |

- **Abajo, la barra de estado:** la hora, la conexión con `radomed` (`MESH 1/1` si está conectada), la sesión, la versión de `radomed` y, en una terminal, el shell y su tamaño.
- **En cada sesión de la lista** se ven su rama y sus agentes.

### Atajos

| Atajo | Acción |
|---|---|
| `Ctrl+K` | Paleta: abrir pestañas, cambiar de sesión, tema, idioma, actualizaciones… |
| `Ctrl+Shift+N` | Sesión nueva |
| `Ctrl+Shift+T` | Terminal nueva |
| `Ctrl+Shift+W` | Cerrar la pestaña |
| `Ctrl+1` … `Ctrl+9` | Ir a la sesión 1…9 |
| `Alt+1` … `Alt+9` | Ir a la pestaña 1…9 |

Los atajos con `Ctrl+Alt` no se usan, así que `AltGr` sigue escribiendo `@` y `#` en un teclado español.

### Tema e idioma

En la paleta están el **tema de alto contraste** y el **idioma** (español o inglés). Los dos pueden seguir la configuración de Windows.

## `rad` dentro y fuera de RADOME

En una terminal de RADOME, `rad` sabe en qué sesión está. Por ejemplo:

- `rad open agents` abre la pestaña de agentes en esa sesión;
- `rad open lazygit` abre un programa en una pestaña nueva.

Fuera de RADOME (en Windows Terminal, en VS Code…) `rad` funciona igual, pero sin sesión.

```powershell
rad session new api --cwd C:\code\api
rad session list
rad session switch api
```

Todos los comandos aceptan `--json` para usarlos desde scripts. La lista completa está en `rad --help`.

## `radomed`

Normalmente no tienes que tocarlo: lo arrancan la ventana o `rad` cuando hace falta. Si lo necesitas:

```powershell
rad daemon status
rad daemon restart
```

Reiniciarlo cierra las terminales y detiene los agentes en marcha. La ventana se vuelve a conectar sola.
