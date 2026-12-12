# Utility Scripts

Reusable helpers for common, multi-step operations. Each comes in a PowerShell
(`.ps1`) and a bash (`.sh`) version so they work on Windows and in Git Bash / CI.

All scripts assume the secrets file lives at `.claude/.env` (one level up from
this folder). Pass an explicit path as the last argument to override.

| Script | What it does | Example |
|--------|--------------|---------|
| `new-pr` | Branch (if on base), commit staged changes, push, open a PR with `gh` | `./new-pr.sh -t "S-01: PTY-host the CLI" -a` |
| `load-env` | Load `.env` vars into the **current** shell (must be sourced/dot-sourced) | `. ./load-env.ps1` |
| `get-secret` | Print a single value from `.env` (without dumping the whole file) | `./get-secret.sh GITHUB_TOKEN` |

*(Migrated from BrainHarbor 2026-07-18. No release/packaging scripts yet —
those arrive with Phase 4 packaging.)*

## Usage notes

### new-pr
- **Get the user's approval before running this** — it commits, pushes, and opens
  a PR. The project rule is "always confirm before committing/pushing."
- PowerShell: `./new-pr.ps1 -Title "S-01: PTY-host the CLI" [-Body "..."] [-Base main] [-Branch feature/s-01-pty-host] [-All]`
- bash: `./new-pr.sh -t "S-01: PTY-host the CLI" [-b "..."] [-B main] [-n feature/s-01-pty-host] [-a]`
- `-All` / `-a` stages all changes first; otherwise it commits what's already staged.
- If no branch is given and you're on the base branch, it derives `feature/<slug>`
  from the title.

### load-env
- Must be **sourced** to affect your shell:
  - PowerShell: `. .\.claude\scripts\load-env.ps1`
  - bash: `source .claude/scripts/load-env.sh`
- After loading, tools like `gh` can read `GITHUB_TOKEN` from the environment.

### get-secret
- Prints exactly one value to stdout. Use it to fetch a token for a single command
  without exposing the rest of `.env`.

## `usage.sh` (bash only)

Prints the subscription's plan limits (`session=` is the 5-hour window, `weekly=`) without spending tokens: it sends the CLI's local `/usage` command, which involves no model turn. `--json` prints the raw object; `--wait-above <5h%> <weekly%> [seconds]` polls and exits when a threshold is crossed, which is how `/orchestrate` paces itself. Exit 2 means the reading failed. When no 5-hour window is open the CLI leaves that entry out of its report; the script then prints `session=0 session_resets=?` with the weekly figures and exits 0, because that is a good reading of zero. `USAGE_SH_INPUT=<file>` reads the CLI output from a file instead of running the CLI.

## Adding new scripts

When you create a new commonly-used command, add it here (both `.ps1` and `.sh`),
then list it in this table and in the "Utility Scripts" section of
`.claude/CLAUDE.md`.
