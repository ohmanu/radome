# Instalar y actualizar

## Requisitos

- **Windows 11** de 64 bits. RADOME solo funciona en Windows.
- **Git**.
- **Al menos un motor de IA**, con su CLI oficial instalada y con la sesión iniciada:
  - [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude`),
  - [Codex CLI](https://github.com/openai/codex) (`codex`),
  - [GitHub Copilot CLI](https://github.com/github/copilot-cli) (`copilot`).

  RADOME no guarda tus credenciales: usa las de cada CLI.
- **Opcional:**
  - `gh` (GitHub CLI) o `glab` (GitLab CLI), para tareas y merge requests;
  - Python 3.11+, para el splash animado.

No hace falta instalar Node: el instalador lleva el suyo.

## Instalar

1. Descarga `RADOME_x.y.z_x64-setup.exe` de las [Releases](https://github.com/ohmanu/radome/releases/latest).
2. Ejecútalo. Se instala para tu usuario, sin permisos de administrador.
3. El instalador aún no está firmado, así que Windows te avisará. Pulsa **Más información → Ejecutar de todas formas**.

Al terminar:

- Abre RADOME desde el menú Inicio. La ventana arranca `radomed` sola si no está en marcha.
- `rad` queda en el PATH de tu usuario. Abre una terminal nueva para que lo vea, y comprueba el equipo:

  ```powershell
  rad doctor
  ```

`rad doctor` revisa Git, los motores de IA, el kit y el proyecto de la carpeta en la que estás. Si algo obligatorio falla, te dice qué hacer.

## Actualizar

La ventana busca una versión nueva al abrirse, y también cuando eliges **Buscar actualizaciones** en la paleta (`Ctrl+K`). Si hay una, te avisa con un botón **Actualizar y reiniciar**.

Actualizar reinicia `radomed`, así que se cierran las terminales y se detienen los agentes en marcha. Tus sesiones, tareas y memoria se conservan.

Las actualizaciones vienen firmadas, y RADOME no instala ninguna cuya firma no compruebe.

## Desinstalar

Desinstala RADOME desde **Configuración de Windows → Aplicaciones**. El desinstalador:

- detiene `radomed`;
- quita `rad` del PATH;
- deja tus datos en `%USERPROFILE%\.radome` y las carpetas `.radome/` de tus proyectos. Bórralas a mano si no las quieres.

## Autocompletado en PowerShell

```powershell
rad completion powershell >> $PROFILE
```
