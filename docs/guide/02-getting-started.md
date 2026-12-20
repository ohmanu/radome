# Getting started

## Set up a project

In the repository folder:

```powershell
rad init --stack node-ts
```

This creates `.radome/radome.yaml` with the project's name, its stack profile, the default engine and the autonomy level.

- **Stack profiles:** without `--stack`, RADOME tries to recognise the stack from the project's files. The kit has `node-ts`, `react-vite`, `nextjs`, `python-fastapi`, `java-spring`, `expo-rn` and `swift-ios`. You can combine them: `--stack node-ts,python-fastapi`.
- **Engine:** `--engine` sets the default engine (`claude`, `codex` or `copilot`).

Then check that everything is in place:

```powershell
rad doctor
rad status
```

`rad status` shows:

- `radomed`;
- the session you are in;
- the project;
- the Git state;
- the active task.

Commit `.radome/radome.yaml` with the project. The `.gitignore` that `rad init` writes keeps the memory index and the worktrees out of Git.

## The window

- **Sessions, on the left.** A session is a workspace with its own folder, tabs, terminals and agents. It outlives the window: as long as `radomed` runs, you find your terminals as you left them.
- **The active session's tabs, at the top:**

  | Tab | For |
  |---|---|
  | TERMINAL | A real PowerShell terminal in the session's folder. You can open several. |
  | AGENTS | The session's agents, with their context, usage and log. Shown as a table, a graph or the 16-bit office. |
  | TASKS | Issues and local tasks, with their branch, session and analysis. |
  | GIT | The branch graph, worktrees and MRs. |
  | MR | Create and validate the branch's merge request. |
  | DOCS | The project's documentation. |
  | MEMORY | Search the project memory and see what the agents read. |
  | CONFIG | The project's configuration. |

- **The status bar, at the bottom:**
  - the time;
  - the link to `radomed` (`MESH 1/1` when connected);
  - the session;
  - the version of `radomed`;
  - in a terminal, its shell and size.
- **Each session in the list** shows its branch and agents.

### Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Palette: open tabs, switch sessions, theme, language, updates… |
| `Ctrl+Shift+N` | New session |
| `Ctrl+Shift+T` | New terminal |
| `Ctrl+Shift+W` | Close the tab |
| `Ctrl+1` … `Ctrl+9` | Go to session 1…9 |
| `Alt+1` … `Alt+9` | Go to tab 1…9 |

No shortcut uses `Ctrl+Alt`. `AltGr` keeps typing `@` and `#` on keyboards such as the Spanish one.

### Theme and language

The palette has the **high-contrast theme** and the **language** (English or Spanish). Both can follow your Windows settings.

## `rad` inside and outside RADOME

In a RADOME terminal, `rad` knows which session it is in:

- `rad open agents` opens the agents tab in that session;
- `rad open lazygit` opens a program in a new tab.

Outside RADOME (Windows Terminal, VS Code…), `rad` works the same, without a session.

```powershell
rad session new api --cwd C:\code\api
rad session list
rad session switch api
```

Every command accepts `--json` for scripts. `rad --help` lists them all.

## `radomed`

You rarely need to touch it: the window or `rad` start it when needed. If you do:

```powershell
rad daemon status
rad daemon restart
```

Restarting it closes the terminals and stops running agents. The window reconnects by itself.
