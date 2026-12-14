# #1116: the Review map spike — does a tree beat the file list?

**Date:** 2026-12-13 · **Machine:** the owner's desktop (Windows 11) · **No model
calls, no subscription tokens** (a rule for this run, see below)

## Question

DESIGN.md §5.36 designs a **Review map**: a session's change drawn as a
collapsible tree read left to right (the change, then groups, then files, then
functions), with risk scores, plain-English explanations, relationship lines,
line comments, Ask Claude and posting to a PR. The ticket was rescoped on
2026-10-20 to the spike its body proposes: one change of about 20 TypeScript
files, drawn as the tree in a Review map tab, read-only, with a click opening the
existing diff at the hunk. **The question it answers: does this beat the file
list?** Everything else in §5.36 is filed only if it does.

## What this spike was allowed to do

Two limits were set for this run, and they shape everything below:

- **No model calls.** The ticket's "have Claude produce the map" is out. The tree
  is worked out locally from git and a parse. §5.36 has two groupings, by
  purpose (written by Claude) and by location (folders, "needing no model");
  only the second is built. No risk scores, explanations or relationship lines.
- **The external design is not on this machine.** DESIGN §5.36 points at
  `C:\Projects\CodeReview\…` for the full design and the mockups. That folder is
  not here, so this was built from §5.36's summary alone. If the mockups say
  something different about the tree's look, they win.

## What was built

- A fifth tab on every session, **Review map**, after History. Always shown;
  greyed with the tooltip "Nothing to map yet…" while the folder has no
  uncommitted change (it reads the same count as the Changes tab's badge). A
  map that is on screen keeps its tab when the count drops, so a commit or one
  failed git poll does not throw the reader off it mid-read.
- The tree, left to right: **This change → one box per folder → one box per file
  → one box per function**. Every box below the root says **added / modified /
  removed** in words and in its edge colour, and its `+/−` line counts. Files
  carry a small language badge (`TS`, `TSX`, `MD`).
- **Click a file or a function** and the Changes tab opens on that file, scrolled
  so the change is three lines from the top. Folders fold to a `+N` count;
  **Fold to folders**, **Unfold all**, **Draw again**.
- An **Early version** chip, and a manual page that says so.

Pictures: the tree for the fixture below (`docs/manual/img/review-map.png`), and
a click-through to `SessionGrid.tsx` was checked by eye at line 4896, where
`addSessionCardTo` changed.

## The fixture: a real 23-file change of this repository

**Commit eb412581**, issue 1804, "choose the mode new sessions start in":
23 files, +884 −44. 16 are TypeScript/TSX (6 of them new, 8 of them tests),
7 are Markdown or JSON. It was reproduced as an uncommitted change in a fresh
repository (parent's files committed, the commit's files written over them) and
drawn by the real app. `spike/probes/1116/map-a-commit.ts` draws the same thing
as text without the app:

```
change (top level) — modified +884 -44
  group (top level)            CHANGELOG.md [no functions: not-script]
  group docs/manual            4 Markdown files
  group docs/plans             dogfood-testing.md
  group e2e
    file new-session-mode.spec.ts — added +119
      choice, shellReady, pickNewSessionMode,
      test.describe 'New sessions start in (#1804)' — all added
  group src/main/sessions
    file ipc.test.ts — harness (modified), describe 'a refused sessions call…' (modified)
    file ipc.ts — registerSessionIpc (modified +9 -6)
  group src/renderer/src
    file App.tsx — App (modified +1), outside functions (+1: an import)
  group src/renderer/src/components
    file IdentityTab.menu.test.tsx — describe 'a session tab's menu (issue 1281)'
    file SessionGrid.mode.test.tsx — installBridge, panelProps, mountCard,
                                     describe 'a new card starts at the mode…' (added),
                                     outside functions (+4)
    file SessionGrid.new-session-mode.test.tsx — added: lastParams, 2 describe blocks
    file SessionGrid.tsx — modified +70 -16:
      IdentityTab, SessionCardPanel, beginNaming, addNamedSessionCard,
      addSessionCardTo, SessionGrid, outside functions (4 hunks, +25 -2)
    file SettingsDialog.tsx — SettingsDialog, outside functions (+1)
  group src/renderer/src/components/settings — 2 new files, 5 functions/blocks
  group src/renderer/src/lib — command-set.ts buildCommands, new-session-mode.ts
                               (9 new functions), 2 test files, session-menu.ts
  group src/shared/i18n/locales  en.json

23 files, 10 groups, 43 functions, 4 outside-function boxes
```

(Abridged; the full output is what the probe prints.)

**Found on the fixture and fixed:** the first version outlined only top-level
functions and class methods. A test file is a few `describe(...)` calls, so
every one of the 8 test files stopped at the file level, which in this
repository is about half of every change. Top-level `describe` / `test` / `it` /
`test.describe` blocks are now units too, named by their title. That took the
fixture from 31 to 43 boxes, and every test file now has an inner level.

## How the tree is derived

1. **The change** is what the Changes tab shows: the folder's working tree
   against HEAD, read through the same two calls the Changes tab makes
   (`git.status`, then `git.fileVersions` per file). No new IPC, so the map and
   the tab cannot disagree about what changed. Status letters give
   added (`??`, `A`) / removed (`D`) / modified (everything else, renames too).
2. **Hunks** come from Monaco's own line diff (`DefaultLinesDiffComputer`), the
   diff the Changes tab draws, so a box opens at a line where the viewer shows a
   change. Whitespace is not ignored. A new or deleted file is one hunk.
3. **Functions**: `@babel/parser` with the TypeScript and JSX plugins, error
   recovery on. Units are top-level `function`s, top-level `const x = () => …`
   (also wrapped: `memo(…)`, `x as T`), methods of top-level classes as
   `Class.method`, and top-level test blocks. A function's doc comment belongs
   to it. Nested functions are part of the function they are in.
4. **Matching**: both sides are outlined and matched by name. A function is
   *modified* when a hunk touches its new lines or its old lines, *added* when
   only the new side has the name, *removed* when only the old side does.
   Untouched functions are not drawn. Hunks no function claims are one
   **Outside functions** box (imports, types, top-level code), so every hunk is
   reachable from the map.
5. **Groups** are the file's folder as git spells it, root first, then by path.
6. All of 2–5 run in a **Web Worker**; the pane only draws.

`lib/review-map/model.ts` is the rule set, pure and unit-tested; `compute.ts`
glues the diff and the parse; `outline.ts` is the parse.

## What it cost

**Time.** In the app, for the fixture (Draw again's tooltip reports it):

| Step | ms |
|---|---|
| Reading 23 files over IPC (`git show` + disk) | 556 |
| Line diff, in the worker | 216 |
| Parse, 16 files × 2 sides, in the worker | 189 |
| **Total, tab click to tree** | **999** |

The UI thread does none of the diff or parse. The same computation under Node
(`vite-node`, three runs): 944–1058 ms total, diff 395–422 ms, parse 520–610 ms
for 82,476 lines across both sides. The worst file is `SessionGrid.tsx`, about
9,200 lines, twice.

**Parser choice, measured on the fixture's 26 script versions (59k lines):**

| | Minified | gzip | Parse (warm) | Licence | In the shipped app before? |
|---|---|---|---|---|---|
| `typescript` 5.9.3 | 3,562 kB | 1,023 kB | 250–270 ms | Apache-2.0 | No: a dev dependency only. #191 removed Monaco's 13 MB TS worker on purpose |
| `@babel/parser` 7.29.7 | 308 kB | 79 kB | 166–216 ms | MIT | No: in `node_modules` only as a dev tool's dependency |

Babel was chosen: same job, a ninth of the size, no native code. It is now a
`dependencies` entry, bundled by Vite into the worker chunk; nothing is added
to the packaged `node_modules`.

**Bundle.** A new lazy chunk `review-map.worker-*.js`, **782 kB** (147 kB gzip):
the parser plus Monaco's diff code, which the existing `editor.worker` also
carries but a second worker cannot share. It is fetched the first time the tab
draws. The main renderer chunk gains about **6.8 kB** of JavaScript and **3.7 kB**
of CSS.

## What does not work, or is not there

- **Committed work is invisible.** The map is the *uncommitted* change. An agent
  that commits as it goes (every worker in this repository does) leaves the tab
  greyed. "The session's change" for a worktree worker is really its branch
  against its base, plus what is uncommitted. This is the biggest gap.
- **A folder is not a purpose.** 23 files made 10 groups, 5 of them holding one
  file, and `src/renderer/src/components` and
  `src/renderer/src/components/settings` are separate groups that read as one
  thing. The folder grouping is the file list drawn sideways.
- **A rename reads as removed + added**, for files and for functions. Nothing
  here can tell a rename from a replacement, and guessing is what §5.36 says
  must be marked "not verified".
- **Functions inside an object literal** (a command table, a panel list like
  `sessionPanels`) are not units: a change there is "outside functions" or, if
  nothing else changed in the file, just the file box (`session-menu.ts` in the
  fixture).
- **No order.** The tree says where things are, not what to read first.
- **It does not follow the change live.** It is built when the tab opens (and
  on Draw again); the agent can move on while you read. Fold state is not kept.
- **A staged rename** (`git mv`) is read against HEAD under its NEW path, which
  HEAD does not have, so every function in it shows as added. That is how the
  existing `fileVersions` reads a rename; the Changes tab's diff shows the same.
- **A hunk across two functions** counts toward both, so the functions' `+/−`
  can add up to more than the file's.
- **A doc comment belongs to the function under it**, so editing a section
  divider comment above a function marks that function modified.
- **Two top-level blocks with the same name** (two `describe('x')`) are matched
  by order, so inserting one ahead of the other reads as the first modified and
  a new `#2` added.
- Long describe titles are cut with `…`; the full name is in the tooltip.
- Whitespace-only hunks are drawn even when the Changes tab's "Ignore
  whitespace" hides them.

## Does it beat the file list? (honest read)

**Not yet, and the part that does is the function level, not the tree.**

What is genuinely new, on the fixture: `SessionGrid.tsx +70 −16` in the Changes
list is a 70-line scroll through a 9,200-line file. On the map it is six named
functions and one box of imports, each a click from its hunk. The same for the
test files: four named `describe` blocks instead of "+113". For a new file, the
map lists its API (`new-session-mode.ts`: nine functions) before you open it.
That is an index into the big files the file list does not have, and it costs
about a second.

What is not new: the folder level. It repeats the paths the Changes list
already shows, takes more room, and on a real change half its groups hold one
file. And the things §5.36 is actually *for*, deciding where to look first and
seeing how the pieces relate, are exactly the parts this spike could not build:
purpose groups, risk, and relationship lines. Without them the map is an
outline, not a review aid.

So the spike says: **the function-level index earns a place; the tree as drawn
does not yet beat the file list.** This is one person's read of one change, not
a study. The real answer is Dan using it on his own reviews.

### What would have to be true to file the rest of §5.36

1. **Dan reaches for it.** Over a week of real reviews, he opens functions from
   the map instead of scrolling the Changes tab. If he does not, stop here and
   fold the function list into the Changes tab's rows instead.
2. **It sees committed work.** A map that goes grey when the agent commits will
   not be used, whatever else it does.
3. **Purpose groups differ from folders.** One model call per change, on three
   real changes, must produce groups a reader would call different from (and
   better than) the folders. If Claude's groups are the folders renamed, the
   purpose half of §5.36 is not worth its tokens.
4. **It stays around a second** on a typical change (true today, for 23 files).

## What each unbuilt part would need

| Part | How | Model calls |
|---|---|---|
| Group by purpose | One call per map: the file list plus each function's hunk text in, groups out as JSON. The fixture's change is about 930 changed lines, roughly 12–15k input tokens and under 1k out. Cache by a hash of the diff | **1 per map** (re-run when the change moves on) |
| Risk 1–5 | The same call can return it. A model-free first cut is possible: size, exported API changed, no test touched, file churn | 0 (heuristic) or 0 extra (folded into the grouping call) |
| Plain-English explanations | On demand, per box selected or hovered: the box's hunks plus a little context, 1–3k tokens in. Batching all boxes up front is about 43 boxes for the fixture | **1 per box opened** (or ~1 batched call of ~15k tokens) |
| "Covered by test" | Import graph from the same Babel parse: which changed test files import which changed modules | 0 |
| Calls / uses lines, unchanged code affected | Needs real program analysis: the `typescript` language service over the whole project (references, call hierarchy). The 3.5 MB package plus reading the project, likely seconds, belongs in main or a worker with file access | 0 |
| Bundling trivial repeated changes | Normalise hunks (identifiers masked) and cluster the identical ones | 0 |
| "Not verified" marks | Only meaningful once a model draws lines; static analysis checks them | — |

## Follow-up work items (not filed)

1. **[user] A week's verdict.** Dan uses the Review map on his own reviews.
   *Done when:* the verdict (keep / fold into Changes / drop) is written into
   this note and `docs/plans/dogfood-testing.md`.
2. **Map the branch, not just what is uncommitted.** For a session in a
   worktree, the change is merge-base..working tree (`git.fileVersionsAt`
   already reads any two revisions). *Done when:* a worker that has committed
   everything still has an enabled tab whose tree shows its branch's change,
   with an e2e on a repository with a committed branch.
3. **Purpose groups probe** (needs Dan's approval to spend tokens). One model
   call per change, as in the table above, behind a switch on the map.
   *Done when:* a findings addendum compares purpose groups with folder groups
   on three real changes of this repository, with the token cost of each.
4. **Fewer, better location groups.** Compact the folder tree (a parent with one
   child folder joins it; a folder holding one file joins its parent).
   *Done when:* the eb412581 fixture draws at most 6 groups and no group holds a
   single file unless it is the only one there.
5. **Functions in object literals.** Treat the properties of a top-level object
   or array literal that are functions (`render: (ctx) => …`) as units named
   `const.key`. *Done when:* a change to one panel's `render` in `panels.tsx`
   draws as that panel's box, not "outside functions".
6. **Covered-by-test marker, model-free.** From the import graph, mark a changed
   function whose module is imported by a changed test file. *Done when:* the
   fixture's `new-session-mode.ts` box carries the marker and the unit tests pin
   the rule.

Not proposed until item 1 says yes: risk scores, explanations, relationship
lines, comments, Ask Claude, posting a review, the pop-out, remembered review
progress, PR review sessions.

## Rules this spike followed, for whoever picks it up

- **No model calls** were made by the app or by the probe.
- **Fail open:** every failure (not a repository, git unreadable, worker error or
  30 s timeout) is drawn as a sentence pointing at the Changes tab. A file that
  cannot be read or parsed is drawn without functions, never fails the map. The
  worker has its own 15 s budget: files it has not reached by then are drawn at
  the file level and the map still comes back. The Changes tab is untouched.
- **It stops when nobody is looking:** leaving the tab, Draw again or a folder
  change aborts the build, stops the file reads and terminates the worker.
- **No native modules.** Babel is pure JavaScript.
