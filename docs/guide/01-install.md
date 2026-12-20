# Install and update

## Requirements

- **Windows 11**, 64-bit. RADOME runs only on Windows.
- **Git**.
- **At least one AI engine**, with its official CLI installed and signed in:
  - [Claude Code](https://docs.claude.com/en/docs/claude-code) (`claude`);
  - [Codex CLI](https://github.com/openai/codex) (`codex`);
  - [GitHub Copilot CLI](https://github.com/github/copilot-cli) (`copilot`).

  RADOME does not store your credentials. It uses each CLI's own.
- **Optional:**
  - `gh` (GitHub CLI) or `glab` (GitLab CLI), for tasks and merge requests;
  - Python 3.11+, for the animated splash.

You don't need Node: the installer brings its own.

## Install

1. Download `RADOME_x.y.z_x64-setup.exe` from the [Releases](https://github.com/ohmanu/radome/releases/latest).
2. Run it. It installs for your user, with no administrator rights.
3. The installer is not signed yet, so Windows warns you. Choose **More info → Run anyway**.

When it finishes:

- Open RADOME from the Start menu. If `radomed` is not running, the window starts it.
- `rad` is now on your user PATH. Open a new terminal so it can see it, and check your machine:

  ```powershell
  rad doctor
  ```

`rad doctor` checks Git, the AI engines, the kit and the project in the current folder. If something required fails, it tells you what to do.

## Update

The window looks for a new version when it opens. You can also look yourself with **Check for updates** in the palette (`Ctrl+K`). When there is a new version, an **Update and restart** button appears.

Updating restarts `radomed`, so terminals close and running agents stop. Your sessions, tasks and memory are kept.

Updates are signed. RADOME does not install an update if it cannot verify the signature.

## Uninstall

Uninstall RADOME from **Windows Settings → Apps**. The uninstaller:

- stops `radomed`;
- removes `rad` from your PATH;
- leaves your data in `%USERPROFILE%\.radome` and the `.radome/` folders of your projects. Delete them by hand if you don't want them.

## PowerShell completion

```powershell
rad completion powershell >> $PROFILE
```
