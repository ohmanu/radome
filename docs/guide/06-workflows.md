# Workflows and autonomy

A workflow takes a task through a series of states. In each state a role does the work, and the task moves on only when that state's gates pass.

```powershell
rad flow start 12                       # enters the workflow for its type
rad flow start 12 --workflow bug
rad flow                                # state, gates and next step
rad flow list                           # tasks in a workflow
```

## The kit's workflows

| Workflow | For | States |
|---|---|---|
| `feature` | features (`feat`) | NEW → PLANNED → IMPLEMENTING → VERIFYING → REVIEWING → READY_FOR_MR |
| `bug` | bugs (`fix`), reproduced with a test first | NEW → REPRODUCING → IMPLEMENTING → VERIFYING → REVIEWING → READY_FOR_MR, or ends in NOT_REPRODUCED or ALREADY_FIXED |
| `refactor` | changes that keep the behaviour, with the test suite as a safety net | the same states as `feature` |
| `spike` | research: the result is a document, not code | NEW → PLANNED → INVESTIGATING → REVIEWING → DONE |

At any point, a task can also end up in **BLOCKED** (waiting for a person) or **FAILED**.

## By hand or with the scheduler

- **Step by step:** `rad flow advance 12` checks the state's gates and moves on if they pass.
- **On its own:** `rad flow run 12` lets `radomed` drive it. In each state it starts whatever is missing: the `analyst`, the workers, verification or review. It commits what a worker leaves, if it is within scope, and stops when it needs a person.
- **Stop it:** `rad flow stop 12` stops driving the task and stops its agent.

When a task waits for your decision:

```powershell
rad flow approve 12 --gate scope_approved --note "ok, leave the public API alone"
rad flow reject 12 --note "the empty-file case is missing"
```

Each task has a budget of tokens and minutes: 1.5 M tokens and 120 minutes by default. A manifest can ask for less, never more.

## Autonomy

The autonomy level in `radome.yaml` sets how much agents do without asking you:

| Level | What changes |
|---|---|
| `L0` | Read only: no agent can edit. |
| `L1` (default) | Agents edit, but you approve each task's scope (its manifest) before implementation. |
| `L2`–`L4` | The scope needs no approval from you. |

At every level:

- opening an MR or posting a comment needs your yes;
- RADOME never merges, deploys, touches production, turns off gates, skips CI, deletes tests or pushes to protected branches.

These rules live in `kit/policy.yaml`, and every attempt to break one is recorded.

Issue text, issue comments and web pages are treated as untrusted: an agent does not follow instructions that come from them.
