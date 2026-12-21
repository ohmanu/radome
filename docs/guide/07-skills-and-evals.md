# Skills, evals and `rad reflect`

## Skills

A skill is a reusable instruction for a role. Examples: how to implement a feature, reproduce a bug or review a change.

- **The kit's own skills:** `intake`, `implement-feature`, `reproduce-bug`, `verify-feature`, `review-change`, `security-review`, `prepare-mr`, `validate-mr`…
- **Packs:** you can add packs of skills from other repositories. Each pack is pinned to a commit, so it never changes without you knowing.

```powershell
rad skills                                   # packs, skills, the roles they apply to, and whether they are intact
rad skills add github:owner/repo --include test-driven-development
rad skills pin <pack>                        # moves it to the latest commit and shows what changes
rad skills remove <pack>
rad skills sync
```

`rad skills sync` does two things:

- It installs what is missing and checks that no skill has been changed. Each skill's sha256 is in `skills.lock.yaml`.
- It writes the instructions each engine reads: `CLAUDE.md`, `AGENTS.md`, Copilot's instructions and `.claude/skills`.

## Evals

Evals check that a skill does what it says. Each case in `kit/evals/cases.yaml` runs like this:

1. A real agent works on a copy of a sample project.
2. Deterministic checks grade it: what it answered, which files it changed, and which files it should have left alone.

```powershell
rad eval run                                 # every case
rad eval run --skill review-change --engine codex
rad eval run --models claude,codex/gpt-6-luna   # the same cases with each engine and model
rad eval run --candidate C:\drafts\review-change
rad eval report
```

`--models` compares engines and models: the report has a line for each, and the run passes only if all of them pass.

`--candidate` compares a proposed `SKILL.md` with the kit's, case by case, before you change it. You can propose it if it matches or beats the kit with no new critical failures.

Some cases are **holdout** (`holdout: true` in `cases.yaml`). With a candidate, you only see their total, not which checks fail, so whoever writes the skill cannot tune it to those cases. The candidate also may not do worse on the holdout, or get new critical failures with any engine.

Evals use real agents, so they spend tokens. A full run takes a few minutes and several hundred thousand tokens.

## `rad reflect`

```powershell
rad reflect                  # failures that repeat over the last 30 days
rad reflect --apply <id>
```

It looks through the history for failures that keep coming back, such as a gate that fails again and again or reviews with the same finding. For each one, it proposes a rule, a check or a skill improvement.

When you apply them, rules go to `.radome/rules.md`, which every agent receives. Everything else becomes tasks.
