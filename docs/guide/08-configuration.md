# Configuration

## `.radome/radome.yaml`

```yaml
version: 1
project: my-api
stack: [node-ts]                 # profiles from kit/stacks; they combine
git:
  provider: github               # github · gitlab · none
  branch_pattern: '{type}/{issue}-{slug}'
engines:
  default: claude                # claude · codex · copilot
  roles:
    backend: { engine: codex, model: gpt-6-luna }
    reviewer: { engine: claude }
autonomy: L1                     # L0 … L4, see Workflows and autonomy
skills:
  packs:
    - name: addy
      source: github:addyosmani/agent-skills
      ref: <commit>
      include: [test-driven-development]
memory:
  embeddings: local              # local · off
  budget: 20000                  # memory tokens per agent
  fact_ttl_days: 30              # lifetime of a session fact
ui:
  splash: true
  theme: radome-eink             # radome-eink · radome-eink-hc
  locale: es                     # es · en
```

Without `git.provider`, RADOME works it out from the `origin` remote's URL: GitHub, GitLab or none.

```powershell
rad config                       # the configuration and the combined stacks
rad config get autonomy
rad config set autonomy L2
rad config validate
rad config path
```

Changing `radome.yaml` in a branch counts as changing the policy, so the MR needs a person's approval.

## Stack profiles

Each profile in `kit/stacks/` defines two things:

- how to install, build, lint, test and format the project;
- the gates the workflow requires.

`rad config` shows the commands that result from combining your profiles.

## Your data

| Where | What |
|---|---|
| `%USERPROFILE%\.radome\` | Sessions, events, the agent log, the embeddings models, `daemon.log`, and `daemon.json` (the port and token of `radomed`). |
| `<project>\.radome\` | `radome.yaml` (committed), the memory index, the worktrees and the work on each task. |

## Environment variables

| Variable | For |
|---|---|
| `RADOME_HOME` | Another data folder instead of `%USERPROFILE%\.radome`. |
| `RADOME_DAEMON_PORT` | The port `radomed` prefers: 47321 by default, or another one if that one is busy. |

Set both to run a separate `radomed` for testing without touching yours.
