# RADOME guide

RADOME is a Windows workspace for programming with AI agents. It has:

- sessions with real terminals;
- Claude Code, Codex or Copilot agents working in your project;
- a project memory they share;
- a verified path from a task to a merge request.

This guide is for people who use RADOME. To work on RADOME itself, see the [repository README](../../README.md) and the [ADRs](../adr/README.md).

The window can be set to English or Spanish. `rad` and the messages from `radomed` are in Spanish for now.

_Versión en español: [docs/guia](../guia/README.md)._

1. [Install and update](01-install.md)
2. [Getting started](02-getting-started.md): your first project, the window, sessions and `rad`
3. [Engines and agents](03-agents.md)
4. [Project memory](04-memory.md)
5. [Tasks, branches and MRs](05-tasks-and-mrs.md)
6. [Workflows and autonomy](06-workflows.md)
7. [Skills, evals and `rad reflect`](07-skills-and-evals.md)
8. [Configuration](08-configuration.md)
9. [Troubleshooting](09-troubleshooting.md)

## The pieces

| Piece | What it is |
|---|---|
| `radomed` | The service that runs everything: sessions, terminals, agents, memory and tasks. It runs in the background, listens only on your machine, and the window and `rad` share it. |
| The RADOME window | Sessions on the left. On the right, tabs: terminal, agents, tasks, git, MR, docs, memory and config. |
| `rad` | The command line. It does what the window does, from any terminal. |
| The kit | The roles, workflows, stack profiles, skills and policy the agents follow. It ships with RADOME. |
| `.radome/` | RADOME's settings inside each project, plus its memory index and the work done on each task. |
