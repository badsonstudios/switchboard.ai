# Issue 2190: what a card needs when its folder has moved

2026-12-24, before building "Choose its new folder…". **No turn was spent.**

## Can the CLI carry on a conversation from another folder?

**Yes, as far as it can be settled without a turn.**

| Version | How | What it says |
|---|---|---|
| 2.1.322 | measured (`1638-transcripts-after-removal.md`) | `--resume <id>` from another folder finds the conversation, answers from it, and appends to the ORIGINAL file |
| 2.1.332 | read, in the source inside the VS Code extension's binary | the lookup goes: the current folder's project directory, then the project directories of the repository's worktrees (`worktreeProjectDir`), then a scan of every project directory (`projectsScan`) |
| 2.1.358 (on PATH) | bytecode: only the names can be read | `worktreeProjectDir`, `projectsScan`, `crossWorktree` are still there |

**Not run on 2.1.358.** It is a step in `docs/plans/dogfood-testing.md`.

The scan gives up when the id is filed in **two** project directories. So the
app never copies a transcript to the new folder's directory: it leaves the file
where it is, and the card records where that is (`filedUnder`, issue 1643).

The stand-in CLI of the e2e tests (`fake-stream-cli.ts`) used to file a resumed
conversation's new lines under the folder it ran in, which makes exactly that
state. It now appends to the original file, as the real one does.

## Other AIs

- **Codex** (`codex-acp` 2.2.2), read in the adapter, not measured:
  `session/load` becomes `thread/resume` with the thread's id and the new
  `cwd`. Threads are not filed by folder. **Counted as not known until it is
  measured**, so the card asks, as for any other ACP agent.
- **Any other ACP agent:** the protocol passes a `cwd` with `session/load` and
  says nothing about a different one. Unknown, so the card says that a new
  conversation may start, before anything starts
  (`ResumeCapability.fromAnyFolder` is absent).

## `git worktree repair`

Measured on scratch repositories, git 2.51.0.windows.2: a main folder with one
worktree inside it and one beside it.

| What moved | What was run | Result |
|---|---|---|
| the main folder | nothing | git fails in both worktrees: their `.git` file names the old place |
| the main folder | `git worktree repair <new path of the inside one>` in it | both worktrees work again, exit 0 |
| a worktree | `git worktree repair` in it | the main folder lists it at its new place, exit 0 |
| nothing | `git worktree repair` | exit 0, nothing changed |
| both, together | `git worktree repair <new path of the worktree>` in the main folder | both work again, exit 0 |
| a worktree was COPIED, the original is there | nothing | git works in both, and neither looks broken; a repair would hand the original's record to the copy |
| a submodule, alone | nothing | its `.git` is a relative path into the repository above it, so git fails; there is no worktree link to repair |
| any | `git worktree repair <path that is no worktree>` | exit 1 |

It writes link files and nothing else, so the app runs it (in the repository's
git queue), says so on the card, and shows the command when it fails.

## When git cannot say what a folder is

Exit 128 each time; the words are git's.

| Case | What git says |
|---|---|
| no repository | `not a git repository (or any of the parent directories): .git` |
| a dead link | `not a git repository: <the path in the link>` |
| the folder belongs to another account | `detected dubious ownership in repository at …`, and the `git config --global --add safe.directory …` line that ends it |

So "none" and "could not be read" can be told apart, and the card shows git's
command for the last one. Measured with git's own test switch
`GIT_TEST_ASSUME_DIFFERENT_OWNER=1`, not with a second account.
