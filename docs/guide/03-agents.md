# Engines and agents

## Engines

RADOME does not talk to the models directly. It runs the official **Claude Code**, **Codex** and **Copilot** CLIs with your own sign-in, so you use your own subscription and RADOME never sees your credentials.

```powershell
rad engine                   # installed engines and whether you are signed in
rad engine login claude      # opens that engine's official sign-in
rad engine use codex         # the project's default engine
rad engine use claude --role reviewer --model opus
```

Each role can use its own engine and model: Codex to implement and Claude to review, for example. This is stored in `engines.roles` in [`radome.yaml`](08-configuration.md).

## Ask an agent

```powershell
rad ask "explain how an MR is validated in this repository"
rad ask --role backend --write "add the /health endpoint with its test"
rad ask '@reviewer' "review the last commit"
```

- **Read only by default.** The agent reads the project and answers.
- **`--write`** lets it edit files, unless the project's [autonomy is L0](06-workflows.md#autonomy).
- **`--role`** picks a role from the kit: `analyst`, `architect`, `frontend`, `backend`, `data-integration`, `verifier`, `reviewer`… Each role brings its own instructions and [skills](07-skills-and-evals.md).
- **`--detach`** leaves the agent working and gives you the terminal back.
- **In PowerShell,** quote `'@role'`: without quotes `@role` never reaches `rad`.

Each agent gets a brief with:

- its role;
- its skills;
- the map of the [project memory](04-memory.md);
- the policy's rules.

It also gets its own credential for `radomed`. With it, it can search and remember things in the memory. It cannot do anything outside that, such as opening an MR or changing the configuration.

## Follow the agents

```powershell
rad agents                   # live view: context, limits and log (q to quit)
rad agent list
rad agent pause|resume|stop <agent>
rad agent reassign <agent> --engine codex
```

In the window, the **AGENTS** tab shows the same in three ways:

- **TABLE:** each agent with its context, usage and log. The TOKENS column counts what did not come from the cache; hover over it to see the cached tokens too, which cost much less.
- **GRAPH** (`rad agents --graphic`): the agents, their artifacts, the handovers between them, memory and documents.
- **OFFICE** (`rad agents --graphic --cute`): each agent is a person at a desk who works, waits or asks for help depending on its state. `rad agents --skins` shows the legend for each role and engine.

When an agent gets blocked, fails or waits for your answer, the window tells you. With **Turn on system notifications** in the palette, Windows does too.

## A full context

When an agent's context gets close to the limit (85 % by default), compact it:

```powershell
rad compact            # the agent with the most context
rad compact <agent>
```

The agent summarises its work into the session's memory and starts again, clean, from that summary.

RADOME does it on its own only when the engine reports the real context, as Claude does. With Codex and Copilot the context is an estimate (shown with `~`) and compacting is up to you: an estimate that overshoots would make the agent repeat its work.
