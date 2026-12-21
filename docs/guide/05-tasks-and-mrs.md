# Tasks, branches and MRs

RADOME takes a task from the issue to a merge request with evidence. A person always merges. RADOME never merges and never pushes to protected branches.

## Tasks

Tasks are the project's issues, on GitHub (`gh`) or GitLab (`glab`). In a repository with no forge, they are local tasks (`L1`, `L2`…).

```powershell
rad task                                   # open tasks
rad task --label ui --search login
rad task show 12                           # 12, #12 or L1
rad task new "Export to CSV" --type feat --label reports
rad task pick 12                           # the session works on it
```

The **TASKS** tab shows the board, with each task's branch, session and analysis.

## Branch and worktree

```powershell
rad branch new 12
```

This creates three things:

- the branch (`feat/12-export-to-csv`);
- a worktree in `.radome/worktrees/`;
- a session that works in that worktree.

You can have several tasks going without switching branches in your main folder.

- `--here` creates the branch in the current folder, with no worktree.
- `rad branch graph` draws the branches in lanes. So does the **GIT** tab.

## Analyse

```powershell
rad analyze 12
rad analyze 12 --architect
```

The `analyst` role reads the task and the project, and leaves three documents in `.radome/tasks/12/`:

- **The brief:** what is asked, and why.
- **The manifest:**
  - the files the task may change;
  - its acceptance criteria, each with a check;
  - the risk;
  - the budget.
- **The plan.**

With `--architect`, the `architect` role also reviews the impact on the architecture.

The task folder records which issue it belongs to in `issue.json`. If it finds files of another issue with the same number, for example because the repository restarted its numbering, `rad analyze` removes them before starting and warns you. They stay in the git history.

Read the manifest before going on: it is what gets checked later. With the default autonomy (`L1`), you approve it with `rad flow approve 12 --gate scope_approved`. See [Workflows](06-workflows.md).

## Verify

```powershell
rad run verify 12
```

It checks the last commit against:

- the stack profile's gates (compile, lint, tests…);
- each criterion's check in the approved manifest.

It writes `evidence.json` and one log per check in `.radome/tasks/12/runs/<commit>/`.

Evidence is tied to its commit: after a new commit, verify again.

If the tests or the end-to-end checks fail, the runner repeats them once. If they pass on the repeat, the check is green with a warning that they are intermittent and the log of the failure: the worker is not sent back for something it did not break.

## Merge request

```powershell
rad mr create 12          # preview: title, body, branch, warnings
rad mr create 12 --yes    # opens it as a draft
rad mr status
rad mr review             # independent review by another agent
rad mr review --publish   # posts it as a comment (shows it to you first)
rad mr validate
```

**`rad mr create`** fills in the template with the summary, the criteria and the evidence table. It shows you a preview before opening anything: opening an MR or posting a comment always needs your yes. It also warns you if a commit asks to skip CI.

**`rad mr validate`** walks through the steps an MR must pass before a person merges it. When a step fails, it tells you what to do:

| Step | Checks |
|---|---|
| conflicts | the branch merges without conflicts |
| CI | CI passes on the last commit |
| evidence | there is valid evidence for that commit |
| review | the independent review has no blockers |
| scope | the diff stays within the manifest's files |
| secrets | there are no secrets in the diff |
| policy | it does not change the policy, CI or gates without a person approving it |
| approvals | it has the approvals the forge requires |

The **MR** tab shows the same, and lets you create and validate from the window.
