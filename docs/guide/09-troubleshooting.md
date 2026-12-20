# Troubleshooting

## Start with `rad doctor`

```powershell
rad doctor
```

It tells you what is missing or failing: Git, the engines, the kit, the project or `radomed`.

If you open an issue, attach a diagnostic:

```powershell
rad doctor --export
```

The file has:

- the versions;
- the system;
- the checks;
- the state of the memory;
- the latest events;
- the end of `daemon.log`.

From the events it keeps only what happened (ids, states, counters), never what was said: no prompts, messages, queries or paths. From free text it removes secrets, e-mail addresses and your user folder. Even so, read it before you share it.

## The window says there is no connection

- The window reconnects by itself when `radomed` restarts.
- If it does not come back, run `rad daemon status`, then `rad daemon restart`.
- If `radomed` won't start, read the end of `%USERPROFILE%\.radome\daemon.log`.

## `rad` is not recognised

The installer adds `%USERPROFILE%\.radome\bin` to your user PATH, but only terminals opened after the install see it. Open a new terminal.

## An engine shows «SIN SESIÓN» (not signed in)

```powershell
rad engine login claude
```

It opens that engine's official sign-in.

## An agent cannot edit

There are two possible reasons:

- the project has `autonomy: L0`;
- you started the agent without `--write`.

When it starts, `rad ask` says whether the agent is «solo lectura» (read only) or «puede editar» (can edit).

## `rad mr create` asks for `--yes`

That is on purpose: opening an MR or posting a comment always needs your yes. Read the preview, then run it again with `--yes`.

## The memory cannot find something that exists

- `rad memory stats` shows whether the index is up to date.
- `rad memory reindex` updates it.
- `rad memory reindex --force` rebuilds it from scratch.

## `rad` exit codes

| Code | Meaning |
|---|---|
| 0 | OK |
| 1 | Wrong usage |
| 2 | `radomed` not available |
| 3 | Validation or diagnosis failed |
| 4 | Not found |
| 5 | Conflict or invalid state |
| 6 | The agent failed or was stopped |
| 7 | Needs your approval (run it again with `--yes`) |
| 8 | Forbidden by the policy |
| 10 | Internal error |
