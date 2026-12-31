# Changelog

Every released version of switchboard.ai gets a section here. The release
workflow (P2-E19-02) reads this file for its release notes, and the in-app
update dialog (P2-E19-03) shows those notes to the user — so a section written
carelessly is a section a user reads.

## The version, and how it moves

`package.json`'s `version` field is the **single source of the release
number**, and a human moves it — nothing generates it, and no CI job bumps it.
It is not the same thing as the build identity: see
`src/shared/build-identity.ts` for why the two are deliberately separate.

- **semver = the release number.** Human-bumped, on purpose, when someone
  decides a release is happening.
- **git stamp = the build identity.** SHA + branch + dirty + build time,
  stamped in automatically at build time and shown in About. It answers "which
  bytes am I running?", which a semver cannot.

**While work is landing:** add your entry to the **topmost `— unreleased`
section**, under `Added` / `Changed` / `Fixed` / `Internal` (drop the groups
you do not need). Write it in the user's words, not the issue's.

That section is opened by the *previous* release cut (step 2 below) and its
version number is a **placeholder** — the next cut confirms or corrects it.
There is only ever one: never open a second unreleased section, never add to a
dated one, and never invent a version number to file under while an unreleased
section already exists. Two open sections split the entries between them, and
the cut publishes only the one whose number it lands on — the other vanishes
from the release without anyone noticing. If there is no unreleased section at
all — the last cut skipped step 2 — open one rather than dropping your entry
on the floor, and say so in your PR.

**To cut a release:**

1. Bump `version` in `package.json`. **Pre-1.0 policy (owner, 2026-08-20):
   a release is a PATCH bump by default** (0.8.81, 0.8.82, …) — the numbering
   moves slowly on purpose. A MINOR bump is reserved for a deliberate
   milestone batch the owner names as one, and **1.0 is the release where
   all (or the substantial majority) of the planned feature set is in** —
   nothing before it earns a major.

   **THE PATCH NUMBER RUNS TO TRIPLE DIGITS, AND NOTHING ROLLS OVER (owner,
   2026-08-30).** `0.8.9` is followed by `0.8.10`, not by `0.9.0` — a patch
   part is an integer, not a digit, and semver has no cap on it. So `0.8.10`,
   `0.8.42`, `0.8.100` are all ordinary releases and `0.8` alone has room for
   a hundred of them. **`0.9` and `1.0` are decisions somebody makes on
   purpose; they never arrive by counting.** Written down because the question
   was asked, and because the alternative considered — a fourth version part
   (`0.8.5.1`) — would have needed `scripts/release-notes.js`'s `SEMVER`
   regex widened (it matches exactly three parts, so a four-part changelog
   heading fails the release gate as "no notes for this version"). The update
   checker already handles four parts (`main/update/version.ts`); the release
   gate is the thing that does not. No four-part scheme was adopted.

   **FROM 0.8.8 ON, THE PATCH IS WRITTEN WITH TWO OR THREE DIGITS (owner,
   2026-09-15).** The release after `0.8.8` is **`0.8.81`**, then `0.8.82` …
   `0.8.99`, then `0.8.100`. This supersedes the `0.8.10` example above; the
   rule that nothing rolls over by counting still stands.

   ⚠️ **THE PATCH ONLY EVER GOES UP AS A WHOLE NUMBER, SO IT NEVER GOES BACK TO
   FEWER DIGITS.** The in-app update checker compares each part as an integer
   (`main/update/version.ts`), which makes `0.8.9` after `0.8.81` a DOWNGRADE —
   9 is less than 81. Nobody on 0.8.81 would ever be offered it, and nothing
   would say so. A step that reads like "0.8.9" is written **`0.8.90`**.
   `release-notes.test.js` fails if the open `— unreleased` heading does not
   rank above `package.json`'s version, and `version.test.ts` pins the trap.
   (The release notes' rollup walks this file in order and compares nothing, so
   it is unaffected.)

   **A bigger batch is a question, not a decision.** When cutting, if the batch
   reads bigger than an ordinary patch, ask the owner which it is: the next patch
   (`0.8.82`), a bigger patch step (`0.8.90`), or a minor (`0.9.0`). A minor
   stays the owner's call, as above.

   If the
   open unreleased section's placeholder version is not the number you landed
   on, rename its heading to match. Then refresh the lock —
   `npm install --package-lock-only` — so `package-lock.json`'s root and
   `packages.""` versions follow it; the diff should be those lines and
   nothing else. `release-notes.test.js` fails if they disagree (#487): the
   lock sat four releases behind before anyone noticed (#394).
2. Replace that version's `— unreleased` with the release date, and open a new
   `## <next version> — unreleased` section above it. **Always** — not "if work
   continues". That empty section is the only place the next work item is
   allowed to file, so skipping it blocks every item until the following cut.
   Guess the next number; step 1 corrects it. `release-notes.test.js` fails if
   you forget — that is deliberate, and it is why this step is not optional.
3. Commit all three together. The version and its notes arriving in one
   commit is what makes "this tag has no changelog section" a bug worth
   failing a build over — which is exactly what P2-E19-02's workflow does.
4. Tag `v<version>`; the tag must equal `package.json`'s version.

**To cut a beta (#1380):** a beta is a pre-release of the version the open
`— unreleased` section names. It goes only to installs that ticked
*Get beta releases*, and it is never marked Latest on the releases page.

1. Set `version` in `package.json` to `<next>-beta.<n>`, e.g. `0.8.125-beta.1`
   (`npm version 0.8.125-beta.1 --no-git-tag-version` does package.json and
   the lock together). `<next>` must be the open section's number. `-beta.<n>`
   is the only suffix the release gate accepts; `n` starts at 1 and goes up by
   one for each beta of the same version.
2. **Leave CHANGELOG.md alone.** Don't date the section and don't open a new
   one. The beta ships whatever `## <next> — unreleased` holds at that commit,
   under a one-line "this is a beta" preamble. Work that lands while the beta
   bakes still files into that same section. But code merged after the beta
   means it can't be promoted as-is (see below): cut `-beta.<n+1>` from the
   new `main` and let that one bake.
3. Release PR (version + lock only), merge on green, then tag and push from
   the merged commit on `main`. A tag on a feature branch won't do: the squash
   merge rewrites it, and promotion needs the beta in `main`'s history. Then:
   `git checkout main && git pull && git tag v0.8.125-beta.1 && git push origin v0.8.125-beta.1`.
   The Release workflow publishes it with `--prerelease --latest=false`, then
   checks that GitHub recorded it as a pre-release.

**To promote a beta to the production release:** the production build is the
beta's commit plus ONE version commit. No code that skipped the bake gets in.

1. Release PR with the ordinary cut steps 1–3 above and nothing else:
   `version` back to `0.8.125` (plus the lock), date the section, and open the
   next `— unreleased` one. Merge on green.
2. `git checkout main && git pull`, then
   `node scripts/promote-beta.js v0.8.125-beta.1 --dry-run`. It refuses if the
   beta release doesn't exist or isn't a pre-release, if `v0.8.125` already
   exists, if HEAD isn't `origin/main` or its package.json isn't `0.8.125`, if
   the beta isn't an ancestor of HEAD, or if anything other than
   `package.json`, `package-lock.json` and `CHANGELOG.md` changed since the
   beta. On that last one, if code merged while the beta baked, cut another
   beta from HEAD instead.
3. Run it again without `--dry-run`. It tags `v0.8.125` on HEAD and pushes the
   tag, and the Release workflow publishes a normal production release: same
   version gate, same notes, same checksum. Stable-only installs see it (and
   never saw the beta), and beta installs move onto it.

Why not just flip the beta's pre-release flag on GitHub? Its installer reports
`0.8.125-beta.1` for good, and the update checker ranks that *below* `0.8.125`.

---

## 0.9.2 — unreleased

### Changed

- **"Needs you" now means one thing: a session asks for your approval or asks you a question.** With
  nothing to approve and nothing to answer, it is nowhere in the window. An item that its PM left
  for you, such as a pull request to merge, a sign-in or work you put on hold, says **Waiting for you**.
  One where something broke, such as its finish command, says **Stuck**. A session that crashed or
  keeps failing says so. The reason is beside the word on the board, and shows when you point at the
  item in the Sessions list. (Issue 2341)
- **The counts are apart as well**, such as **1 needs you · 1 stuck · 2 waiting for you**. The foot of the
  Sessions list and the strip across the top now count what a PM left for you too, for all projects. The
  number on the taskbar icon counts the same sessions as before, and a screen reader now hears what each of
  them is, such as "1 needs you, 1 crashed". What beeps, flashes or comes to the front is as it was. (Issue 2341)
- **An approval or a question is counted until you answer it.** Nothing takes it out of **N need you**
  before that. (Issue 2341)
- **The Events panel on the right edge is gone, and so are its tab and its shortcut, `Ctrl+E`.** What it
  told you is now where it belongs. On the session's own card, under its title bar: a review you sent for
  has come back, with **Inject findings**; the session keeps hitting the same failure, with **Peek** and
  **Stop**; the app moved the card to another conversation. In a banner over your sessions: a new version, a monitor
  that is back, a dispatched session that was lost before it started, and what quiet hours held back, once
  they are over. Requests and questions are in **Needs you** and on the session. Several notices on one
  card scroll in a strip of their own, newest first, so the message box and an approval keep their room. On
  a card too small for that, a mark in its header says how many there are.
  (Issue 2334)
- **"Mark as seen" also works for a session that crashed, keeps failing or has a review back.** Right-click
  the session, or press the button on a crashed card. It leaves every count at once, also its project's
  box in the strip across the top, and is still marked as what it is. (Issue 2334)
- **The bottom bar says "provider incident"** when the AI's status page lists an incident that isn't
  resolved while the page itself still says all is well. Point at the dot to read which. (Issue 2334)
- **Codex sessions ask about a project's own Codex settings.** When a project has a `.codex` folder, a
  card shows what is in it, and you choose: use it and open the session again, or leave it out. Your answer
  is kept for that project until its settings change; **Settings → AIs** lists your answers. What you decided
  in Codex itself stays.
- **Claude sessions ask about a project's own Claude settings.** A project can bring its own Claude
  settings: hooks, tool servers and more. If you have not trusted the folder in Claude Code yet, the
  session opens without them, and its card shows what they are and lets you use them. If you have only
  ever worked in the app, you will meet this once in each of your projects that has such settings: press
  **Use them and open the session again**, and that project is settled for good.
- **The tool server list says what is so about a project's shared servers.** When a session has started
  the server, the row shows whether it is connected. Otherwise it says **no yes or no from you yet**, where it
  said "waiting for your approval".
- **Report a problem keeps your names out of the zip.** The ticket it goes on is public, so the
  names of your projects, sessions, branches, folders, repositories and of yourself are replaced
  first ("project 1", "folder 3"), and job texts, reports and notes are left out. Times and
  numbers stay, and so do error messages, without the names in them. The box and the ticket now say what is in the zip and that anyone can
  read the ticket. (Issue 2378)
- **Codex sessions run a current Codex, 0.180.0 (was 0.160.1), and every question still comes to
  you.** Newer versions of Codex let a second model approve things for you unless they are told not
  to. Switchboard tells every Codex session that you are the one who approves, so ask, plan and
  auto-edit still ask you. If Codex doesn't accept one of those three, the session doesn't start,
  and says why. (Full-auto does start, in a mode that asks you more.) (Issue 2155)
- **A slow line no longer stops your first Codex session.** Codex is downloaded the first time, about
  175 MB, also once after this update. The session used to give up after a minute. It now waits up to
  20 minutes, and the card tells you what it is waiting for. (Issue 2155)
- **A closed PM says that it is closed, and its button is "Open this PM again"**, not "Resume". **Resume the
  work** is now only for work that is paused. (Issue 2380)
- **The bottom bar shows the Codex your sessions run**, not the one you installed. Hover it to see
  the installed one too, when it is a different version. (Issue 2155)
- **A worker session on Codex never has more permission than its PM.** In ask and plan it asks you before it
  changes a file, commits, pushes or uses the internet, also if you moved it to Codex yourself. In auto-edit it
  changes files and runs commands in its own folder by itself, and asks about the rest. Your own Codex sessions
  work as before. (Issue 2430)
- **Switchboard no longer keeps "WMI Provider Host" busy.** It listed every program on your computer once a
  minute, for its own log, and on Windows that made WMI Provider Host work for seconds each time. Now it does so
  only when switchboard itself was slow, ten minutes apart at least, or when you report a problem, and in a way that
  hardly uses WMI Provider Host. A problem report now says how many programs are running and which are
  the most common. (Issue 2448)
- **Closing the Report a problem box before the report has gone out takes it back.** It used to go out all the same.
  Now a line says that nothing was sent, and what you typed is still there when you open the box again. A click beside
  the box while a report is being sent does nothing. (Issue 2448)

### Added

- **A PM can start a worker session on another AI, such as Codex.** Ask for it: "do ticket 14 with Codex",
  "let Codex review this one". It works for an item, for a review and for a whole job, with the models and
  efforts of that AI. The PM never picks another AI by itself. If the one you asked for is not installed or not
  signed in, nothing is started, and it tells you which ones you can use. (Issue 2344)
- **Your worker default can be another AI too**, in **Settings ▸ PM sessions**, and for one project in its
  **Project rules**. Until you change it, it is Claude, as before. The light option has a choice of its own. (Issue 2344)
- **A worker session on Codex asks you before each commit, each push and anything on the internet**, unless its
  PM is in full-auto. In ask and plan it also asks before it changes a file; in auto-edit it changes files and
  runs commands in its own folder by itself. A question nobody answers for five minutes is a no. (Issue 2344)
- **An AI you added by hand can only be started by a PM in full-auto**, because Switchboard cannot limit what it does
  without asking. Take the PM out of full-auto, and its sessions there get no more messages from it and are not started
  again. Each card says why, with a button to choose another AI. (Issue 2344)
- **A worker session whose AI you removed from Settings no longer starts on another AI.** Its card says which AI it
  was and lets you choose. (Issue 2344)
- **The board shows which AI is at work on an item**, by its icon. (Issue 2344)
- **A worker session you move to another AI is told how to work as one**, after a long conversation too. If you
  move it to an AI that Switchboard cannot limit, or pick a mode that its PM does not have, its card says what that
  means. (Issue 2344)
- **Finished worker sessions go to sleep, so a long job no longer fills your computer's memory.** A worker
  session that has reported and has nothing to do for 15 minutes has its programs ended. Its row says
  **sleeping**, and its conversation stays. It wakes by itself when its PM sends it more work, or when you
  open it and write. One that you wrote to last, that is on your screen, that has something unsent or that has a
  schedule of its own stays awake, and so do your PM and your own sessions. Work you paused or stopped is not
  started again by a message that waits. Turn it off in **Settings ▸ PM sessions**. (Issue 2377)
- **A file or picture a session sends you shows in the session window.** A picture is drawn where it was
  sent, with its caption, and a click opens it large. Any other file is a card, and a click opens it in the
  viewer, or in its own app. Files in a temp folder work too, all of it is there again after a restart, and
  a file that has been deleted since says so. (Issue 2358)
- **Point at a count in the Sessions list to read what it counts, and click it to go there.** It names
  each item with the reason, and opens the PM's board with the first one in view. With the keyboard, press
  Tab from the project's heading. (Issue 2298)
- **You can remove a PM, also one that has worked.** Closing a PM now asks what you mean: **Close for now**,
  which keeps its row in the Sessions list, or **Remove this PM**, which takes the row away. Remove is in the
  PM's menu and on its closed card too. It says first what you lose, such as a message you have not
  sent or an item that is stuck, and what stays: the conversation, which you can open from the history as a plain session, and every
  file, branch and worktree. A PM with a job open can't be removed, and the question says what to do
  about it. (Issue 2380)
- **The plain sessions in the Sessions list fold away.** Click the **Plain sessions** heading to fold them to
  that one line, and again to open them. The line says how many there are, and when one of them calls you, such as
  **1 needs you**. It stays as you left it, also after a restart. (Issue 2374)
- **A Codex session can be handed over like a Claude one.** **Hand to the PM…**, **Dispatch…**, the
  **context** chip, naming a session with `@` and a PM looking at its worker read what was said on any AI.
  Before, only Claude's conversations could be read: the PM turned a Codex session down, and other sessions
  were told that it held nothing. (Issue 2347)
- **A hand-over says when it is not the whole story in two more cases**: when the AI could not reopen the
  conversation after a restart, and when the session has run on another AI too. (Issue 2347)
- **A Codex step shows what its command printed, and names every file it changed.** Before, the box had
  only the exit code, and a change to several files showed only the first. (Issue 2347)
- **A worker session that you moved to Codex goes on after you deny something.** A Deny ends Codex's turn, so
  the session just sat there. Switchboard now tells it what you said no to, and to go on without it or
  report. After a second no in a row it tells the PM instead. (Issue 2430)
- **Codex no longer asks before it writes the note on its card or reports to its PM**, as Claude doesn't.
  Starting a session still asks. If another tool server also calls itself switchboard, its questions say
  that it is not this app's. (Issue 2430)

### Fixed

- **A PM is told when a worker session's last turn failed.** It used to hear only that the session had gone
  quiet. A very long error no longer crowds out the rest of what the PM reads there. (Issue 2430)
- **A mode you pick for a Codex session counts for the very next message.** Picked while the session
  was still opening, it came into force after a message that was waiting, so that message could run in
  full-auto after you had chosen ask. If Codex refuses the mode, the message isn't sent. (Issue 2155)
- **Stop works while a Codex session is still opening, and a message that isn't sent is not lost.** Stop
  did nothing then, and the message went out later. A message that was waiting when you pressed Stop, or
  when the session failed or ended, is now on the card, marked **Not sent**, so that you can copy it or
  use it again. (Issue 2155)
- **A Codex question shows everything Codex asks for.** For a change to files the bar was empty, and
  for a tool of a connected server it named neither the tool nor what it would do. (Issue 2155)
- **A PM you never opened stays off the screen when you change the layout.** Focus and then Grid, picked
  soon after the start or after you added a project, could put its card on the screen. It did not start.
  (Issue 2326)
- **The ✕ on a PM's row in the Sessions list works.** Something you could not see lay over it, so a
  click on it opened the PM. (Issue 2380)
- **A PM you closed stays closed.** One closed while it was still starting, one closed by its own window's ✕,
  and one you closed after handing work to it could start by themselves at a click on the row or after a
  restart. (Issue 2316)
- **...also when its worker sessions still had something to do.** A restart opened it again then, and so did the
  end of a usage limit. Now only you open it. A worker session that was in the middle of something
  finishes that, its report is kept, and the number on the PM's row says how much waits. The PM gets it
  all in one message when you open it. (Issue 2432)
- **A finished worker session no longer stays awake, or goes to sleep, for a schedule that Switchboard misread.** A
  timer that had run out while the app was closed kept it awake for good, and an unreadable list of
  schedules put it to sleep with one still set. Point at the row of one that stays awake for a schedule, and
  it says so. (Issue 2432)
- **What you write to a sleeping session always goes in**, also when 20 messages from other sessions wait for
  it already. One whose AI stopped while you were in it is no longer called **cannot wake**. (Issue 2432)
- **Closing a maximized session brings back the sessions it had folded away.** They stayed folded, and
  you had to open them one by one, in the project on screen and in one that was not. (Issue 2285)
- **Switchboard no longer bogs down a computer with many worktrees.** It read the numbers of every
  worktree of every project after each turn and each time you came back to the window, all at the same
  time, and could have a hundred `git` programs running at once. Now at most 6 read at once. After a turn
  only that session's project is read again, and coming back to the window doesn't read again what was
  read in the last few seconds. What you ask for yourself, such as a commit or a merge, doesn't wait
  for any of it. (Issue 2376)
- **A notification has an Allow button only when it shows all you would be allowing.** It could say less
  than the approval bar, or only "needs permission", and still let you allow it. Now a short command, a
  web page or search, or a file read is shown whole, with **Allow** and **Deny**. For anything else, such
  as a file change, a plan, a connected server's tool or a long command, it has **Open session**, which
  takes you to the question, and **Deny**. (Issue 2397)
- **Merge into main locally no longer writes over your files that Git ignores.** If the branch brings a
  file where you have an ignored one, such as a local settings file, nothing is merged and the message
  lists the files. The same goes for a file you changed and told Git not to look at. A merge you
  stopped half way in the main folder yourself is left alone too. (Issue 2364)
- **A local merge no longer stops because main renamed a folder.** A file the branch added under the
  folder's old name stays there, and a box lists such files so that you can move them. Until now the
  merge stopped as a conflict, or moved the file if Git was set to do that. (Issue 2364)
- **Pull and Update from main no longer write over your files that Git ignores.** If one of
  them brings a file where you have an ignored one, such as a local settings file,
  nothing is changed and a box lists the files. The same goes for a file you changed and told Git not to
  look at. An update that would stop on a conflict is also not started while giving up on it later would
  delete such a file. (Issue 2399)
- **The app reads Git's settings the same way in a subfolder as in the top folder of a repository.**
- **A PM that merges an item on your computer no longer writes over your files that Git ignores.** In a
  project without a remote a PM merged with a plain `git merge`, which does that without a word. It now has a
  step of its own that looks first, as **Merge into main locally** does: when a file is in the way, nothing is
  merged and the PM gets the names. (Issue 2413)

### Internal

- The `cpu heartbeat` line in the log says how many `git` programs were started in that minute, how long
  starting them held the app up, and the most that ran at once. (Issue 2376)

## 0.9.1 — 2026-12-28

### Added

- **A project can have more than one PM.** Choose **+ PM…** in the project's menu, give it a
  name, and pick where it works. Each PM has its own conversation, its own board and its own
  worker sessions, and they work at the same time. Like the first one, it costs nothing until
  you write to it. With several, each PM has a row under the project. (Issue 2352)
- **Make this a PM** in a session's menu turns a session of yours into one, and **Make this a
  plain session** turns it back. The conversation stays both times, and the board is there
  again when you change your mind. A PM with a job open stays a PM until that has finished.
  (Issue 2352)
- **A project can have no PM.** Take away one you never wrote to with **Remove this PM**.
  Switchboard doesn't put another in its place. (Issue 2352)
- **Two PMs don't do the same work twice.** When a PM starts an item whose ticket, branch or
  worktree another PM of the project has at work, Switchboard doesn't start it, and says which PM
  has it. (Issue 2352)
- **Each PM has its own board, Pause and Stop.** In a project with several PMs, a board shows
  the jobs of its own PM and nothing of the others. Pausing or stopping one PM leaves the others
  at work, also after a restart, and each has its own number of worker sessions at once.
  With one PM in a project nothing changes. (Issue 2353)
- **Pause all, Stop all and Resume all** are in the menu of a project with more than one PM.
  Resume all leaves a PM you had paused by itself as it is, and a message tells you which one.
  (Issue 2353)
- **A PM can work on a branch of its own.** Put a PM in a worktree, and its worker sessions
  start from that worktree's branch and send their pull requests to it. **+ PM** makes the
  worktree for you: pick **A new worktree for a branch…**. An item's **Details** say from which
  branch it started and where its pull request goes. If the branch is switched, renamed or
  deleted under the PM, it is told, and nothing starts from a branch that is not there or goes
  to main in its place. **If a PM of yours already sits in a worktree, its new work goes to that
  branch from now on.** Tell it so if you want it to go to main. (Issue 2355)
- **Put a project's PMs in the order you want**, and your own sessions in it: drag them, or press
  `Ctrl+Alt+↑` and `Ctrl+Alt+↓`. (Issue 2354)

### Changed

- **Every PM you had is a PM.** Coming from 0.8.167, each PM session stays a PM of its project
  with its own board, jobs, finished jobs and worker sessions. Coming from 0.9.0, which had made one PM out of
  several, the others are PMs again, and their jobs are back on their own boards as they stand now. Switchboard
  first makes a copy of what it had saved, and a list at the top of the window says what changed. See
  "What the update changed" in the user manual. (Issue 2356)
- **A project is a heading in the Sessions list, and each PM has a row of its own under it.** A
  PM's row has a **PM** badge, its name, the branch it is on, how it stands in words, and its AI's
  icon. Its running work is under it. A click on the project now folds it; **Show project** is in
  its menu, and so is **New worktree…**, where the ＋ was. (Issue 2354)
- **Your own sessions in a project stand under that project**, after its PMs. **Plain sessions**
  has only the sessions that are in no project. The order you put them in is kept. (Issue 2354)
- **Hand to the PM…** asks which PM when the project has several. (Issue 2352)
- **A project's heading adds up all its PMs.** Point at it for the numbers of each PM by name. If
  some are paused and others are not, it says how many. (Issue 2353)

### Fixed

- **The lines in the Tree lines look no longer break** beside a session that is working or asks you
  something. (Issue 2330)
- **You can see which row is the PM.** (Issue 2331)
- **The line that shows where a dragged session lands** is right at the very end of the list too.
  (Issue 2325)

## 0.9.0 — 2026-12-27

### Added

- **Every project has its own PM.** It is in the Sessions list from the moment you add the
  project, and it costs nothing until you write to it: your first message starts it. Tell
  it what you want done in your own words. New work becomes a job on its board, and "do 14
  first" is just a message. Projects you already have get one too: a project with a PM
  session takes that one as its PM. (Issue 2254)
- **A busy PM takes more work.** Send the next job while the first one runs. Each job is on
  the board with its number, your words and its items, and the PM reports on each when it
  is done. (Issue 2254)
- **Say what is different for one job.** Put "wait for me before merging this one" in the
  message. It counts for that job only, and the board shows it there. (Issue 2254)
- **An empty project shows its PM.** A project where nothing is open shows its PM's card at
  full size instead of an empty screen. That starts nothing. (Issue 2254)
- **Hand to the PM…** When a talk in a session of your own turns into real work, choose this
  in the session's menu. A briefing of the conversation (what you asked for last, what you
  decided, the files touched) is put in the message box of the project's PM, behind anything
  you had typed there. Nothing is sent and nothing starts until you send it. (Issue 2259)
- **One board for all the jobs of a project.** Their items stand together, each with a label
  that says which job it is from. **Jobs** at the top has your words, who asked and how many
  items are left. Click a job to see only its items; the line that says so also tells you when
  a hidden item needs you. (Issue 2255)
- **The board is there without the PM.** You can look at it before the PM has started and
  after its session ended. For a PM you closed, right-click it and choose **Show the board**: it
  stays closed. (Issue 2255)

- **A Sessions list that shows what you asked for.** From top to bottom: what needs you, your
  projects, and under **Plain sessions** the sessions you started yourself. A project is one
  row, and that row is its PM: click it for the conversation and the board. It says how the
  project stands (**1 needs you · 3 working**), folded or not, and unfolds to the
  work that is running, one line for each item with its number, title and stage. A finished item
  leaves the list and stays on the board. The manual has a page for it, **The Sessions list**.
  (Issue 2256)
- **The board says where each item is worked on**: its branch and its pull
  request, with one word for how that stands: no PR, draft, open, merged or closed. **Details**
  opens the item's worktree with its menu. (Issue 2257)
- **Manage worktrees… in a project's ⋯ menu** shows all of its worktrees: branch, folder, numbers, pull
  request, who works there or who made it, and what you can do with each. The manual has a page
  for them, **Worktrees**. (Issue 2257)
- **Pause the work, Stop the work** are in a project's menu too, beside **Resume the work**.
  (Issue 2256)
- **Awaiting PRs folds.** Click its heading at the top of the Sessions list and one line is left,
  with the number of pull requests. It stays that way until you open it, also after a restart.
  (Issue 2323)

### Changed

- **The first start brings what you have over to all this, once.** Switchboard first copies what
  it had saved to a folder of its own. Then each project gets its one PM: the PM session you used
  last there. Other PM sessions become plain sessions, and their jobs go to the project's board with
  their worker sessions. Sessions that an ordinary session had started stand by themselves, and a
  report that nobody had read is in the message box of the session it was for. No session is
  closed, no message is sent, and no file, branch or worktree is touched. A list says what changed,
  with numbers; **Help ▸ What the Update Changed** shows it again. The manual has a page, **What changed in
  0.9.0**, that also says how to go back to 0.8.167. (Issue 2260)
- **A PM has no Dispatch… any more**, in its menu or in the command palette. It writes no
  code, so there is nothing of its own to review. Every other session still has it.
  (Issue 2259)
- **The job form is gone, and so are + PM, "Make this a PM session…" and "Turn off the PM
  role".** What the form asked is under **Settings ▸ PM sessions**, and in **Project
  settings… ▸ Project rules** for one project. To change a running job, tell the PM.
  (Issue 2254)
- **Pause, Stop and Resume are for the whole project**, and so is how many worker sessions
  run at once. (Issue 2254)
- **Past jobs is now Finished jobs.** A job goes there by itself once the PM has reported on
  it, and not only when the next one begins. The ones you have are still there. (Issue 2255)
- **Groups are gone from the Sessions list**: the ones you made, the automatic ones and project
  groups, with **+ group**, **Move to group**, and the settings **Group style** and **Project group
  style**. Your sessions are under **Plain sessions** in the order they had. The names of
  your project groups, and which projects were in them, are written in a file, `products.md`.
  (Issues 2257 and 2260)
- **Worktrees are gone from the Sessions list**, and so are their order and the PRIMARY and FOUND tags.
  They are in **Manage worktrees…** and on the board. Hiding one, finishing one and starting a
  session in one work as before, from there. (Issue 2257)
- **Group colours is now Project colours**, and keeps what you had chosen. (Issue 2257)
- **`Ctrl+Alt+↑` and `Ctrl+Alt+↓` move a plain session** among the other plain sessions. (Issue 2257)
- **Your own sessions in a project's folder are with the plain sessions.** (Issue 2256)
- **The helpers of a session are one line to begin with**, such as **3 helpers: 2 working ·
  1 done**. Click it to see each of them, under the session. (Issue 2256)
- **Clicking a PM you closed shows it closed**, with a **Resume** button, and doesn't start it,
  also after a restart. (Issue 2256)
- **In the manual, the PM is part of the Projects page.** (Issue 2254)
- **Only a project's PM starts worker sessions.** A session that tries is told so, with the
  name of its project's PM, and does the work itself or tells you. You still start sessions
  yourself, and **Dispatch** in a session's menu works as before. The setting **Let sessions
  start other sessions** is gone, whatever you had chosen. (Issue 2258)
- **The notes sessions leave each other are called shared notes**, and a session that runs
  others is called what it is, a PM. The manual page "Sessions that start other sessions" is
  gone; what still holds is on the Projects page. (Issue 2258)

### Fixed

- **Starting Switchboard again while it is still starting opens one window.** The second start could
  open a window of its own, with no sessions in it. (Issue 2260)

## 0.8.167 — 2026-12-26

### Added

- **Needs you: everything that waits on you, in one block.** When a session asks for permission
  or asks a question, it has a line at the top of the Sessions list, whichever project it is
  in. Click the line to see the command, the change or the choices, and answer right there
  without leaving what you were doing. **Open session** takes you to the session for the full
  diff or a reply in words. Answer in one place and it is gone from the others. When nothing
  waits, the block isn't there. (Issue 2249)
- **Awaiting PRs: the pull requests that wait on you.** Under Needs you, a quiet block lists
  every open pull request of a PM session's items and of the sessions you started in a
  project, with its project and number. Click a line to open it in your browser. A line goes
  when the pull request is merged or closed. (Issue 2250)
- **Read all of it.** When an approval doesn't show the whole request, press **Read all
  of it** to open every line of the command and every setting in a window, with nothing
  cut. From a session's own card you can answer right there. (Issues 2203 and 2216)
- **A workspace for each project.** Each project now remembers its own cards: which
  are open, where they sit and how big they are, the tabs, and the card you were last
  in. Click a session of another project and the main window shows that project as you
  left it. Sessions that are in no project share the Home workspace. It is all there
  after a restart. Sessions you can't see keep running, and start again after a
  restart too. Pop-out windows stay where they are. A small mark in the Sessions list shows which project is on screen.
  The first time you start this version, your workspace is split by project: each
  project gets the arrangement you had, without the other projects' cards. The file
  from before is kept as `workspace.before-projects.json`.
- **Pin session now keeps the card on screen.** The card of a pinned session stays where
  it is, at the same size, whichever project you go to. Pinned cards sit together in a
  strip down the right side; with nothing pinned there is no strip. Clicking a pinned
  session never switches project, and unpinning it sends its card back to its own
  project. Prefer pinned cards among the project's own cards? Choose that under
  **Settings ▸ Sessions ▸ Where pinned cards sit**. Sessions you had pinned are still
  pinned, so their cards are on screen the first time you start this version, and a
  notice says how many. (Issue 2253)

- **A project can choose for itself.** Under **Project settings… ▸ Project rules** a project
  can now have its own stage template, its own answer to what happens when an item's work is
  good, and its own checking. Say a work repository must never merge without you: set it once,
  and every job there waits for you. What a project doesn't choose follows Settings, and you
  can still choose differently for one job. The job form says what the project chose. If
  Switchboard can't tell what a project's file says about merging, work waits for you. (Issue 2248)
- **A default stage template.** Pick it in **Settings ▸ PM sessions**. Every project is on it,
  a new one too, until you pick another for that project. It starts out as the template that
  was first in your list. A job that runs keeps the stages it started with. (Issue 2248)

### Changed

- **One Project settings… for each project.** It has two parts, **Worktrees** and **Project
  rules**, and one Save. **Edit PM rules…** is gone from the menu: what it held is under
  **Project rules**, in the same file in your repository. (Issue 2248)
- **A project with a start command starts on the default stage template too.** It used to start
  on **Simple** unless its rules named another. To keep Simple there, pick it under **Project
  rules**. (Issue 2248)
- **The screen never switches project by itself.** A session that needs you in a
  project that is not on screen is marked in the Sessions list and in Events, and
  that is all, also when it is set to **Always jump to it**.
- **`Ctrl+1` to `Ctrl+9`, and next and previous session, stay in the project on
  screen.** They count the pinned sessions first, then only that project's sessions, in
  the order of the list. `Ctrl+Space` still goes to whatever needs you, in any project.
- **Grid, Focus and Queue leave pinned cards alone.** Before, Focus and Queue could fold a
  pinned session away. (Issue 2253)
- **Claude's own helpers are called helpers.** The count on a session's row and on a project's
  header reads "3 helpers: 2 working · 1 done", and a helper's row says **helper of** the session
  that started it. "Worker" now always means a worker session. One setting of a PM session's job
  is renamed to **Worker session permission mode**.
- **The caption over a helper's part of a conversation says Helper** (it said "Subagent"). A
  worker session that has nothing else to be named after is titled **worker session**, not
  "worker".
- **The message Claude gets when you press Deny** says the decision was the user's (it said "the
  human operator"). In Switchboard, "operator" is being kept for an agent.
- **Closing a worker session yourself now settles it.** The session that started it is
  told that you closed it, and not to start that work again unless you ask. In a PM
  session's job, its item ends as **Cancelled: you closed its session**, no other
  session takes its place, and the branch and the worktree stay unless you tick the box
  to remove it. Restarting a session or switching its AI is not closing: the item goes on
  and the session can still report. **Close finished worker sessions** cancels nothing: it
  leaves out a session that stopped without a report while its item is open.
- **A session that started others is told how one of them ended**: you closed it, you
  restarted it or switched its AI, or it stopped by itself. Before, it got one message
  that named every possible cause. The catch-up it gets after being away says the same.
- **Erasing a number in a prompt list closes the gap below it.** Take away a number the app
  added, for a second line in one answer, and the numbers it gave below go down by one:
  `1. a`, `2. b`, `c`, `3. d`. That works in a list with numbers you chose too, and a number
  you typed stays as it is. One Ctrl+Z takes the new numbers back. (Issue 2234)
- **PM sessions and worker sessions have names you can tell apart on your phone.** With Remote
  Control on, the Claude app lists a PM session as "PM: ClaudeMon" and a worker session as
  "ClaudeMon · 14 · footer fix": the project, the item's number and its title. Other sessions
  keep their own name, and a name you type after `/remote-control` still wins.

### Internal

- Removed a hidden project setting, which no window ever offered, that saved a
  copy of each PM job into the repository. Copies already there are left alone.

### Fixed

- **A divider between two cards no longer lies over an open window or menu.** Where one
  crossed Settings, the command palette, a tab's menu, **Read all of it** or the Events
  drawer, a click on that thin line took hold of the divider. (Issue 2253)
- **The card that asks for several sessions at once says when a command is cut.** It
  showed the first part of a long command and a small "…", so you could allow the rest in
  every session without having seen it. It now names what is missing, settings too, and
  writes a long path or web address out in full. (Issue 2203)
- **You can no longer allow something that is squeezed out of sight.** With two sessions
  stacked in a low window, **Allow** could stand beside a command, or a change to a file,
  with no line of it showing. The card now says there is too little room, dims the buttons that allow it, and
  offers **Read all of it**, where you can answer. **Deny** always works. (Issue 2216)
- **`Ctrl+Shift+N` makes the new worktree in the project you mean.** It ignored a click on
  a project, and with no session in front it took your first project. It now goes by the
  same rule as **+ PM** at the top: the project you last clicked, or that of the session you
  last worked in. When nothing says which one, it asks. **New worktree…** in the command
  palette does the same. (Issue 2237)

## 0.8.166 — 2026-12-25

### Added

- **+ PM on every project.** Press it on a project in the Sessions list to start a
  PM session in that project, whatever else is selected. The form then says which
  project it is for, and there is nothing to pick. It is in the project's **⋯** menu
  too, as **New PM session…**.
- **A new PM session can start by waiting for you.** The job box now comes with a
  text that says you will tell it what to work on. Press **Start the job** as it is,
  and the PM session opens, adds nothing and starts nothing, and waits for your
  first message. Or just type: your own job replaces the text. If you leave the text
  and add your job under it, the PM session starts on that job.
- **Search in Settings.** Type in the box at the top of the Settings window,
  such as `quiet` or `text size`, and the settings that match are listed from
  every tab, each with the tab it is on. Everyday words work too: `dark mode`
  finds Theme and `beep` finds the needs-you sound. Press Enter or click one to
  go straight to it. **Ctrl+F** goes to the box; Escape clears it, and a second
  Escape closes Settings. (Issue 2191)
- **You can change a job that is running.** Press **Edit the job…** on the board, or in
  the PM session's own menu. The form shows the commands and choices the job uses now.
  Your change counts from the next worker session that starts, and the ones that are
  running are left alone. The PM session is told what you changed. If the project's
  rules have another command by now, the form says so and offers to use it.
- **The board shows the job's start command**, when it has one.
- **Answer your worker sessions from the PM session.** When a worker session of a
  job asks you a question or needs an approval, it is now shown above the PM
  session's message box too, and on its Board, in a violet box that says which item
  asks. The choices and buttons are the same as in that session. Answer in either
  place and it is gone from both. Several at once wait in line, one session's questions
  at a time; the box names who waits, and a press on a name brings that one forward.
  What you are typing stays as it is. The PM
  session's AI does not see what was asked or what you answered. (Issue 2195)
- **Two new looks for the Sessions list, with no boxes and no tints.** Pick one in
  **Settings ▸ Appearance ▸ Sessions list look**; the list changes at once.
  **Tree lines** joins each session to what it is under with thin lines, and puts a
  mark at the right edge of a session that needs you. **Status column** puts all the
  AI icons in one straight column, with a flag at the left edge of a session that
  needs you. Both take less room, so more of the list fits. **Boxed** is the look you
  have now: it is still the default, and nothing about it changed. (Issue 2198)
- **A session can follow its folder when you rename or move it.** Until now the
  card said "Session didn't start" and you had to close it and begin again. Now
  it also has **Choose its new folder…**: pick the folder where it is now, and
  the same card goes on there with its conversation, name, colour, group and
  note. If other sessions used that folder, you are asked once whether to move
  them too. A project moves along with its settings and worktrees, and so does a
  PM session's job. You are asked first when the folder looks like another project,
  and when nothing shows that it is the right one you can choose again before the
  session starts. If the folder's drive is missing or doesn't answer, the card says
  so, and a disk that was only asleep is waited for. (Issue 2190)

### Changed

- **The buttons at the top of the Sessions list are in a new order:** **+ project**,
  **+ PM**, **+ session**, **+ group**.
- While a job has no items, the board and the Sessions list say **No items yet**.
- **Send answer waits until every question has an answer.** When Claude asks
  several questions at once, **Send answer** stays greyed out until each tab has
  a choice ticked, or **Other** with something typed. The line beside it names
  what is left. Before, one answer was enough and the rest went back as skipped,
  which was easy to do by accident. Enter follows the same rule. To send nothing,
  use **Don't answer**. (Issue 2197)
- **An approval says when part of it is not shown.** **Not shown in full here:** names
  what you can't see in the bar, such as a command that runs in the background, an edit
  that changes every match, or the end of a long command. (Issue 2195)

### Fixed

- **Taking a number away in a prompt list no longer leaves a gap further down.** Add
  an item in the middle of a list that is in order, add another at the end, then
  erase the number of the first with Backspace: the one at the end now goes down too.
  Deleting an added item above a line without a number no longer leaves a gap below
  that line either. (Issue 2187)
- **Ctrl+Z works again after a delete that renumbered a list in the prompt box.** It
  did nothing at all. Now one press takes the numbers back and the next brings back
  what you deleted. (Issue 2187)
- **Erasing a two-digit number in the prompt box could take the first letter of the
  words behind it along.** It happened only when a number above it had been erased
  just before. (Issue 2187)
- **The prompt box remembers which numbers in a list are yours in a very long prompt
  too.** Over 20,000 characters, a restart or Ctrl+Z made it forget, and a delete
  could then change a number you chose. (Issue 2187)
- **The line you see while dragging a session shows where it will land.** A session
  stays under the one that started it, so it did not always go where the line was.
  Now the line is at the place itself, in all three looks of the Sessions list, and
  there is none where letting go does nothing. (Issue 2188)
- **A worktree in the Sessions list keeps its branch name readable** beside its
  numbers and its pull request. What does not fit goes to a second line. (Issue 2188)
- **The counts on an open project stay inside its card** when its sessions run
  subagents. (Issue 2188)
- **Search in Settings finds three more things people type:** `vscode` puts Editor
  first, and `turn off notifications` and `disable sounds` find the notification
  settings.
- **A session you put away stays away while it works in the background.** It popped back
  open as soon as a turn ended, also when a command, a watch on a build or a helper was
  still running. Now it comes back when it is really finished, or when it asks you
  something. A wake-up that Claude has set for itself counts as well. (Issue 2200)
- **Worker sessions no longer pop up when they finish a turn.** Their row and the PM
  session's board say it. When one asks you something, the PM session comes forward,
  since you can answer it there. If you would not see the question there (the PM session
  is behind another tab, say, or not running), the worker session comes back as before.
  One you have never opened is then only marked in the list. (Issue 2200)
- **The + PM button at the top opens in the project you went to last.** It ignored a
  click on a project, and a job you had typed earlier took its old project along. Now it
  takes the project you clicked in the Sessions list (the project, one of its worktrees,
  or a session in it), or the project of the session you worked in, whichever was later.
  If nothing says which of several projects you mean, it asks you to pick one.
  What you typed is still kept.
- **A message that had to wait for a session is sent to it once.** When a session was
  stopped at a question, a report or notice that was waiting for it could go in twice.
- **A double click on an answer no longer answers the next question too.** With several
  questions, the second click ticked whatever the next one had in that place. (Issue 2197)
- **What you type right after ticking Other all goes in.** The first letters could get
  lost if you were quick. (Issue 2197)
- **A job that a new PM session never began comes back with its own project**, and does
  not turn up in the **+ PM** of another one.
- **A removal that stopped half way can be finished.** When removing a worktree was
  cut short, part of its folder stayed behind, and Switchboard could neither remove
  it nor show it. Now the worktree stays on the project card and says so. Choose
  **Remove worktree…** again: you see what is still in the folder, and what of it
  could be yours, before you delete the rest. If something in it is new or has changed
  by then, nothing is deleted and you are asked again. If something changes while the
  rest is being deleted, it stops there and keeps that file; what went before it is
  gone. The card says so while a worktree is being removed. (issue 2184)
- **Removing a big worktree is no longer stopped after three minutes.** It goes on as
  long as what was in the folder is still being deleted, and is stopped only when
  nothing of that has gone for about three minutes. The message then says what
  happened and what to do; it used to talk about a remote. (issue 2184)
- **A worktree with links committed in its repository can be removed.** Git said that
  it had changes when it had none, because Switchboard takes every link out first.
  Real changes are still refused, a changed link included. This needs Git 2.36 or
  newer; with an older one, the message says so. (issue 2181)
- **Removing a worktree names changed files that Git was told not to look at.** A file
  hidden with `git update-index --assume-unchanged` or `--skip-worktree` could go with
  the worktree without a word. (issue 2184)
- **Removing a worktree that is on no branch says what may be lost.** If it has commits
  that no branch, tag or remote has, the dialog now says how many. (issue 2184)
- **You are told when a folder had to stay.** If the links of a removed worktree could
  not be cleared away, the message names their folder. And when discarding a new
  worktree leaves its folder, the card says that the new branch is still there.
  (issue 2184)
- **Copy on a code block copies exactly the code.** The **Copy** button, in a
  reply and in the document viewer, no longer adds a line break after the last
  line, so a command pasted into a terminal waits for you to press Enter.
  Leading spaces and blank lines inside the block are kept. A block that ends
  with a blank line on purpose now shows it and copies it. (Issue 2192)

## 0.8.165 — 2026-12-23

### Added

- **Resume a paused job from the Sessions list.** Right-click a PM session whose
  job is paused and choose **Resume the job**. It works when that session is
  closed too, as after a restart: it opens, and the job goes on. If it can't be
  opened, the job stays paused and you are told why.

### Changed

- **Shift+Enter continues a list in the prompt box.** Type `1. `, your answer,
  and Shift+Enter: the next line starts with `2. `, ready for your next answer.
  It also counts on from a number alone on its line (`1` or `1.`), and adds the
  next `- ` in a list of dashes. It counts on from the line you are on and keeps
  the numbers you chose: after `4. ` comes `5. `. Shift+Enter on a number it
  added and you left empty takes the number away again, and so does Backspace;
  the numbers below go back too. Enter and Ctrl+Enter do what they did, and
  outside a list Shift+Enter is still a plain new line. The same setting turns
  it off: Settings ▸ Sessions ▸ Lists and bold in the prompt box. (Issue 2141)
- **Deleting text in the prompt box no longer changes numbers you chose.** In a
  list that skips or repeats numbers (`1. `, then `4. `), mending a word used to
  put every number back in order. Now those numbers stay as you wrote them. A
  list that is in order still closes up when you delete an item, as before,
  whoever added it. The box remembers which of the two a list is when you pick a
  name from the `@` list, change tabs or restart. (Issue 2141)
- **In Ask mode, a job asks you less.** A worker session no longer asks before it
  says which stage its item is at, and a PM session no longer asks before it adds,
  changes or reads the items on its board. Starting a worker session, sending it a
  message, closing it and ending an item still ask.
- **A finish command that got stuck now waits for you.** The PM session can take
  the "needs you" mark off that item, and close its worker session, only after
  you have written to it.
- A session at work on an item can change its stage, until it reports. Only the
  PM session can move an item to the last stage.
- The session menu now says **Close finished worker sessions**, and **Edit PM
  rules** says more clearly when to leave its box for a start command unticked.
- **The Sessions list is a tree.** Under a PM session, a review now stands under the
  worker session it reviews, one step further in, instead of beside it. So six items
  at work are six rows, and you can see which review belongs to which. Any other
  session stands under the one that started it. Each of these rows has a small arrow
  that folds what is under it, and a folded row says when something under it needs
  you. When you close a session that has others under it, they move up one level.
  The counts on a PM session's row are the same as before. (issue 2183)
- **Names stay readable in a narrow Sessions list.** When you make the list narrow,
  the state and the buttons go to a second line, so the name keeps its room. A worker
  session's item number is no longer shown twice when its name begins with it.
  (issue 2183)

### Fixed

- **The picture of a web page no longer gives anything away.** When a reply names a
  page that Claude wrote, Switchboard shows a picture of it and loads nothing from
  the web. One thing still got out: the page could make your computer look up a web
  address of its choosing, and a few words can be hidden in an address. That is
  stopped. The pictures look the same as before. (issue 2126)
- **Pointing at a link no longer looks its address up.** Your computer used to ask for
  the address of a link in a reply as soon as the pointer was over it. Now nothing
  happens until you click. (issue 2126)
- **A worktree Git won't remove keeps the folder links you made.** Before removing
  a worktree, Switchboard takes the linked folders out of it, so that nothing they
  point at can be deleted. If Git then refused, only the project's shared folders
  were linked back, and a link you had made yourself was gone. Now every link goes
  back exactly as it was. (issue 2166)
- **Removing a worktree can no longer empty a folder behind an unusual kind of
  link.** Windows can link a folder by its drive's internal name (a "volume"
  path) instead of its letter. Switchboard and Git both took such a link for an
  ordinary folder, and what it pointed at was deleted with the worktree. It is now
  treated like every other link, and if Switchboard can't look into a folder to
  see if there is a link in it, it deletes nothing. (issue 2166)
- **When Git removes a worktree but can't delete its folder, you are told what is
  left.** Usually a program still has the folder open. The message says what is
  still in it. (issue 2166)
- **A locked worktree is refused right away, and you are told it is locked.** With
  the reason, if one was given, and before any session is closed or any link is
  touched. That includes a locked worktree on a drive that isn't plugged in:
  Switchboard used to drop it from its records and say it was removed. (issue 2166)
- **A blank line changed at the end of a file is counted right.** When a line of
  spaces was added or removed there, the Review map could show too many changed
  lines, and Hide comment-only changes could leave a file alone although only its
  comments had changed. Changes to code were never missed. (issue 2123)
- **A new worktree is no longer listed twice on its project.** When a step was
  skipped while a worktree was made, such as a file on the copy list that is not
  in the main folder, the project got an extra "Made, with notes" row for every
  worktree, below the sessions already working in them. Now there is a small
  **notes** button on the worktree itself, or on its worker session's row. When
  several worktrees have the same note, it is said once, on the project's header.
  Point at it to read it, or click it to read and dismiss it. A worktree that
  could not be made, or whose setup failed, still has its own row. (issue 2175)
- **A worktree's ⊕ and ⋯ buttons stay in reach in a narrow list.** Next to long
  numbers or a "PR draft" label they were pushed past the edge of the box. (issue
  2183)
- **A closed session leaves the list at once.** After a restart, closing a session
  you had not opened yet could leave its row there until something else changed.
  (issue 2183)

## 0.8.164 — 2026-12-23

### Added

- **PM sessions: hand over a whole job at once.** Say what you want done ("the
  next 10 tickets", a list, or a goal in your own words). A PM session splits it
  into items, gives each one to a worker session of its own, has the work
  checked, and writes you a report at the end. Press **+ PM** at the top of the
  Sessions list and then **Start the job**. Or right-click a Claude session you
  already have and choose **Make this a PM session…**. Good work is merged once
  its checks are green, unless you choose to look first. The rest of this list is
  what comes with it, and the manual has a new chapter on it. (issues 2143, 2149)
- **A board shows where everything stands.** A PM session has a **Board** tab with
  every item, its stage, the session working on it, what that session is doing
  right now, and its pull request. What needs you comes first. Click an item to
  open its session. **List** and **Columns** show the same items. (issue 2144)
- **A PM session is one entry in the Sessions list.** It stands first in its
  project with a **PM** tag, its worker sessions are under it, and one line and a
  small bar say how the job stands: "3 working · 1 QA · 1 needs you · 2 done of
  8". Fold it, and the line and the bar stay. (issue 2144)
- **See when an item goes back, and where it has been.** When a check finds
  something and an item returns to an earlier stage, the board says so: "QA ·
  round 2". Point at the stage, or reach it with `Tab`, to see every stage the
  item has been through and when. (issue 2146)
- **Pause, Resume and Stop.** A paused job starts nothing new, also after you
  close Switchboard and open it again. **Stop** also asks the running worker
  sessions to save their work and report. Near your weekly limit a job pauses by
  itself, says so, and goes on when the limit resets. (issue 2147)
- **A job carries on after a restart.** Close Switchboard in the middle of a job,
  and when you open it again the sessions that were working go on by themselves,
  with the same items and stages on the board. The PM session is told what
  Switchboard found, and starts a new session in the same worktree for one that
  was lost, so its work is kept. A paused job stays paused, and a job nobody was
  working on starts nothing. (issue 2148)
- **It tidies up after itself, and leaves your work alone.** When an item is Done,
  its session is closed and its worktree removed, unless you chose otherwise. The
  branch is always kept. So are changes that are not committed, a session you
  pinned or wrote to last, anything you typed and did not send, and a worktree
  Switchboard did not make for the job. The board lists what was not closed, and
  why. An item gets a second try in a fresh session before it counts as Failed.
  (issue 2147)
- **Past jobs.** Give a PM session its next job, and the finished one keeps its
  board in a list under the new one. (issue 2147)
- **Settings ▸ PM sessions.** Set how many worker sessions run at once, which
  models they use, who checks the work, what happens to it when it is good, and
  the stages an item goes through. You can read and rewrite the two texts that
  tell the sessions what to do, too. Every setting has its own reset. (issue 2143)
- **A project can have rules of its own.** Press **⋯** on a project and choose
  **Edit PM rules…** to add to what its PM sessions and worker sessions are told.
  The rules are a file in the repository, so everyone on the project shares them.
  (issue 2145)
- **Use the commands you already have.** If a project has a command that does a
  whole ticket, such as `/start-ticket {item}`, name it in the project's rules and
  every worker session runs it. The command then decides about the pull request
  and the merge. A second command, such as `/finish-ticket {item}`, can run once an
  item is Done, before anything is closed, and a third one at the end of the job.
  **Settings ▸ PM sessions** has a line to paste into your own skills, so that they
  move their items on the board. (issues 2145, 2146)

### Fixed

- Removing a worktree on Windows right after its session ended could say "git
  could not remove it" and leave an empty folder behind. Switchboard now waits a
  moment for Windows to let go of the folder. (issue 2147)

## 0.8.163 — 2026-12-22

### Added

- **An activity bar, and an Explorer that follows the session you're in.** A
  thin strip of icons down the far left switches the left column between your
  **Sessions** and the new **Explorer** (`Ctrl+Shift+E`), which shows the files
  of the session you're working in. Click another session and it changes to that
  session's folder, remembering what you had open in each. A picker at its top
  looks in another session's folder without leaving yours. Click the lit icon to
  close the column. (issue 2085)
- **Make, rename and delete files in the Explorer.** **New file** and **New folder**
  at its top, `F2` to rename, `Delete` to delete, and a right-click menu with
  **Copy path**, **Reveal in folder** and **Open in editor**. A renamed file's tab
  follows it, unsaved text and all. Deleting asks first and only ever uses the
  Recycle Bin; if you had unsaved text in the file, **Save it back** makes it again.
  Nothing is ever replaced. (issue 2095)
- **Drag a file from the Explorer into a prompt** to attach it, or hold `Shift` to
  put its path in instead. **Add to prompt** in the right-click menu does the same.
  (issue 2095)
- **You can edit and save files in switchboard.** Click in a file and type. A dot on
  its tab means it has unsaved changes, `Ctrl+S` saves, and closing or quitting with
  something unsaved asks first. A file keeps its encoding and line endings. If a save
  would lose something, it doesn't happen and you are told why. Only files inside an
  open session's folder can be changed. (issue 2091)
- **You and a session can work on the same file.** While a session is writing it,
  the file says so and typing waits for that edit to finish. If it changed a file you
  have unsaved changes in, a bar names the session and offers **Keep mine**, **Take
  theirs**, or **Compare and merge**, which shows both versions side by side with a
  choice for every difference. (issues 2106, 2107 and 2108)
- **Tell a session what you changed.** Save a file a session has read, and one button
  puts a short note with the file's name and line numbers in that session's prompt
  box. Nothing is sent until you send it, unless you turn on **Settings ▸ Sessions ▸
  Tell the AI when you change a file**. (issue 2108)
- **Files open as panels beside your sessions.** Click a file in the Explorer
  and it opens in a tab next to the session, with a stripe in that session's
  colour. Drag the tab to any side of a session, or move it into a window of its
  own. The row above the text shows where the file is and which function your
  cursor is in; the row below shows the line, indentation, encoding, line endings
  and language. (issue 2086)
- **About 80 languages are coloured**, C#, Python, PowerShell, SQL and YAML among
  them, with folding, a small map of the file and go-to-line. (issue 2086)
- **Choose a file's language yourself.** Click the language under the text, type
  part of a name and press Enter, and the file is recoloured on the spot. Tick
  **Use Python for all .xyz files** and every file of that type is coloured that
  way from then on. A file whose type isn't known says **Choose a language**. The
  remembered types are in **Settings ▸ General**. (issue 2096)
- **Markdown can be split.** A **Split** button beside Rendered and Source shows
  both at once. (issue 2086)
- **Web pages open as a preview.** Click an `.html` file, such as a mock-up your AI
  made, and it is drawn beside the session with its own styles and scripts, and drawn
  again whenever the page or a file it uses is saved. **Source** shows its text and
  **Split** shows both. The page runs in a closed box: no internet, nothing from
  outside its session's folder, and no way into the app. If it wanted something from
  the web, a line says what was blocked, and you can allow that one page until it
  changes or you leave it. (issue 2090)
- **Go to file: press `Ctrl+P` and type part of a name.** `pyhand` finds
  `PayoutHandler.cs` anywhere in the folder of the session you're in. Enter opens
  it, `Ctrl+Enter` opens it to the side, and `handler:120` lands on line 120.
  Files you opened lately come first, and files git ignores never appear. The
  **Go to file…** box in the Explorer opens it too. In a terminal `Ctrl+P` still
  belongs to the terminal. (issue 2093)
- **Search across files: `Ctrl+Shift+F`.** Type some words and every line that has
  them in the session's folder is listed by file; click one and the file opens at that
  line. It can match capitals, whole words or a regular expression, keep to some
  files or leave some out, and look in every open session's folder at once. What git
  ignores is left out. In a terminal the keys still belong to the terminal. (issue
  2094)
- **Pictures open in the app.** PNG, JPG, GIF, WebP, BMP, ICO and SVG files show
  the picture, fitted or at 100%, with its dimensions and size underneath. An SVG
  can also be read as source. (issue 2088)
- **PDFs open in the app.** Turn pages, zoom, fit to the width, copy text, and
  search the whole document with `Ctrl+F`. Nothing inside a PDF can run or go
  online. (issue 2088)
- **CSV and TSV files open as a table.** Column names stay at the top, columns
  can be widened, a click shows all of a long cell, and the line numbers match
  the file. Semicolons, tabs and pipes are recognised as well as commas. Values
  are shown exactly as written, and formulas are never run. (issue 2089)
- **JSON files open as a tree**, and JSON Lines logs as one row for each line. A
  broken file opens in Source and says which line is wrong; a broken line in a log
  is marked. Long numbers keep every digit. `Ctrl+F` finds text inside closed
  parts too. (issue 2089)
- **Icons in the Explorer.** A folder has an arrow and a folder picture that
  opens with it: a thin outline on the dark themes, filled yellow on the light
  one, changing as you switch theme. A file has a small coloured symbol for its
  type (`C#`, `py`, `{}`, `PDF` and so on), and a dot when the app doesn't know
  the type. The same symbol is on the file's tab and in the **Go to file** list.
  (issue 2087)

### Changed

- **The Files tab on each session's card is gone.** The Explorer is the same
  list, in a place where you can see it and the session at the same time. (issue
  2085)
- **A file's name, folder and session moved from its header to the row above the
  text**, and the menu for older text encodings moved to the row below it. A file
  whose session has closed now says **session closed** instead of dropping the
  session's name. (issue 2086)
- **A program file no longer offers Open externally** in the document viewer, only
  **Reveal in folder**, so a stray click can't start one. A file that can't be
  shown now says why. (issue 2088)

- **switchboard.ai's own files can't be changed from its editor or Explorer**, not even
  in a session opened on a folder above them. You can still read them. (issue 2130)

### Fixed

- **An open file's tab changes its name when the file on show changes**, such as when
  you follow a link in a document. (issue 2095)
- **Source view keeps your place.** Looking at a file's rendered view and coming
  back used to put the source at the top again. (issue 2086)
- **An open file never flashes empty or half-written.** When a session or another
  program rewrites a file you have open, the version you were reading stays until
  the writing pauses. Text added at the end, such as a log, still appears as
  it is written. (issue 2106)
- **`Ctrl+F` searches the file you're in, even when a session has just finished
  beside it.** It used to open on the session instead. (issue 2106)
- **Compare and merge no longer pulls you back.** When the file changed again, the
  text could jump back to the new difference just after you had started scrolling
  away from it, most often on a slow or busy computer. (issue 2134)

### Internal

- **Saving a file was reviewed by somebody told to break it.** A program that swaps
  the temporary copy during a save can no longer make switchboard write to a file
  outside the folder. (issue 2108)

## 0.8.162 — 2026-12-21

### Changed

- **Each project in the Sessions list has a clear outline.** A project's box
  used to have a thin, faint line along its top, right and bottom, so one
  project ran into the next. That line is now twice as thick and stronger:
  brighter on the dark themes, darker on the light one. The coloured left edge
  is unchanged, and the worktree boxes inside a project keep their thin
  outline, so the project's box is the one that stands out. (issue 2062)
- **Many sessions on screen start a few at a time when you open the app.**
  Every session you could see used to start in the same moment, which made the
  first seconds slow and could make MCP servers time out. Now the session you
  were last in starts first, a few more start beside it, and the rest follow
  over the next several seconds. A session waiting its turn says **Not started
  yet**; click into it, or press **Start now**, and it starts at once.
  (issue 2040)

### Fixed

- **A session reopens on its newest conversation even after a crash.** When a
  session moved to a new conversation (a `/clear`, then new work), the card
  only wrote that down about half a second later, and every change to the
  card pushed the write back again. If switchboard ended in that moment
  without quitting (a crash, Task Manager, a power cut, the installer ending
  it), the session came back on the conversation before the clear, with the
  new work missing from view. The card now writes the new conversation the
  moment it starts. A normal quit was already safe. Part of issue 1664; the
  2026-11-25 sighting on the laptop is still not confirmed as this.

- **A folded project with an orchestrator's workers shows one working count.**
  Its header used to say how many of its sessions were working and, beside
  that, how many of the orchestrator's workers were working: two different
  numbers for one question. Now the running workers are added into the one
  "N working", and the workers part says only how many workers there are and
  how the others ended ("3 workers: 1 done", or just "3 workers"). A folded
  project whose orchestrator is idle while its workers run now says
  "working", not "calm". An open project's header is unchanged. (issue 2043)

- **A question with very long previews can be answered.** When Claude attached
  a lot of text to the answers of a question (long drafts or plans, more than
  about 128 KB together), choosing one failed with "Your answer to this
  question could not be delivered". Now the answer goes through; the attached
  text is left off what is sent back, which Claude does not need. (issue 2050)

- **Switching sessions is faster with many sessions open.** Every message of
  every open session was listening for changes to the session list, so with
  eight long conversations open a switch ran about eight thousand checks
  twice over. They now share one listener. Measured on the dev desktop with
  the CPU slowed four times to stand in for the laptop, a switch with eight
  full sessions went from about 280 ms to about 230 ms, and with two from
  about 220 ms to about 190 ms. The same checks also ran on every status
  change while a reply streams. (issue 2041)

- **The performance summary no longer counts time the window was away as a
  slow session switch.** A switch made while the window was minimised or
  covered (jumping to a popped-out session covers it) was timed until you
  came back to the window: the likeliest reason one switch in a report from
  the laptop read as 103 seconds. Those are now left out, as typing already
  was. (issue 2041)

### Internal

- Session switching is measured for the first time (issue 2041). A local probe
  clicks between sessions with the CPU slowed four times and reports how long
  each switch takes to reach the screen and where the time goes. Findings in
  `spike/findings/2041-session-switch.md`; the two costs that were not cheap
  to remove are filed as issues 2076 and 2077.

- The last open questions about the "background" state are answered and
  written down. A session whose background job is still running stays
  "background" however long the job takes; it never turns to the waiting gold
  after half an hour. A scheduled wake-up ("check again in ten minutes") is
  not shown as background, because Claude Code sends nothing while one is
  pending. Nothing in the app changes. (issue 1764)

- An opt-in test file that plays issue 1664's reproduction steps against the
  real `claude` on Haiku (`e2e/reopen-newest-real.spec.ts`, run with
  `SWITCHBOARD_REAL_E2E=1`): a clear then a quit, a skill-started ticket, a
  quit mid-turn, a real move into a worktree, and the app killed right after
  a reply. All five reopened on the newest conversation on the build before
  the fix (a real reply is slow enough that the old delayed write had
  landed), and the first and last again after it. Findings in `spike/findings/1664-reopen-newest-conversation.md`.

- Four more unit tests no longer fail when the dev desktop is busy (issue
  2059). The transcript watcher test listens for the brief "unclaimed file"
  moment instead of checking for it on a timer, which a busy machine could
  miss. The worktree test for an unreachable remote checks git's own error
  instead of a stopwatch. The remote-base worktree tests got a time limit
  sized from a measurement, and the hung-fetch case now proves the fetch was
  killed rather than leaving on its own. The real process count reports itself
  skipped, with the reason, when Windows refuses to list processes, instead of
  failing.

- The "Usage limit reached · resets …" line on a session card now has an
  end-to-end test (issue 2042). The test stand-in for Claude Code can send
  the usage-limit report the real one sends, and the test drives the line,
  "Continue when it resets", Cancel, a typed message cancelling a scheduled
  one, a reload and the limit lifting. The unused helper that worked out the
  "thinking" share of a session's output is deleted with its tests; nothing on
  screen has shown that share since the usage readout was removed. Nothing in
  the app changes.

## 0.8.161 — 2026-12-18

### Added

- **Questions show what each answer stands for before you pick it.** When
  Claude asks a question and attaches something to read for each answer (a
  draft, a plan, a code snippet, a rough layout), the question panel now shows
  it in a box beside the answers. The box follows the answer you point at or
  reach with Tab or the arrow keys. In a narrow or short pane it moves under the
  answers, and the Send answer and Don't answer buttons stay in view. Answers
  with nothing attached say so, and questions without attachments look as they
  did. Picking and sending work as before. Sessions now also tell Claude Code
  that switchboard can show these attachments, the same way the VS Code
  extension does. Until now Claude was never offered them in a switchboard
  session. (issue 1986)

- **Files saved in an older text encoding read correctly.** A file that is
  not UTF-8, such as one an old Windows editor saved in Windows-1252 with
  curly quotes, or a Cyrillic, Greek, Japanese, Chinese or Korean file in its
  regional code page, used to show rows of � in the document viewer.
  switchboard.ai now works out the likely encoding and shows the file in it,
  with the encoding's name in the header (for example "Windows-1252 ▾").
  Click the name to pick a different one if the guess is wrong; the choice
  stays with that file until you quit. The file itself is never changed. The
  Changes tab reads both sides of a diff of such a file the same way. UTF-8
  files look exactly as before. (issue 2022)

- **When Claude Code's auto mode blocks a step and the turn ends, the session
  says what was blocked and waits for you.** Auto mode is Claude Code's own
  mode where a second model checks each step instead of you; Switchboard never
  starts a session in it, but it may be switched on elsewhere (perhaps from
  your phone; not yet confirmed). When a turn ends with steps it refused, the conversation shows
  one calm line at the end: each blocked step (the tool, the command, file or
  web address) and the reason Claude Code gave. The session counts as needing
  you rather than finished, until you send it a message. Switchboard can't
  allow the step itself: if Claude Code offers you the choice, it arrives as an
  ordinary approval; otherwise the line says where to change it. Built from
  Claude Code's message formats without a real auto-mode turn, so it is not yet
  confirmed against one. (issue 2015)

### Changed

- **"Autocompact is thrashing" now reads as Claude Code's notice, not as the
  AI talking.** When the conversation fills up again straight after each
  automatic compaction, Claude Code stops the turn and says so. Switchboard
  used to show that sentence as if the AI had written it; it now shows it as
  the calm Claude Code notice line with the grey bar, in Claude Code's own
  words, live and after a restart. (issue 2006)

### Fixed

- **"Stopped by" no longer lands on the wrong turn.** If Claude Code or
  another session stopped a turn and a message you had queued ran and finished
  in an instant, the quick turn could be the one marked "Stopped by". Now it
  is never marked; the stop shows no line instead. And a session started in
  the first moment after switchboard opens now says who stopped its turns
  too, where before only "Stopped by you" could show for it (as long as Claude
  Code was not updated since switchboard last ran). (issue 1962)

- **An AI you add yourself can live in a folder with brackets in its name.**
  Under Settings ▸ AIs ▸ Something else, a command such as
  `C:\Program Files (x86)\Agent\agent.exe` used to be refused, and a program
  name that was found in such a folder passed **Test** but then could not
  start a session. Both now work; only a `"` is still refused in the command.
  The refused characters in the arguments are unchanged. (issue 2033)

- **Ctrl+F can jump to a match in a message you sent.** A match inside your
  own prompt used to sit in the results list as "can't be scrolled to", in
  almost every session, while matches in Claude's replies jumped fine. It now
  jumps to your message and highlights the word, like any other match,
  including in a resumed session. (issue 2027)

### Internal

- **Who-stopped-the-turn and fast mode checked against a real Claude Code
  2.1.352 turn.** A stop from the app reaches Claude Code's Interrupt hook as
  "a person, from a client", about 70 ms after the turn's result; 2.1.335 is
  the first version with that hook. Fast mode read "off" in an ordinary
  switchboard session, with Claude Code's reason that a program has to opt in
  to it, which switchboard does not do. Notes in `spike/findings/`. (issue 1962)

- The local `check:adapter` and `check:transcripts` scripts start Claude Code
  the same way the app's sessions do, so they no longer break when its
  install folder has a space in it. (issue 2033)

- Unit tests that ran close to or past their time limits when the dev
  desktop was busy now do less, or have limits sized from a measurement on
  that desktop beside other workers' suites (issue 1972). The worktree
  finish and build tests build their test repository once per file and copy
  it for each test, instead of running up to eleven git commands before
  every test. The upstream test makes one push instead of four. The download
  size-ceiling test stops at 1 MB instead of writing 600 MB to disk. The
  worktree-reads setup, the mention test, the secrets store and the
  watcher's settle-window wait got limits sized from what was measured.

- The read of which commit the project records for a submodule now says
  when a merge conflict leaves no single answer, and gives each side's commit
  by name. It used to pick the merge base, a commit neither side records, and
  the Changes tab's read of a submodule that is not checked out reported that
  as the pointer. Nothing on screen changes: a conflicted submodule row
  already drew no pointer line. (issue 2035)

- **Measured: a picture sent with no text is an ordinary prompt line in the
  transcript.** Claude Code 2.1.352 writes it like any other prompt (not as a
  hidden line), so find's count of blocks stays in step with the session
  view. The code's stated assumption is now a recorded measurement, and a test
  pins the measured shape. (issue 693)

## 0.8.160 — 2026-12-18

### Changed

- **A note Claude left on a session goes when you send your next prompt.**
  Press Enter or the send arrow (or type into a terminal session, or have
  another session send it a message) and any sticky note Claude wrote on that
  session is taken down, because it described the work you just moved on
  from. Notes you wrote stay until you remove them, and so does a note of
  Claude's you edited, which makes it yours. The automatic note on an idle
  session goes the same way. Sessions that keep a status note ("Working on
  issue 1234") write it again as they go. (issue 1987)

- **A folded project card says when its sessions are running.** Folding a
  project used to leave only "12 worktrees · 11 sessions", even with sessions
  hard at work inside it. Its header now adds what they are doing, in the same
  words a folded session group uses: "3 working" with the working ring, "1
  waiting" for a session that finished its turn, or "calm". "N need you"
  stays first and yellow. A folded worktree box with several sessions in it
  says the same after its own counts, and both change as sessions start and
  finish without unfolding anything.

### Fixed

- **Ctrl+F now highlights words in a message that mentions another session.**
  When you `@`-mention a session, your sent message shows that session as a
  small chip; find counted matches in that message but could not highlight
  them. It now highlights the words around the chip and the name on the chip
  itself, and clicking a highlighted chip still takes you to the session. Such
  a message also no longer folds to one line a little early: the fold now
  counts the name you see on the chip, not the longer text that was sent in
  its place. (issue 2001)

- **A session can send a message to a card whose session ended before you
  reopened switchboard.** Such a card is now in the list of sessions another
  session sees, as **exited**, and a message to it, by its name or its id,
  waits on that card until you resume it, then for your Enter, exactly like a
  message to a session that ended while switchboard was open. It was turned
  away as "no session named". Two cards with one name are never guessed
  between: the sender is asked to use the id. (issue 2002)

- **Claude sessions start when Claude Code is installed in a folder with a
  space in its name.** On Windows, with Claude Code installed through npm
  under a folder such as `C:\Users\First Last\…` or `Program Files (x86)`,
  a session could stop as it started with "'C:\Users\First' is not
  recognized as an internal or external command" as soon as any other part
  of its start-up line had a space: Switchboard's own settings file under
  the same profile folder, or an extra option such as
  `--append-system-prompt Keep answers short.`. The check that looks for
  Claude Code when the app starts uses the same careful start now, so a
  folder name with `&` or `@` in it no longer makes it say Claude Code is
  missing. Codex and AIs you add yourself start the same way. Also confirmed:
  Switchboard never sets fast mode itself, so `--fast-mode on` stays allowed
  in the extra Claude options. (issue 1984)

- **A submodule in a merge conflict is shown as one.** It used to lose its
  submodule look and sit under Merge conflicts as a plain file, offering to
  open a folder as a diff. It is now a submodule row there, tagged
  **submodule · conflict**, and opening it says which commit each side of the
  merge records. (issue 2000)
- **Discarding a group in the Changes tab leaves its submodules alone.** The
  group's ↶ used to include a submodule's entry, and with git's
  `submodule.recurse` setting on, that could move the submodule back to an
  older commit. The confirmation now names the submodules it skips, and the
  count is only the files it will discard. (issue 2000)
- The Changes manual calls the layout buttons **Side by side / Inline**, the
  words on the buttons, where one line said "Split / Inline". (issue 1973)

### Internal

- Three unit tests that failed once on a Windows CI runner whose disk had
  stalled now have time limits sized from what was measured: the workspace
  backup tests and one transcript-search test get 30 s, and the "pasted into
  Git Bash" check gives the shell 180 s to answer. A shell that never answers
  now fails with "did not answer within N s" rather than an empty-output
  assertion, and a killed shell can no longer pass the check that a gone
  folder runs nothing (issue 1998).

- The pass that turns file paths in a reply into links no longer depends on
  its caller asking to hear which paths were named. Every caller today asks,
  so nothing changed on screen; one that did not would have lost every file
  link silently. (issue 2011)

- The cost of the check that routes a diff into a submodule was measured on a
  1000-file change list in a project without submodules: about 0.4 ms per
  diff, against 114 ms or more for the diff itself, so it stays as it is.
  (issue 2000)
- The diff panel, the all-changes panel and the document header now share one
  hook for folding their toolbars into "…", where each carried its own copy.
  No change in what they do. (issue 1973)

- End-to-end tests no longer let Playwright scroll a conversation for them.
  A conversation that follows its newest line puts itself back there after
  any scroll nobody made, so a click or hover on something further up could
  land on whatever had moved under the pointer. A shared test helper now
  reaches such a control with a real mouse wheel, the way a person does, and
  every click and hover the audit found on a conversation taller than its pane
  uses it: 32 sites in 11 test files. No app behaviour changed. (issue 1983)

## 0.8.159 — 2026-12-16

### Added

- **"New since you last looked": coming back to a session shows where you
  stopped reading.** When a session writes more while you are looking at
  something else, the Session view draws a thin line at the point you had
  read to, and a **Where I left off** button next to **Jump to latest** takes
  you back up to it, so a long report that ended in a question can be read
  from the start. The line goes once you scroll past it or send your next
  message, and nothing is drawn when nothing new arrived. Settings ▸
  Appearance ▸ **Mark where I left off** turns it off. (issue 1871)

- **A session the AI names in its reply is a link to that session.** When a
  reply mentions another open session (`@TradingApp`, `"TradingApp" (session)`,
  or the name on its own in code type), the name gets a dot in the session's
  colour and one click brings that session forward, popped-out window
  included. Hovering it shows the session's folder and what it is doing now;
  a session that has stopped says **exited** and still takes you there. Only
  a name that fits exactly one open session is linked; anything else stays
  plain text. (issue 1693)

- **When a Claude session hits your plan's usage limit, its card says so, and
  you can have it continue when the limit resets.** A line under the card's
  title reads *Usage limit reached · resets 3:40 PM* (with the day, when the
  reset is not today), from the reset time Claude Code itself reports. Its one
  button, **Continue when it resets**, opens a small box for a message of your
  own; switchboard sends it to that session about half a minute after the
  reset, and the conversation records that it did. You can cancel it until
  then, and sending the session anything yourself cancels it too. Nothing is
  ever scheduled on its own, there is no setting that turns it on for every
  session, and a session that has ended, or an app quit, drops it. If Claude
  Code has meanwhile reported a later reset, it waits for that one. Claude
  sessions only. (issue 1607)

### Changed

- **Wording that was not true everywhere now is.** The find bar names what it
  searches (session, diff, all changes or document) instead of saying
  "session" on every surface, and its "couldn't run" line no longer
  talks about a session. The manual no longer says none of the cost figures
  are ever a bill: a session with fast mode on draws from usage credits.
  The usage readout that had been off the card header since issue 1145 is
  deleted rather than left unmounted. (issue 1961)

## 0.8.158 — 2026-12-15

### Added

- **Fold a whole reply under its prompt.** In the Session view, hover one of
  your earlier prompts and click **Fold reply**: everything Claude did in answer to it
  becomes one line, such as *Reply · 14 steps, 3 files changed*, with
  anything that failed shown in red on that line. **Fold all earlier replies**
  leaves just your prompts and the latest answer, so a long session can be
  scanned by what you asked. `Ctrl+F` still finds text inside a folded reply,
  the latest reply (where an approval or a question waits for you) never
  folds, and the folds are kept when you quit and reopen. (issue 1609)

- **A session says when Claude Code reopened it without its earlier
  messages.** If Claude Code picks a conversation back up but cannot load the
  start of it, it says so after your first message, and the conversation now
  shows that as one calm line in Claude Code's own words, so you know the AI
  is working without that part and can repeat what it still needs.
  Switchboard only shows what Claude Code said; it does not repair anything.
  Claude Code's other new warning, that part of a conversation could not be
  saved, is sent only to its own editor and desktop apps, so Switchboard
  cannot show that one.

- **The Changes tab shows what changed inside git submodules.** A submodule
  with changes used to be one row with an empty diff. Now it is a row you can
  open: it lists the files changed inside the submodule, each with a real diff,
  and says when the submodule's commit has moved. A submodule that isn't checked
  out says so in one quiet line. It is read-only (stage and commit inside a
  submodule from a session in its folder), a submodule inside a submodule is
  listed but not opened, and the same safety rules that stop a project's git
  settings running programs apply inside the submodule. Projects without
  submodules see no change. (issue 1615)

- **A quiet countdown to when a session's prompt cache runs out.** Between
  replies Claude keeps the conversation in a short-lived cache, for 5 minutes
  or an hour; coming back after it expires means the next reply writes it all
  again, which uses noticeably more of your plan. Turn on **Settings ▸
  Sessions ▸ Prompt cache countdown** and each Claude session's card shows
  **cache warm · 3m**, then a plain grey **cache cold** (or a small clock you
  can hover, if you prefer). It is worked out from the times in the session's
  own record, never from how long it has sat idle, and it shows nothing
  rather than guess. Off unless you turn it on. (issue 1613)

### Changed

- **A message to a session that has ended now waits on its card.** Before,
  a session that sent a message to one that had ended was simply told no.
  Now the message is kept on that card, which says "1 message waiting from
  api-refactor" with a Discard button. When you press Restart (or Resume),
  the message is waiting in the prompt box as usual, and only your Enter
  sends it. Nothing restarts or sends by itself, even for a session set to
  accept messages automatically. The sending session is told the message
  will wait until you resume that session. Waiting messages are kept when
  you quit, and the usual limit of 10 applies. (issue 1634)

- **A session you mention shows as a chip in your message, with its brief
  folded under it.** When you send "take `@TradingApp`'s fix and apply it
  here", your message now reads that way in the conversation, with
  TradingApp drawn as a small chip in its colour. Click the chip, or press
  Enter on it, to go to TradingApp (a popped-out window comes to the front).
  A session that has stopped running says **exited**; one whose card is
  closed shows a plain chip that does nothing. The brief switchboard.ai
  attached sits folded under the message as **Brief on TradingApp** (it was
  "Context from TradingApp", above the message), and opens in one click.
  What was sent is unchanged. As before, this is only for messages sent
  while the app has been running; older ones show in full.

## 0.8.157 — 2026-12-14

### Added

- **The context meter lists the instruction files the session loaded.** Hover
  over the meter under the prompt box and the tooltip says how many
  instruction files Claude Code loaded for this session (your own and the
  project's `CLAUDE.md`, the files they pull in, auto-memory). Click the meter
  for the list. Each row shows where the file comes from (User, Project,
  Local, Memory), its path, and roughly how many tokens it takes. Click a row
  to open that file in the document viewer, even when it is outside the
  project folder. The list is Claude Code's own, so a file missing from it is
  a file the session did not load. If Claude Code gives no list, nothing
  changes.

- **Lists and bold in the prompt box.** Start a line with `1. ` or `- ` and
  Enter adds the next item instead of sending; Enter on an empty item ends the
  list, and Enter outside a list still sends exactly as before. Tab and
  Shift+Tab move a list item in and out, numbers stay in order when you add or
  delete an item, and Ctrl+B / Ctrl+I (Cmd on a Mac) put `**` or `*` around
  the selected words. Each is one Ctrl+Z to undo, and what is sent is still
  plain Markdown text. Turn it off in Settings ▸ Sessions ▸ Lists and bold in
  the prompt box. (Issue 1669)

- **Your own command-line options for Claude sessions.** Settings ▸ AIs has a
  new box, **Extra command-line options for Claude**: one option per line
  (`--add-dir C:/notes`, `--append-system-prompt Keep answers short.`), added
  every time a Claude Code session starts. A value with spaces needs no quotes.
  Options Switchboard sets itself (how it talks to Claude Code, which
  conversation, permissions, its MCP and settings wiring) are refused with the
  reason, and so are the characters Windows would act on. The new-session box
  can give one session its own options instead; the session keeps them when it
  restarts. Hover a session's AI icon to see what it was started with. If
  Claude Code refuses an option, the ended card names it, and a session's own
  bad option is taken out so **Restart** works. Empty by default (issue 1651).

- **Each worktree on a project card says where its pull request stands.** One
  small grey word beside the branch: **no PR**, **PR draft**, **PR open**,
  **PR merged** or **PR closed**, with a dot when the branch has commits you
  haven't pushed. Click it to open the pull request in your browser. It uses
  the GitHub CLI (`gh`) you already signed in with, asked once per project when
  the app starts and when you switch back to it, never in the background. When
  `gh` isn't installed or signed in, there's simply no label: no error, no
  prompt.

- **Events tells you when a session is going in circles.** A session can stay
  busy for an hour while it reruns the same failing command: the tests fail,
  it changes a line, the tests fail the same way again. When a working session
  hits the same failure 8 times in a row within 20 minutes, one quiet entry
  appears in **Events**: "Same failure 8 times in the last 20 minutes", with
  the error line it keeps getting. **Peek** opens the session at the last
  failure; **Stop** is the session's own Stop. That is all it does:
  switchboard never stops or redirects a session by itself, and the entry makes
  no sound and no pop-up. It goes away when the command succeeds or fails
  differently, or when the turn ends. Change the count (5, 8, 12 or 20) or turn
  it off in **Settings ▸ Notifications ▸ A session going in circles**.

### Changed

- **Code Reviewer follows your project's REVIEW.md.** If the repository has a
  `REVIEW.md` at its top level, a dispatched Code Reviewer now reads it and
  reviews the way it says: what to check, what to leave out, how serious a
  kind of problem is. It is the same file Claude Code's own `/code-review`
  follows, read the same way: the copy on your default branch, never one the
  change under review has just edited, and it cannot be used to hide a
  security problem or silence the review. The review's first line says which
  happened: *Followed REVIEW.md.*, *No REVIEW.md in this project.*, or
  *REVIEW.md wasn't followed:* and why. The row in **Events** skips that line
  and shows the line after it. With no `REVIEW.md` the review is as before,
  apart from that first line. Your own roles are not changed.

### Fixed

- **The "everything in one scroll" panel's toolbar stays inside a narrow
  panel.** When the panel was narrow, its toolbar ran off the left edge: the
  **All changes** title and the line totals were drawn under the panel beside
  it, or outside a popped-out window. It now folds the way a diff panel's
  toolbar does: **Hide comment-only changes** moves into a **…** menu first,
  then **Side by side** / **Inline**. The title, the totals, **⊟ / ⊞** and the
  pop-out button stay on the toolbar.

### Internal

- The last unit tests that failed only when several test runs share one
  computer were measured on that computer under load (seven full test runs,
  up to 323 node processes, the processor at 100% for most of the heaviest)
  and given time limits sized from what was measured, with the numbers
  written beside them (issue 1960). Six of them went past their old limit in
  these runs: a worktree set-up step (18.8 s against 10 s), the "project's
  own base" git test (39 s against 30 s), and four source-folder scans
  (up to 9.2 s against 5 s). The others used 46% to 87% of their limits,
  and each had run out once in an earlier loaded run. Two were left as they are, with the reason on the issue: the
  process-count check, whose failures are Windows refusing to list processes
  at all, and the feed and composer screen tests, which only slowed past 5 s
  in 4 of 4,242 runs at the very heaviest load.

- The Dispatch end-to-end test now scrolls a conversation up with the mouse wheel, the way a person does, before it opens a long message in it. It used to let the test tool scroll the button into view, which the conversation treats as layout movement rather than the reader's own scroll, so it jumped straight back to the newest reply and the click missed about half the time. The test also waits for the reviewer's turn to finish first (issue 1959).

## 0.8.156 — 2026-12-14

### Added

- **Find works in the "everything in one scroll" changes panel.** Press
  **Ctrl+F** with the panel (the **⧉** in the Changes tab) in front of you and
  one find bar searches every file in it, folded ones included: added, removed
  and unchanged lines. The count says how many matches and how many files they
  are in (*"3 of 17, in 5 files"*), **Enter** and **Shift+Enter** step through
  them from one file into the next, and a match in a folded file opens that
  file and scrolls its heading into view. **Esc** closes the bar and clears the
  highlights. Ctrl+F pressed inside one of the files opens the same bar, and it
  works in a popped-out panel too.

- **A session with fast mode on says so.** On a Claude subscription, Claude
  Code's fast mode draws from your usage credits, and with several sessions
  open there was no way to tell which had it on. When Claude Code reports
  fast mode is on for a session, the row under its prompt box shows a small
  grey **Fast mode** label; hovering it says fast mode is on for this session
  and that on a subscription it draws from usage credits. Nothing shows when
  fast mode is off. Switchboard only shows what Claude Code reports; `/fast`
  is still how you turn it on or off.

- **The slash list says which MCP server a skill comes from.** Claude Code
  can now offer skills from your MCP servers, listed as `server:skill`. In
  the **`/`** list each of those rows now carries a small tag with that
  server's name, where other rows say **CLI**, **project** or **skill**, and
  typing the server's name narrows the list to its skills. A row Switchboard
  can't place for certain (for example a plugin command with the same shape)
  keeps its usual tag. Before your first message in a session the list is
  the one Switchboard builds itself, which can't include these skills; a
  line under the list now says they appear after your first message.

- **A stopped turn says who stopped it.** When a turn ends because it was
  stopped rather than finished, the conversation shows one quiet line where it
  ended — **Stopped by you**, **Stopped by another session** or **Stopped by
  Claude Code** — and the card's status says the same instead of "waiting for
  you". So a session that went quiet because something else halted it no
  longer looks like one that finished. "Stopped by you" works on every Claude
  Code; the other two need Claude Code 2.1.335 or later, and an older one shows
  nothing new.

### Changed

- **An orchestrator can start as many sessions as it needs; the setting is now
  one switch.** **Settings ▸ Sessions ▸ Sessions started by sessions** used to
  be a number, how many sessions one session could have running at once (4
  unless you changed it), and a start past it was refused. The number is gone:
  the setting is a single tick box, **Let sessions start other sessions**, on
  unless you turn it off. Off still refuses every start with a sentence saying
  so. A number you had set reads as on; if you had chosen **Off**, it stays
  off. The orchestrator is still told, after each start, how many of its
  sessions are running and have not reported.

### Fixed

- **The usage total no longer implies an API-key session is covered by your
  subscription.** A session that Claude Code reports as using an API key is
  billed per token to that API account, but the cost wording said "You are
  billed by your subscription, not per token" for every session. Now that
  session's cost explanation says it is billed per token to an API account, and
  when any such session is open, hovering the usage total in the status bar
  says how many there are and about how much of the total is theirs. Sessions
  on your subscription read exactly as before.

- **A right-click on a web link no longer opens your browser.** Right-clicking
  a web link in an answer, or in a plan you are asked to approve, opened it in
  the browser as if you had clicked it. Now only a click or a middle-click
  opens a link; a right-click, and the back and forward buttons on the side of
  some mice, open nothing. The same goes for links in the update notes.

### Internal

- The stream-permissions test "one of two timing out does not hide the other" now runs on fake timers instead of a real 150 ms margin that a loaded Windows runner could overshoot (issue 1924).
- The end-to-end tests no longer keep the computer awake. Every test that
  started a working session used to ask the operating system not to sleep
  for as long as its copy of the app ran; the shared test setup now gives
  every launch a pretend power source and a pretend sleep blocker instead,
  so the operating system is never asked. A test can still choose battery,
  or the real thing.

- Four more unit test files that failed only when several test runs share one
  computer were measured on that computer under load (CPU at 100%, up to five
  full test runs at once) and fixed. Two of them were never slow, only racing
  the clock: the update "cancel" test now waits for the download to say it is
  listening instead of a fixed 20 ms, and a transcript test now counts the
  watcher's own polling steps instead of timing a 120 ms window. The other two
  do real work, so they got time limits sized from what was measured, with the
  numbers written beside them: the git tests (whose worst took over 70 s
  against 60 s, and whose clean-up at the end ran past 10 s once), and the
  waits for a stopped test program to finish exiting.

## 0.8.155 — 2026-12-14

### Added

- **Links to other apps in an answer open that app, after you allow it.** A
  link like `vscode://file/…`, `obsidian://open?…`, `jetbrains://…` or
  `slack://…` in a reply used to do nothing. Clicking one now asks **"Open
  this link in another app?"**, showing the whole link exactly as it will be
  opened, with **Open** (this once), **Always open *kind* links** and
  **Cancel**. Nothing opens without asking the first time. The kinds you
  chose **Always** for are listed in **Settings ▸ General ▸ Links to other
  apps**, where you can remove one. Links that can run programs or reach your
  files (`file:`, `javascript:`, `ms-msdt:`, `search-ms:` and similar) are
  never offered and can never be allowed. Web links open as before.
- **The computer stays awake while a session is working.** While any session
  is in the middle of a turn, or has something still running in the
  background, switchboard asks the computer not to go to sleep, and lets it
  sleep again once every session is finished or waiting for you. A small cup
  in the status bar shows while it does, and hovering it names the sessions.
  On battery it does not keep the computer awake; instead you get one warning
  per discharge when the charge drops below 15% with sessions still working
  ("On battery at 12%: 3 sessions are still working."), which follows your
  notification switch and quiet hours. One setting, **Settings ▸
  Notifications ▸ Keep the computer awake**, turns all of it off.
- **A session billing an API key says so.** Switchboard is meant to run on
  your Claude subscription, but if Claude Code finds an API key (a stray
  `ANTHROPIC_API_KEY` in your environment, an `apiKeyHelper` in its settings,
  or a Console key saved by `/login`), it bills that key per token instead,
  and nothing on screen said so. Now the session's footer shows a small
  **Billing an API key** badge; hover it to see where the key came from and
  how to get back on the subscription. Nothing shows for a session on your
  subscription. Switchboard only shows what Claude Code reports and changes
  nothing. **Settings ▸ Sessions ▸ API key billing badge** hides it.
- **A conversation text size, apart from the window zoom.** Make the
  conversation and the prompt box bigger or smaller without the Sessions list,
  the tabs and the panels growing too: **Settings ▸ Appearance ▸ Conversation
  text size** has **Smaller**, **Bigger** and **Normal size**, and the same three
  are shortcuts, `Ctrl+Alt+=`, `Ctrl+Alt+-` and `Ctrl+Alt+0` (window zoom's keys
  with `Alt` added), and commands in the palette. It steps from 80% to 200%, is
  remembered across restarts, and applies to popped-out windows straight away.
  Window zoom still works on top of it. The normal size, 100%, is exactly how
  the conversation looked before.
- **A commit's files can be grouped by folder in the History tab.** Open a
  commit and its file list now has the same two small buttons as the Changes
  tab: **☰** for a flat list and **⊟** for the files grouped by folder, so a
  commit that touches many folders shows where the work landed at a glance.
  It is one choice shared with the Changes tab and remembered across restarts.
  Letters, line counts and the rename hover are the same in both forms.
- **Lockfiles and generated files start folded in "Everything in one scroll".**
  After an agent installs a package, the lockfile no longer fills the first
  screen of the panel. `package-lock.json`, `yarn.lock`, `Cargo.lock` and other
  lockfiles, and files your project marks generated in `.gitattributes`, start
  folded with a line saying why, and they don't use up the panel's allowance
  for opening files, so that goes to the real edits. One click opens one. Turn
  it off in Settings ▸ General ▸ **Fold lockfiles and generated files**.
- **A long paste folds into a chip.** Paste a log, a stack trace or a whole
  file into the prompt box and it shows as a short chip such as
  `[Pasted text #1 · 240 lines]`, so the words you typed around it stay in view.
  The chip under the box has **Expand** (the full text back in the box) and
  **✕**. The full text is still sent, word for word, in its place. The sent
  prompt in the conversation shows the same chip, and one click opens the full
  text; that still works after a reload. **Settings ▸ Sessions ▸ Fold long
  pastes** sets how long a paste must be (20 lines by default) or **Never
  fold**.

### Changed

- **Dragging across buttons, tabs and labels no longer highlights them.** The
  app's own controls (tabs, buttons, the session list, the title and status
  bars, menu entries, Settings names) can't be selected any more, so a drag
  across them leaves no blue highlight behind. Everything you'd want to copy
  still copies: the conversation, the prompt box, the terminal, the document
  and diff viewers, the text in dialogs, and error messages. Popped-out cards
  work the same way.

### Fixed

- **A session that has ended stays out of the usage total.** Claude Code
  writes its last cost line as it exits, and that line could put a session
  that had just ended back into the figure at the bottom of the window, so
  the total read a little higher until the window was next reloaded. It now
  stays out, and the total is the same before and after a reload.

### Internal

- Seven unit test files that failed only when several test runs share one
  computer now have time limits sized from measurements taken on that
  computer under load: the process-count check, three checks that read the
  whole source tree (the renderer scan now reads it once for both of its
  checks), and the setup steps and tests of three files that drive real git. The process-count check waits up to two minutes
  for Windows to list processes, though the app itself still gives up at 30
  seconds. Running those files one at a time was measured and rejected: it
  took three times as long and still failed.

## 0.8.154 — 2026-12-13

### Added

- **An empty worktree says where it came from.** A worktree box in a project
  card with no session in it now tells you who made it and when: **Made by
  *session*, 4 min ago** when a session in Switchboard made it (its own `git
  worktree add`, or a worktree it asked Switchboard to build), with the
  session's name a link to it. When nobody in the app is known to have made
  it, the box says how long since it was last used, and **Found** for one made
  outside Switchboard. So a worktree an orchestrator just made for its next
  ticket no longer looks like a forgotten one. A worktree with no branch now
  shows its folder name first, e.g. **orch-docs · detached at 702da43**.
- **A file path with a line number opens at that line, including the way
  Windows compilers write it.** When an answer names a file with a line on the
  end, clicking it now opens the file in the document viewer with the cursor
  on that line (and column): `src/app.ts:42`, `src/app.ts:42:7`, and now also
  the form MSVC, dotnet and msbuild print in build errors,
  `C:\src\Program.cs(12,25)` and `Program.cs(12)`. A pasted build error such
  as `Program.cs(12,25): error CS0103: …` is now one click from the broken
  line; before, the line number was ignored and the `(12,25)` form was not a
  link at all. A path without a line opens exactly as before.
- **A Review map tab (early version).** Every session card has a fifth tab,
  **Review map**, after History. It draws the session's uncommitted change as a
  tree you read left to right: the change, then its folders, then the files,
  then the functions in each TypeScript or JavaScript file that changed (and
  the `describe` / `test` blocks of a test file). Each box says whether it was
  added, modified or removed, with its line counts. Click a file or a function
  and the Changes tab opens on that file, scrolled to the change. The tab is
  greyed while there is nothing uncommitted. The map is worked out on your
  computer from git and the code, without asking Claude. It is a first try, to
  find out whether it helps more than the file list; see the manual's Review
  map page for what it does not do yet.

### Changed

- **A worker an orchestrator starts no longer opens on your screen.** Each one
  gets its row in the Sessions list, under the orchestrator, and nothing else:
  no tab opens for it and the session you are looking at stays in front, with
  five workers as with one. Click a worker's row to open it, with the whole
  conversation so far. A worker you have not opened does not open by itself
  when it is waiting on you, or when it finishes a turn: its row, the Events
  list and the usual notifications say so, and a click opens it to answer. It
  also stays closed across a restart until you click it.

- **An orchestrator's workers take two lines each, and you can read who they
  are.** When an orchestrator starts a worker in a worktree, the worker's box
  in the project card now arrives folded. A folded box is two lines: the
  session's full name on top with its state at the right (*working*,
  *question*, *waiting for you*…), and the branch, its numbers and its tag
  underneath. A worker that needs you is lit in that state's colour while
  folded. Click a box to open it; a box you open stays open, also after a
  restart. Any worktree you fold yourself reads the same way.

### Fixed

- **A worktree build that failed no longer leaves its asker named as the
  maker.** When a session asked Switchboard to build a worktree for a new
  session and the build failed (or a build whose setup failed was discarded),
  the session that asked stayed on record as having made a worktree on that
  branch. A worktree made on the same branch later, some other way, would then
  say **Made by** that session. Now the claim goes the moment the build fails
  or is discarded, in the window as well. The **Made by *session*, 4 min ago**
  line is also now one sentence for translators, with the name still a link.

- **"Sat idle without reporting" is no longer lost when the orchestrator was
  not running.** When a worker sat idle without reporting while the session
  that started it was not running (or was closed while the notice waited for
  it), nobody was told, and the orchestrator never heard about that worker
  for the rest of that run of the app, even once it was running again. Now
  the notice goes into the one catch-up message the orchestrator gets when it
  is running again, and is still said only once: not again on a later
  restart of the orchestrator or of the app.

- **The usage total now counts everything switchboard itself spends.** The AI
  task label (written when a turn finishes, with **✨ AI labels** on) asks
  Claude a short question of its own, and what that costs was left out of the
  total in the status bar. It is counted now, beside the notes written for
  idle sessions. Those side requests also stayed out of the total after a
  window reload until the next one ran; reloading now keeps them.

- **A window reload no longer empties the usage total.** After a reload, the
  total in the status bar left out every session until that session did
  something new, so with your sessions sitting idle it showed nothing at all.
  Now each open session's figure, and any plan-limit percentages an AI
  reported, are back as soon as the window is.

- **Settings no longer shows made-up values for "Notes for idle sessions"
  when it cannot read them.** If the setting could not be read, the controls
  showed the defaults (on, 60 minutes) as if they were your setting, and a
  click could save over it. Now they stay greyed out with a line saying the
  setting couldn't be read. A change that could not be saved puts back what
  you had, rather than the defaults.

### Internal

- The automated test for "a click in the conversation does not stop it
  following" sends a 20-block reply instead of a 200-block one. The long reply
  kept the window it has to land in from being met on the slower Windows test
  computer; the shorter one is still two screens tall, and the test now checks
  that it is.
- The unit test that checks app quit lets Claude Code close by itself no
  longer fails now and then on a slow build machine. A setting meant for other
  tests in the same file ended a slow-starting stand-in early; the test now
  has its own, includes a deliberately slow starter so it cannot pass by luck,
  and reports whether the app stopped the process if it ever fails again.
- The automated test for "only the top dialog is modal" opens About through
  the command list one step at a time: it opens the list from its button,
  waits for it, types into it, and presses Enter only once About is the
  chosen row. It used to send the shortcut, the word and Enter blind, a
  moment after the window first drew; on the Linux test computer the list
  once never opened. That failure was not reproduced, so the cause is not
  proven.
- The log now says when a session's card moves to a new conversation
  (`card conversation changed`, with the card, the conversation before and
  after, and why when known, such as a `/clear`). Before, this showed only
  indirectly, and not at all after a crash, which leaves no quit line. It is
  the last piece needed to explain a session that comes back on an older
  conversation after the app went away without quitting (part of issue 1664).

## 0.8.153 — 2026-12-13

### Added

- **A note for sessions you left idle.** When a session has sat untouched for
  an hour and has no note, Claude writes one line saying where it was left
  off, marked **✦ Claude · auto, after 1 h idle**. It only fills an empty card
  (no note and no waiting note), writes once each time a session goes quiet,
  and covers every session in the Sessions list, running or not. The
  conversation itself is not touched: a short separate request on a small
  model reads its last few prompts and replies, uses no tools, is not saved in
  History, and is counted in the usage total. No notification. Turn it off or
  change the minutes under **Settings ▸ Appearance ▸ Notes for idle
  sessions**.
- **Put the worktrees inside a project in your own order.** Drag a worktree's
  box by its top strip, or use its **⋯** ▸ **Move worktree up** / **Move
  worktree down**, to move it inside its project card: for example the
  worktree you orchestrate from above the one you work tickets in. The order
  is kept per project and across restarts; a new worktree goes at the bottom.
  A worktree that holds only an orchestrator's workers is placed for you and
  does not move. A project you never reorder looks as it always did.
- **An orchestrator's workers sit under it in the project card.** The
  worktree boxes of the sessions an orchestrator started now appear directly
  under the orchestrator's own worktree box, indented and joined to it by a
  thin line, instead of wherever git's list put them (often above it). The
  orchestrator's box stays where you put it; move it and its workers' boxes
  come along. Close the orchestrator and they become ordinary worktree boxes
  again. A project with no workers looks exactly as before.

### Fixed

- **Reopening the app no longer repeats "sat idle without reporting".** When
  a session started by another session finished a turn and sat idle without
  reporting, the session that started it was told once, but only until the app
  closed. Every launch after that told it again, which cost it a turn per
  worker each time. Switchboard now remembers on the worker that this was said,
  and says it again only after the worker has done more work and gone quiet
  again. A worker told before this version may be mentioned one last time on
  the first launch after updating.
- **A worker keeps the effort it was started on.** When an orchestrator
  starts a worker on a particular effort, the worker now goes back to that
  effort after a restart (of the app, the session, or a suspend and resume),
  the way an effort you pick by hand does. It used to fall back to your
  usual one.
- **An effort asked for without a model is no longer wrongly refused.**
  Switchboard checked it against the model list's "default" entry, which is
  not your usual model if you have set one in Claude Code's settings, so a
  level your model takes could be refused. Now it is refused only when no
  model you have takes it; the worker itself says if yours does not.
- **Closing a worker no longer loses news its orchestrator has not had
  yet.** If a worker reported while the session that started it was not
  running, and you closed the worker before that session came back, the
  report was lost: the orchestrator was never told. The same went for a
  worker that stopped without reporting. Closing the worker now hands that
  news to the orchestrator's own session, which is given it once when it is
  next running. Closing the orchestrator drops what was waiting for it.
- **A session's remembered effort is back before its first prompt, whatever
  is on screen.** The effort a card remembers (picked by hand, or the one an
  orchestrator started a worker on) used to be put back by the effort button,
  which exists only while the card's conversation is showing. A session that
  started again while its card showed another view, and was sent a message
  straight away (by an orchestrator, say), ran that turn on your usual
  effort. Switchboard now puts the level back as the session starts, and a
  message that arrives in that moment waits for it (usually well under a
  second; twenty seconds at most, for a session that is not answering). The
  effort button only shows the level now; opening the card no
  longer sets it a second time. Levels you picked before this version are
  kept.

## 0.8.152 — 2026-12-12

### Added

- **Clean up finished worktrees.** A project's **⋯** menu has **Clean up
  finished worktrees…**. It lists every worktree of the project and ticks
  the ones that are finished: no session open, nothing uncommitted, and the
  work already in main (a merged pull request, or no commit main lacks). One
  button removes the ticked ones, with their branches unless you untick that.
  The rest are greyed with the reason they were left alone. Nothing is
  forced, and conversations stay in History.
- **An orchestrator is told when a worker is waiting on you.** If a session
  started by another session has had an approval or a question open for two
  minutes, the session that started it is told once, with the worker's name
  and what it is waiting for. It still can't answer for you.
- **An orchestrator is caught up when it comes back.** If a worker reported,
  or was stopped without reporting, while the session that started it was not
  running, that session is told once when it is next running: the reports
  themselves, and the names of the workers that stopped. Reopening Switchboard
  again does not repeat it.
- **Go to the session that started this.** A session started by another
  session has this in its row's menu, so you can get to its orchestrator from
  the keyboard as well as by clicking *started by*.
- **An orchestrator is told when it starts a worker in a busy folder.** The
  worker is still started; the orchestrator is told which sessions were
  already there and that they share the folder's files.

### Changed

- **A session started by a session starts in its starter's permission mode.**
  It used to start in ask whatever the orchestrator was in, so a run left
  alone stopped at each worker's first change. Now a worker starts in the
  orchestrator's mode, and with its **Allow all (this session)** if that is
  on. The orchestrator can ask for a stricter mode for a worker, never a
  looser one.

## 0.8.151 — 2026-12-12

### Added

- **Close finished workers.** Right-click a session that started other
  sessions (its row or its tab) and choose **Close finished workers**. It
  closes every session that one started which has reported or ended, in one
  go. If that leaves worktrees with no session, each is listed with an
  unticked box to remove it too; one with uncommitted changes is greyed out
  and says why. A worker that is still working, has something waiting for
  you, or that you pinned is left open.
- **An orchestrating session can tidy up after itself.** It can now close a
  session it started, once that session has reported or ended, and remove its
  worktree if that is left empty and clean. Ask for it in your own words
  ("when everything has merged, close your workers and remove their
  worktrees"). It can't close a session it didn't start, one that is still
  running, one waiting on you, or one you pinned, and a worktree is never
  forced. Nothing is closed by itself when a worker reports, so you can read
  what it did first.
- **Project groups.** When one product is several repos, put those projects
  under one heading that folds with a click: three project cards become one
  line that still shows how many sessions need you. Make one from a project's
  **⋯** menu ▸ **Project group** ▸ **New project group…**; add more from the
  same menu or by dragging a project onto the heading. Groups and loose
  projects reorder together by drag or **Move project up / down**. A group
  with nothing in it goes away, and removing a group keeps its projects.
  Nothing in the list changes until you make your first one.
- **Project group style.** **Settings ▸ Appearance ▸ Project group style** has
  three looks for that heading, each with a preview: **Label on a bar** (the
  default), **Thick rule** and **Bracket**.
- **Remote Control is on for every Claude session by itself.** Each Claude
  Code session now turns Remote Control on the moment it starts, new or
  reopened, so your phone, claude.ai/code and other tools that work through
  your Claude account can reach it without you clicking anything. The phone
  badge shows on each one. **This means anyone signed in to your Claude account
  can read and drive every open session.** To go back to turning it on one
  session at a time, untick **Settings ▸ Sessions ▸ Remote Control for every
  session**. Turning one session off from its **⋯** menu still works, and it
  stays off until that session restarts.

### Fixed

- **A started session's report no longer waits for an approval.** A session
  started by another session begins in ask mode, and its one report back was
  itself asking for permission. With nobody there, the request was declined
  after five minutes and the report never arrived. The report now always goes
  through. Everything else the session does still asks as before.

## 0.8.150 — 2026-12-12

### Added

- **An orchestrating session can choose the model and effort for each session
  it starts.** Ask for it in your own words ("run the docs ticket on Haiku and
  the parser ticket on Opus at high effort") and each started session is put
  on that model and effort before it gets its task. A name your Claude Code
  doesn't offer is refused before anything is started, and the orchestrator is
  told which names it can use. Say nothing and a started session runs on your
  usual model and effort, as before. Worth knowing: an orchestrator can pick
  your most capable model at the highest effort without asking you.
- **Choose the mode new sessions start in.** **Settings ▸ Sessions ▸ New
  sessions start in** offers ask (the default), plan and auto-edit, and every
  new session you start (**+ session**, `Ctrl+N`, a dropped folder, a group's
  or a worktree's **⊕**, **Create & start**, the "folder already in use"
  dialog) begins there. It only decides
  where a session begins: the chip under its prompt box still changes it after
  that. Sessions restored when the app starts keep their own mode, dispatched
  sessions keep their role's, and Duplicate, Fork and sessions started by
  another session still begin at ask. full-auto is not offered here, because
  it would take every approval away from every new session; switch one session
  to it from its own chip instead. `Ctrl+Shift+P` → *new sessions start in*
  goes straight to it.

### Changed

- **In a short pane, the prompt box makes room for a waiting question.** With
  sessions stacked so a pane is short, a question or a permission request used
  to share the little room there was with the full prompt box, and showed about
  one answer at a time. Now, while it waits, the prompt box folds down to one
  line (its row of buttons below the box is hidden) and the question gets the
  space. Your half-written prompt is kept: click the box, or Tab into it, and it
  opens back out with everything you typed; it folds again when you go back to
  the question, and opens by itself once the question is answered. In a pane
  of normal height nothing changes.

### Fixed

- **The file-drop hint and a waiting message from another session now show their
  border and tint.** Dragging a file over a session's prompt box drew a plain
  square hint, and the box around a message waiting from another session had
  no tint; both were reading a colour setting that did not exist. They now use
  the app's link blue (which each theme sets for itself), and the drop hint has
  the same rounded corners as the other small controls.
- **A pinned conversation shows its pin in every History list.** A
  conversation pinned in a project's main folder showed as unpinned in its
  worktree's own History list, and pinning it there seemed to work but was
  gone the next time the list opened. It now shows as pinned in every list it
  appears in, and pinning or unpinning it in any of them sticks everywhere.
- **A project card keeps up with worktrees a session adds or removes.** When
  a session removed a worktree (or made one) itself, the project card went on
  showing the old list until you clicked on another window and back. The card
  now looks again each time a session in that project finishes a turn.
- **Enter right after a slash command is no longer lost.** If you pasted a
  command such as `/remote-control` (or typed it very fast) and pressed Enter
  before the list of commands had appeared, the Enter was thrown away and the
  command sat in the box. The press is now kept and the command runs as soon
  as the list is ready. The same goes for a session name after `@`. A
  half-typed command such as `/cl` is still not sent: the list opens and waits
  for you.
- **A session that another session asked for, and that failed to start, no
  longer starts by itself the next time you open Switchboard.**
- **A session still running something in the background is no longer listed
  in Events as waiting for you.** While a job it started was still going, the
  Sessions list said **background** but Events listed the session as
  **waiting for you**, counted it in **N waiting**, and Ctrl+Space jumped to
  it. Events and Ctrl+Space now leave it out until the job is over, then list
  it as usual.
- **"Could not be read" has a Try again button.** When a changed file is
  locked by another program (or you lack permission), its diff is a one-line
  notice. In the everything-in-one-scroll panel and in a file's own diff
  panel there was no way to read it again short of closing and reopening the
  panel. The notice now ends with **Try again**, everywhere it appears.
  Nothing reloads by itself when the lock goes away, and clicking a file that
  already shows a diff still leaves it where you are.
- **A file name with a double quote, a backslash or a tab gets its line
  counts.** On Linux and macOS such a file showed no `+`/`−` numbers in the
  Changes list, ever, because git wrote its name in a quoted form that matched
  nothing else. The row now carries the file's real name, so its diff loads
  both sides too.
- **Removing a worktree while another is being made in the same project can
  no longer make one of them fail.** Git cannot change a repository's list of
  worktrees from two places at the same moment. New worktrees already took
  turns with each other; **Remove worktree…** now takes its turn with them
  too, so it waits a moment if a new worktree is being made and then carries
  on by itself.

### Internal

- The unit tests that build a worktree from a remote branch get 30 seconds to
  set up their test repositories instead of 10, so they no longer fail on a
  busy computer before they start.

## 0.8.149 — 2026-12-11

### Added

- **A session can start other sessions and hand each one a task.** Ask a
  session to run several pieces of work in parallel and it can now start a
  real session for each, in a worktree of its own repo (an existing one, or
  a new one Switchboard builds). Each is an ordinary session: its own row
  and tab, and its approvals and questions come to you. Its row says
  **started by** and the name of the session that started it; that session's
  row counts them ("3 sessions started: 1 working · 1 waiting on you ·
  1 done"). Each one reports back once when it is finished, and the report
  arrives in the starting session's conversation without you pressing
  Enter. Switchboard tells the starting session itself if one ends, or sits
  idle, without reporting. New sessions open behind the one you are looking
  at. **Settings → Sessions → Sessions started by sessions** sets how many
  one session may have running at once (4 to start with), or turns it off.
- **See an orchestrator's workers in the project card.** When a Claude Code
  session hands work to helpers (subagents), each helper now shows as a slim
  row under the worktree it is working in: what it is for, whether it is
  **working**, **done**, **failed** or **stopped**, how long it has been going,
  and the latest thing it did. The session that started them shows a count on
  its own row ("3 workers: 2 working · 1 done"), and so does the project's
  header. Click a worker's row to open that session at the worker's messages.
  The rows are for watching only: you cannot type to a worker, stop it or
  answer it from there. A helper that is not working in a worktree shows under
  the session that started it while it runs.

## 0.8.148 — 2026-12-11

### Added

- **Claude Code's guess at your next prompt, in the empty prompt box.** After
  a reply, a Claude Code session may suggest what you will send next. It shows
  dimmed where the box says **Message …**. Press **Tab** (or **→**) to put it
  in the box, where you can change it before you send. Typing anything else
  replaces it, and **Esc** dismisses it. Enter on the empty box still sends
  nothing, so a suggestion never goes by accident. It goes away when you send,
  when the session starts working, and when it restarts. Each session has its
  own, so one session's guess never shows in another's box. Each suggestion is
  one extra short request to Claude, counted toward your plan like any other.
  Switch it off in **Settings ▸ Sessions ▸ Suggest my next prompt**. A Claude
  Code setting of `promptSuggestionEnabled: false` also keeps it off. Codex
  sessions and other AIs show none.
- **Close all and Close others can remove the worktrees they leave empty.**
  When **Close all sessions** or a tab's **Close other tabs in this group**
  would close the last session in one or more of a project's worktrees, the
  question lists those worktrees, each with its own box: **Also remove the
  worktree … (branch …)**. Every box starts unticked. Tick the ones you want
  gone and the sessions close, then each ticked worktree is removed exactly as
  **Remove worktree…** removes it, with its branch kept. A worktree with
  uncommitted changes, or one that couldn't be checked, is greyed out with the
  reason and is never removed; the sessions still close. If a ticked worktree
  still can't be removed, one message at the end lists it and says why.
  Nothing ticked, the close works as before, and when no worktree is left
  empty you get the same plain question as before.

- **Work on a session from your phone with Remote Control.** A Claude session's
  ⋯ menu has a new **Remote Control** item, and typing `/remote-control` in the
  prompt box does the same. Once it is on, the session shows up in the Claude
  app on your phone and at claude.ai/code under the session's name, and you can
  read it, send it prompts and answer its questions from there while it keeps
  running on your computer. A small phone badge appears on the session's tab,
  its row in the Sessions list, its pill and its header; resting the pointer on
  it says the name it is shown under, and **Copy link** in the ⋯ menu copies
  the address. It is never on unless you turn it on: not by default, not after
  a restart, and never by another session. Ending the session ends the remote
  one too. If Claude Code cannot turn it on, or the connection drops, a note
  under the prompt box says why and the session carries on as before. Claude
  sessions only.

### Fixed

- **Two new worktrees in the same project can be started at the same time.**
  Starting a second worktree while the first was still being made could make
  one of them fail at once with a git message about a file under
  `.git/worktrees`. Git cannot make two worktrees of one repository at the
  same moment, so the second one now waits a moment for the first to be made
  and then carries on by itself. Copying files, linking shared folders and the
  setup command still run side by side.
- **A session still running something in the background is no longer
  announced as finished.** When a turn ended while a job it started was still
  going (the session says **background**), you still got the sound, the
  taskbar flash, and any pop-up, spoken message or "Notify when done" for it,
  and the window could jump to it. Now that waits: when the job ends and
  Claude has finished reporting back, you hear about it once. If the job ends
  and Claude does not pick up again, you hear about it about three seconds
  later. The brief "waiting for you" you may see as a job ends, just before
  Claude starts reporting, is expected and makes no sound.
- **You can answer a question in a short pane.** With two sessions stacked one
  above the other, a question in the lower one could push **Send answer** and
  **Don't answer** off the bottom of the pane with no way to scroll to them, and
  the only way to answer was to undock the session. Now the buttons stay fixed
  along the bottom of the question panel however short the pane is, and the
  answers scroll behind them; pressing **Tab** brings each answer into view. A
  permission bar squeezed that far scrolls the same way, with **Allow** and
  **Deny** fixed along its bottom instead of hidden.
  In a pane too short even for that, the session area scrolls instead of
  cutting the buttons off.
- **A file that could not be read comes back with one click.** In Changes,
  once a locked file is free again, clicking it again (or pressing ⟲) now
  shows its diff. Before, the "could not be read" line stayed until you
  clicked another file and came back. Clicking a file that already shows a
  diff still does nothing, so you keep your place.
- **One locked file no longer blanks every line count in Changes.** While a
  changed file was locked by another program, or not readable by you, every
  row lost its added and removed line counts. Now only that file has none.
- **The document viewer cannot get stuck on a named pipe.** On Linux and
  macOS, a link or picture in a document that pointed at a named pipe could
  leave one of the app's background workers waiting forever. switchboard now
  checks what the thing is before it opens it, the way the Changes tab has
  since 0.8.147, and says "That's a folder (or a pipe or device), not a file."
- **Shortened text no longer ends in a broken-character box.** When Switchboard
  cuts a long piece of text to fit, an emoji sitting right at the cut used to be
  split in half. The leftover half showed as a box or a question mark. It
  happened in phone notifications, desktop pop-ups and what they read aloud,
  session names, the recall button in prompt history, attachment names, and
  many other shortened labels. Now an emoji at the cut is either kept whole or
  left out. One case is not covered: an emoji built from several joined
  together (a family, a flag, a skin tone) can still lose its later parts at
  the cut. It shows as the separate pieces, never as a box.
- **History's "Showing the N most recent" is true again, and pins stay
  where you put them.** Older pinned conversations are no longer counted in
  that number, so it no longer reads a little high, and "Some projects were
  skipped." now appears only when some were (a single folder with more
  than 300 conversations used to say it too). A pinned conversation in a
  folder you have since removed is now always marked **folder removed**,
  however many projects the list spans. And a pinned conversation that
  Claude moved into a worktree by itself still shows in the folder you
  pinned it in, with **now in** and the worktree's folder after it, instead
  of only in the worktree's list and in All projects.
- **A project card's "N need you" is gold again.** It was drawn in grey, on the
  card's header and on a folded worktree, because it asked for a colour that
  did not exist. It now uses the same gold as the "need you" total at the
  bottom of the Sessions list.
- **The top of the Sessions list reads "SESSIONS · N" in full.** The ⋯ menu
  moved up beside it, and the **+ group**, **+ project** and **+ session**
  buttons have a line of their own underneath. Before, the four of them left
  the name room for "SESSI…". At the narrowest list width, **+ session** now
  drops onto a line of its own instead of running past the list's edge.

### Internal

- The stand-in for Claude Code that the automated tests use now runs status
  hooks in both forms the app writes them. On a computer with a recent
  `claude` installed it used to lose every one, so one test failed every time
  there and passed on the build servers.
- The test that hands a session's context over from the command palette now
  waits until the app's own session list shows both sessions running before it
  opens the palette.
- A test now fails when the app's styles name a colour or size that no theme
  defines, instead of the thing quietly drawing in a fallback. Two search
  boxes (History, Source Control) that named one now name their real
  background directly; they look the same.

## 0.8.147 — 2026-12-10

### Added

- **Drag to a place in the Sessions list that is off screen.** While you drag
  a group, a session or a project card, hold it near the bottom edge of the
  list and the list scrolls down; near the top edge, up. Holding still keeps it
  going, and the closer to the edge, the faster it goes. It stops as soon as
  you move back toward the middle, the list reaches its end, or you let go or
  press Esc, and the line that shows where your drop lands keeps up as the list
  moves. With the sessions across the top, the row does the same sideways at
  its left and right ends. If your computer is set to reduce motion, it scrolls
  at one steady speed.
- **Fold the Sessions list all at once.** A new **⋯** at the top of the list
  has **Collapse all projects**, **Collapse all groups**, **Collapse
  everything** and **Expand everything**, and a **PROJECTS** heading above your
  project cards folds or opens every card with one click (it shows how many
  are folded when only some are). Inside a project, each worktree now folds on
  its own, and the card's **⋯** has **Collapse all worktrees** and **Expand
  all worktrees**. A folded worktree or project still shows how many sessions
  it holds, how many need you, and the approval ring, and every fold is kept
  when you restart.

### Changed

- **Each worktree in a project card is now a box of its own.** Worktrees used
  to run together in one list, split only by a dashed line. Now each sits in
  its own light frame with a header strip, like a group one level down, with
  the main folder's edge in the project's colour. The boxes follow your group
  style in Settings ▸ Appearance.

- **A session with something still running in the background now says
  "background", not "waiting".** When Claude finishes talking but something it
  started is still going (a long build, a command it runs in the background, a
  pipeline it is polling, a helper working on its own), its tab, its row in the
  Sessions list, its card's pill and its strip pill say **background** in a calm
  blue. Rest the pointer on the word in the Sessions list, on the card's pill
  or on the strip pill to see what it is waiting on. A blue note
  on the session says what is running and how long it has been going, and goes
  away by itself when the job ends and the session picks up again. It is not
  counted as waiting for you. A scheduled "check again later" wake-up is not
  shown this way: Claude Code says nothing while one is pending.

- **"waiting for you" everywhere.** A session that has finished its turn now
  says **waiting for you** on its tab and its card's pill too, the same words
  the Sessions list already used. The tab used to say just "waiting".
- **A double quote is accepted in an MCP server's key or header value.** The
  Add server form used to refuse one everywhere. With Claude Code 2.1.327 or
  later, environment variable and header values are passed privately and a
  double quote arrives exactly as typed. With an older Claude Code they still
  go on its command line, where a quote cannot be passed safely, so the form
  refuses it and says why. Names, commands and arguments still refuse one.

### Fixed

- **A waiting note no longer shows a question you already answered.** When
  Claude asked you something in the middle of its work (in the question panel,
  or as an approval) and left a waiting note about it, the note stayed up after
  you answered, even once the session had finished. Now the note goes the
  moment you answer a question or press Allow or Deny, and a session that
  finishes past a note you have already answered no longer shows it. A note
  Claude leaves as the very last thing before it stops still stays until your
  next prompt. Claude is also asked not to leave a note for a question it asks
  mid-work, since the session already shows that it is waiting.
- **A group or project move that didn't take is no longer announced later.**
  If a **Move up** or **Move down** from a group's or project's menu was
  refused, the next unrelated change to the order was read out as that move,
  and the keyboard jumped to it. Now nothing is said and the keyboard stays
  where it is.
- **Dragging a group and letting go outside the list no longer leaves its drop
  line behind.**
- **A locked file in Changes no longer shows as deleted.** When another
  program had a changed file locked so nothing else could read it, or you did
  not have permission to read it, clicking it in Changes drew every line
  struck out, as if the file had been deleted. It now says *"This file could
  not be read, so it is not shown here"*, in the same one line a huge or
  binary file gets. Close the other program, click another file and then this
  one again to see its diff. A file that really was deleted still shows as
  deleted. On Linux and macOS, a named pipe or a device where a file used to
  be now says *"Not a regular file"* instead of quietly tying up the app's
  file reading.
- **A starting branch on a second remote, and single-branch clones.** A
  project whose worktrees start from a branch on another remote, such as
  `upstream/develop`, now opens its pull requests into `develop` instead of
  asking GitHub for a branch called `upstream/develop`, and **Update from**
  fetches that branch from `upstream` rather than only from `origin`. In a
  clone made with `--single-branch`, the fetch before a new worktree and the
  one before **Update from** now really bring the starting branch up to date;
  before, they finished without moving it, so the worktree started from an old
  copy and nothing said so.
- **The keyboard stays in Settings.** When a button you had just pressed
  greyed itself out or went away (Reset under Note colours, Save or Forget
  under Phone push, Send test while it sends, a reset that is no longer
  needed), the keyboard fell out of the window and Esc no longer closed it.
  Now it moves to the next control in the same setting, or to the window
  itself, and comes back to a button that was only greyed while it worked.
  Esc always closes Settings.
- **Manage AIs… in a popped-out window brings the main window forward.**
  Settings opens in the main window, and from a popped-out session it used to
  open behind the window you were looking at, so the click seemed to do
  nothing. The same goes for the **AI settings** button on a card whose AI is
  gone.
- **A double-click inside any box drawn in a card's header never maximizes
  the card.** Only the History window was protected before; any other window
  or popover that opens in a card header now is too.

### Internal

- One byte-size formatter instead of two. The composer's attachment chip
  now writes small sizes the way the rest of the app does ("2.0 KB" rather
  than "2 KB"), and sizes of 10 MB and up drop the decimal ("12 MB"). The
  attachment limits in the "too big to send" message read exactly as before.

## 0.8.146 — 2026-12-10

### Added

- **Hide comment-only changes in a diff.** A new switch beside Ignore
  whitespace, Collapse unchanged and Word wrap in a diff panel, and in the
  everything-in-one-scroll panel. Turn it on and every change whose lines are
  all comments (or comments and blank lines) folds into a one-line marker,
  *"Comment-only change hidden (3 lines) — click to show"*, so the lines that
  change what the code does come first. Nothing is dropped: the counter says
  how many are hidden (*1 change · 2 hidden*) and a click opens any one. A
  change with even one line of code in it always shows. While it's on, a file
  whose whole change is comments gets a **comments only** tag in the Changes
  tab, so you can read it last. Off to begin with, and remembered.
- **A Save button in the note editor.** Writing a session note used to be
  finished only with Enter. The row under the box now ends with **Save**,
  filled in the note's own ink so it stands out from the quick picks, and a
  small **Cancel** beside it. They do exactly what Enter and Esc do, which
  still work as before: Save on an empty box clears the note. They read on
  every note colour you can pick, and work in a popped-out window.
- **New worktrees start from the latest copy of their branch.** When a new
  worktree starts from a branch on the remote (such as `origin/main` or
  `origin/develop`), Switchboard now downloads that one branch first, so the
  worktree begins at its newest commit instead of at whatever was last
  fetched. If it can't (you're offline, or the remote doesn't answer within 30
  seconds), the worktree is still made from the copy on your computer, and the
  project card says **Couldn't fetch**.
- **Put your projects in the order you want.** Project cards in the Sessions
  list can now be moved the way groups can: drag a card by its name above or
  below another project, or use its **⋯** menu's **Move project up** and **Move
  project down**. The order is kept when you restart, and a new project still
  goes at the bottom. Projects stay above your groups.
- **A huge or binary file in Changes shows one line instead of the whole
  thing.** Clicking a file bigger than 5 MB (a log, a database dump, a model
  file, a video) used to load all of it before anything appeared, which could
  stall every session in the app. Now the size is checked first and the diff
  says *"412 MB, too large to show here"*. A binary file says *"Binary file
  (148 KB), not shown here"* instead of a screen of unreadable characters.
  **Open externally** beside it opens the file in its usual app; a program is
  shown in its folder instead of being run. The same applies in the
  everything-in-one-scroll panel and to a commit's diff in History.
- **Pin the past conversations you keep coming back to.** In a session's 🕘
  History list, point at a conversation and click its 📌, right-click it and
  choose **Pin**, or highlight it and press **Ctrl+P**. Pinned conversations
  sit in a small **Pinned** section at the top, however old they are, and stay
  there after a restart. The search box filters them too, and opening one works
  exactly like opening any other. With nothing pinned, the list looks as it
  always did. Pins are Switchboard's own note: Claude Code's saved
  conversations are never changed, and a pin whose conversation is deleted
  quietly goes away.
- **Closing the last session in a worktree can remove the worktree too.** When
  the ✕ closes the only session left in one of a project's worktrees, the
  "Close?" question now has a box: **Also remove the worktree … (branch …)**.
  Tick it and the session closes, then the worktree goes exactly as **Remove
  worktree…** would remove it, so there is no second trip to the project card.
  It starts unticked and then remembers your last choice. Below it you see
  commits that aren't on main and whether the branch is kept; if there are
  uncommitted changes the box can't be ticked and says why, and the session
  still closes. Every other close asks the same plain question as before.
- **Quick phrases: send "continue" in one click.** A **Phrases** button under
  the prompt box, just left of the context meter, opens a short list of saved
  phrases. Click one and it is sent straight away, exactly as if you had typed
  it and pressed Enter, and anything half-typed in the box stays there. It
  starts with six (continue, yes, go ahead, keep going until it's done, and
  three more); change them in **Settings ▸ Sessions ▸ Quick phrases**, or
  pick **Edit phrases…** at the bottom of the list. It works from the keyboard
  and in a popped-out window, and the list is kept when you restart.

### Changed

- **A `develop` project stays on `develop`.** In **Project settings**, **New
  worktrees start from** set to `develop` now means the remote's
  `origin/develop` (fetched first) rather than a possibly old local copy, and
  the new-worktree dialog fills it in. **Update from**, the ahead/behind
  numbers beside each worktree and the branch a pull request goes into all
  follow the same branch, so such a project no longer updates from, or opens
  pull requests into, `main`. If that branch is deleted later, the dialog says
  so and uses the default instead.
- **Notes from making a worktree stay until you dismiss them.** A worktree
  made with a step skipped (a file not copied, a folder not shared, its branch
  not fetched) keeps its row on the project card, marked **Made, with notes**,
  after its session starts. Before, the notes disappeared the moment the
  session started.
- **API keys you add to an MCP server stay off the command line.** When you
  add a server in the MCP panel with an environment variable (such as
  `API_KEY`) or a header (such as `Authorization`), Switchboard now hands the
  values to Claude Code privately instead of putting them on its command line,
  where other programs on your computer could read them while it ran. The
  form and the result are the same as before. Needs Claude Code 2.1.327 or
  later; with an older one, adding a server works the old way.
- **Settings reopens where you left it.** Settings already came back on the
  tab you were last on; now it also comes back scrolled to the same place, so
  changing one setting, closing Settings to look, and reopening no longer means
  scrolling back down to it each time. Switching tabs still starts each tab at
  its top, and a command-palette entry such as *Quiet hours* still opens its
  tab at the top. The place is remembered until you quit.

### Fixed

- **Picking a conversation from History no longer clears your other
  sessions off the screen.** Double-clicking a row in a card's History window
  opened the conversation and then also maximized that card, which folds every
  other session away (they stayed in the Sessions list). A double-click in the
  History window now only opens the conversation. Double-clicking the card
  header still maximizes, as before.

## 0.8.145 — 2026-11-30

### Added

- **Stage single lines of a file:** in the parts list (**⊞** on a changed
  file), **▸** opens a part to its lines. Tick the lines you want, from one part
  or several, and press **Stage N lines**. Only those lines are staged, and the
  file on disk is not touched. A removed line and an added line that git shows
  as a pair are staged in place, so ticking *−one* and *+ONE* stages *ONE*
  where *one* was. Works from the keyboard. One case is refused with a message:
  adding a line after a last line that has no line break at its end, which git
  would join into one line.
- **A web address the AI writes in code type is now a link.** When a session
  tells you something like "the preview is at `http://localhost:5173`", click
  the address and it opens in your normal web browser, the same way any link
  in an answer does. It keeps its code look, the arrow keys in the
  conversation reach it, and Enter opens it. Only a code span that is nothing
  but one `http` or `https` address counts: a command such as
  `curl http://localhost:3000`, anything in a code block, and an address with
  a full stop or comma inside the code type all stay plain code. The document
  viewer does the same.
- **Carry a conversation on in a plain terminal.** Right-click a session (or
  press Shift+F10) for two new items: **Copy conversation ID**, and **Copy
  resume command**, a one-line command that goes to the session's folder and
  reopens the same conversation there (`claude --resume …` for Claude Code,
  `codex resume …` for Codex). On Windows the line is for PowerShell, and is
  not offered for a folder whose name contains `&`, `^` or `%` (Command Prompt
  would run part of the name if the line were pasted there; copy the ID
  instead). On a Mac or Linux it is for bash, zsh or fish. Close the session in
  switchboard before you paste it. Both are greyed out, with a tooltip saying why, until the session
  has a conversation (for Claude Code, after its first message).

### Changed

- **The MCP servers box can be resized:** drag its bottom-right corner, or its
  right or bottom edge. It stays between about 420 × 320 and the size of the
  window, remembers the size for next time, and double-clicking the corner puts
  it back to its usual size.

### Fixed

- **MCP servers box on a small or zoomed screen:** text no longer bunches up or
  gets cut off. When a row is short of room its buttons move to a line under the
  server's name; long names and commands are shortened with the whole text on
  hover; error messages wrap; and only the list scrolls, so the title and the
  buttons along the bottom stay in view.
- **A session reopens on the conversation you were last in.** After a `/clear`
  and new work, a restart could bring a session back on the conversation from
  before the clear, with the new work missing from view. One way this
  happened, reproduced: Claude had moved the newer conversation's file somewhere
  the app did not look, for example into a worktree it went into by itself. The
  app now finds the conversation wherever Claude filed it, as Claude itself
  does.

### Internal

- **The macOS build check is gone from CI for now.** It ran after every merge to
  main and had failed every time for a month (the lint step ran out of memory),
  so it told us nothing. It returns with the Mac build work.
- **Tests that checked for things the app no longer has are gone, along with
  the code only they used.** Four end-to-end tests are removed: one sent a
  hook the app no longer asks Claude Code to send, and three checked for a
  terminal-handoff bar and an autonomy chip that were deleted months ago. The
  unit side loses two unused helper functions (one that counted working
  sessions, one that asked whether a session could move), the code that
  handled that unsent hook, and a guard against a dependency the app no
  longer has. Nothing you can see changes.
- **The end-to-end tests run in two halves at once on each system**, so a pull
  request's checks finish sooner (the Windows run took about 35 minutes as one
  job). A failure in either half still blocks the merge, and the checks the
  merge rule looks for keep their names.
- **Tests wait for the thing they are waiting for, not for a fixed time.**
  Where a test slept "long enough" for a save to reach disk, a window to
  settle or a transcript line to be read, it now checks for that exact state
  and moves on the moment it is there. Pauses that prove something does NOT
  happen (no sound, no toast, nothing sent) stay as they were, each marked as
  deliberate. One 10-second wait that only macOS needs now runs only on a Mac.
  Nothing you can see changes.
- **On Linux and macOS, a link inside a session folder can no longer be used
  to find out whether a folder exists elsewhere on the machine.** A link whose
  text stepped out of the folder, into another folder, and back again used to
  open the file only when that other folder existed; it is now refused either
  way, the same "outside the folders this app was given" answer as any other
  link out. Ordinary links inside a project, and session folders reached
  through a linked folder above them, read as before. Windows was never
  affected. A missing file inside a session folder is also answered faster.
- **Research: which voices that run on your own computer could read
  announcements aloud more naturally.** Several free, offline speech engines
  were timed on the development desktop: how long before the first word, how
  much processor and memory they use, how big they are to ship, and whether
  their licences allow shipping them. The written-up results and the test
  scripts are in the repository for the next step. Nothing in the app changes,
  and announcements still use the voices built into your system.
- The log now records, at every quit, which conversation each card was on and
  whether the last save reached the disk. It also records which conversation
  each card reopened, and any newer ones it could not find. This applies to a
  window close, a quit, and a Windows shutdown or restart. If a card ever comes
  back on the wrong conversation, the log can show why.
- **Moving a group by dragging it is now tested with a real mouse.** The tests
  used to fire the drag's events straight at the page, which skips the part a
  person actually does: pressing on the group, carrying it, letting go. A new
  test does exactly that, in the list on the left (in all nine group styles)
  and across the top, with a project in the list, and checks the order again
  after a restart. The manual now also says why a group may not move: you need
  two or more groups of your own, because a project, automatic groups and
  Ungrouped stay where they are.

## 0.8.144 — 2026-11-22

### Added

- **Projects in the Sessions list:** **+ project** (or **Open project…** in the
  command palette) opens a git repo as a project. Its card sits at the top of
  the list with one section per worktree, named by branch: the main folder is
  marked PRIMARY and worktrees made outside Switchboard are marked FOUND. Your
  sessions in that repo sit under the worktree they run in, and **⊕** on a
  worktree starts a new session there. Nothing is created or deleted on disk;
  **Remove project from the list** puts every session back where it was and
  stops none of them.
- **New worktrees from a project:** the **＋** on a project's card (or
  **Ctrl+Shift+N**) asks what the work is for and which branch, then builds a
  new worktree in the background, in one folder outside the repo
  (`switchboard-worktrees` in your home folder by default, changeable in
  Settings and per project), and starts a session in it when it is ready. The
  card shows each step, and a failure says why without touching other sessions.
- **Project settings:** files to copy into each new worktree (such as `.env`),
  git-ignored folders to share by link instead of copying (such as
  `node_modules`, off unless you add it), and a setup command to run first (such
  as `npm ci`). Shared folders are unlinked before a worktree is ever removed.
- **"Already in use" question:** starting a plain session in a folder another
  running session is using asks whether to make a new worktree or share the
  folder (Settings ▸ General: Ask, Always share, or Always offer a new
  worktree). Switchboard never makes a worktree without you confirming it.
- **Open folder in editor** on any worktree in a project, from its **⋯** menu.
- **Finishing a worktree,** from its **⋯** menu. **Update from main** merges
  main in (it fetches first, and shows how many commits behind you are); if
  both sides changed the same lines it stops, leaves the folder mid-merge, lists
  the files, and offers to ask the worktree's session to resolve them, abort the
  update, or leave it to you. **Push & open pull request…** pushes the branch
  and opens a pull request with the GitHub CLI, title and description filled in
  from what the worktree is for and its sessions, draft optional. **Merge into
  main locally** appears only for a repo with no remote. **Remove worktree…**
  lists uncommitted files before you can remove them, keeps a branch that is not
  merged unless you untick it, closes the worktree's sessions first (their
  conversations stay in History) and unlinks shared folders before deleting
  anything.
- **Where each worktree stands** on the project card: commits ahead of and
  behind main, and lines added and removed. A worktree deleted outside the app
  drops off the card.
- **A session follows the AI into a worktree.** When Claude moves a
  conversation into a git worktree by itself (or back out), the Session view
  says so in one quiet line, the card's header says **in** *worktree* before the
  branch, Changes, History and diffs show that worktree, the session moves to
  that worktree on its project card, and after a restart it reopens there.
  Switchboard only follows; it never moves the AI itself.
- **Pick up a removed worktree's conversation.** History marks a conversation
  whose folder is gone **folder removed**. Picking it asks where it should
  carry on: **Reopen in** the project's main folder (when the folder was one of
  its worktrees) or **Choose a folder…**. The new card resumes the conversation
  there and keeps resuming it after a restart; it still can't be open in two
  cards at once. This includes a conversation Claude had moved into a worktree
  by itself before that worktree was removed.
- **Port and database clash warnings.** When two running sessions would fight
  over the same local port or the same local database, the Session view of the
  one that ran into it gets one marked line saying which other session it
  clashes with and how to fix it (for example, give this worktree its own
  `PORT` in `.env`). It notices a port already in use, two servers started on
  one port, and two worktrees whose `.env` files name the same port or the same
  local database (which is what copying `.env` into a new worktree does).
  Switchboard only warns: it never stops a process or changes a file.

## 0.8.143 — 2026-11-18

### Added

- **Turn group colours off:** **Settings ▸ Appearance ▸ Group colours**. Off,
  the groups in the Sessions list are drawn in plain grey in every group style,
  and still look like groups. The colour you picked for each one is kept for
  when you turn it back on.
- **Pick the notes' colours:** **Settings ▸ Appearance ▸ Note colours** has one
  colour for the waiting note and one for the session note, each with **Reset
  to default**. The words on a note stay readable whatever you pick, and a
  waiting note keeps its yellow edge.
- **Click a file the AI mentions to open it.** A file or folder named in an
  answer, in code type, in a sentence or as a link, is now clickable. Markdown
  opens in the document viewer, a folder opens in File Explorer, and any other
  file opens in the program your computer uses for it. Programs and scripts
  are never run: clicking one opens the folder it is in, with the file
  selected.
- **The taskbar icon shows how many sessions need you**, as a small yellow
  number, so you can see it with switchboard minimised. It goes away when
  nothing needs you. Turn it off in **Settings ▸ Attention ▸ Count on the app
  icon**. On a Mac it is the Dock badge.
- **Open a session's folder in your editor:** **Open folder in editor** is in a
  session's right-click menu, its **⋯** menu and the command list. It uses VS
  Code, Cursor, Zed or VSCodium, whichever is installed, or the editor you pick
  in **Settings ▸ General ▸ Editor**.

### Changed

- **Automatic folder groups now have the ⊕ and accept a dropped session.**
  The ⊕ starts a new session in that folder without asking you to pick one.
  Dropping a session from another folder onto an automatic group turns it into
  a group of your own, named after the folder, with its sessions kept in order.
  The strip across the top does the same.
- **Claude waits less on switchboard after each tool it uses.** The small
  helper switchboard runs to follow a session's progress now starts directly
  instead of through a shell, and the ones Claude has no reason to wait for run
  in the background.

### Fixed

- **Cost estimates for the newest Claude models are right.** Claude Fable 5.2
  was estimated at the older Fable price, about a quarter too high. Opus 5.5,
  Sonnet 5.5, Haiku 5.5, Fable 5 and Sonnet 4.x are now each priced at their
  own rates as well.

## 0.8.142 — 2026-11-17

### Changed

- **The line above each of your prompts now says PROMPT**, not NEW PROMPT,
  which sounded as if the session had been cleared.
- **The Events drawer speaks the same language as the Sessions list.** Its
  entries now say **approval**, **question**, **waiting**, **calm** and
  **crashed** instead of "needs permission", "needs input", "Done." and
  "Ready", and so does the phone-push setting's description.
- **Every tab shows its session's colour again**, as a faint fill inside the
  ring around the AI's icon, so a tab you are not looking at still says which
  session it is.
- **A screen reader now names a session's AI** on its row in the Sessions list
  and its pill on the strip.

### Fixed

- **Allow and Deny work on a pop-up that has moved into the Windows
  notification centre.** Before, pressing them there did nothing. If
  switchboard has been closed since, pressing one opens switchboard.
- **A window that fails to load comes back by itself.** Rarely, a window
  could open blank and stay that way. It now loads its page again, and the
  log says why it failed.
- **A folder group's name and AUTO badge are easier to read** on their
  header in the Sessions list, mostly on the dark theme.

## 0.8.141 — 2026-11-08

### Changed

- **Your own prompts stand out in the conversation.** They have a colour of
  their own (indigo), with a matching **NEW PROMPT** line above them, so you
  can scroll back and find what you asked at a glance. A prompt longer than one
  line folds to its first line: click it to read it all, and click again to
  fold it.
- **The line that marks a switch to another AI shows both AIs' icons**, each
  beside its name, like everywhere else in the app.
- **The user manual is up to date** with everything up to this version
  (**Help ▸ User Manual**), with new pictures of a busy workspace and of the
  sessions listed across the top.

## 0.8.140 — 2026-11-07

### Changed

- **Groups in the Sessions list stand out from each other, and from sessions
  in no group.** Each group now looks like a folder by default: its name sits
  on a tab, and the whole group is outlined in its own colour. **Ungrouped**
  has a dashed grey outline and no fill, so it no longer looks like one more
  group.
- **Pick how groups look:** **Settings ▸ Appearance ▸ Group style** has nine
  looks, and the list changes the moment you pick one. **Classic** is the look
  from before. The others are **Coloured frame**, **Colour spine** (a coloured
  bar down the side), **Solid header** (the header filled with the group's
  colour), **Folder tab** (the default), **Tree with guide line** (no boxes),
  **Wells and raised sessions** (groups as sunken trays, sessions as raised
  cards), **Two outline colours** (a thick coloured outline round the group, a
  thin grey one round each session) and **Heading bar** (a coloured underline
  over an indented panel). Only the Sessions list changes; the strip across the
  top and the session windows keep their look.

## 0.8.139 — 2026-11-07

### Added

- **Choose where a session's sticky note sits.** **Settings ▸ Appearance ▸
  Session notes** has four places: above the prompt box (as before), one line
  under the session's title bar, a small sticky in the corner of the
  conversation, or a chip in the title bar that opens the note when you click
  it. Every session moves its note the moment you pick.
- **The sessions list marks sessions that have a note.** A small mint square
  sits on the row. Hover over it to read the note.
- **Claude can write a session's note.** In the note editor, **✦ Let Claude
  write it** asks the session's Claude to set the note to what it is waiting on.
  It sends one short prompt, which you see in the conversation, and if Claude
  is busy you are asked first. You can also just ask Claude to leave a note. A
  note Claude wrote has a blue edge and says **✦ Claude**. Claude can only
  write its own session's note.
- **Waiting notes: Claude says what it needs from you.** Turn on **Settings ▸
  Appearance ▸ Waiting notes**. When Claude stops because it needs something
  from you, it leaves a short yellow note saying what, beside your own sticky
  note, and a yellow square in the sessions list. The note goes away by itself
  when you send the next prompt, and **×** dismisses it. Off until you turn it
  on.
- **switchboard's note tools no longer ask for permission.** Claude can set a
  session's note without an approval prompt. These tools can only change that
  session's own on-screen note.

## 0.8.138 — 2026-11-06

### Added

- **A sticky note on a session.** Click **📝** in a session's title bar to
  leave yourself a one-line note about where you left off ("Waiting on Tanner",
  "Need a PR review"). It sits on mint-green paper just above the prompt box,
  with quick picks for the common ones. Click the words to change it, and **×**
  to delete it. The note stays with the session through a restart or a resume,
  and it is never sent to Claude.

### Fixed

- **The way back from an older conversation is easy to find.** When you open
  an older conversation from a session card's history, the conversation you
  were just in now sits at the top of that card's list, marked "you were just
  here", so one click takes you back. Before, it was in the list but looked
  just like its neighbours (two conversations that start with the same command
  read almost the same), and it was easy to pick the wrong one and lose your
  place. The card's current conversation now says "open in this card" rather
  than the "already open" shown for one another card has.

## 0.8.137 — 2026-11-02

### Fixed

- **A fast Tab or Enter in the `/` and `@` lists takes the top match.** After
  moving down the list with the arrow keys, typing another letter puts the
  highlight back on the first row — but for a split second it still sat on the
  row you had arrowed to, and a Tab or Enter pressed in that moment could
  insert that old row (or the last one) instead of the best match for what you
  had just typed. The highlight now moves back to the top in the same instant
  the list changes, however fast you type.

## 0.8.136 — 2026-10-31

### Changed

- **Update checks work without a GitHub sign-in.** The project's releases are
  public now, so switchboard.ai checks for new versions, and downloads them, on
  any computer — no token and no GitHub command-line tool needed. Before, a
  machine without either quietly never heard about a new release. If you are
  signed in, that sign-in is still used (GitHub allows it far more checks an
  hour), and if GitHub turns it down the check tries once more without it. A
  check that cannot find the release list says so, and never says "you're up
  to date".
- **The manual's Getting started page says where to download switchboard.**
  It used to say there was no public download yet; it now gives the Windows
  installer on the Releases page, and the run-from-source steps for a Mac or
  Linux, where no build is published yet.

### Fixed

- **Typing a search in History and pressing Enter straight away opens the top
  match.** In a session's **History** window, if the mouse had last rested on a
  lower row, typing a few letters and pressing Enter quickly could do nothing
  at all, or open a lower row instead of the first match.
  The highlight now jumps to the first matching row the moment you type, so
  Enter always opens the row that is highlighted at the top.

### Internal

- **A resumed session's history now reaches the Feed through its AI's own
  reader.** When a Direct session resumes, switchboard replays the earlier
  conversation into the Session view. That replay used to read Claude Code's
  transcript format itself. Now the Claude Code adapter reads each line and
  hands the Feed something AI-neutral, the same way the live stream already
  worked. This is groundwork for AIs whose history is not stored the way
  Claude Code stores it. Nothing changes on screen: a resumed Claude Code
  session shows exactly the same history as before.
- **A prompt is shown once, however many times Claude Code hands it back.**
  In a Direct session, every prompt you type reaches the Session view as
  Claude Code's copy of it. Claude Code can send that copy more than once,
  for example when it recognises a message it has already received. Each
  prompt now carries the id it was sent with, and the Session view draws one
  prompt per id. This also covers a resumed session's history. Typing the same
  words twice is two sends with two ids, so both still show. Nothing should
  change on screen, because switchboard never sends the same message twice.
  This is a guard against Claude Code sending its copy twice.

## 0.8.135 — 2026-10-28

### Fixed

- **A project's shared MCP server no longer says "waiting for your approval"
  while it is working.** In **MCP servers**, a server from the project's
  `.mcp.json` that you had already approved kept that label, even while its
  tools were listed beside it, and pressing **Reconnect** never changed it.
  Reconnect was working all along; the label was reading your approval from
  the one place current versions of Claude Code no longer use. It now reads
  them where Claude Code keeps them (the project's `settings.local.json` and
  your own settings), and a server the session reports as running always shows
  its real state.

## 0.8.134 — 2026-10-28

### Changed

- **Sending a prompt never puts a session away any more.** The **Collapse on
  submit** setting is gone. With it on, pressing Enter folded the session's card
  away until it finished or needed you, so it looked as if the session had
  closed, and it came back somewhere else in the layout. It was one click to
  turn on by accident, and that kept happening. Gone with it: the **⬍** chip in
  the title bar, the **⬍** button on group headers, the **On submit** choice in
  a card's **⋯** menu, the group menu's **How its sessions are shown**, and the
  palette's *on submit* entries. If you had it on anywhere, switchboard forgets
  it the next time it starts. Folding a session away **by hand** works exactly
  as before. A session that the old setting had already folded away stays
  folded until you click it in the Sessions list.
- **A session's header no longer repeats its mode.** The small **plan** /
  **auto-edit** / **full-auto** label beside **Waiting** is gone, and so is its
  **ask · allow all** version. The shield chip under the prompt box already
  showed and changed the mode, and it is now the only place the mode appears.
  The session's label gets the space back. One thing to know: a session that
  is allowing everything is flagged on that chip only, so a folded card or a
  background tab no longer shows it in its header.
- **Report a problem works without a GitHub sign-in on this computer.** It
  used to refuse unless the GitHub command-line tool was signed in or you had
  saved a token. Now, if neither is there, **Create a GitHub issue** opens
  GitHub's new-issue page in your browser with your report already filled in,
  and shows you the zip so you can drag it onto the issue before you submit.
  You need a GitHub account, signed in in that browser. With a sign-in on the
  computer it files straight away, as before.
- **Email is gone from Report a problem and Feature request.** Both now go to
  the project's GitHub issues. Feature request no longer asks how to send it:
  it opens GitHub's new-issue page in your browser. **Just build the zip** is
  still there for sending a report any other way.

### Fixed

- **Sessions in a folder with an underscore in its name come back after a
  restart.** In a folder like `SOLOServerInstances_svn`, switchboard looked for
  the saved conversation under the wrong name, decided it was gone, and opened
  an empty session instead. The conversation was on disk the whole time. It now
  uses exactly the name Claude Code does (any character that isn't a letter or
  a digit, and very long folder paths, too), so those cards pick up where they
  left off, and the **🕘** list of past conversations shows them again. A
  conversation an earlier version could not reopen is still there: click
  **🕘** on a session in that folder and pick it.

## 0.8.133 — 2026-10-27

### Changed

- **Next question is blue while you can click it.** When a session asks
  several questions, the **Next question** button under them used to be the
  same plain colour as **Don't answer**, so it looked switched off even when it
  worked. Now it's a solid blue button whenever it can move you on, and grey
  when it can't (on the last unanswered question). **Send answer** stays green,
  and the blue is a different shade of light and dark from the green, so the
  two don't look alike even if you can't tell blue from green. Every theme gets
  it, and a theme can pick its own blue.

### Fixed

- **Pressing Enter in a session that is still working no longer folds its
  card away.** With **Collapse on submit** on (globally, for the session's
  group, or for that session), a prompt you typed into a session while it was
  still busy put the card away the moment you pressed Enter. Prompts sent
  after a session had finished were never folded, so it looked random. Now a
  prompt added to a turn that is still running leaves the card where it is.
  A prompt that starts a new turn still folds the card, as the setting says.
- **"See what it was told" follows the conversation's keyboard rule.** On the
  line that marks a switch to another AI, the **see what it was told** link
  used to take a Tab press of its own, and the arrow keys inside the
  conversation skipped it. Now it works like **Show summary** on a compaction
  line: Tab into the conversation, use the arrow keys to reach it, and press
  Enter. It no longer adds a Tab press between you and the message box. When
  the briefing window closes, you are back on the link.
- **Notifications follow which window you are really in.** Some notifications
  only come while you are away from switchboard (the pop-up, the spoken
  summary, the phone, "Notify when done"). The needs-you sound only comes while
  you are working in switchboard. To tell which, switchboard asked its own
  window whether it had the keyboard, and after Windows had turned down a
  request to bring a switchboard window forward (or a session was popped out
  while you were in another program), the window wrongly said yes. So you
  could be typing in your editor and get the needs-you sound, while the pop-up
  and the phone stayed quiet. switchboard now asks Windows itself which window
  is in front, as the taskbar flash and "Always jump to it" already do.
- **"Always jump to it" brings a popped-out session's window forward.** Windows
  only lets an app swoop a window to the front when the app has no other
  window on screen, and a popped-out session always has the main window beside
  it, so its swoop never worked: only the taskbar button flashed. Now, for the
  moment the swoop takes, switchboard's other windows step out of the way and
  come straight back behind the program you were in. Measured on Windows: from
  never to every time in a test with two windows. In the real app, the first
  call after you pop a session out while working in another program can still
  be turned down, and then the taskbar button flashes as before. The main
  window's swoop gets the same help while a pop-out is open.

## 0.8.132 — 2026-10-26

### Changed

- **The mode button under the prompt box opens a list.** Clicking the shield
  (🛡 ask / plan / auto-edit / full-auto) used to jump to the next mode, so you
  clicked round until you reached the one you wanted. Now it opens a list of
  the four modes with a ✓ on the current one, like the model picker beside it.
  Pick one and the list closes. Hover a mode in the list to read what it does.
  It works from the keyboard too: arrows move, Enter picks, Esc closes.
- **Allow all is in the same list.** While **Allow all (this session)** is on,
  the list has one more line at the bottom, ticked: **✓ Allow all (this
  session)**. Click it to turn Allow all off. The two extra buttons the shield
  used to show for this (**Stop allowing all** and **Change mode (next: …)**)
  are gone. Picking a mode while Allow all is on changes the mode and leaves
  Allow all on.
- **No more ✓✓ beside a session's name.** The two ticks on a session's tab, its
  row in the sessions list and its pill meant Allow all was on for that
  session. They were easy to misread, so they are gone. The mode button still
  reads **ask · allow all** while it is on.

### Fixed

- **Typing in the message box costs the app less, most of all with several
  sessions busy.** Every busy session redrew its message box several times a
  second while its reply streamed in, even when that session was hidden behind
  another tab and nothing in the box had changed. Each letter you typed also
  redrew the box twice. Now a streaming reply leaves the message box alone, and
  a letter redraws it once. With four busy sessions on a slowed-down test
  machine, that frees about a tenth of the app's main thread and lets it draw
  about a third more frames. Typing on a slow machine may still lag a little
  while several sessions are busy, because the busy conversations themselves
  are what fill the time.
- **A popped-out session set to "Always jump to it" is no longer skipped after
  an earlier call was held back.** If quiet hours or the 🔔 switch held back a
  popped-out session's call, its next call could be skipped as "already in front"
  while you were working in another app. Nothing came forward and nothing
  flashed. This happened because Windows had turned down an earlier attempt to
  focus that window, and switchboard still believed the window was in front.
  switchboard now asks Windows which window is really in front. The session's
  window is brought forward, or, if Windows says no, its taskbar button flashes.
  The taskbar flash for a session that needs you, and the blink after a refused
  click in the list, had the same problem and are fixed too.

## 0.8.131 — 2026-10-26

### Fixed

- **Clicking a popped-out session in the list brings its window forward again.**
  If you had two sessions side by side inside one pop-out window, clicking the
  second one in the sessions list did nothing, and the window stayed behind the
  main window. Every session in a pop-out now raises its window: from behind the
  main window, from behind another app, and from minimised. If Windows refuses
  to bring it forward, its taskbar button blinks until you click it.
- **Picking a session from any list now shows you where you landed.** That means
  the sessions list, the tab pills, the Events drawer, the command palette and a
  notification. The session's pane becomes the active one and briefly flashes in
  the accent colour, in the main window and in pop-outs. If your system asks for
  less motion, the outline holds still for a moment instead of fading. If the
  session is docked and the main window was behind something, the main window
  comes forward too. Sessions that jump forward on their own because they need
  you do not flash.
- **A folded-shut group shows its name again.** A group's heading was one line:
  the name, then the session count, what the group is doing ("1 waiting",
  "calm"), how many are folded away, and three buttons. Everything but the name
  kept its size, so on a normal-width list the name shrank to "IT…" or vanished.
  The heading now has two lines: the name and the buttons on the first, the
  count and the other chips on the second, under the name. A name too long for
  its line ends in "…" and shows in full when you hover it. **No group** and
  the folder groups look the same.

## 0.8.130 — 2026-10-25

### Changed

- **No more "TS" box beside a session's name.** Tabs and card headers used to
  show a small boxed label after the name: `TS` in a green box for a
  TypeScript project, and a box with a dot for most other folders. It said
  nothing you needed and the dot looked like a glitch, so it is gone, on the
  tab, the card header and in a popped-out window. The name sits where it was.
  The session's colour still shows on its open tab, its card header and its
  row in the sessions list. Saved workspaces open exactly as before.
- **One mode control, per session.** The shield (🛡) chip in the title bar is
  gone. It set the mode new sessions start at, next to each session's own
  shield chip under the prompt box, and two controls for one thing were
  confusing. Every new session now starts at **ask**, and you change a
  session's mode with the chip under its prompt box. A dispatched session still
  starts at the mode its role sets.
- **The ask mode's description is honest about your settings.** It used to say
  every tool call comes to you first. That isn't true if your Claude Code
  settings allow some tools: their allow rules apply in ask mode too, and
  whatever they allow runs without asking. The hover now says "everything your
  Claude Code settings don't already allow comes to you first" and names the
  settings files. Switchboard still never changes those files.

### Fixed

- **A session on "Allow all" no longer reads as plain "ask".** After **Allow all
  (this session)**, a session runs everything without asking until it restarts,
  but its mode chip went on saying **ask**. Now the chip reads
  **ask · allow all** in red, and its hover says when you turned it on and that
  it lasts until restart. Click it and choose **Stop allowing all** to go back
  to being asked. The card header says the same, and the session's tab, list
  row and strip pill show a small **✓✓**.

### Internal

- **Three end-to-end tests stopped failing at random under load.** Two of them
  compared a session row's colour while it was still fading, so the same colour
  sometimes read as a different value. They now turn fading off and wait for
  the colour to settle before comparing. The third once failed because its
  session never appeared, and that has not been explained yet. When any
  end-to-end test fails, the app's own log is now kept beside the failure so
  the next one can be.

## 0.8.129 — 2026-10-24

### Added

- **Hand a session's context over without dragging.** The **context** chip in
  a session's header used to work only by dragging it onto another session's
  prompt box. Now you can also click it, or Tab to it and press Enter or Space.
  A short list of the other running sessions appears; pick one and that session
  comes to the front with the usual "how much to hand over" question. The
  command palette has the same thing as **Hand this session's context to…**.
  Dragging still works as before.
- **Read Claude's summary from the "Conversation compacted" line.** When a
  conversation is compacted, the line that marks the spot now has a
  **Show summary** button. Press it (or reach it with the arrow keys inside the
  conversation and press Enter) to read
  Claude Code's own summary of everything above the line, word for word: it is
  all Claude remembers of that part now. **Hide summary** folds it away. It
  stays folded until you ask, works in a popped-out window, and is still there
  after you reopen the app.
- **Readable width is in the command list.** Press **Ctrl+Shift+P** and type
  "readable" to turn the document reader's 78-character column on or off,
  whatever the width of the pane. Before this the only way was the button in
  the reader's header, which is hidden in a narrow pane.

### Fixed

- **A slow MCP sign-in is no longer lost.** When you click **Sign in** on a
  server in the MCP servers panel, Claude Code has to fetch a sign-in page from
  that server first. If the server took more than ten seconds, switchboard had
  already given up, so no browser ever opened. Sign-in now waits about 30
  seconds. If it still times out, the panel now says plainly that no browser
  window was opened and that you should try again. It used to tell you to
  finish signing in in a browser that could not have opened.

- **A review that Claude compacted halfway through now arrives whole.** If
  Claude Code compacted a reviewer's conversation on its own in the middle of
  its final answer, only the part after the "Conversation compacted" line was
  sent back as the review. Both halves now come back as one.
- **The document reader's buttons no longer run off the edge of a narrow
  pane.** With a document beside a session card in an ordinary window, the
  header was wider than the pane, so **Reveal in folder** and **⤢** were cut
  off or out of reach. Now the buttons that do not fit move into a **…** menu
  just before **⤢**: Open externally and Reveal in folder first, then
  Rendered, Source, Outline and Readable width. The menu works with the
  keyboard too.
- **You are told when a dispatch was lost to a quit.** A dispatched card that
  had not started yet when you quit switchboard is not brought back when you
  open it again, and until now nothing said so. Now the **Events** drawer shows
  one line per lost card, naming the AI it was for and the session that sent
  it: "A dispatch to Codex from "my-project" was lost before it started."
  **Got it** clears it. Dispatch again from that session to redo it.

### Changed

- **Dismissing "waiting" also lets the Focus and Queue layouts fold the
  session away.** Clicking the word **waiting** already made a finished
  session look calm everywhere, but the Queue layout still kept its card on
  screen as one that needed you, and Focus would not fold it. Now a dismissed
  session is calm to the layouts too: in Queue its card folds away like any
  calm session's, and in Focus it folds with the rest. When its next turn
  finishes it says **waiting** again and comes back.

### Internal

- **Briefings notice a compaction whatever AI it happened in.** When a card is
  switched away from an AI whose conversation the app holds only as its own
  record, the briefing now says it covers recent history only if that
  conversation was compacted, as it already did for Claude Code. Nothing
  changes today: Claude Code is the only AI that reports compacting.
- **AI-written task labels are ready for AIs other than Claude.** To write a
  card's label, switchboard shows a small model the end of the conversation,
  and it marked every reply as Claude's whatever AI wrote it. Replies are now
  marked with that AI's own name, the same name another session sees when it
  reads this one. Nothing changes today: only Claude writes these labels, and
  Claude's replies still read as Claude's.
- **A background Claude Code session will not trip a false format warning.**
  Sessions started with `claude --bg` mark every transcript line with the kind
  of session they are; the app's check for transcript format changes now knows
  that mark, so it will not log it as unexpected. Nothing changes on screen.

## 0.8.128 — 2026-10-23

### Added

- **Click "waiting" to dismiss it.** When a session finishes its turn it says
  **waiting** on its tab, its card's header, its row in the Sessions list and
  its pill on the strip, and its group counts it. Click that word in any of
  those places and the session goes back to normal everywhere at once: no word,
  a grey ring, one fewer in its group's **N waiting**, and out of **N
  finished**. Clicking it on a tab also opens the tab. It says **waiting**
  again when its next turn finishes. **Mark as seen** and the **N finished**
  button now do the same thing, so there is one kind of "seen". Approvals and
  questions cannot be dismissed this way, because those sessions really are
  stuck until you answer. Opening a waiting session does not dismiss it.

### Fixed

- **Signing in to an MCP server now opens your browser.** In the MCP servers
  panel, **Sign in** on a server such as Atlassian was accepted by Claude Code,
  but no browser opened, so there was no way to finish. Claude Code hands back
  the page to sign in on and expects the app to open it, and switchboard was
  ignoring that page. It now opens it in your usual browser and says so: *a
  browser window was opened, finish signing in there*. If the server is already
  signed in, or Claude Code gives no page, or your computer won't open a
  browser, the panel says that instead. The sign-in page is never written to
  the log, and neither is the server's name.

- **A long MCP server name no longer hides its status.** In the MCP servers
  panel, a long name such as `plugin:atlassian:atlassian` ran underneath the
  status word next to it (*connecting…*), so the two were painted on top of each
  other. The name now ends in "…" when there isn't room, the status sits after
  it, and hovering the name shows it in full.

## 0.8.127 — 2026-10-22

### Added

- **Choose the voice that reads announcements out.** Settings ▸ Notifications
  now has **Announcement voice**: a list of the voices installed on your
  computer, and a **Preview** button that says a sample sentence in the one you
  picked. If that voice later goes away (uninstalled, or the workspace opened on
  another computer), the system default voice speaks instead, with no error and
  no missed announcement, and the picker marks the voice as not on this
  computer.

### Changed

- **A Markdown document's text now fills the width of its pane.** It used to
  stay in a narrow column of about 78 characters however wide you made the
  window, which left empty space beside it. Now it widens and rewraps as you
  resize the pane or a popped-out document window, and tables, pictures and code
  blocks use the room too. If you preferred the narrow column, the new
  **Readable width** button in the document's header brings it back, and the
  app remembers your choice.
- **You can always tell which session you are typing into.** When two sessions
  in one group were both waiting, both tabs turned the same gold and nothing
  showed which one was open. Now waiting is a word on the tab (**waiting**,
  **approval**, **question**) and no longer fills it. The open tab always has
  the strong look: shaded in the colour of the bar under it, with a blue bar
  along its top. The Sessions list and the strip work the same way: the shading
  marks the session you have open, and the word and the coloured edge say it
  is waiting.
- **The pane and the message box name the session.** The card header now
  starts with the session's name in bold, before its task label, and the
  message box says **Message** and the session's name until you type. Long
  names are cut short with an ellipsis. Popped-out windows show the same.

### Fixed

- **A computer crash no longer wipes your workspace.** If Windows went down
  while switchboard was saving, the next launch could open with no sessions, no
  groups and default settings, because the file that holds them had never made
  it to the disk. Saves are now flushed to the disk before they replace the old
  file. Switchboard also keeps the previous save as a backup and opens that
  instead of an empty workspace if the main file is ever unreadable. At worst
  you redo your last change.

- **The reasons on the AIs tab can now be translated.** When signing in to an
  AI, testing a custom AI, or checking whether an AI is installed went wrong,
  the reason was always in English, even with another language chosen. Those
  reasons now come from the app's own language files, like the rest of the
  tab. A few now read more plainly too: *it would not start talking to
  switchboard* instead of *it refused initialize*, and Codex without Node.js
  says that Codex runs through npx, which comes with Node.js. An AI's own error
  text is still shown as the AI wrote it.

- **A dispatched card that hadn't started before you quit can no longer start
  as a plain session on your default AI.** Normally such a card isn't brought
  back when you reopen switchboard. In the rare case it was, it could start as
  an ordinary session with no briefing, on the default AI. It now says its
  briefing is gone, names the AI and the session that sent it, and offers
  **Dispatch again**, the same as a briefing that ran out of time.

## 0.8.126 — 2026-10-21

### Added

- **Move through a diff change by change.** A diff opened in its own panel now
  has **↑** and **↓** buttons that jump to the previous or next change, with a
  counter beside them — *3 of 7* — so you can see how big the diff is before you
  start. **Alt+F5** and **Shift+Alt+F5** do the same, as in VS Code, and going
  past the last change wraps round to the first. Next to them are three
  switches that remember how you left them: **Ignore whitespace**, **Collapse
  unchanged** (folds long unchanged stretches away) and **Word wrap**, plus
  **↗** to open the file in the reader at the line you were looking at. In a
  narrow panel the switches tuck into a **…** menu rather than squashing.

### Fixed

- **A dispatched session that starts too late says so, instead of quietly
  starting the wrong thing.** switchboard keeps a dispatch's briefing for 15
  minutes. If the new card didn't start in that time — it sat in a background
  tab, or you pressed **Try again** later — it used to start a plain session on
  your default AI with no briefing at all, and only the log said why. Now the
  card says the briefing has expired, names the AI and the session it came
  from, and offers **Dispatch again**, which reopens the Dispatch box from that
  session with the same role.
- **A session whose Claude Code has closed says "ended", not "waiting".**
  When the program inside a session closed without crashing, its tab, its row in the Sessions list and its pill on the strip
  went on saying **waiting** in gold, as if it wanted your next prompt; only
  its card's header said **ended**. Now all four say **ended**, quietly and
  untinted, and a group no longer counts it as waiting. A session that has
  finished its turn and is still running still says **waiting**, and a crash
  still says **crashed**.
- **A session no longer gets stuck on "working" after you answer a helper's
  late request.** Claude can hand work to a helper that keeps going after its
  own turn has finished. If that helper asked you for permission and you said
  **Deny** (or nobody answered in time), the session used to say *working*
  forever, with nothing running. Now it goes back to *waiting* (or *calm*),
  as it already did when Claude took the request back itself. If you said
  **Allow**, it says *working* while the helper finishes, then *waiting* once
  Claude Code reports that no background work is left.

## 0.8.125 — 2026-10-19

### Added

- **Beta releases, if you want them.** **Settings ▸ General ▸ Updates** has a
  new **Get beta releases** box, off by default. Tick it and you're also offered
  betas: early builds of the next version, put out to be tried before everyone
  gets them. The update box says plainly when what it's offering is a beta.
  When the finished version ships you're moved onto it, and its notes aren't
  repeated once per beta. Untick it while you're on a beta and nothing goes
  backwards: you wait for the next regular release. With the box off, nothing
  changes and betas are never offered.

- **"Always jump to it" now brings the window to the front, too.** When a
  session set to *Always jump to it* (for everything, or on its own card's
  **⋯** menu) needs you, the window it lives in — the main window, or its own
  popped-out window — comes to the front even if you are in another program.
  On Windows you will see it minimise and come straight back up in front:
  that is the one way Windows lets an app come forward on its own. If Windows
  still refuses, the taskbar button flashes and the session is marked in the
  list instead. Quiet hours and the 🔔 switch stop it, like any other
  notification. The default (*Jump if it's on screen*) and the two quieter
  settings never move a window.

- **Right-click a tab for a real menu.** A session's tab now has the same menu
  as the session in the Sessions list (Open changes, Rename…, Pin, Mark as
  seen, Move to group, Close session), plus **Duplicate session** (a new, fresh
  session in the same folder and group, next to this one, named the usual
  way), **Fork conversation** (when the experimental fork is on), **Pop out to
  a new window** / **Return to main window**, **Copy folder path**, **Reveal
  folder in Explorer** (Finder on a Mac) and **Close other tabs in this
  group**. **Rename…** edits the name right in the tab. `Shift+F10` opens it
  from the keyboard, and in a popped-out window it opens there. Document and
  Changes tabs get a short menu: Close tab, Close other tabs, Pop out. The
  list on the left, the strip and the tab now build their session menu from
  one place, so they cannot drift apart.
- **A divider marks where a conversation was compacted.** When you press
  **Compact** (or type `/compact`), or Claude Code compacts on its own because
  the context is filling up, the Session tab now draws *Conversation
  compacted — 33k → 4.8k tokens (you asked)* (or *(automatically)*) at that
  point. Everything above it is still there to read; Claude now remembers it
  only as a summary. The divider survives quitting and reopening the app, and
  the summary itself is still not shown as a prompt.

- **Settings ▸ Advanced ▸ Testing has a box for "Open test windows without
  taking focus".** For people who work on switchboard itself: ticked, the
  automated tests' windows open in the background instead of taking the
  keyboard from whatever you are typing in. It reads and writes the same
  `~/.switchboard-e2e.env` file as the screen picker above it, changes only its
  own line, and shows what the file says when Settings opens.

### Changed

- **A session that is waiting on you says so, everywhere it appears.** Its
  tab, its row in the Sessions list and its pill on the strip are tinted in
  the colour of what it is waiting for, with the word beside its name:
  **approval** (orange, with the time it has left in the list, such as
  *approval · <5m*), **question** (yellow), or **waiting** (a softer gold) when
  it has finished its turn and the next prompt is yours. It no longer says
  "needs you", "needs input", "done" or "idle"; a session that has not run
  anything yet says **calm**, and one whose process has closed says **ended**
  in its header. A question in a Direct session now says *question*, not
  *approval*.
- **The tab's ring spins while its session works**, as it already did in the
  Sessions list and on the strip.
- **A group says what is inside it**: *1 approval · 2 waiting* (and *1
  crashed* if one crashed), *2 working* or *calm*, the same words in the list
  on the left and on the strip. A group
  folded shut in the list on the left is tinted for the most urgent of them, or
  gets the spinner and the working look when something inside is busy, so you
  no longer have to open it to find out.
- The bubble for messages from other sessions now says *3 messages* rather
  than *3 waiting*, since "waiting" now means a session waiting for you.

### Fixed

- **A Windows folder name with a space no longer breaks the MCP and quick
  `claude` commands.** When the `claude` command, or `npx` for the Codex
  agent check, sat in a folder whose name has a space (such as
  `C:\Users\First Last\...` or `C:\Program Files\...`), Windows cut the name
  at the space and said C:\Program "is not recognized". The MCP server list,
  adding a server, the MCP health check and the other quick `claude` calls
  failed for those users. The name now reaches Windows whole. Nothing changes
  for paths without a space.
- **Stop works while an approval or a question is waiting.** The ■ Stop
  button used to disappear the moment a session asked you something, so a
  turn with a bar up could not be stopped at all. It now stays beside the send
  button: pressing it interrupts the turn, Claude Code takes the request back,
  the bar closes and the session ends up finished. Nothing you were asked
  about runs.
- **A stopped background helper no longer leaves a session "working".** A
  helper Claude started in the background can ask for permission after the
  main reply has finished. Stopping it used to leave the session saying
  "working" for good, with nothing running. It now goes back to finished.
- **An HTML mock-up is shown as a picture of the page, the way Claude really
  hands one over.** Asked for a mock-up, Claude writes the page to a file and
  then names the file in its reply, usually in code type (for example
  `login.html`), not as a link. The picture of the page was only drawn under a
  link, so you saw the file-writing step's code and no picture. Now the
  answer to a request that wrote or edited a page draws the picture under the
  sentence that names it. A page that is only mentioned, or that was written
  in an earlier request, is not drawn.
- **Words that said "Claude" for every AI now name the right one.** On a
  Codex session the Stop button said "Stop Claude", the working strip said
  "Claude is working", and the mode chip's hover described Claude Code's own
  modes. They now name the session's AI ("Stop Codex", "Codex is working"),
  and the Claude Code details in the mode hover appear only on Claude Code
  sessions. The status dot's hover says whose status page it read
  ("Anthropic: all systems operational") instead of always saying Anthropic,
  and the setting is now "Check provider status". The model picker and a few
  other messages say "this session's AI" instead of "Claude Code".
- **Sign-in choices show their names.** When an AI offers more than one way to
  sign in, the buttons on **Settings ▸ AIs** now show the AI's own names for
  them ("ChatGPT", "API Key") instead of internal ids like `chat-gpt`.

- **A dispatched card whose AI was removed says which AI is gone.** If the AI
  you picked under **Run it on** was removed (a "Something else" AI deleted in
  Settings) before the new session started, the card used to show the general
  "didn't start" text, which blames a moved folder. It now names the AI,
  offers a **Settings → AIs** button, and **Try again** still carries the
  briefing once that AI is added again under the same name.

- **A Codex card keeps its model and effort across a restart.** Codex forgets
  both whenever a conversation is reopened, and switchboard.ai only remembered
  them until the app closed, so after a restart a reopened Codex card was back
  on Codex's defaults. The card now keeps what you picked for its
  conversation and puts it back when that conversation is reopened, even in a
  new run of the app. A conversation you never changed still opens on Codex's
  defaults, as before.

### Internal

- **The test suite no longer fills your notification corner.** Its test
  windows put no Windows notifications on the screen any more: the app still
  builds and records every one, so the tests still check them, but none is
  shown. Nothing changes for the shipped app.

## 0.8.124 — 2026-10-18

### Added

- **A session you are not in makes a sound when it needs you.** While you are
  working in switchboard, a session that asks for an approval or asks you a
  question now plays a short sound of its own, unlike the plain beep and unlike
  the per-session sounds, so you hear it without looking away from what you are
  doing. An approval plays it once more when it has a minute left before it
  runs out. The session you are already in stays quiet, since its approval bar
  is in front of you. It is on by default, quiet hours do not silence it (it
  only plays while you are using the app), and **Settings ▸ Notifications ▸
  When another session needs you** turns it off and lets you hear it first.

- **The `/` list says why it is empty.** Typing a `/` that matches nothing now
  shows "No commands match" instead of nothing at all. If a skills folder holds
  loose `.md` files, which Claude Code ignores, the list says so and names the
  layout Claude Code needs: `.claude/skills/<name>/SKILL.md`.
- **Pick the screen switchboard's own automated tests run on.** For people
  who work on switchboard itself: **Settings ▸ Advanced** now lists every
  attached screen, and the one you pick is where the test suite opens its
  windows, from every copy of the project on the computer. A screen that is
  unplugged says so, and the tests use the primary until it is back. Nobody
  else needs this setting.

### Changed

- **A new session asks for its name, and always starts fresh.** After you pick
  a folder, a small box asks what to call the session, already filled in with
  the name it would have got anyway (the folder's name, or the folder's name
  with a number on the end if that is taken), so **Enter** keeps it. Type over
  it to choose your own; if that name is taken too, the box says what it will
  be called instead. **Esc** starts nothing. The list of earlier conversations
  no longer appears when you start a session: a new session is always a new
  conversation, and an earlier one is still one click away on the card's
  history button.
- **"Hide on submit" is gone.** It hid the session you had just typed into the
  moment you pressed Enter, and it was easy to switch on by accident with one
  stray click of the title-bar chip. The chip now has two settings, **Keep
  visible** and **Collapse on submit**. If you had "Hide on submit" on, the app
  now treats it as **Keep visible**. Hiding a session yourself still works.
- **Each AI's icon is in its own colour.** Claude Code is coral, Codex is green,
  Gemini is blue, and every other AI the app knows has a colour of its own, on
  the tab, the sessions list, the card header, the status bar, the AI switch and
  Settings ▸ AIs. The icons used to be black on every theme, which made them
  nearly invisible on the dark ones and Claude and Codex hard to tell apart.
  Each theme has its own shade of each colour so the icon stays easy to see,
  and the status ring around the icon now leaves a little space so an orange
  "needs you" ring and Claude's coral icon never run together.

### Fixed

- **Approvals no longer wait five minutes for a window nobody can see.** If the
  switchboard window is open but hidden, on a monitor that was turned off or
  unplugged so that Windows no longer lists it, or off the edge of every screen,
  a permission request is now declined straight away instead of sitting for
  five minutes and then being declined anyway. A minimized window, or any
  popped-out window on a monitor you can see, still waits for you as before.
- **A declined request no longer starts a retry loop.** When nobody answered,
  Claude used to be told to "ask again", and it did, every five minutes, into
  the same empty room. It is now told to say what it needed and wait for you.
- **The main window comes back from monitor sleep once, to somewhere you can
  reach it.** Waking the monitors could move the window twice in a second, and
  sometimes to a position with its title bar off the screen, or to the middle
  of the main monitor. It now waits for the monitors and their taskbars to
  settle and moves once. A remembered spot whose title bar would be off the
  screen is nudged back within reach, and a window left where no screen shows
  it is brought back to the main monitor. A taskbar change on its own no longer
  moves it to another monitor.
- **The log now says where the main window went.** Every minimize, restore,
  hide, show and move is recorded with its position and monitor, so "my window
  disappeared" can be traced.

### Internal

- **The test suite can run without taking your keyboard.** With
  `SWITCHBOARD_E2E_NO_ACTIVATE=1` in `~/.switchboard-e2e.env`, the app's test
  windows open in the background instead of jumping in front of whatever you
  are typing in. Nothing changes for the shipped app.
- **Checked against Claude Code: a request it takes back closes its bar.**
  When Claude Code takes back an approval or a question it was waiting on (it
  does when its turn is interrupted), switchboard closes the bar and stops
  counting the session as needing you. This was measured against the real
  Claude Code and is now covered by the automated tests. Nothing changes in how
  the app behaves.

## 0.8.123 — 2026-10-17

### Added

- Codex, OpenAI's coding AI, can run in the same Session view as Claude: its
  replies, the commands it runs, its approval questions, Stop, its models and
  effort, a mode chip that switches it live, and resuming a conversation. Its
  usage shows its tokens and, in the status-bar usage tooltip, your ChatGPT
  plan's 5-hour and weekly limits, with no dollar figure. Every Codex question
  is put to you: the app never uses
  Codex's "Auto review" mode, where a hidden model approves things for you.
  New sessions still start on Claude unless you change the default in
  Settings → AIs, and nothing changes for anyone without Codex.
- **Settings → AIs.** A new tab that shows which AIs are on this computer, whether
  each one is signed in and its version, and which AI new sessions start on (pick
  another, or press **Make default** on its row). **Log in…** runs the AI's own
  sign-in; Switchboard never sees a password. Known AIs that are not installed
  show how to install them, and **Look again** searches again. **+ Add an AI…**
  lists the AIs Switchboard knows about, with a "Runs local models" filter and a
  **Check for new AIs** button (the only thing here that uses the internet, and
  only when pressed), or lets you add any other AI that speaks the Agent Client
  Protocol under **Something else**: give it a name, a command and arguments,
  press **Test**, then **Add**.
- A session can switch to another AI: the AI chip before the model chip lists
  each AI with its login state, and picking one moves the card to it, with a
  line in the conversation marking the switch. Switching back resumes the
  conversation the card had with that AI, exactly where it stopped. A switch
  while a turn is running asks first.
- The first time a card switches to an AI, that AI is handed a summary of the
  conversation so far: the goal, what you asked for, the plan, the files
  touched, where it left off and the next step. The summary also says which
  instruction files each AI reads (`CLAUDE.md` or `AGENTS.md`) and that MCP
  servers, permissions and hooks do not carry over. No AI writes it, so it
  costs nothing extra. The switch line says "handed a summary of N turns", and
  **see what it was told** opens the exact text. Switching back says "picked up
  where it left off" and sends no summary.
- A second opinion from a different AI: the Dispatch box has a new **Run it
  on** row, so a Code Reviewer sent from a Claude session can run on Codex,
  and its findings come back to the Claude session just as a Claude review's
  do. An AI that is not logged in is dimmed. A role of your own can name the
  AI it prefers, and if that AI can't be used the box says why instead of
  quietly running the role on another AI. With only one AI set up, the box is
  unchanged.

### Changed

- A session on a model switchboard has no price for no longer shows a made-up
  dollar figure. Before, it was priced as if it were Sonnet. Its tokens are
  still counted. The status-bar total now reads `≥$X est` when some sessions
  could not be priced, and `no price` when none could. Hover over it to see how
  many were left out. Known Claude models are priced exactly as before.
- You can now see which AI each session is on. The AI's icon takes the place of
  the status dot on the session's tab, its row in the sessions list, and the
  start of its card header. A ring around the icon shows the status, in the same
  colours the dot used, and the status is still written in a word beside it.
  The status bar now lists every AI found on this computer, each with its
  version, instead of just the `claude` version.

### Internal

- One engine for any AI that speaks the Agent Client Protocol, plus a fake
  agent that speaks it for the tests: a session on it shows in the same
  Session view as Claude, with its conversation, tool blocks, approvals, Stop
  and a mode chip that switches it live. No real AI uses it yet (Codex is
  next), so nothing changes for anyone with only Claude installed.
- The Session view's conversation, status and service-health readout now hear
  what a session did through an AI-neutral layer, with Claude's own messages
  translated behind its adapter. Nothing looks or behaves differently; it is
  the first half of letting a second AI drive the same view.
- The second half: approvals, Stop, the model and effort chips, the mode chip,
  slash commands and the live MCP controls now go through the AI's own
  adapter, and each AI says which of them it has. A control an AI lacks will
  grey out with "Not available with <AI>"; Claude has them all, so nothing
  looks or behaves differently today.
- The model behind the coming Settings → AIs tab: a built-in list of 15 AIs,
  each with its icon and how to install it; a check after every startup of
  which ones are on this computer and signed in; "Something else" entries for
  any other AI that speaks the protocol; and a default AI for new sessions,
  which is Claude until you choose otherwise. There is no screen for it yet.
  The check runs after the window appears, so startup is no slower.

## 0.8.122 — 2026-10-13

### Added

- **More kinds of repeated step fold into one row in a session.** A run of
  calls to one connected tool server (twenty Atlassian calls, say) is now one
  row that names the server, how many calls, and every tool that was called
  with its count. A burst of web searches and page fetches is one row, with
  what was searched for and which sites. Three or more changes in a row to
  the same file are one row, **Edited** and the file's name. Open any of them
  to see each step exactly as before. A step that is waiting for your
  approval stays out of the folded row until it is done, and one that failed
  never goes in.
- **A picture of an HTML mock-up, right in the session.** When Claude writes a
  mock-up as an `.html` file and its reply links to it, a picture of the page
  is drawn under the reply. Click the picture to open the real page in your
  browser. It is a picture of the top of the page: scripts do not run, and
  nothing is loaded from the web, so a page that depends on either looks
  plainer than it does in a browser. The line under the picture says so.
- **Screenshots and attached pictures, shown in the session.** When a tool
  returns a picture (Claude reads a picture file, or a tool takes a
  screenshot), the step's box now shows a thumbnail of it. A picture you
  attach to a prompt is shown on the prompt. Click a thumbnail to open the
  whole picture. Recent pictures are kept in memory while the app runs; in a
  very long session the oldest become a box that says "Not shown".

### Fixed

- **A failed edit or tool call says so.** Only a failed command was marked
  **failed**. A change that could not be made, or a call to a tool server that
  came back with an error, now has **failed** in red on its row and the reason
  under it.
- **"N need you" stays up for as long as a session is waiting on you.** When a
  session asked for an approval or asked you a question, the yellow count
  showed for a fraction of a second and went away, while the session was still
  waiting. Approvals ran out unanswered because nothing on screen said one was
  there. Claude often keeps writing after it asks, and the count was being
  cleared by that. It now stays, on the list's total, on the group, on the
  session's row or pill, and in Events, until you answer.
- **"N finished" stays up until you look.** A session that finished in a pane
  beside the one you were typing in was marked as seen at once, so the green
  count flashed and was gone. A session that comes to the front by itself no
  longer counts as you having looked at it. Click in it, or go to it, and it
  clears as before.
- **A hidden session that needs you comes back where you can see it.** A
  session put away by "Hide on submit" or "Collapse on submit" that then asked
  for an approval or asked a question could come back as a tab behind another
  session, or as a blank pane, with its approval nowhere on screen. It now
  comes back showing, in a pane of its own if it had one, and your cursor
  stays where it was.
- **A file name cannot disguise itself on its chip.** A file's name can carry
  invisible characters that reverse how part of it is drawn, so a program
  could look like a PDF. Those characters are now taken out when you attach a
  file: the chip shows the name as it is really spelled, and that is the name
  Claude is given.
- **A prompt of more than a million characters is refused, and says so.**
  There was no limit on how much text the prompt box would send. Past a
  million characters it now tells you, sends nothing, and leaves your text
  alone. Attach the long part as a text file instead.
- **A compacted conversation no longer shows a "prompt" you never typed.**
  When Claude Code compacts a conversation (when you press Compact, or on its
  own when the context fills up), it writes itself a long summary that begins
  "This session is being continued from a previous conversation". That
  summary was being shown in the session as if you had typed it, and listed
  among your prompts. It is no longer shown.

## 0.8.121 — 2026-10-11

### Added

- **Pictures in the conversation.** When Claude saves a picture in your
  project and refers to it in a reply, it is drawn right there: PNG, JPEG,
  GIF, WebP and SVG. Ask for a mock-up **as an SVG file** and you see it in
  the session. Click a picture to open it at full size. A picture that cannot
  be shown (missing, too large, outside the folders the app can read) is a
  labelled chip, never a broken icon, and a picture on the web is never
  fetched: it is a chip with **Open in browser**. A link to an HTML file
  Claude wrote now opens it in your browser. Not yet: HTML mock-ups drawn
  inline, tool screenshots, and pictures you attached.

### Changed

- **Text boxes and outlined buttons have an edge you can see.** On the Nordic
  and Daylight themes, the outline of a text box (the prompt box, search and
  rename boxes, the boxes in Settings and the dialogs) and of a button with no
  fill was a hairline almost the same colour as what it sat on, so an empty
  box was hard to find. They now use the stronger edge the row of buttons
  under the prompt box already had. The lines between areas of the window are
  unchanged.
- **The document outline can be switched from the command list.**
  `Ctrl+Shift+P`, "outline": **Show or hide the document outline**, the same
  switch as the **Outline** button in a document's toolbar.
- **Five things that were faded are now a readable grey.** Fading something
  dims its words and the background behind them together, which made small
  text hard to read: the name on a folded-away session across the top, what a
  helper agent did, a search result you cannot jump to, the small status
  letter on a folder in the Files tab, and a group's "on submit" button. Each
  now steps back by using the grey the rest of the app uses for secondary
  text. Things that really are unavailable are still faded.
- **Prompt History is now a tab of the history window.** Click **🕘** in a
  session's title bar and the window has two tabs: **Conversations** (previous
  conversations, as before) and **Prompts** (what you asked in this one, with
  the filter, click-to-go-to and **Use again**). The small **prompts** button
  at the top right of the conversation is gone; it was easy to miss. The
  window opens on the tab you used last.

### Fixed

- **When two windows are open on top of each other, only the top one says it
  owns the screen.** With a screen reader, two dialogs up at once (an update
  prompt arriving over Settings, say) both claimed the whole window, and
  screen readers disagree about what that means. Now the one underneath steps
  back until the top one closes: it cannot be clicked, tabbed into or read.
  Nothing you typed in it is lost. A shortcut also no longer opens a second
  window over a session's History, Dispatch or hand-off window.
- **The app no longer leaves a copy of itself on disk every time it starts.**
  Each launch saved a 10 MB copy of the app's own code in a cache folder and
  never used or removed it: about 200 MB after two weeks on one machine. It
  no longer saves them, and the next start clears the ones already there.
  Nothing you see changes; your sessions and settings are not in that folder.
- **A past question answered in another app reads back correctly in three
  more cases.** When a question was answered somewhere other than switchboard
  (several choices sent a different way, "ask me more first" with words of
  your own, or more questions asked for without answering), scrolling back to
  it showed the wrong thing: an answer with other text run into it, choices
  not ticked, or "not answered". Each now reads as what happened.
- **Shortcuts pressed in a popped-out session's window work on that session.**
  `Ctrl+Alt+P` (pin), `Ctrl+F` (find), `Ctrl+Alt+↑/↓` (move in the list),
  `Ctrl+W` (close) and `Ctrl+Shift+O` (bring it back into the main window) used
  to be handed to the main window, which had no session focused, so you were
  told *"No session is focused"* while looking at one. They now act on the
  session in the window you pressed them in. The shortcuts that arrange cards
  in the main window (collapse, maximise) still do nothing from a pop-out, and
  now say why.
- **"Close this session?" is asked in the window the session is in.** For a
  popped-out session the question used to open over the main window.
- **Holding Enter down in the prompt box no longer sends.** Only a fresh press
  does. A key still held from somewhere else (a button you pressed with Enter
  that then handed the keyboard to the prompt box) could send what was there.

## 0.8.120 — 2026-10-11

### Added

- **Prompt History: go back to something you asked.** A new **prompts** button
  at the top right of a conversation lists every prompt you sent in it, newest
  first, with a box to filter them. Click one to jump to where you asked it,
  or **Use again** to put its text back in the prompt box (anything you had
  typed there is kept). The **🕘 Previous conversations** button is unchanged;
  this is a second kind of history beside it.

### Changed

- **Settings is in tabs.** The fourteen settings that had piled up in one long
  scroll are now on six tabs: **Appearance**, **General**, **Notifications**,
  **Sessions**, **Diagnostics** and **Advanced**. It opens on the tab you were
  last on (Appearance the first time), and the window stays the same size on
  every tab. Three things moved: **Language** and the two network switches
  are on **General**, and **Finished dispatched sessions** is on **Sessions**.
  What was called "Attention" is now **Notifications**.
- **The pictures for each step moved to the margin of the conversation.** The
  small picture that says what kind of step it was (read, edit, command, …)
  now replaces the grey dot down the left edge, and the box beside it is back
  to the tool's name and what it was used on. A command now says what it ran:
  a branch for `git`, a hexagon for `npm`/`node`, and pictures for Python,
  PowerShell and Docker. A new file, a notebook and a folded burst each have
  their own. Your own prompts keep their dot.
- **A run of commands is one box in the conversation.** Three or more
  commands in a row now fold into **Ran N commands**, the way a burst of
  reading and searching already did; click it to see each one. **A command
  that failed is never folded away**: it keeps its own box, where it happened,
  marked **failed** in red, so nothing that went wrong is behind a click.
- **The spoken announcement now says the session's name.** With **🗣
  announce** on, the voice says *"Switchboard AI needs permission"* or
  *"BrainHarbor is done"* instead of reading out the task label, so you can
  tell which session is calling without looking. Names are tidied so a voice
  can say them (`Switchboard.ai` is said "Switchboard AI"). Two sessions with
  the same name get the task label added. Pop-ups are unchanged.
- **"N need you" no longer counts sessions that have simply finished.** A
  finished session blocks nothing, so it has its own, quieter count: **N
  finished**. "N need you" is now only what is stuck until you act (a
  permission, a question, a crash, a returned review). Group headings, the
  foot of the Sessions list and the strip across the top all show both.
- **Looking at a finished session clears it.** Clicking it in the list, on the
  strip or on its tab, clicking or typing in its card, or having it in front of
  you while you work when it finishes, all count. Before, only the jump
  shortcut and the Events list did. You can also right-click a session ▸
  **Mark as seen**, or click **N finished** to clear them all.
- **Answering one of two requests no longer hides the other.** When a session
  asked for two things at once, answering the first made its card say
  "working" while the second was still waiting, and it then ran out unseen.
  The card now keeps saying it needs you until both are answered.
- **A session waiting on your approval now pulses.** An unanswered request for
  permission is declined after five minutes, and a steady yellow pill was easy
  to miss among many sessions. Its row in the list, its pill across the top
  and its group now pulse slowly, and faster in the last minute. Rest the
  pointer on it to see how long is left. If your system is set to reduce
  motion it does not move: it gets a steady thick outline instead.

### Fixed

- **With the sessions across the top, a session can be dragged out of its
  group.** Drag its row out of the group's list and let go anywhere on the
  strip that is not a group; the strip says "Let go to take it out of its
  group" while you hold it there. Before, a row could only be dragged within
  its list or onto another group, and the only way out was **No group** on the
  right-click menu (which is still there).
- **A question Claude asked you now reads as a question when you scroll back
  to it.** It used to show the raw request, which looked like code. Now each
  question is a sentence, with the answers that were offered and a tick on the
  ones you chose, your own words if you typed an answer, and "Skipped" for one
  you left. It looks the same after you quit and reopen the session. The raw
  request is still one click away on the box's title line.
- **When a card is put away because you sent a prompt, the app now says so.**
  With **Collapse on submit** or **Hide on submit** turned on, pressing Enter
  takes that session's card off the screen, and until now nothing explained
  it. A line above the cards now names the session and the setting, with
  **Bring it back** (the card returns to where it was) and **Stop doing this**
  (brings it back and switches the setting to **Keep visible**). The default
  is unchanged: out of the box a card stays where it is.
- **Changes to the "on submit" setting are written to the log**, with which
  control made them, so "who turned this on?" has an answer.

## 0.8.119 — 2026-10-10

### Changed

- **The manual has caught up with the last three versions** (Help ▸ User
  manual). Every picture in it was retaken, so they show the app as it is
  now, and five things that had no picture have one: the context meter, the
  small pictures after tool names, the box that shows a session's last
  prompt, the blue marker while you drag a tab, and the empty window. A
  dozen passages that still described the old top bar, the old right-click
  menu or the old look of a busy session were corrected.

### Fixed

- **A dialog has the keyboard the instant it appears.** Settings, About, the
  command palette, the model picker and the other pop-up windows used to
  take the keyboard a moment after they were drawn. A key pressed in that
  moment went to whatever was behind: Escape, typed fast, could reach the
  prompt box and leave the dialog open.
- **A document tells you when it has stopped updating.** Close the session a
  document was opened from and, if no other open session works in that
  folder, the document could no longer follow its file. It used to go on
  showing the last version with nothing to say so, and bringing it back to
  the front did not help. Now a strip says "No longer following this file"
  and why, with a **Follow again** button; and when you open a session in
  that folder the document picks up by itself and shows what it missed.
- **A popped-out window is no longer silent to a screen reader.** What a
  shortcut did, or why it could not be used, was only ever said in the main
  window, so someone using a screen reader in a pop-out heard nothing. Every
  pop-out now has the same announcements, and only the window you are in
  speaks.
- **Resting the pointer on a session's tab in a popped-out window shows its
  last prompt**, as it does in the main window. It used to do nothing there.
- **Small grey text is easier to read.** The notes under each setting, the
  hints in the MCP servers and Dispatch windows, token counts, section
  labels, the time on each row of the Events panel and the little arrows
  that open and close things were written in the palest grey, which is meant
  for controls that are switched off. They are now in the ordinary secondary
  grey. On the Nordic theme that grey is also a touch brighter, so it reads
  on the filled chips too.
- **A group's name and its count are easier to read on the Nordic theme.**
  The coloured name of a group you made, and the number beside it, were too
  close to their own tinted background in most of the eight colours. They
  now lean further toward white. Daylight was already fine.
- **In the find bar, a button you cannot press looks like one.** Previous,
  Next and the results list used to look the same whether or not there was
  anything to step through.

### Internal

- Three tests that failed now and then for reasons of timing, and cost a
  re-run each this week, no longer do: the Settings test in the File menu
  (the fix above is its cause), a transcript-watcher test that counted on
  300ms being long enough on a busy machine, and the command-line escaping
  test, which starts 26 real programs and was held to a 5 second budget.

## 0.8.118 — 2026-10-10

### Added

- **With the sessions across the top, you can drag a session up or down
  inside its group.** Open the group's list and drag a row above or below
  another; a line shows where it will land. Before, a row in that list did
  not drag at all, and reordering a group meant switching the list to the
  left and back. A row can also be dragged onto another group to move it
  there.

- **With the sessions across the top, a closed group shows when something
  inside it is working.** It says "2 working" where it said "calm", gets a
  spinner, and is marked the way a working session is (whichever look you
  chose in Settings), in the group's own colour. You no longer have to open
  a group to find out. A group with a session that needs you says that
  instead.

- **A context meter under each prompt box.** At the bottom right of every
  session, "context 18%" shows how full that session's memory of the
  conversation is, by Claude Code's own count. It is plain grey below 60%,
  turns blue from 60% (the point to use Compact or Clear, which are on the
  same row) and red from 80%. Hover over it for the token counts and the
  point where Claude Code compacts on its own. **Settings ▸ Appearance ▸
  Context meter** shows it as a number, a bar, or both. It is never yellow:
  yellow and orange still mean only that a session is waiting for you.

- **Middle-click a tab to close it**, as in a browser. Press the mouse wheel
  on a tab and it closes. A session tab still asks first, exactly as the ✕
  does; a document or diff tab just closes. Move off the tab before letting
  go and nothing happens.

- **Hover a session to see the last thing you asked it.** Rest the pointer
  on a session's row in the Sessions list, its pill on the strip, or its
  tab, and a small box shows your last prompt to it, so you can tell what it
  is doing without switching. It never takes a click and goes away the
  moment you move or press anything. A session that is not running shows
  nothing.

- **A small picture after each tool name in a conversation.** A robot for
  a helper agent, a speech bubble for a question, a page for reading a
  file, a magnifying glass for a search, a terminal for a command, a pencil
  for an edit, and so on. You can tell what kind of step a box is by its
  shape, without reading the name.

- **An empty workspace says how to start.** With nothing open, the middle
  of the window now says "No sessions open" and has a "Start a session"
  button. Before, hiding the Sessions list with nothing open left a blank
  window with no sign of how to begin.

### Changed

- **You can see where a dragged tab will land.** While you drag a
  session's tab, the place it will go is now tinted blue (it was a pale
  grey that could not be seen on the tab row). Dropping a tab straight onto
  another card's row of tabs puts it there as a tab: on the left half of a
  tab it lands before it, on the right half after it, and on the empty
  part of the row at the end.

- **A new session shows which model it is on straight away.** The button
  under the prompt box used to read "model?" until the session had answered
  you once, and the model menu ticked nothing. The app now asks the session
  when its card appears, so the name and the tick are there before you send
  anything. On an older Claude Code that cannot be asked, it reads "model?"
  until the first reply, as before.

### Fixed

- **A session moved into a group lands at the bottom of it.** It used to
  appear wherever it happened to have been opened, often in the middle of
  the group between two sessions it had nothing to do with. Dragging it
  in, the Move to group menu and the keyboard all put it last now.

- **A stacked session can be dragged out into a full-height column.** Drag
  a session's tab to the left or right side of the workspace and it gets
  that whole side, top to bottom. This was possible before only if you let
  go within about eight pixels of the edge, with a sliver of a marker, so
  in practice the session always landed back inside the stack. The strip
  is now about 40 pixels deep and the marker is a tall blue block.

- **A card's ⋯ menu is no longer cut off on a small card.** With several
  sessions stacked in rows on a short window, the menu of a card in the
  bottom row ran off the bottom of the window and its last entries could
  not be reached. It now opens above the button when there is no room
  below, and scrolls if the window is too short for it either way. An entry
  that lay on the line between two cards could not be clicked either (the
  divider was drawn over it); the menu is now on top.

## 0.8.117 — 2026-10-09

### Added

- **A busy session is much easier to spot, and you choose how.** A working
  session used to be marked only by a small spinning ring. Now its whole row
  (or pill, with the sessions across the top) is filled with the session's
  colour, its name is bold, the spinner is bigger and "working" is in blue.
  That is one of six looks: **Settings ▸ Appearance ▸ How a working session
  looks** also has a breathing glow, a light running round the edge, a
  shimmer, a progress strip and dancing bars, each shown moving so you can
  see it before you pick. A session that needs you looks the same whichever
  you choose.

- **Set how hard the model thinks.** Next to the model name at the bottom of
  a session there is now an **effort** button. Click it and pick low, medium,
  high, extra high or max (the levels Claude Code offers for that model); it
  applies from your next prompt, with no restart. It shows the level the
  session is really on, and your choice is remembered for that session. A
  model with no effort levels (Haiku 4.5) has no button.

- **Arrange your sessions with one click.** The top bar has five small
  pictures: two side by side, three side by side, two rows, two by two, and
  **make them even**. Click a shape and the sessions that are open are put
  in it, at equal sizes, in the order of the Sessions list; extra sessions
  become tabs in the last place, and nothing is closed. **Make them even**
  moves nothing: it puts every divider back in the middle, for when you
  have dragged one and want the even split back. All of them are in
  **▸ commands** too (type "arrange").

### Changed

- **Yellow and orange now mean one thing: a session needs you.** Nothing else
  in the app is drawn in them. Sessions are no longer given amber or orange
  as their own colour (a first session used to get the exact yellow of
  "needs input"); the ones you already have become indigo and magenta, and
  two group colours changed the same way. Messages that failed are red.
  Things worth noticing that are not failures are blue: unpushed commits, a
  connector still connecting, a provider having trouble, a message from
  another session waiting to be read. Your own messages in a conversation
  have a plain tint instead of a yellow one.

- **The "▦ Grid" button is gone from the top bar while the layout is Grid.**
  The pictures above took its place. It comes back, in their place, while
  Focus or Queue is on or a session is maximized, so you can still see why
  sessions are folded away and click your way back. `Ctrl+Shift+L` and
  **▸ commands** switch layouts as before.

- **Right-clicking a session gives the same short menu wherever your sessions
  are listed.** Open changes, Rename, Pin, Close, and Move to group: that is
  all of it, on the left and across the top. Three things came off the menu
  in the list on the left. **On submit** and **When it needs you**, the two
  settings for one session, are now in the **⋯** menu on that session's own
  card, each as a drop-down that shows the choice in force. **Move up** and
  **Move down** are gone from the menu: drag the session, or press
  `Ctrl+Alt+↑` / `Ctrl+Alt+↓` while you are in it. The last entry under Move
  to group reads **No group** in both places.

- **The row of lamps and the Collapsed strip are gone.** The Sessions list —
  on the left, or across the top — is now the one place your sessions are
  listed, and it says what those two rows said. A session that needs you is
  highlighted there, with the "N need you" total at the foot of the list (or
  on the strip). A session that is folded away has a dashed edge; click it
  and it comes back. After `Ctrl+Space` sends you to a session, its entry is
  outlined for a moment. What you no longer get: idle sessions folding into
  one "N idle sessions" row, and any count of who needs you in the main area
  while the list is hidden (the status bar and the Events drawer still have
  it).

- **"+ session" is now beside "+ group" in the Sessions list, and the bar it
  had to itself above your sessions is gone.** Your session cards start right
  under the top bar. With the sessions listed across the top there is one
  "+ session", on the strip. While the list is hidden there is no button;
  `Ctrl+N` (when you are not typing in a prompt box) and **▸ commands** still
  open one.

## 0.8.116 — 2026-10-08

### Added

- **Your sessions can be listed across the top of the window instead of down
  the left.** Next to **▸ commands** there is now a two-part button, **◧ left**
  and **⬒ top**, and the same choice is in **Settings ▸ Appearance ▸ Sessions
  list**. **⬒ top** swaps the list on the left, the row of lamps and the
  Collapsed strip for one strip under the top bar, and gives your sessions the
  full width. Each group is a box with its name, how many sessions it holds and
  its own "N need you"; click one and its sessions drop down as the same rows
  the list on the left has. Sessions outside a group are two-line pills with
  the same status looks as a row; a dashed pill is a session that is folded
  away, and a click brings it back. When they do not all fit, the strip scrolls
  and a cell at each end turns amber with a number when a session that needs
  you is off that way. Right-click a session, a group or an empty part of the
  strip for everything you can do to it: rename, pin, close, move to a group,
  recolour, delete. Drag a group or a pill sideways to reorder it, or a pill
  onto a group to put the session in it; a line shows where it will land.
  Left is still the default. The two-part button replaces **▤ rail** and
  still shows and hides the list: click the lit half to hide it, click again to
  bring it back. `Ctrl+B` is unchanged.

- **Groups in the Sessions list can be put in the order you want.** Right-click
  a group's header for **Move group up** and **Move group down**, or drag the
  group by its header to a new place. The order is remembered.
- **The Changes tab's file list can be made wider.** Drag its right-hand edge
  to give long file names more room. The width applies to every session and is
  remembered; double-click the edge to reset it.

### Changed

- **A burst of Read, Grep and Glob calls is now one box in the conversation.**
  When Claude looked around the code, every single read and search got a row of
  its own, and one burst could fill two screens. Three or more in a row now
  fold into one box — "Explored the code", with how many searches and files
  read — that opens to show each call as before. Edits, commands and anything
  else that does something are never folded, and `Ctrl+F` still finds text
  inside a folded burst.
- **File names in the Changes tab are no longer cut to a few letters.** Each
  row was keeping more than half its width empty for buttons that only appear
  when you point at it, which left a name like `PROGRESS.md` showing as
  `PROGR…`. The buttons now appear over the end of the row instead, and the
  name gets room before the folder path does, so most names fit without
  dragging anything.

### Removed

- **The card header is less crowded.** The "·11 changed" text beside the branch
  name is gone: the **Changes** tab already shows that number, right beside it.
  The row of token and cost figures is off the header too, for now — it is
  going to come back somewhere with more room. Nothing has stopped being
  counted. To see a session's figures in the meantime, type `/usage` or `/cost`
  into its prompt box.

### Fixed

- **"1 need you" now always points at a row you can see.** A group's heading
  could say one session needed you while every row under it looked the same
  and read "done". A finished session you had already looked at stopped being
  counted but kept its highlight, so nothing told you which one was left. Now
  the highlight follows the count: a finished session calms down once you have
  looked at it, and a heading that says 1 has exactly one highlighted row. The
  lamps across the top of the window follow the same rule.

- **A session no longer looks as if it "went back" after a restart or an
  update.** If a conversation had used subagents, reopening the app put all of
  their old activity at the bottom of the conversation, underneath the newest
  reply — so the session appeared to end on work from much earlier, and the
  last thing it actually said was somewhere up the page. Nothing was lost.
  Subagent activity is now put back where it happened, and a reopened session
  ends on its newest message.

### Changed

- **Picking an older conversation while the session is working now asks,
  instead of refusing.** The list of previous conversations used to say the
  session was busy and leave you to stop it and pick again. It now asks —
  **Cancel** or **Stop it and open that conversation** — with Cancel selected,
  so an accidental Enter changes nothing. Stopping throws away what the session
  was doing at that moment; everything before it is kept.

### Added

- **A session can write its own handoff.** When your message names another
  session with `@Name`, a switch appears under the prompt box: **Ask Name to
  write the handoff**. Turn it on and that session is asked to sum up where it
  is, in its own words, and your message is sent with that summary at the top
  of the usual brief. It uses a turn in the other session and you wait for it,
  usually well under a minute, with a **Cancel** if you change your mind. A
  session that is busy or waiting on you is never interrupted: your message
  goes at once with the usual brief, and a line under the box says why.

### Internal

- **The row that draws one session in the Sessions list is now its own piece.**
  Nothing looks or behaves differently. It is the first step toward listing
  sessions across the top of the window: the lists that will drop down from a
  group there draw this same row, so the two places cannot come to disagree.

## 0.8.115 — 2026-10-07

### Fixed

- **Dark themes have dark scrollbars.** Settings and the command palette drew
  a white scrollbar down the side of a dark window.
- **The Files tab's git letters are no longer hidden behind the Events tab.**
  The M and U at the end of each row sat under the Events tab on the window's
  edge; they now stop short of it.
- **The list of previous conversations shows your conversations.** It was
  mostly filled with requests switchboard itself makes in the background to
  write task labels — rows beginning "Below is the recent transcript of a
  coding session" — and with rows that said only `/clear`. Those background
  requests are no longer saved as conversations at all, the old ones are left
  out of the list, and a session you cleared and then worked in is named for
  what you did next.
- **Typing while Claude is replying is smoother in a long conversation.** Each
  piece of a reply as it arrived made the app redraw the whole conversation —
  every entry, up to a thousand — to add a few words to the last one. It now
  redraws only the entry that changed. And the part of a long conversation
  that is off screen is now set aside in a few large pieces rather than a
  thousand small ones, which is what the rest of the stutter turned out to be:
  with the app slowed to a sixth of its speed, typing during a reply in a
  thousand-entry conversation went from stalling for nearly half the time to
  not stalling at all. And a long reply no longer gets slower to draw the
  longer it gets: the paragraphs Claude has finished are left alone while the
  one being written is updated, where before the whole reply was redrawn for
  every few words. Nothing about the conversation looks different.
- **A long, busy session keeps following its newest message.** Once a
  conversation had grown past a thousand entries, a single click anywhere in it
  — or scrolling *down* — could make it stop keeping up, as though you had
  scrolled away. Now only scrolling up does that. If it ever does stop
  following, the reason is written to the app log.
- **`Ctrl+=` zooms in.** Only `Ctrl+Shift+=` did before, which is not the key
  anyone presses. `Ctrl+-` zooms out and `Ctrl+0` goes back to normal, from
  anywhere in the app, including while you are typing a prompt. The **View**
  menu now shows those keys.
- **The mode chip no longer says "plan" after you approve a plan.** Approving
  one takes the session out of plan mode, and the chip now says so — **ask now
  · plan at next start** — instead of naming a mode the session had left.
- **A plan you are asked to approve is readable.** It was shown as one long
  line of raw text; it is now laid out with its headings and lists, and the bar
  asks **Approve this plan?** rather than using Claude Code's internal name for
  it. **Allow all (this session)** is no longer offered on a plan, because there
  it approved the plan and every change after it in one press.

## 0.8.114 — 2026-10-05

### Added

- **Every page of the manual now has a picture.** The fifteen pages that had
  none — slash commands, the command palette, Events, Settings, reporting a
  problem, updates, provider status, find, MCP servers, choosing a model, the
  performance summary, Dispatch, Files, History and replies arriving as they are
  written — each open with an annotated screenshot of the thing they describe.

### Fixed

- **A narrow session no longer draws its tabs over the numbers beside them.**
  With a document open next to a session, the **History** tab ran into the
  to-do counter, and the branch and cost readouts wrapped onto a second line.
  The tabs now keep their size; the branch name shortens to make room, and the
  readouts stay on one line.
- **The bar at the bottom of the window no longer counts an open document as
  a session.** One session with one document open beside it said "2 sessions"
  there while the Sessions list said 1. Both now count sessions.
- **Naming another session with `@` now warns when the two of you share a git
  checkout, not only when you share a folder.** A session at the top of a
  project and one working in a subfolder of it are on one branch and see each
  other's uncommitted changes; the handoff said nothing about it because the
  two folder names were different. It now says "It shares your working tree".
- **A history pick that is refused no longer wipes what you typed in the
  search box.** If the session was busy, or another card had just opened that
  conversation, the list jumped back to everything and your search was gone.
  It now stays as you left it, and the "another card has it" message says what
  actually happened instead of repeating the hover text of a greyed-out row.

## 0.8.113 — 2026-10-04

### Changed

- **Picking a past conversation opens it in the session you picked it from.**
  The **🕘** button in a session's header used to open the conversation you
  chose in a *new* session beside the old one, which was easy to miss — you
  could end up working in a different session without realising. Now the
  session you clicked from simply switches to that conversation: same card,
  same name, same place. The conversation you were in is still in the list, so
  going back is the same two clicks. It will not interrupt a session that is
  working or waiting on you — the list says so and you pick again once it is
  free. A conversation from a different folder still opens a session of its own.
- **Naming another session in a prompt hands over a proper brief.** `@Name`
  used to paste in the tail of that session's screen — mostly tool output, with
  the start cut off. It now sends, in order: the facts (which folder and git
  branch, whether it is still working, and a bold warning if it shares your
  folder), what it was asked to do, the recent conversation with your prompts
  and its replies in full and each tool run as a single line, and a note telling
  the receiving session how to ask for more. More of the conversation fits, and
  the receiving session no longer has to work out the basics for itself.

## 0.8.112 — 2026-10-03

### Added

- **Pictures in a Markdown document are shown.** A screenshot or diagram that
  sits in the project next to the document — `![shot](img/shot.png)` — now
  appears in the rendered page, sized to fit the column, instead of as a small
  chip with its name. PNG, JPEG, GIF, WebP, AVIF, BMP, ICO and SVG. It works in
  a popped-out document and in the manual too. **Pictures hosted on the web are
  still not loaded** — they keep the chip and its **Open in browser** button,
  because fetching one tells its author you read the file. A picture outside
  the session's folder, or one that is missing, also stays a chip.
- **The manual has pictures.** Day one, Getting started, Sessions, The session
  view, Approvals, Workspace, Changes & git and Reading files now show the app
  itself, with numbered labels pointing at the button or panel the text is
  talking about — where **+ session** is, what a request for permission looks
  like, where Commit lives. The projects and conversations in them are made up.
  The remaining pages follow.

### Changed

- **Help ▸ User Manual opens a Contents page** instead of Day one, so every
  page is one click away. Every page now has a **☰ Contents** link at its top
  right and another at the bottom that brings you back.

## 0.8.111 — 2026-10-03

### Added

- **The manual is in the app: Help ▸ User manual.** It opens the "Day one" page
  beside your sessions, in the same reader every other file uses, and the links
  on it open the other pages. The manual is installed with the app, so it
  describes the version you are running and needs no network. It is also in the
  command list (`Ctrl+Shift+P`, type *manual*). Before this the manual existed
  only as files in the source repository — somebody who had only the installer
  could not read it at all.

- **A "Day one" page in the manual, for someone who has never seen the app.**
  Install, open a project, start a session, answer what Claude asks, review the
  changes and commit them — one page, in that order, with a link to the full
  page for each step. It also says plainly what you still need another tool
  for: typing into a file, resolving a merge conflict, a terminal of your own.

### Fixed

- **`Ctrl+F` works in a diff panel.** A diff you had moved into a panel of its
  own (⧉ in the Changes tab, or a file opened from History) ignored `Ctrl+F`
  completely, though the same diff inside the Changes tab did not. It now opens
  the diff editor's own find box, in the main window and in a popped-out diff
  window alike.

- **"Open changes" no longer lands among your documents.** If a document or a
  diff panel was the thing you had last clicked, opening a session's Changes
  tab from the Sessions list put it in with the documents instead of with the
  session. It now opens beside the session it belongs to.

- **Copy works on a code block in a popped-out document.** In a document you
  had moved to its own window, the **Copy** button on a code block said
  "Copied" and copied nothing. It copies now.

- **Closing Report a problem while it is still sending no longer pulls you
  back.** If you pressed Send and then closed the box before the report had
  gone through, the app would "close" it a second time when the send finished
  — which moved the cursor out of whatever you had clicked into since. The
  report itself was always sent, and still is.

- **The manual now says what approving a plan does.** It said a plan-mode
  session "stays read-only whatever you click". It doesn't, and shouldn't: a
  plan session asks whether to go ahead with its plan, and **Allow** on that
  bar takes it out of plan mode and starts the work (each change still asked
  about). Checked against Claude Code itself rather than reasoned. Nothing in
  the app's behaviour changed — the page did, and so did the description that
  appears when you hover the shield chip on **plan**. The Direct
  mode page also stopped listing plan approval and multiple-choice questions as
  unfinished; both work.

- **The app works less hard while Claude is writing.** Every word of a reply
  used to be sent to the window as a fresh copy of the whole reply so far, and
  redrawn — so a long answer cost thousands of redraws, and several sessions
  writing at once could make typing and dragging lag. Updates are now batched
  twenty times a second: a long reply costs about a third of the work it did,
  and the text still streams in as before. This is the first step on "the app
  gets sluggish with many sessions", not the whole of it.

- **An error message no longer reads `[object Object]`.** When something failed
  with a reason that was not an ordinary error — a refused request, a reply
  from another program — the reason was thrown away and those two words were
  shown or logged in its place, in about 170 places. You now get the reason
  itself: its message if it has one, its details if it does not. Ordinary
  error messages read exactly as they did.

- **Clear pressed right after a session opens no longer looks like it did
  nothing.** A session picking up an earlier conversation has to load it
  first, which on a long conversation or a slow machine can take many seconds.
  A Clear pressed in that time was always going to run — it waits in line —
  but the card went back to *idle* while it waited, so it looked ignored and
  got pressed again. The card now stays on *working* until the Clear has
  actually happened. The wait itself is unchanged.

## 0.8.110 — 2026-10-02

### Added

- **The History tab works — and until now it was an empty tab that two of our
  own documents said had shipped.** Open a session on a project and click
  **History**: your commits, newest first, with the message, who made it, how
  many lines moved, a short hash and how long ago. Down the left is a **commit
  graph** — a coloured dot per commit, lines joining them, a hollow dot where a
  merge happened. Branch and tag chips show where things point, and a tag looks
  different from a branch rather than being guessed at. The search box filters
  what's loaded, instantly: a word from the message, an author, the first few
  characters of a hash, or a tag name. It loads fifty commits at a time with a
  **Show 50 more** at the bottom, because asking for a thousand takes about
  three seconds and fifty takes well under one. **Click a commit** and it opens
  to the files it touched; click one of those and you get a diff of that file
  **as it was in that commit** — not the current one. A couple of things git
  does that look like bugs and aren't: the very oldest commit shows every file
  as new (it has nothing to compare against), and a deliberately empty commit
  shows no line counts rather than a made-up zero.

- **The Changes tab is a proper source-control panel now.** It used to be one
  flat list where everything was mixed together. Now the files are in named
  groups with their own counts — *Staged changes*, *Changes*, *Untracked*, and
  **Merge conflicts at the top** — and each group folds. Rows lead with the
  **filename** and put the folder after it in grey, which is the other way round
  from before: the old rows showed the whole path with the end cut off, so
  `…/components/FeedView.tsx` and `…/FeedView.test.tsx` looked identical. Each
  row shows a one-letter status in git's own vocabulary and how many lines were
  added and removed, with a bar at the top adding it all up. There's a filter
  box, and the top line finally shows **which branch you're on and how far ahead
  or behind the remote you are** — three numbers the app had been able to work
  out since it was written and had never shown anyone.

- **The changed files can be a folder tree instead of a flat list.** Two small
  buttons beside the filter box switch between them, and the choice is
  remembered. The tree **folds away folders that contain nothing but the next
  folder**, so you get one row reading `src/renderer/src/components` rather than
  four nested rows that each hold only one thing. Folders show how many changed
  files are inside, so folding one never hides how much changed.

- **A diff can leave the tab now — into its own panel, or its own window.** A
  card's tabs are one-at-a-time, so reading a diff used to cost you sight of the
  conversation that produced it. There's a **⧉** button beside the
  Side-by-side/Inline pair: press it and the diff opens as its own panel beside
  your sessions, with the file's full path along the top. Switch the card back to
  **Session** and you can read both at once. Inside that panel there's another
  **⧉** which moves it to a **separate window** — drag it to another monitor if
  you have one — and the same button brings it back. Asking twice for the same
  file brings the panel you already have to the front rather than opening a
  second copy. Diff panels aren't restored when you quit and relaunch, the same
  as the file reader.

- **Or you can read every change in one scroll.** Beside those buttons is a
  **⧉** that opens a panel with **every changed file stacked in one scrollable
  list**, each under a heading that sticks to the top as you pass it. This is for
  reviewing what an agent just did: you read top to bottom instead of clicking
  seventeen files. Large files start folded — it opens about 400 changed lines or
  ten files, whichever comes first — and each folded file says **why** in one
  line, with a different sentence for "this one file is enormous" than for "the
  panel ran out above you". Click a heading to open it, or use the toolbar button
  to fold and unfold everything at once. If you fold something away and the
  project changes underneath, your folding sticks.

- **One click gets you a single file's history.** Hover a changed row and press
  the clock: the card switches to **History** showing only the commits that
  touched that file, with a chip at the top naming it. The chip's **✕** is the
  way back — a filtered list that didn't say it was filtered would read as a
  project with four commits in it. **Renames are followed**, so commits from
  before a file was renamed are in the list too; that's git's own guess rather
  than a record, so a file rewritten in the same commit it was renamed in can
  break the chain.

- **The Files tab marks what git changed.** A letter on each changed file, and a
  dimmer badge on any **folder that contains** a change — which matters because
  the tree starts collapsed, so without it a change three folders deep would be
  invisible until you expanded your way down to it. The Files tab and the Changes
  tab read **one** answer from git rather than asking separately, so they cannot
  disagree about whether a file has changed.

- **You can stage, unstage and discard from the Changes tab.** Hover a row and
  you get **＋** to stage, **−** to unstage, and **↶** to discard. Which ones a
  row gets depends on which group it's in, on purpose: a staged row only offers
  to unstage (a ＋ would be a button for something already done), and a row in a
  **merge conflict** offers none of them, because "discard this conflict" could
  mean three different things and git has a separate command for each. The same
  buttons sit on each group heading and act on everything in it. **Discarding
  always asks first, and the question names what's at stake** — one file by name,
  or a count for a group. It's the only thing switchboard does that can destroy
  work nothing else has a copy of: a modified file that's been committed can
  always come back, but a brand-new file you discard is simply gone. If git
  refuses anything, you get **git's own words**, because that's the message that
  tells you what to do about it.

- **You can stage part of a file.** Press **⊞** on an unstaged row and you get a
  list of that file's separate changes — *"From line 42 — +6 −2"* — each with its
  own **＋**. Stage one and the file appears under both *Staged changes* and
  *Changes*: the part you picked is ready to commit, the rest isn't. **Nothing on
  disk is touched** — this only changes what git has recorded as ready, which is
  why it needs no confirmation. Picking individual *lines* isn't here yet; these
  are whole blocks of change.

- **You can commit.** There's a message box and a **Commit** button above the
  filter. The button tells you what it will capture — *"Commit 3 staged files"* —
  and is switched off until it can work, saying which of the two things is
  missing. **Ctrl+Enter** commits without leaving the box; plain Enter makes a new
  line, because commit messages often have more than one. **If the commit doesn't
  happen you keep your message.** Behind a **⋯** are three options on that one
  commit — never a second button that also commits: amend the last commit (which
  rewrites it, so when it's on the button changes its own words and a note
  appears), add a Signed-off-by line, and skip the project's commit hooks.
  **Your project's hooks run.** If you have a `pre-commit` that formats or lints
  or tests, it runs exactly as it would if you'd typed `git commit` yourself —
  and if it fails, the commit doesn't happen and **you see the hook's own
  output**. That's deliberate and it's different from everything else switchboard
  does with git: when it *reads* your project, which it does constantly without
  being asked, it refuses to let the project run any program at all. A commit is
  something you pressed a button for.

- **And you can fetch, pull, push and start a branch.** The branch line's ahead
  and behind counts now have buttons beside them: **⟳** to ask the remote what's
  new, **↓** to bring commits down, **↑** to send yours up. ↓ and ↑ are absent
  rather than greyed when there's nothing to do, and they all switch off while
  they're working, because these are the only things switchboard does that talk
  to another machine. **Pull only fast-forwards:** if your branch and the remote
  have both moved it says so and changes nothing, rather than starting a merge
  there's no screen here to finish. A branch you've never pushed gets an extra
  **↑** — *"Publish this branch"* — but only after git has said that's what's
  missing, as a second deliberate press. On the **History** tab every commit row
  has a **⑂** to start a new branch at that commit. Your credentials work as they
  always do — switchboard only stops git asking for a password on a terminal that
  doesn't exist, and doesn't touch your keychain, Credential Manager or SSH key.
  **There's deliberately no force-push:** it can destroy commits on the remote
  that exist nowhere else, possibly somebody else's, and no confirmation box
  makes that safe.

- **There's a Files tab now — the session's folder, right there on the card.**
  It sits between **Changes** and **History**, and it shows what's actually in
  the folder the session is working in: click a folder to open it, click a file
  to read it in the app. The keyboard works too — arrows to move, → and ← to
  open and close a folder, Enter to open a file. One thing worth knowing: **the
  list doesn't update by itself.** If Claude writes a new file while you're
  looking at the tab, press **Refresh** — or just switch away and come back,
  which re-reads it for you. It won't rename, delete or move anything; it's for
  looking and opening. Very large folders show their first 500 entries and say
  so rather than trailing off, `.git` is left out, and shortcuts are shown but
  not followed — the tab stays inside the session's own folder and won't browse
  out of it.

- **You can now ask for a feature from inside the app.** **Help ▸ Feature
  request…** opens a box: an optional title, and one big field for what you'd
  like switchboard to do. Then you choose how it reaches us — it opens your own
  email program with the address and your words already filled in, or your own
  browser on the project's new-issue page, already filled in the same way.
  **Nothing is sent from switchboard.** All it does is write the message out for
  you and hand it to a program you already use; you read it, change anything you
  like, and press send there — or close the window, in which case nothing was
  sent at all. Only what you type is included: no logs, no files, nothing about
  your sessions. The ticket option needs a GitHub account with access to the
  project's tracker, which is private; if yours doesn't have it, your browser
  shows GitHub's sign-in page, nothing in the app breaks, and the email option
  is one click away.

- **You can turn the document viewer's outline off.** Long Markdown files get a
  list of their headings down the left of the viewer, and until now there was no
  way to say you didn't want it. There is now an **Outline** button in the
  viewer's toolbar, next to `Rendered | Source`: press it and the outline goes,
  with its width handed back to the document you are actually reading. Press it
  again and it comes back. The app remembers which way you left it — across
  every document you open, and after you quit and come back. It is one setting
  for the whole app rather than one per file. The button greys out when there is
  no outline to hide — a short document, the **Source** view, a file the viewer
  can only name — so it never looks broken, and in a pane too narrow for an
  outline at all the viewer still decides that for itself, as it always has.

- **Sessions can now take a note off the shared board.** The board your sessions
  leave notes on has a limit on how many notes it can hold, and until now
  nothing could ever come off it — once that limit was reached, every new note
  was refused for as long as the app stayed open, and the only way out was to
  quit. A session can now remove a note it no longer needs, which frees the room
  again. Removing is permanent and can't be undone, and any session can remove
  any note — the same reach they already had to overwrite one. The session doing
  it is told exactly which note went and who had left it, so a mistake is
  visible rather than silent. And a session that later goes looking for a note
  that was taken off is told that it was, and by whom — without that it would
  have been told the note simply hadn't been written yet, and could have sat
  waiting for something that was never coming.

### Fixed

- **A file in a merge conflict was invisible.** It wasn't listed in the Changes
  tab and it wasn't counted in the card's changed-files badge — at the one moment
  you most need to know which files are in trouble. git reports an unmerged file
  on a line of its own and the app only ever read the three other kinds. Conflicts
  now get their own group at the top of the list.

- **The per-file line counts silently vanished for any session opened on a
  subfolder of a project** — a package inside a monorepo, or just any
  subdirectory. git reports the two sets of paths relative to different places,
  and they only agree when the folder happens to be the top level, so every
  `+12 −3` quietly disappeared with no error anywhere. The only symptom was
  absence.

- **The Files tab's git badges didn't appear if your project folder was reached
  through a shortcut.** A symlink, a Windows junction, or a short `PROGNA~1`-style
  path meant the badges were keyed to one spelling of the folder and the files to
  another, so none of them matched and the tab drew nothing — with no error.

- **⚠️ A project could make switchboard run a program of its choosing, twice
  over.** Reading a project's commit history turned out to be one way: two lines
  in the project's own git config and git launches whatever they name, once per
  signed commit, while reporting complete success. And the guard that stops a
  project doing the same thing through a file filter was only being applied when
  the app *read* the project — so staging a file ran it too, and staging is the
  command that most certainly reads file contents. Both are closed, both were
  measured rather than argued, and each one's test proves the hole was real before
  proving it's shut. This is the same kind of problem as the one fixed in 0.8.8x:
  a session that can edit files shouldn't be able to get the app to run something
  for it.

- **A project could make a thousand-commit history report "no commits yet".**
  Two more lines in its own config, and git writes its log in an encoding the app
  couldn't read — while exiting successfully, so nothing looked wrong. The History
  tab would have told you your project had no history at all.

- **A single commit message could freeze the whole app for 48 seconds.** One
  message with a long run of trailing spaces was enough. Found by review before
  anyone hit it.

- **Typing in a long conversation keeps up with you again.** In a session with
  hundreds of messages, letters used to pause and then arrive in a clump,
  especially on a slower machine. The reason was that the app was re-measuring
  the entire conversation every time anything in the panel changed — including
  every single keystroke — even though almost all of it was scrolled out of
  sight. It now skips the parts you can't see and remembers exactly how tall
  each one was, so the scroll bar, the "jump to latest" button and your reading
  position are all still right to the pixel. Measured on a 400-message
  conversation with the processor deliberately slowed to a quarter speed: the
  work behind each keystroke dropped from 28ms to 7ms, and every keystroke now
  lands within a single frame instead of taking two and a half. Nothing about
  the conversation looks different — it just stops stuttering.

- **A keyboard shortcut that can't be used right now tells you why instead of
  doing nothing.** Plenty of shortcuts only make sense some of the time —
  pinning needs a session to pin, and "go to the next session that needs you"
  needs one to be waiting. Pressing one of those used to produce absolutely
  nothing: no sound, no message, no change on screen, which is impossible to tell
  apart from a shortcut that has broken. If you use a screen reader that was the
  whole of what you got. Now it says why, in the same words the command list
  already shows beside the greyed-out entry — *"No session is focused"*,
  *"Nothing is waiting on you"*. This is every shortcut in the app, not a chosen
  few. Mistyping a shortcut still stays completely silent: a key nothing is bound
  to isn't a shortcut that can't be used, and holding a key down says it once.

- **The four commands that resize a session from the command list now say what
  they did.** *Collapse session to a strip*, *Stack session with the tabbed
  sessions*, *Expand session to its full card* and *Hide session* have no
  shortcut of their own, so the only way to use them is to open the command list,
  type a title and press Enter — and doing that gave you no confirmation at all
  that anything had happened to a card you may not be able to see. They now read
  out where the session ended up, exactly as the `Ctrl+Shift+↑`/`↓` shortcuts
  have since the last release, and a command that changed nothing says so
  (*"trading-app is already hidden"*). **Hiding** says one thing more, because
  from the keyboard it's the one step you can't simply reverse: you hear
  *"trading-app hidden, still running — use Go to trading-app in the command list
  to bring it back"*.

- **The four buttons under the prompt box now look like buttons.** The row that
  carries the autonomy mode, the model, **Compact** and **Clear** was drawn with
  a hairline outline that all but disappeared against the panel behind it — on
  the dark theme especially, it was hard to tell there was anything clickable
  there at all. Each of the four now sits in its own small filled box with an
  edge you can actually see, and hovering over one lights it up. The model
  button was also the odd one out in colour: it was permanently painted in the
  shade the row uses for a button you *can't* press, which made the one control
  most likely to be missed the faintest thing on the row. All four are written
  in the same colour now, and fading means what it says — a button is dimmed
  only while it genuinely can't be used.

- **The conversation no longer gets squeezed to nothing when a permission is
  waiting.** In a short session pane — a small pop-out, a four-way split, a
  splitter dragged up — a permission request arriving under a long prompt left
  the conversation about a line tall, with the prompt box holding on to room
  the column no longer had. The box now works out its limit against the bar
  that is really there rather than the one it briefly squashed, so the
  conversation keeps a usable strip above it. The same fix covers a bar that
  grows where it stands: click **Deny with feedback…** and the box makes way
  for the field instead of ignoring it. In a pane too short for all three, the
  prompt box still keeps one line and the answer buttons stay on screen — the
  conversation is what yields, as before.

- **`/usage` can no longer overwrite an answer that was left unfinished.** When
  a reply ends without being properly closed off — stopping one part-way is the
  way you'd most likely cause it — running `/usage`, `/cost` or `/context` next
  could replace that half-finished answer with the numbers, in the same spot,
  instead of adding them underneath. Text you had already read would simply turn
  into something else. They are now always separate replies, in the order they
  happened.

### Changed

- **When the app records a slow minute, it now says enough to act on.** Those
  lines already noted how hard the app was working; they now also record **how
  long it had been since you last touched the keyboard or mouse**, how much
  memory the app was using, and — when it can tell — whether the time passed
  because something was blocking or because the machine itself had stepped away.
  The first of those matters more than it sounds: a pause while you were away
  and a pause while you were typing used to look identical afterwards, and on a
  laptop that sleeps they are easy to confuse. The performance summary also now
  shows **what the app was holding during its worst pause** — how many sessions
  were mid-reply, how many conversations were loaded, how much was on screen.
  Nothing new leaves your machine: this is the same local log and the same
  report you choose to send.

- **The app asks the system for its process list less often when the system is
  struggling to answer.** That count is how a pile-up of leftover processes gets
  spotted, so it is still taken — but on a busy machine it was being asked for
  every minute and sometimes taking half of one, which is a diagnostic adding to
  the problem it is there to describe.

- **The note saying `/usage`, `/cost` and `/context` don't show their output has
  been withdrawn from the manual and from v0.8.100's release notes.** It was
  never true. Those commands have printed their answers in the conversation all
  along; the warning was written ahead of a change that turned out not to affect
  them. If you have been running them in a separate terminal because of that
  note, you can stop.

## 0.8.101 — 2026-09-29

### Fixed

- **One session's words can no longer reach into another session's files.**
  When you mention a session with `@Name`, drag a context chip, or let one
  session send a message to another, the text that arrives was being read for
  file references — so an ordinary `@types/node` sitting in somebody else's
  transcript could quietly attach a file, or list a whole folder, in *your*
  session. Any `@` inside text that came from elsewhere is now marked so it is
  read as a word rather than a path, the word itself stays readable, and the
  session is told plainly that those paths belong to the other folder. Nothing
  you type yourself is changed.

### Changed

- **A mentioned session's output now folds up inside your own message.** Send a
  prompt that mentions `@Another Session` and the conversation shows a single
  **Context from Another Session** row you can click open, with your actual
  question underneath it instead of buried under pages of somebody else's
  transcript. Only context switchboard itself added is folded: text that merely
  *looks* like it — pasted, or typed by hand — stays on screen exactly as you
  sent it. Folding is remembered for as long as the app is running; reopen it
  later and those older messages show in full again.

## 0.8.100 — 2026-09-28

### Added

- **"Approve all in this file", and a way to take a standing approval back.**
  When a session asks to change a file, the review bar now offers **Approve all
  in this file** beside **Allow**: it allows this change and every later change
  that session makes to *that one file*, without asking again. It only appears
  when the request names a file — a shell command has nothing to scope it to.

  **And there is finally a way out.** The card's **⋯** menu has a **STANDING
  APPROVALS** section listing everything this session has been told it may do
  without asking — the new per-file approvals *and* **Allow all (this session)**,
  which until now could not be taken back at all: once clicked, it held until the
  session restarted. Each line has a **✕**. Taking back the blanket one leaves
  your per-file ones alone, and vice versa.

  A small dot on the **⋯** button means something is standing. It matters because
  a session under "Allow all" cannot ask you anything, so "it hasn't needed me"
  and "I told it not to bother me" otherwise look identical.

  Standing approvals last as long as the running session. Restart it, or close and
  reopen the card, and it asks again from scratch. Nothing is written to disk.

- **You can now tell a session *why* you said no.** Beside **Deny** on the review
  bar there is a **Deny with feedback…** button. It opens a small box under the
  diff, the cursor already in it; type your objection and press **Enter**. Your
  words go back with the refusal, so instead of a wall Claude gets a correction —
  *"wrong directory, that's generated"*, *"use the test fixture, not the real
  config"* — and carries on from there rather than stopping to ask what you meant.

  **Shift+Enter** starts a new line, **Esc** closes the box and answers nothing.
  There is a 500-character limit with a counter as you approach it. Plain **Deny**
  is unchanged and still one click — you never have to explain yourself.

  The same button is on each held request in the **Events** drawer. It is
  deliberately *not* on the shared card you get when several sessions ask the same
  thing: one explanation cannot honestly stand in for several different requests.

- **An approval request now shows you a real diff.** When Claude asks to change a
  file, the review bar draws the change the way the **Changes** tab does — proper
  colours, syntax highlighting, and the changed parts marked — instead of two plain
  before-and-after boxes. The button on the right switches between **Side by side**
  and **Inline**, and it's the same setting as the Changes tab's, so you set it once.

  **Two things you could not see before.** Several changes to one file are now shown
  as separate changes in the order they will be applied, each labelled *change 2 of
  5*, rather than run together. And nothing is quietly cut short: a request used to
  be trimmed at about 1,500 characters with a **…** on the end, and now you get the
  whole thing — with, in the rare case that a request is enormous, a line under the
  diff saying exactly how many lines, characters and changes are missing.

  Shell commands and other one-sided requests keep the simple boxes. There is no
  diff to show for a command, and an editor would tell you less than the plain text
  does.

  If the diff cannot draw for any reason, the older boxes come back and the request
  is still answerable — a body that fails must never cost you the ability to answer.

- **You can hand a session's work to a fresh session in a role you pick.** A
  card's **⋯** menu has a new **Dispatch…** entry, and the command palette has
  one entry per role. It opens a box where you choose who gets the work — **Code
  Reviewer**, **Doc Writer** or **PR Author** to start with — say in one line what
  the work was meant to do, and optionally what "done" looks like. A new session
  appears named after the role, with its first message already written: you don't
  type anything to start it.

  **A Code Reviewer deliberately does not get your conversation** — only the
  change itself, the task and your criteria. That is the point of it: a reviewer
  that has to work out what a change is for notices the thing you both assumed,
  where one that inherits your reasoning just agrees with you. It also cannot edit
  your files. Doc Writer and PR Author do get a briefing — the goal, the decisions
  and the files touched — because you cannot write documentation from a diff alone.

  **Read the task line before you send it.** It is filled in from the first thing
  you typed in that session, which for a session you started from a slash command
  is often something like *"do it."* — true, and no use to a reviewer. One sentence
  of your own is worth more than everything else in the box. The two text boxes
  appear for Code Reviewer only, because it is the only role that gets nothing but
  the change itself; the other two are handed what your conversation already
  recorded, so there is nothing for you to type.

  What a dispatched session is: **an ordinary session**, with its own card, its
  own conversation and its own permissions. Close the original and it carries on.
  What it is not, yet: nothing dispatches on its own — every dispatch is a button
  you pressed.
- **And the findings come back.** When a dispatched session finishes, a row
  appears in **Events** on the card that *sent* it, showing which role finished
  and the first line of what it wrote. **Inject findings** puts the whole report
  into that session's message box, marked as coming from the session that wrote
  it — and **does not send it**: you read it, edit it if you like, and press
  Enter, exactly as with anything else one session passes to another. **Open it**
  takes you to the reviewer instead.

  The row does not count the findings, and that is deliberate: a review is prose,
  different runs enumerate their points differently, and a number printed there
  would sometimes be wrong. You get the reviewer's own opening line, which is
  always true. You also get a row when there is nothing to inject — a session
  that stopped early, or finished without writing anything, says so rather than
  leaving you waiting for a review that is not coming.

  Once you have used it the row says where the findings went — waiting in your
  message box, or sent straight in — and the button goes, so the same report
  cannot be handed over twice. If the hand-over does not work, the row tells you
  why and **keeps** the button: a click that landed badly never costs you the
  findings.

  Closing the *reviewer's* card is safe: the report is held by the app and the
  button keeps working. Closing the *sending* card takes its waiting findings
  with it, since there is nowhere left to put them.
- **A dispatched session sits under the one that sent it, and tidies itself up.**
  In the sessions list it now appears indented with a small ↳ in front of its
  name, under the session it came from, and the indent survives a restart. It is
  still an ordinary row — click it, rename it, drag it, pin it, jump to it with
  **Ctrl+1–9** — and the numbering counts what you see. Close the sending session
  and its reviewer simply becomes a top-level row rather than an arrow pointing at
  nothing.

  By default the card also **closes itself thirty seconds after you have taken its
  findings**, or as soon as it turns out there were none. Five things keep it open
  regardless: findings you have not taken yet (including any owed to *it*, if it
  dispatched a session of its own), a pin, carrying on the conversation, an unsent
  message in its box, and a crash — a session that died keeps its card, because the
  card is the only place the reason is. **Settings → Advanced → Finished
  dispatched sessions** offers close straight away, close after half a minute, or
  leave it open. Closing is closing — the conversation is still
  re-openable from history, but there is no browsable archive of dispatched
  sessions yet.
- **Clear and Compact are one click away.** The row under the prompt box — the
  one with the autonomy and model chips — now has **Compact** and **Clear**
  buttons, so restarting or summarizing a session's conversation no longer
  means opening the card's **⋯** menu first. Clear still asks you to confirm,
  and the question now appears in the row itself. The menu entries stay exactly
  where they were.

- **Terminal mode is gone for good, and with it the last thing that could ask
  you a question twice.** The Terminal tab and its ⋯-menu switch went a week
  ago; the terminal underneath them has now been removed as well. Every session
  talks to Claude Code directly. Your cards, conversations and history are
  untouched, and there is nothing to turn on.

  **What you actually lose:** Ctrl-R history search, vim mode, and anything else
  that only exists as a full-screen terminal interface. If you need one for a
  piece of work, run `claude` yourself in that folder — same CLI, same
  conversation. One gap has no route inside the app at all: **approving an MCP
  server a project defines in its own `.mcp.json`**, which Claude Code offers
  only in its own picker. Run `claude` in the folder once and answer it there.

- **⚠️ You will be asked to approve fewer things under `✎ auto-edit`.** This is
  the one change here worth a minute of your attention.

  Switchboard used to keep its own list of which tool calls to stop for, and that
  list was deliberately stricter than Claude Code's: under **auto-edit** it
  brought you *every* shell command, including the in-folder housekeeping Claude
  Code waves through on its own — `mkdir`, `touch`, `mv`, `cp`, `rm`, `sed` —
  and under **ask** and **auto-edit** it also stopped for reads outside the
  session's folder. That list rode on the old terminal mechanism and went with
  it. **Claude Code now decides what you are asked, and you get exactly what you
  would running it yourself on that mode.**

  If **auto-edit** felt safe partly because of that extra layer, use **ask**
  instead — it stops for every tool call and has not changed.

- **Plan-mode sessions now show you their permission questions.** They were the
  one mode switchboard deliberately stayed out of, because answering in-app would
  have overridden Claude Code's own plan-mode write block. Answers no longer work
  that way, so the block stands whatever you click and there is no reason to leave
  you out of the loop. Plan mode is still read-only.

- **✅ CORRECTION (2026-09-29): the warning that stood here was wrong, and
  nothing is missing.** This release originally warned that the answer to
  `/usage`, `/cost` and `/context` would not appear in the conversation. It does,
  and it always did in this release — the warning was written from a prediction
  about a change that was still being built, and the prediction did not come
  true. Those three commands print their answers in the conversation like any
  other reply. You do not need a terminal for them.

  The text is corrected rather than deleted because this release's notes are
  shown inside the app, and anyone who read the warning should be able to find
  out what happened to it. Nothing about the software changed to make this true;
  it was true on the day this version shipped.

  *(There were two warnings. The other was about what sub-agents said, and that
  one was real and is fixed in this same release — see "A session's helpers are
  back in the conversation" above.)*

- **The auto-trust / ask-trust chip has been removed from the title bar.** It had
  been greyed out since nothing could ask you the trust question, and its tooltip
  pointed at Terminal mode. Switchboard still does not answer that question on
  your behalf — a folder it has run in stays un-answered, and Claude Code will
  ask you the first time you run it there yourself.

### Fixed

- **A session's helpers are back in the conversation.** When Claude hands a piece
  of work to a sub-agent, that helper's work appears indented behind a dashed
  line with a caption saying which helper is talking — and for about a month it
  did not appear at all. A session that delegated showed a quiet gap where its
  helpers' part should have been, then carried on with the main reply.

  The cause was one switch doing two jobs. When switchboard changed how it reads
  a conversation, it told the old reader to stand down — and that reader was also
  the only thing picking up the helpers, which the new one does not carry.
  Nothing was lost while it was gone: Claude Code recorded all of it, and it is
  those recordings the captions are read from again now.

  **Reopening a session brings its helpers' history back too**, which it never
  did on this path. One thing to expect: in a restored conversation their work
  appears at the end rather than back at the moment it happened, because the
  recordings are read in a different order from the main conversation. Anything
  that happens from then on is in order.

- **A refusal no longer reads like something being broken.** Every denial — with
  or without feedback — now tells Claude plainly that a person decided this, that
  it is not a sandbox restriction or a glitch, and that it should not retry or go
  looking for another way round. Without that, a denial can read as an obstacle to
  solve: Claude announces it is being blocked by something, reaches for a different
  tool, then a third, and eventually does the thing you refused. That wording
  existed and was lost when the Terminal transport was removed; it is back.
- **The permission bar now shows you what a file write would actually put on
  disk.** When Claude asked to write a whole file, edit several places in one
  go, or change a notebook, the bar named the file and stopped there — so
  **Allow** on the most far-reaching kind of request was the one you could see
  the least about. Those now show their contents: a whole-file write shows what
  it would write and how many lines that is, a multi-part edit shows each
  before-and-after with a count, a notebook change shows the new cell. A request
  switchboard has no layout for — including any tool added after your copy was
  built — now lists its settings one per line instead of showing nothing at all.
  Content too long to fit is cut off with a **…** so you can tell the difference
  between a short file and the first page of a long one. Both places that ask
  you — the bar inside the card and the band that appears when several sessions
  ask at once — show the same thing.
- **Three shortcuts that rearrange the window now say what they did.**
  `Ctrl+Alt+P` (pin), `Ctrl+Shift+↑`/`↓` (how much of a session is on screen)
  and `Ctrl+Alt+↑`/`↓` (a session's place in its group) were confirmed only by
  what you could see — the row hopped, the card folded, a pin appeared. Each now
  reads out what happened: *"trading-app pinned"*, *"trading-app collapsed to the
  strip"*, *"trading-app is now 2 of 5 in Backend"*. You are told where the
  session actually ended up rather than what the key asked for, and a shortcut
  with nowhere to go says so — *"trading-app is still 1 of 5 in Backend"* —
  because silence is indistinguishable from a shortcut that has stopped working.
  Two things unchanged: these still act on the session you're in, so one that has
  collapsed out of the workspace is out of their reach until you bring it back;
  and doing this from inside a popped-out session still acts on the main window,
  so that is where the announcement lands.
- **Background jobs no longer report back as if you had typed it.** When work
  Claude left running in the background finishes or has something to report, the
  conversation used to show a **New prompt** divider over a block of raw code
  nobody wrote. Those now get their own compact **Background task** row: the job's
  own one-line summary, a word saying how it went (completed, failed, stopped, or
  event), and click-to-expand for everything it actually sent. The turn markers you
  scan a long session by now only ever sit above things you really said. **quiet**
  hides these rows along with tool activity; `Ctrl+F` still finds them.
- **The prompt box's autocomplete now talks to screen readers.** Typing `/` or
  `@` opens a list that says which list it is and how many entries it has, then
  reads out each row as you arrow through it. Before, the highlight was a colour
  and nothing else, so the list existed only for people who could see it. Your
  cursor still stays in the prompt box throughout, exactly as before.
- **A saved GitHub token now switches update checking back on.** If you paste a
  token into Help ▸ Report a problem… on a machine without the GitHub
  command-line tool, update checks and downloads use it too — previously the
  token filed problem reports perfectly well while updates went on saying this
  machine had no credentials for the release list. Use **Check for updates…**
  once after saving; the next automatic check picks it up on its own.
- **An approval pop-up outside the app now actually has its Allow and Deny buttons.**
  When a session asked permission while you were looking somewhere else, the desktop
  notification went out with no buttons on it, and clicking it did not take you to the
  question — you had to find the card yourself. It was being built a fraction of a
  second before the request it was about had been registered, so it had nothing to
  attach them to. Both buttons are back, and clicking the body of the toast raises the
  right session.

- **A busy session keeps up with itself again.** When Claude was working flat out, the
  conversation could quietly stop scrolling to the newest message — you'd look back and
  find output had been piling up below the fold without your having scrolled anywhere.
  The cause was a click: expanding a tool box, pressing **Copy**, or just clicking in the
  conversation was briefly treated as if you had scrolled away, and while output was
  arriving fast that was enough to unstick the view. Now only actually moving the view
  counts as moving the view.

- A session card no longer keeps a task label describing a conversation it
  could not reopen. If the conversation is gone from disk and the session has
  to start fresh, the card goes back to **+ task label** and your next prompt
  names it again — previously it wore the old name permanently, and nothing you
  typed afterwards could change it. A label you typed yourself is untouched.

### Internal

- **switchboard no longer ships any native code.** Deleting the terminal removed
  `node-pty` and the three `@xterm/*` packages, which were the only things
  requiring a compiled binary. There is no `postinstall` rebuild step, no
  per-platform native module in three CI matrices, and nothing unpacked outside
  the app archive. Installs are smaller and faster, and a class of
  "failed to load native module" startup failure is now impossible.

- **Groundwork for handing a job to a fresh session.** switchboard now knows what
  a *role* is: a saved target you will later be able to hand work to — a name, the
  instruction it starts with, how much freedom it runs with, its own colour, and,
  the part that matters, **how much of your work it is told about**. Three come
  built in — Code Reviewer, Doc Writer, PR Author — and they live in the app
  rather than in your settings file, so they improve when you update and editing
  one gives you your own copy instead of overwriting it. Roles you write yourself
  are saved with your workspace and are in every way equal to the built-in three.
  Nothing to click yet; the button that uses them comes next.
- **And what each of those roles will actually be told.** The three amounts a role
  can be given are now real documents. *Clean-room* hands over the change itself
  and the job it was for — and deliberately nothing else: none of the thinking,
  the false starts or the back-and-forth, because a reviewer who inherits your
  framing reviews what you meant instead of what you wrote. If there is no change
  to show, it says so plainly rather than handing over a blank. *Briefed* sends
  exactly the handoff you already get when you drag a session's context chip — the
  goal, the instructions along the way, the plan and the files touched. *Full*
  hands over the whole conversation, and only works if you have switched on **Fork
  sessions** in Settings ▸ Advanced and the other session runs on the same AI
  tool; otherwise it tells you which of those two is in the way. Still nothing to
  click — the button comes next.

### Fixed

- **A handed-over session summary no longer quotes the AI back to you as if you
  had said it.** When a conversation runs out of room, Claude writes its own
  recap of everything so far and the conversation continues from that. Dragging
  such a session's context chip could put that recap under **Goal** — the AI's
  summary of your work presented as the thing you asked for — or list it among
  the instructions you gave along the way. It is now left out of the handoff
  altogether, so what you hand another session is your words and its actions,
  and nothing it wrote about itself.

## 0.8.99 — 2026-09-23

### Added

- **See what you missed while it was quiet.** When quiet hours hold
  notifications back, the Events drawer now opens with a summary of them: how
  many were held, across how many sessions, and the most recent few by name and
  time. Each line names the session as it was called at the time, so a session
  you've since renamed or closed still reports last night correctly. Press
  **Clear** when you've read it — just opening the drawer doesn't clear it, so
  you can't lose the digest by glancing in for something else. It appears only
  when something was actually held.
- **Find out why it feels slow.** Press `Ctrl+Shift+P` and pick **Show
  performance summary** for how long typing, switching sessions and opening
  things actually took — as p50, p95 and the single worst one, because an
  average hides exactly the stutters you noticed. Underneath: how often the app
  was too busy to redraw, and whether background work was blocking it. It is
  measured all the time and costs nothing worth mentioning.
- **Record the detail when you want it.** **Settings ▸ Diagnostics ▸ Detailed
  performance capture**, off by default, additionally records every keystroke:
  how long the character took to appear, how big the conversation was, and
  whether anything measured the page layout while you typed (that should always
  be zero). It writes one file you can send on. Everything stays on your
  computer — durations and the names of actions only, never what you typed, any
  file name, or anything from a conversation. One thing it does not see yet: a
  session in its own pop-out window.
- **Send the numbers with a bug report.** **Help ▸ Report a problem** now
  carries the performance summary in the report itself, so a report about
  sluggishness is useful the moment it arrives instead of after someone asks for
  a file. The zip carries a readable copy of its own, plus the detailed capture
  if you have been recording one — so it explains itself on another computer
  with no app needed.

## 0.8.98 — 2026-09-22

### Added

- **Answer permissions straight from the Events drawer.** A session waiting
  for permission now shows **Allow**, **Allow all** and **Deny** right on its
  entry, so you can clear several waiting sessions without opening any of
  them. Your place in the session you're working in doesn't move.
- **See a session's questions in the Events drawer.** When Claude has asked a
  session one or more questions, its entry says how many are waiting and
  expands to show them with their choices. **Answer in session** takes you to
  the session to pick.
- **Filter the Events drawer.** **All**, **Needed** (only what's still waiting
  on you) and **By session** (the same order as your Sessions list) sit under
  the drawer's heading.

### Changed

- **Sessions shut down more gently.** Closing or restarting a session now asks
  Claude to finish up before stopping it, instead of cutting it off. Quitting
  switchboard does the same for every open session, which can add up to about
  three seconds to closing the app while a session is mid-answer.
- **The log keeps count of leftover programs.** Once a minute, switchboard's
  log now records how many programs are running on the machine and which ones
  are most common. If something starts piling up, the log will say what it is.

## 0.8.97 — 2026-09-21

### Added

- **Settings is in the File menu.** **File ▸ Settings…** sits right under
  **Open File…** and opens the same Settings window as **Ctrl+,**, so you can
  find it by browsing the menu bar. It works even while you're typing in a
  prompt box.

### Fixed

- **Typing works again after you cancel a "close this session?" question.**
  On Windows, answering one of the app's pop-up questions (closing a session,
  closing all sessions) could leave the prompt box taking clicks and paste but
  not typing, until you switched to another program and back. The keyboard now
  comes straight back when the question closes.

## 0.8.96 — 2026-09-21

### Changed

- **You can tell which tab is open at a glance.** With several sessions
  docked side by side as tabs, the open one and the bar right under it are now
  shaded in that session's own colour and read as one piece. The open tab's
  name is bold, and the other tabs fade back into the strip. With a split
  layout, every group's open tab is shaded, and the one you're working in is
  also bold.

- **The session's name is no longer repeated in the bar under its tab.** The
  tab already says it. The bar now shows the session's badge and its task
  label, or **+ task label** if it doesn't have one yet (click it to type
  one).

## 0.8.95 — 2026-09-21

### Changed

- **The update box tells you everything you missed, not just the newest
  release.** If you skip a release — say, going from 0.8.92 straight to 0.8.94
  — the notes now cover every version newer than yours, newest first, each
  under its own heading. Before, you only saw the newest one's notes, even
  though the update installed all of it.

- **Installing an update shows a progress window.** After you press
  **Update**, switchboard.ai closes and a small **"Installing, please wait…"**
  window appears until the new version reopens — instead of half a minute with
  nothing on screen. Still no wizard and nothing to click.

  Both of these take effect from the update *after* this one: they change how
  the version you are running handles an update, so the first update that
  shows them is the one you install while already on 0.8.95.

## 0.8.94 — 2026-09-21

### Fixed

- **Report a problem: the Send report button looks like a button again, and
  sending closes the dialog.** It was drawing as a black outline with black
  text, which looked disabled, and pressing it left the dialog open with any
  result line hidden below the form. It is now the usual green button. A report
  that goes through closes the dialog (a GitHub issue also opens in your
  browser). One that fails stays open with the reason next to the button. The
  form also no longer scrolls sideways, and a zip that could not be written is
  no longer described as "ready".

## 0.8.93 — 2026-09-21

### Added

- **Task labels have room to be read, and you choose how much.** Labels get up
  to **three lines** now, on the cards and in the sessions list, and Claude is
  asked for a fuller phrase to fill them — a session no longer has to explain
  itself in six words trimmed with an ellipsis. If you run a lot of sessions and
  want the density back, **Settings ▸ Appearance ▸ Task label size** offers Full
  (three lines, the default), Medium (two) and Compact (one line, exactly how
  labels looked before).

- **A Settings window — `Ctrl+,`.** Everything you set once and forget is in one
  place now: theme, language, task label size, quiet hours, phone push and
  webhooks, the experimental fork switch, and the two automatic checks (updates
  and Anthropic's status page). It is one scrolling window in three sections,
  with no Save button — every control takes effect the moment you touch it, and
  you can watch the window behind change as you do. The separate Quiet hours,
  Phone push and Task label size dialogs are gone; the palette commands that
  used to open them now open Settings scrolled to the right part of it, so
  `Ctrl+Shift+P` → *quiet hours* still works.

- **When Claude asks several questions at once, the panel walks you through
  them.** Picking an answer on a pick-one question moves straight on to the next
  question you haven't answered — one click each — and puts the keyboard focus
  there too. It stays put when you tick **Other** (so you can type), when you
  tick boxes on a pick-several question, and after the last one (it never sends
  for you). A new **Next question** button, first in the row before **Send
  answer** and **Don't answer**, does the same move on demand. A single question
  looks exactly as before.

### Changed

- **A question you're about to skip says "skipped" instead of being crossed
  out.** On a multi-question panel, once you've answered one, the tabs of the
  unanswered ones used to go dashed with a line through the name — which looked
  like a display glitch. They now simply show the word *skipped* after the name.

- **The title bar fits again.** At a 1024-wide window it was overflowing badly
  enough that the whole page scrolled sideways and about eleven controls were
  off screen. Eight of them moved into the new Settings window — the five theme
  buttons, the two language buttons, and **⑂ fork sessions** — and the row now
  fits with room to spare.

  **The fast off-switches deliberately stayed on the bar**: task labels, session
  sounds, spoken announcements, notifications and folder trust. Those are the
  ones you need to turn off *right now*, mid screen-share, without opening a
  window to find them.

- **The About panel is shorter.** Its three "there was nowhere else to put this"
  rows — phone push, quiet hours, task label size — are one **Settings…**
  button, and the two tick boxes (automatic update checks, Anthropic status
  checks) moved to Settings ▸ Advanced. **Check for updates…** stays in About:
  that one acts on the build you are looking at, which is what About is for.

- **A session's state now sits beside its name in the sessions list, so the
  task label keeps its own space.** The row used to show either the label or
  the state and never both — so a session that needed you lost its label at the
  one moment you most want to know which piece of work is asking.

- **Task labels now name themselves the moment you send your first prompt, and
  Claude's labels are on by default.** Previously a new session sat blank until
  the AI label arrived — and if you had not switched AI labels on, potentially
  for ever. Now the card takes its name from your prompt straight away (free, no
  model call), and Claude replaces it with a better one when the turn finishes
  and keeps it up to date as the work moves on. **The ✨ AI labels setting is on
  by default now**, so the labels chip starts there and clicking it steps to the
  free conversation title, then to labels off. A session opened with a slash
  command is named after the command rather than showing markup. As before,
  **anything you type yourself is never overwritten**, and an existing label is
  never replaced by the instant one — it only ever fills a blank.

## 0.8.92 — 2026-09-20

### Added

- **Claude can write your task labels, and keep them up to date.** Sessions
  already borrow the name Claude gives the conversation, but that describes how
  a session *started* — not much help by the afternoon, when the one that began
  as "fix the login redirect" is three jobs further on. The **🏷 auto labels**
  chip in the title bar now has a third setting: click it once and it reads
  **✨ AI labels**, and switchboard asks Claude to read what each session has
  actually been doing and write a short label for it, then write a new one as
  the work moves on. (A click after that hides labels entirely, as before.)
  **It is off until you choose it, because it is the one
  thing in switchboard that spends your Claude subscription** — and it is
  careful about when: only when a session finishes a turn, only when the
  conversation has actually grown, at most once every ten minutes per session,
  and never two at once for the same session. An idle session costs you nothing.
  Anything you type still wins — type a label while it is thinking and your
  words are kept. If it fails, the label you had simply stays. The check runs
  with **no tools at all**: it cannot run commands, change files, or reach your
  other sessions.

### Changed

- **The Terminal tab is gone, and so is the option to switch a session to it.**
  Every session now talks to Claude Code directly, which is how they have all
  been running for a while — permission requests arrive in the card instead of
  escaping into a terminal prompt, and `/model` and `/mcp` have panels of their
  own. If you had a session set to Terminal mode it moves across on the next
  start; its conversation and history are untouched. What genuinely goes with
  the tab is **Ctrl-R history search** and **vim mode** — for those, run
  `claude` yourself in a terminal on the same folder. The `` Ctrl+` `` shortcut
  that toggled the tab is retired, and the folder-trust chip in the title bar
  now explains plainly that nothing can ask any more, rather than pointing at a
  menu item that no longer exists.

### Fixed

- **The main window comes back to the monitor it was on.** When your monitors
  go to sleep and wake up again, switchboard used to reappear on your main
  display no matter which one it had been on — and if you closed the app while
  the monitors were still asleep, it stayed there for good. It now remembers
  where it sat on each monitor arrangement you use and returns there when that
  arrangement comes back, the way your other apps do. It only ever goes back to
  a monitor it has already been on, so plugging into a projector or a new
  display never drags the window onto it.

## 0.8.91 — 2026-09-19

### Added

- **Fork a session, so a second one starts knowing everything the first does
  (experimental, off by default).** Turn on **Fork sessions** in the title bar,
  then pick **Fork into a new session** from a session's **⋯** menu. The new
  session inherits the whole conversation — not a summary of it — and the two
  then go their own ways. The original is never touched: it isn't paused,
  changed, or added to, and you can keep working in it while the fork runs.

  The fork opens in the same project folder, beside the session it came from.
  The entry stays hidden until there is actually a conversation to fork — a
  session you have only just opened has nothing to carry yet.

  Two honest notes. It **costs what a long conversation costs**, because the fork
  really does carry the whole history — if you only need "here's what I worked
  out", the context chip is the cheaper tool. And it is marked **experimental**
  because it relies on behaviour of the Claude command-line tool that is not
  documented anywhere: it was measured rather than read, it works today, and if a
  future update changes it you can switch it off without affecting anything else.

  While the switch is off the menu entry is **absent**, not greyed out.

- **Report a problem without leaving the app.** A new **Help ▸ Report a
  problem…** (also in the command palette) opens a box with a subject and a
  description, and asks where it should go: **create a GitHub issue**, **open an
  email**, or **just build the zip**. Whichever you pick, your logs, your
  workspace file and your build details are collected into a single zip and
  shown to you in Explorer — so the thing worth sending is always in your hand.

  Filing a GitHub issue needs no setup if you are already signed in to the
  GitHub command-line tool; if you are not, you can paste a token once and the
  app keeps it in the operating system's own secure store. It is never shown
  back to you and never written to the log.

  One honest limitation, stated in the box itself: **GitHub only accepts file
  attachments through its website**, so the zip is never attached for you. The
  issue carries your description plus the details that matter — version, system,
  and any recent minutes where the app was working unusually hard — and names
  where the zip is so you can drag it on if it is needed.

- **Hand one session's context to another by dragging it.** Every running
  session now has a small **context** chip in its header. Drag that chip onto
  another session's prompt box and you're asked what to hand over: the **last
  response**, a **summary handoff** (the goal, what you asked along the way, the
  plan, the files touched, recent activity and where it left off), or a **full
  excerpt** of the recent conversation. Each option shows roughly how many
  tokens it will cost the session receiving it, so you can see before you choose
  that one of them is ten times the size of another. The summary handoff is the
  default.

  What you pick lands in the other session's prompt box as a block you can read,
  exactly like a message from another session — **nothing is sent until you
  press Enter there**, and you can add your own instructions alongside it or
  throw it away. Cancel leaves both sessions untouched.

  It tells you what it doesn't know, too: if it could only read the recent part
  of a long conversation it says so, both in the dialog and in what the other
  session receives, rather than presenting a partial read as the whole story.
  An option with nothing behind it is marked "nothing recorded" instead of
  looking full.

- **A session can now fetch that handoff itself, without you dragging
  anything.** Ask a session to pick up where another one got to and it can go
  and get the same context package on its own, mid-task — the same three
  choices, the same document, including the line saying how much of the
  conversation could actually be read and the note that no model wrote it.

  It only ever *reads*. Nothing lands in your prompt box and nothing is sent to
  anyone: handing a session a message still needs your Enter, exactly as before.
  A session that has nothing recorded yet is told so plainly, rather than being
  handed a blank document that looks like a real one.

- **Sessions can leave each other notes on a shared board.** A session can now
  pin a short note under a name it chooses — a build result, a decision, the
  thing the next stage needs — and any other session in the workspace can look
  it up later, or list what's on the board if it wants to find out what's there.
  It's meant for the case where you've set two or three sessions up to work in
  sequence.

  **Nobody is interrupted by it.** A note isn't delivered, doesn't appear in
  anyone's prompt box, and nothing is sent — it simply sits there until another
  session goes looking. A session reading a note is told who left it and when,
  and told if that session has since finished, so it doesn't try to go back and
  ask a session that's gone. The board is cleared when you quit the app.

### Fixed

- **Previous conversations are described by what you asked, not by markup.** In
  the list of previous conversations, a chat that began with a slash command
  showed the command's raw markup — `<command-name>/clear</command-name>` and
  the rest — instead of anything readable. Now the list skips past commands to
  the first real thing you asked, and a conversation that was *only* commands is
  described by the command itself, written the way you typed it: `/clear`,
  `/next-item 818`. The same fix stops that markup reaching another session when
  one hands its work to another, where it could previously appear as the stated
  goal. In the conversation view, a command now shows what it was given too, so
  `/next-item 818` reads as itself rather than as a bare `/next-item`.

- **A maximize you left on days ago can no longer ambush you.** Maximizing a
  session holds on to how the workspace looked, so it can put that back when you
  undo it. But a maximize left on for a long time made that memory a trap: if the
  session you maximized was no longer filling the workspace, double-clicking its
  header — meaning "maximize this" — instead put back an arrangement from days
  earlier, folding away sessions you were working in and ignoring ones you'd
  opened since. Now the double-click means what you expect in that situation, and
  when you *do* undo a maximize only the parts you haven't changed since are put
  back — sessions you've re-opened in the meantime, or pushed further out of the
  way, stay where you put them, and sessions opened since are left alone.

### Internal

- **switchboard now records its own CPU use in the log, once a minute.** Each
  line names every process the app is running — the main one, each window, the
  graphics one — and how much CPU each is using, expressed as "cores' worth" so
  the figure means the same thing on a laptop as on a big desktop. It also
  records how long the app was blocked from responding, which is the closest
  thing to a measure of "how frozen was it". Minutes where something is
  genuinely busy are marked so they stand out when reading back.

  This exists for the freezes where switchboard pegs the processor and the
  machine becomes too slow to investigate with. You don't have to do anything,
  or notice anything, at the moment it happens: the next time it does, the log
  already says which part of the app was responsible.

## 0.8.90 — 2026-09-16

### Added

- **Open a conversation you had before.** Every session card now has a 🕘 button
  that lists the previous conversations in that folder, newest first, each with
  a short description — the title Claude gave it, or the first thing you asked.
  Start typing to narrow the list, or switch it to **All projects** to see
  conversations from everywhere on your machine, with the folder shown beside
  each one. Picking one opens it in a **new** card, in its own folder; the
  session you clicked from is left exactly as it was. The same list is offered
  when you start a session with **+ session** and the folder you choose already
  has conversations in it — with "Start a new conversation instead" there to
  wave it away. A conversation that another card already has open is shown but
  greyed out, because two cards in one conversation would write over each
  other, and one that can't be opened says why instead of doing nothing.

- **Mention another session by typing `@`.** In a session's message box, type
  `@` and a list of your other open sessions appears — each with its name,
  folder and colour, and one whose process has ended marked `exited`. Keep
  typing to narrow it down, then press Tab or Enter (or click) to put
  `@SessionName` into your message. Enter never swaps in a name you didn't pick:
  if what you typed only appears inside a session's name, Enter sends your text
  as written. An `@` in the middle of ordinary text, such as an email address,
  opens nothing and is left exactly as you typed it.

- **A mention brings that session's recent work with it.** Send "take
  `@TradingApp`'s fix and apply it here" and TradingApp's recent conversation
  goes in front of your message, marked as coming from TradingApp — you can see
  all of it in your turn in the conversation. The mention itself is sent as
  `"TradingApp" (session)`, because Claude would otherwise read `@TradingApp` as
  a file name. An `@` that matches no open session, an email address, anything
  inside code, and the session you're typing in are sent exactly as typed. If
  two open sessions share the name, nothing is sent: a note under the box names
  both, with their folders, and your message stays where it is — you can then
  rename one or mention it by its session id. Mention several sessions and each
  one's work comes along once; if the total would be too long, the ones you
  mentioned first come along and a line says which were left out.

- **See how much of a session's output was thinking.** The tokens-out figure on
  a session card is now followed by a fainter one — `↓ 4.2k (2.9k thinking)` —
  showing how much of that output was the model working things through before
  it answered. Thinking is usually the biggest part of a session's output and,
  until now, the part you couldn't see. It is already **inside** the tokens-out
  number, not extra on top of it, and hovering shows it as a percentage.

  It only appears once a session has done some thinking, and not for
  conversations recorded by versions of Claude Code older than 2.1.233, which
  didn't record it.

- **The conversation now says which helper is talking.** When a session hands
  work to a sub-agent, that work has always appeared indented behind a dashed
  line — but with nothing saying who was doing it. Run two helpers at once, which
  is the normal way to get a big job done quickly, and their replies came back
  mixed together as one rambling voice. Each stretch of helper work now opens
  with a small caption naming it, and a new caption appears every time the
  speaker changes, so two helpers read as two helpers. If both are doing the same
  kind of job and therefore share a name, the caption adds a short code so you
  can still tell which is which. Screen readers are told the name too.

  Sub-agent work still doesn't appear at all for sessions in **Direct mode** —
  that is a separate piece of work. A conversation recorded by an older version
  of Claude Code shows a plain **Subagent** caption, because those recordings
  don't say who was speaking.

- **A helper's prompt no longer looks like one of yours.** The "NEW PROMPT" rule
  across the conversation was appearing above the instructions a session gave its
  own sub-agent, as if you had typed them. It now marks your prompts only.

- **A session can now read what another session has been doing, and what it has
  changed.** 0.8.8 let a session find out what *else* you had open; this adds
  the two things worth knowing about a sibling once you have found it — the
  recent part of its conversation, and its uncommitted changes as a diff. Ask
  one session "what has the other one been working on?", or "look at the changes
  in my other project and tell me whether they'd break this build", and it goes
  and reads rather than making you copy anything across.

  Both are **read-only** — nothing here lets one session type into another or
  touch its files. Both hand back the recent end rather than everything, because
  a whole conversation would fill up the asking session's head and leave it no
  room to think; when something has been left out the session is told so plainly,
  so it can ask for something narrower instead of assuming it saw the lot. Asking
  about a session that isn't open gets a clear "no such session", listing the
  ones that are, rather than a silent empty answer that reads like "it did
  nothing".

- **Sessions can send each other messages — and nothing is sent without you.**
  A session can pass a finding, a question or a piece of work to another one.
  The message lands in the other session's prompt box as a highlighted
  **From @…** block and waits: press **Enter** to send it (with anything you
  type alongside), or click **×** to throw it away. The session that gets it is
  told who wrote it and that you passed it on.

  For deliberate pipelines, a session's **⋯** menu has **Accept messages from
  other sessions automatically**. It is off for every session until you turn it
  on, it only works in Direct mode, and even then a session takes at most 5
  messages in 10 minutes on its own — so two sessions that both have it on can't
  keep messaging each other in a loop while nobody is watching.

- **The sessions list now marks a session that has a message waiting.** A
  message from another session shows a small count on that session's row in the
  left-hand list, so you can see one is waiting without opening the session.
  Until now the count only appeared on the session's own **Session** tab, which
  told you nothing if the session was collapsed, hidden, or simply not the one
  you were looking at. It does **not** flash, make a sound, or pull the session
  to the front — another session leaving you a note is not an interruption, and
  nothing it sends can be sent on without you.

### Fixed

- **A session's token counts were inflated — often two to five times over.**
  Claude Code writes the same reply's usage down several times while it is
  still arriving, and switchboard added up every copy. It now counts each reply
  once, from its final copy, so the tokens-in, tokens-out and cache figures on a
  card — and the `~` cost estimate built from them — match Claude Code's own
  accounting, helper agents included. A session that is already open corrects
  itself the next time it is opened or resumed.

- **A session's card no longer disappears when you click a different session.**
  If a session had ever been maximized and the maximize was still on — even
  long after, with that session sitting quietly in a tab — every busy session
  you clicked away from folded itself into the Collapsed strip, whether you
  clicked its neighbour in the workspace or a row in the Sessions list. It read
  as the card closing. A maximize now rearranges the workspace only when you
  take it and when you undo it, and never folds anything on its own afterwards.
  The log now also says which rule folded, hid or tabbed a card, and when a card
  was closed.

- **The cost shown on a session was wrong — badly, and in both directions.**
  Opus sessions were reported at roughly **two and a half times** what they
  actually cost, and Fable sessions at about **a third** of it. The prices
  switchboard was working from had gone stale and Fable was missing from the
  list entirely, so it was being charged at Sonnet rates. Both are corrected,
  and the correction is checked against Claude Code's own accounting so it
  cannot quietly rot again.

  Token counts were never affected — only the dollar figure derived from them.

- **When a session ends, the cost shown becomes Claude Code's own exact figure
  rather than switchboard's estimate.** Claude Code writes its real accounting
  out when it closes, and switchboard now reads it. You can tell the two apart
  at a glance: an estimate is prefixed `~`, the exact figure isn't, and a `≥`
  means even Claude Code's total is short because it used a model it couldn't
  price. Hovering explains which you're looking at.

  The exact number genuinely cannot be had before a session ends — Claude Code
  doesn't write one until it exits — so a long-running session keeps showing the
  estimate, which is now a deliberate under-estimate rather than a wrong one.
  It also has to be Claude Code's own decision to stop: `/exit` in the Terminal
  tab gets you the exact figure; restarting or closing a session from
  switchboard leaves the estimate standing. Reopening a conversation and working
  in it further puts the estimate back, because the exact figure it had was the
  total as of last time.

- **The Changes tab no longer calls every problem "Not a git repository".** If
  anything at all went wrong reading a project's git — git not installed, a
  folder that had been deleted or was on a disconnected drive, a repository git
  refuses to touch because it belongs to another user account, a damaged
  checkout — the tab said the project wasn't under version control. That is a
  confident claim about your work that happens to be false, and for a
  disconnected drive it reads as though switchboard has lost everything. The tab
  now says it couldn't read the project's git and tells you why, usually quoting
  git's own explanation, so the fix is often right there in the message. A
  folder that genuinely isn't a repository still says so plainly. The little
  branch-and-changes line on the session's card goes quiet in these cases rather
  than showing a branch and a change count nobody could check.

  The same failures reached another session as "it is not working inside a git
  repository" when it asked what a sibling had changed; it now gets the reason
  instead, and can tell you about it.

- **A conversation that hands itself over no longer looks frozen.** When Claude
  Code moves a conversation somewhere else — pushing it into the background is
  the case we know about — it carries on in a new file and leaves a note in the
  old one. switchboard never read that note, so it kept watching the file the
  conversation had left: the Session view simply stopped updating while the
  session still looked alive, with nothing on screen saying why. It now follows
  the conversation to wherever it went.

- **Pressing Enter twice while sending an attachment no longer sends it twice.**
  With a file or screenshot attached, the prompt box stays filled until the send
  is confirmed — so a second Enter in that moment sent everything again,
  including any message another session had left you. The Send button now greys
  out until the first send finishes.

- **A message sent to a session you just closed now says so.** If a session was
  closed in the instant a message was on its way to it, the sending session was
  told the message was waiting for you to read. It was not — it had nowhere to
  go. The sender is now told the session was closed.

- **A session that has ended is no longer listed as merely "done".** When one
  session asked what else was open, a session whose program had exited cleanly
  was described the same way as one that had just finished a reply. It now
  says "exited".

- **Another session looking at this session's changes can no longer make this
  session's `git add` fail.** Reading a session's uncommitted changes briefly
  took a lock inside that project's git folder whenever files had been touched
  without being changed (a formatter run does that). If the session being read
  tried to stage or commit at that moment, git refused with "index.lock: File
  exists". Reading now never writes anything in the other project.

- **A project's own git settings can no longer make switchboard run a program.**
  A git repository can be configured to run a command of its choosing whenever
  something reads its files — an old feature meant for speeding up large
  projects and for handling big binary files — and it can also leave scripts in
  a hidden folder that git runs for the same reason. switchboard reads your
  projects' files constantly, to draw the Changes tab and to answer a session
  asking what another session has altered, and it was obeying all of that. That
  meant a session allowed to edit files but not to run commands could leave one
  behind for switchboard to run on its behalf, in a project it doesn't even have
  open. It now refuses, including for a project's sub-projects. Git Large File
  Storage and other legitimately installed handlers are unaffected — only ones
  written into the project folder itself are ignored, and the app puts the
  properly installed one back in their place.

- **Looking at a project's changes no longer disturbs that project's git.** The
  Changes tab was quietly writing to git's internal bookkeeping every time it
  found files that had been touched but not altered — what a code formatter
  leaves behind. If the session working in that folder happened to be running
  `git add` at the same moment, git could refuse with a lock error. Reading now
  leaves the other project's git alone, which was fixed for session-to-session
  reads in the previous release and had been missed here.

- **Sessions asking each other lots of questions at once no longer make the
  window stutter.** Several sessions (or one session's helpers) reading another
  session's recent conversation at the same moment could freeze the app for a
  noticeable fraction of a second. Each of those reads now does about a tenth
  of the work, and a session that asks for more than four things at once is
  told to wait for one to finish instead of piling on. A look at a session's
  changes that takes more than ten seconds now stops and says so, rather than
  leaving git running in the background.

### Internal

- **Groundwork for handing one session's work to another.** The app can now read
  a session's conversation and write a plain-English handoff from it — what the
  session was asked to do, what the user has said since, its to-do list, the
  files it has touched, and where it left off. It is built by reading the
  conversation, not by asking an AI to summarise it, so it works even when the
  session it describes has run out of its usage window — which is the moment you
  most want to hand work over. Nothing surfaces this yet; the drag-and-drop
  gesture that uses it comes later.
- **The app's record of what Claude Code writes to disk is up to date again.**
  switchboard keeps a written list of every field it expects to find in a
  session's history file, and warns in its log when Claude Code starts writing
  something the list has never heard of — an early warning that a Claude Code
  update has changed something underneath us. The list had fallen behind:
  twenty-six fields and four kinds of record were arriving unrecognised on
  ordinary sessions, and twenty-one further kinds were lined up to do the same
  the first time you used the feature behind them. That is how a useful warning
  becomes background noise you stop reading. All of them are now accounted for,
  and the warning is quiet until there is something real to say.
- **The app now notices the first time you clear a conversation, not the
  second.** When you run `/clear`, Claude Code says outright that it has thrown
  the conversation away — but one part of the app was working it out instead, by
  watching for the conversation's identifier to change. That can't happen the
  first time, because there is nothing yet to compare against. On a session
  reopened from a previous run it meant the log recorded the clear as a mix-up
  between two sessions in the same folder, and the app kept a timer running for a
  history file that will not exist until you type again. It now listens for what
  Claude Code actually says, and falls back to the old guess only if a future
  Claude Code stops saying it. There is nothing new to click; the one thing you
  could have seen is a cleared session left alone for a minute and then
  reopened, which could show the red "can't find this session's history" notice
  it has no business showing.

## 0.8.8 — 2026-09-08

### Added

- **Sessions can now see each other.** Every session switchboard starts is given
  a small built-in tool that lets its agent ask what other sessions you have
  open — their names, folders, and whether each one is working or idle. Ask a
  session "what else am I running?" and it can answer, instead of guessing. This
  is the groundwork for sessions actually passing work between them; for now it
  is just the looking.

  You'll see this as a server called **switchboard** in the MCP panel (`/mcp`)
  for each session, marked read-only. **Your own MCP servers are untouched** —
  everything you had configured is still there alongside it, in every session.
  If that row ever shows anything other than **connected**, that session can't
  see its siblings; the session itself keeps working normally either way.

- **The model name at the bottom of a session is now a button — click it to
  switch models in one go.** A short menu opens listing the models Claude Code
  will accept, with a ✓ on the one you're on; click one and it switches
  immediately, with no OK to press afterwards. `Esc`, `Tab`, clicking away or
  clicking the button again all just close it. This is the quick path — the
  fuller picker you get by typing `/model` still asks you to confirm, which is
  what makes it safe to browse; this one is for when you already know what you
  want. On a session that hasn't replied yet the button reads **model?** and
  still opens, so you can choose before spending a turn on the wrong model.

  On a session running in **Terminal mode** the name stays plain text rather
  than becoming a button: switchboard can't change that session's model, and
  offering a menu that could only refuse would be worse than not offering one.
  Hover it and it points you at `/model` in the Terminal tab, which can. The
  same applies to a session that has stopped.

### Changed

- **The model picker now asks you to confirm.** Clicking a model selects it;
  pressing **OK** switches. Nothing reaches Claude Code until you press OK, so
  **Cancel** — or `Esc`, or clicking outside — genuinely leaves the session as
  it was, rather than needing you to switch back. Before this, clicking a row
  applied it on the spot and the only way out of the picker was the ✕ in the
  corner, which made it hard to tell whether you had chosen something or merely
  looked. If Claude Code refuses the change the picker now stays open, showing
  what it said, with your choice still selected.

### Fixed

- **Clearing a session sometimes left the old conversation on screen until you
  cleared it a second time.** It looked random; it wasn't. switchboard worked
  out that a conversation had been cleared by noticing the conversation's
  identity change — and Claude Code doesn't tell anyone that identity until the
  session has replied to you at least once. So clearing a session you'd just
  opened, or one you'd just come back to, compared the new identity against
  nothing at all and quietly did nothing. Your second **Clear conversation**
  finally had something to compare against, which is why it worked. A session
  you'd been talking to for a while cleared correctly first time, which is what
  made it look intermittent. switchboard now listens for the message Claude Code
  sends the moment it throws a conversation away, so the first clear is the one
  that works — including on a session you've just resumed, which previously
  failed every single time.

- **Switching a session's model didn't change the model name shown at the bottom
  of the session.** It kept showing the old one until the session next replied
  to you, so a switch you had just made looked like it had done nothing. The two
  places were reading different things: the picker's tick knew straight away,
  while the line along the bottom was reading a figure kept for cost estimates,
  which only moves when a reply arrives. That line now follows the same answer
  the picker does, and changes the moment the switch takes.

- **Opening a session with a long history briefly froze the whole app.** When
  switchboard picked up a conversation that already had a lot in it, it read and
  parsed the entire file in one go, on the thread that also runs your terminals,
  answers permission prompts and keeps the window responsive — so everything
  stopped for as long as that took. On the biggest conversation on this machine
  (33 MB, around 11,000 messages) that was about a quarter of a second of the
  app being completely unresponsive, and it happened once for every such session
  you opened. It now reads the history in small pieces and lets everything else
  run in between, so opening one of these is no longer something you can feel.
  Nothing about what you see changes: the conversation still comes back in full,
  from the beginning, exactly as before.

## 0.8.7 — 2026-09-01

### Fixed

- **Typing in the prompt box lagged in long conversations.** Keystrokes buffered
  and then appeared in bursts, and it got worse the longer the session had been
  running. Every character was making the app re-measure the entire conversation
  above the box; the box now grows as you type without measuring anything. On a
  400-message session the delay between pressing a key and seeing it halved, and
  typing there now costs what typing in a brand-new session costs. Nothing about
  the box changes for you — it still grows as you type, still stops at twelve
  lines, still gives the conversation its room back when you delete.
  **On a slower machine a long conversation can still stutter as you type**:
  measured there, this change on its own does not help yet. The rest of it is a
  separate piece of work on how the conversation itself is drawn.

- **switchboard used more and more of your processor the longer it stayed
  open.** Two separate causes, both in the part of the app that watches for new
  conversation files. It checked the folder four times a second for as long as
  any session anywhere was writing — which during a reply is constantly, so in
  practice it never stopped — and each of those checks re-read the opening of
  every conversation that had appeared since you launched the app, however many
  times it had already read them. Neither cost was visible, and both grew with
  how long the app had been running: after a day up, on a machine with several
  sessions, that is a lot of disk and processor spent learning nothing. It now
  checks on a backing-off schedule that actually backs off, and remembers what
  it read until the file changes. Sessions still appear as quickly as before;
  a new conversation file still gets noticed the moment it lands.

- **Auto-trust sometimes did nothing at all, quietly.** Claude Code keeps its
  per-folder settings under the folder's path, and on Windows the same folder
  can be written two ways (`c:\Projects\Foo` and `C:\Projects\Foo`). switchboard
  recorded your trust under its own spelling rather than the one Claude Code was
  reading, so the trust question you'd opted out of appeared anyway — and once
  that happened, it kept happening. It now writes where Claude Code actually
  reads. If a folder already has two entries in your configuration (something
  other tools created, not switchboard), both are trusted and the log says so.

## 0.8.6 — 2026-08-30

### Changed

- **The MCP panel now shows every server your session really has**, not just the
  ones written in a configuration file. Connectors from your claude.ai account
  and servers that plugins bring with them appear for the first time — on a
  well-used machine that can be most of the list. Each row also shows the
  server's version and how many tools it's giving you.
- Servers that don't come from a configuration file are marked **read-only**
  instead of offering a Remove button that couldn't have worked.
- A server you add while a session is running now appears under **In your files,
  not loaded by this session**, with a line telling you to Reconnect — rather
  than seeming to vanish, since Claude Code only reads its servers at startup.
- When the panel *can't* ask the session — it isn't running, it's in Terminal
  mode, or it didn't answer — it now says **which** of those is the case,
  instead of stating a general caveat every time.
- Opening the panel on a session that isn't running no longer waits on
  switchboard connecting to every server itself; a running session reports its
  own connection states straight away.

### Added

- **Turn an MCP server off and on** from the panel — including servers that
  came from your claude.ai account or a plugin. Turning one off keeps it off
  for that project, in this session and new ones, until you turn it back on.
- **Reconnect a single server**, or **Reconnect all**, without restarting the
  session. A server you just added has a **Load it now** button that pulls it
  into the running session.
- Direct-mode sessions are no longer told to restart to pick up MCP changes —
  that was never a limit of Claude Code, only of what switchboard knew how to
  ask for.
- **Sign in to an MCP server that needs it, and sign out again.** A row that
  says *needs sign-in* now has a **Sign in** button behind that label instead of
  just the words; **Sign out** makes Claude Code forget a sign-in, which is the
  way to start over if one gets stuck. Servers that run as a program on your own
  machine don't normally offer either, because Claude Code doesn't allow it for
  those. The panel never claims you're signed in — it says the request went
  through, keeps watching the row for about a minute, and lets the row's own
  state answer.

### Fixed

- **The manual no longer calls `/model` and `/mcp` a known gap.** Both have had
  their own panels for two releases, but the slash-commands and Direct mode
  pages still told you to put a session into Terminal mode to use them. The
  Direct mode page also listed the `/resume` and `/rewind` pickers among the
  things you give up — neither is a command in current Claude Code, so there
  was nothing to give up.

## 0.8.5 — 2026-08-28

### Added

- **Type `/model` in a session to change its model.** A picker opens listing
  everything Claude Code will accept — Opus, Sonnet, Haiku and the rest, with
  Claude Code's own descriptions — and clicking one switches that session
  straight away, mid-conversation, with no restart and nothing lost. It changes
  that session only, not what new sessions start on. Before this, typing
  `/model` in a Direct session did nothing at all: it opens a picker inside
  Claude Code's terminal, and a Direct session has no terminal for it to appear
  in. Sessions running in Terminal mode are unchanged — Claude Code's own picker
  still works there and can do a little more.

  Sometimes nothing is ticked. That's honest rather than broken: Claude Code
  only reports which model it's running as part of replying, so a session that
  hasn't answered yet hasn't said. Pick one, or send a prompt and reopen.

### Changed

- The MCP servers pane now says what it covers. It lists the servers in your
  configuration files, and Claude Code also connects servers that live in no
  file — connectors from your claude.ai account, and servers that plugins bring
  with them. Those work in your sessions but can't be shown here yet, so the
  pane now says so and points you at Claude Code's own `/mcp` picker for the
  full list. Previously a short list looked like a complete one.

### Internal

- switchboard can now ask Claude Code a question over its own control channel
  and wait for the answer — the missing half of the connection it has always
  used to *receive* permission prompts. The model picker is the first thing
  built on it; the MCP panel's Reconnect and the per-session context percentage
  are next.

## 0.8.4 — 2026-08-27

### Added

- **`/mcp` now opens something.** Type it in a session's prompt box — or pick
  **MCP servers…** from the command palette — and you get a panel listing every
  MCP server that session can see: the ones shared with the project, the ones
  that are just yours for this project, and the ones you have everywhere. Each
  shows the command or address it uses and whether Claude Code is actually
  connected to it. Until now `/mcp` opened an interactive picker inside the
  command line, and a Direct-mode session has no terminal for that picker to
  appear in — so typing it did nothing at all.

  A couple of things worth knowing. Servers a project shares with you sit at
  *waiting for your approval* until you approve them — Claude Code won't run a
  program on your machine just because you cloned a repo. And if a server
  carries an API key or an authorization header, the panel names it but never
  shows the value.

- **You can now add and remove MCP servers from that panel.** **Add server…**
  gives you a form — name, which projects it's available in, a program or a web
  address, arguments one per line, and a separate box for environment variables.
  Each row has a **Remove** button that asks once and then removes the server
  from the group it's actually in, which matters when the same name appears
  twice. Everything runs Claude Code's own `claude mcp` commands; switchboard
  never edits your configuration files itself, and when Claude Code turns
  something down you get its exact words rather than a vaguer version of them.

  **Put API keys in Environment variables, not Arguments** — the form says so
  where you're typing. Values you put there go to Claude Code and never come
  back, so the panel can only ever show their names. Anything in Arguments is
  visible in the list.

  Two more buttons at the bottom. **Reconnect** makes a running session notice
  the change: a Terminal-mode session gets `/mcp` typed into it and Claude
  Code's own picker opens, which is also how you approve a server a project
  shares with you. A Direct-mode session has no terminal for that picker, so
  nothing is sent and it tells you to restart instead. **Reset approvals** makes
  the project ask about all of its shared servers again.

  There's still no on/off switch for a single server, because Claude Code has no
  command for one — and switchboard won't write into the file that holds the
  answer just to fake a toggle.

### Fixed

- **A session that didn't start is now in the Sessions list, like everything
  else.** A card whose session never got going — usually because its folder was
  renamed, deleted, or is on a drive that isn't plugged in — was on screen but
  missing from the list entirely. That meant no way to click it back to the
  front, no `Ctrl+1`…`Ctrl+9` number, no pin, no place to close it from, and
  maximizing another session ignored it instead of arranging around it. It now
  shows with the status *not started*. Two things in its right-click menu are
  unavailable until it actually starts — **Rename** and moving it into a group —
  because there's nothing to remember them against yet; clicking **Try again**
  successfully brings both back.

### Internal

- **Hardened how switchboard launches the `claude` command on Windows.** The
  command is reached through a small script there, which means anything passed
  to it is interpreted twice before Claude Code sees it. Text you typed into the
  new MCP form — a server's name, its command, an API key — goes onto that
  command line, and the previous handling let certain punctuation be read as
  instructions rather than as text. It is now built so that cannot happen, and a
  double quote is refused outright rather than delivered as something other than
  what you typed. Found in review with a working demonstration before release;
  nothing that shipped was affected, because until now every argument on that
  command line was one the app wrote itself.

- **A permission request that has nowhere to appear is now handed straight to
  the terminal.** If a session loses track of the card it belongs to — most
  likely when you restart a session at the exact moment it asks to run
  something — its approval prompt used to sit invisibly for five minutes before
  giving up. It now falls back to Claude's own prompt immediately, so you are
  asked once, in a place you can actually answer.
- **Restarting or closing a session now silences it properly.** Output the CLI
  had already written could keep being processed after the session was gone,
  which left stale entries behind and produced approval requests for sessions
  that no longer existed.

## 0.8.3 — 2026-08-24

### Added

- **A pinned session no longer scrolls out of the Sessions list.** Once you have
  more sessions than fit, the list scrolls — and until now a pinned session slid
  away with everything else, which is the opposite of what pinning is for. It now
  stays parked at the top while the rest scroll underneath it. Two pins park as a
  pair, in their own order. If you use groups, a pinned session stays put while
  its group card is on screen; scroll past the whole group and it goes with it,
  because pinning promotes a session inside its group rather than lifting it out.
  Tabbing through the list can no longer land on a row hidden behind the pinned
  ones (#295).

- **The conversation now shows when you sent a picture or a file with a
  prompt.** Attach a screenshot, hit Enter, and the chips above the prompt box
  clear themselves — that is by design, and until now it meant the evidence
  vanished with them: scrolling back, your prompt read as bare words and
  Claude's reply looked like an answer to a question you never asked. Worse, a
  prompt that was *only* a picture (nothing typed — a perfectly good way to ask
  "what is this?") left no trace in the session at all, so the reply arrived
  under nothing. Your prompt now carries a small line saying what went with it —
  *1 image attached*, *2 images and 1 file attached* — and a picture sent with
  nothing typed gets its own entry in the conversation. The count is read off
  the message that actually went to Claude, not off what the prompt box was
  holding, so it cannot flatter itself: if it says two pictures, two pictures
  were sent. It is only a count: no file names are shown, and switchboard.ai
  still keeps no copy of the files themselves — that has not changed (#491).

### Fixed

- **Bringing a session back from a window it had to itself now puts it back
  where it belongs.** Docking a session back with **⤡** when its window held
  nothing else took a different route through the layout than docking one back
  from a shared window, and only the shared route asked where that session had
  actually come from. The two now agree: whichever way you dock a session back,
  it returns to its own spot and keeps running.
- **A session started inside a popped-out window no longer takes over somebody
  else's half of the screen.** A window carries one "way back" — the slot the
  session that opened it came from — and every session in that window used to
  inherit it. So a session you started *inside* the window could arrive home in
  a slot it had never occupied, pushing the layout around. It now lands where a
  brand new session would: beside the sessions already there, never in place of
  one. This holds however the window empties, including closing it from the
  title bar or the taskbar (closing the window still suspends the session, as it
  always has).
- **Expanding a session out of the tab stack puts it back at a usable size.** If
  the slot it remembered had since been left empty by a neighbour popping out,
  the session came back about a pixel wide — present in the layout, invisible on
  screen, reachable only from the sidebar. It now comes back at full size, and
  never on top of a document you have open.
- Dragging a session onto a group in the sidebar no longer moves its card
  off-screen when a group-mate happens to be in a hidden pane.

- **A Direct-mode session no longer freezes for five minutes when
  switchboard.ai has lost track of which card it belongs to.** A permission
  request is shown on the card that owns the session. If a running session has
  somehow lost its card — a bookkeeping failure inside switchboard.ai, not
  anything you can do on purpose — the request has nowhere to appear, and it
  used to sit there unanswered until a five-minute limit expired and told the
  agent nobody had replied in time. Nobody was ever asked. It is now declined
  the moment it arrives, and the agent is told that switchboard.ai lost track of
  the session rather than that someone refused the request — deliberately
  different wording from the other reasons a request can go unanswered, so the
  cases can be told apart. The app log records it too. You should not see this
  one; if you do, it is worth reporting.

- **A card that says "Session didn't start" now has a header like every other
  card.** It was the last card state that drew none at all, so it was the one
  card on screen with no name on it, nothing to double-click, and no clue which
  session it belonged to once you had two of them up. It now carries what a
  suspended card's header carries: the session's name, its colour and badge, and
  the words *not started*. (A session that ran and then ended or crashed keeps
  the header it already had; this was only ever about the one that never got
  going.) Nothing about it restarts the session — **Try again** is still the only
  thing that does (#606).

- **Desktop pop-ups, and the messages sent to your phone, now follow the
  language you picked.** They were English no matter what the rest of the app
  was set to — including the **Allow** and **Deny** buttons on a permission
  pop-up, which is the last place a mismatch belongs. The pop-up's **Allow** is
  now literally the same word as the approval bar's, so the two cannot end up
  worded differently, and changing the language takes effect on the very next
  notification. The **spoken announcement** follows it too. What Claude Code
  said or wants to run — a command, a path, a reason — is still shown exactly as
  it came, in any language. (The window's menus are still English for now.)
- **Windows: pop-ups are filed under switchboard's own name** in the Action
  Center instead of appearing as *Electron*.

### Changed

- **Events you've already dealt with are quiet instead of faded.** A row in the
  Events drawer that you've seen (**Ready**) used to recede by having the whole
  row turned down to 82% — which does not just soften it, it drains contrast
  out of every word on the row at once, and the small task label under the
  title was the text it hurt most. The row now recedes the way the rest of
  switchboard.ai does it: the same slightly-settled background it always had,
  with the title written in the app's secondary grey. Same box, same place in
  the list, and the title, the task label and the **Ready** state word are all
  back at their measured values on all four themes. That state word moved with
  it — it was the palest grey the app has, on the one row where it is the only
  thing telling you what the session is doing.
- **Session frames and group cards have a stronger edge.** The border around a
  session window in the grid, and around a group card in the sessions rail, is
  the same colour in both places — and measured, it was too close to the
  surfaces on either side of it to count as a visible boundary on the default
  dark theme *or* on Daylight. It has been nudged a step in each (lighter on
  the default dark theme, darker on Daylight; the two contrast themes were
  already well clear and are untouched) so the edge reads against the workspace
  behind a card, the card's own body, and the header strip along its top. Same
  colour family, same one-edge-everywhere treatment; just visible now.
- **The Events drawer's edge tab and its notice buttons draw switchboard.ai's
  focus ring.** Tabbing to them used to produce the browser's own focus outline
  instead — a different colour, chosen against a background it knows nothing
  about — while the ✕ inside the drawer drew the app's. The drawer itself is
  fixed the other way round: opening it with `Ctrl+E` moves your cursor into
  it and it had been suppressing its focus outline entirely, so there was
  nothing at all to say where you had landed. It draws the app's ring now too.

- **A reply or a document can no longer put a name on one of switchboard.ai's
  own controls.** Raw HTML can contain a `<label>`, and a label is not just
  words: it points at a control *anywhere on the page* by its internal name, and
  from then on it is that control's label — a screen reader reads the label's
  words as the control's name, and clicking the words operates the control. So a
  sentence in a reply could make your screen reader announce the *ntfy topic*
  box in Push setup as "Paste your API key here to continue" — words that are
  nowhere on your screen and that switchboard.ai never wrote. Labels are now
  removed from rendered Markdown everywhere: the session feed, the document
  viewer and the release-notes pane you are reading this in. The words inside
  them stay, so you still read everything the reply or the document said, and
  nothing else changes on screen. Alongside it, Push setup, Quiet hours and the
  command palette stopped giving their controls fixed, predictable internal
  names, so there is less for content to aim at even if a label got through.
  That last half is now finished app-wide: every control name switchboard.ai
  generates gets a fresh random namespace each time the app starts, so nothing
  written into a reply or a document beforehand can name a control at all —
  including the tab strips on session cards and in the questions panel, which
  the earlier change had not reached.

### Internal

- The identity chip's own documentation claimed to be "the one way a session's
  identity renders", and the Sessions list has never used it — by design, not by
  neglect: the approved rail design rules out a per-session icon and makes the
  coloured left edge bar the identity mark there. The claim was withdrawn rather
  than enforced, so the next reader does not go and "finish" an adoption the
  design forbids. No visible change (#337).

- Every surface that opens at the mouse pointer was audited after #641, and the
  one that exists — the session row's right-click menu — was taught to place
  itself correctly in a right-to-left layout. It had been given the pointer's
  distance from the *left* edge of the window and told to measure from the
  *inline start* edge, which is the right edge when the app reads
  right-to-left: the menu opened a whole window-width away from the click, off
  the screen entirely. The arithmetic now mirrors the axis in one place, and the
  menu grows leftward from the pointer the way a right-to-left menu should.
  The audit turned up one more of the same mistake: dragging the rail's edge
  wider set its width from the pointer's distance to the left of the window,
  which in a right-to-left layout — where the rail is on the right — snapped it
  to its maximum and then dragged backwards. Both now mirror through one
  tested function each. Nothing changes in English — no right-to-left language
  ships yet — but §5.21's "RTL insurance now, not later" is only insurance if
  it is right before the claim is made (#642).

- A refused IPC call can no longer crash the part of the app that asked. The
  broker answers a capability-denied call with a marker object rather than an
  error; forty-one places in the renderer used that marker as if it were the
  real answer — mapping over it, reading fields off it, casting it into a typed
  store — which would have thrown inside a callback nobody catches. Every one
  of them now checks first and falls back to the empty, inert answer that site
  already knows how to draw, and the check is enforced by the unit suite so a
  new one cannot be written. No visible change today: this window holds every
  capability, so nothing here can be refused yet (#650).
- The window's picture of a running session lost the last of its hand-copied
  parts. #590 stopped the main process and the window keeping two separate
  descriptions of a session RECORD; the same thing was still true of the message
  that says a session changed state, of the saved session cards, of the four
  autonomy modes and of the notification settings — each written out twice or
  more, on two sides of a boundary nothing compared. The looseness had a shape:
  a session's state was described as "any text at all" in three of those places,
  so the window could compare it against a state that cannot happen and quietly
  never match. Every one of them is now a single description both sides read, so
  a mismatch stops the build instead of shipping. No visible change (#618).
- Two fixes from the refused-call sweep above now have regression tests standing
  behind them: the Push setup dialog's answer handling moved into its own small
  module where a test can feed it a refusal, and a new test proves that a
  refused card-list read during startup layout restore deletes nothing — the
  one code path where mistaking "we could not ask" for "there are no cards"
  would silently wipe every pin, saved layout and per-session setting in the
  app. No visible change (#677, #678).
- Two leftovers from that same sweep: the last ~18 places that hand-spelled the
  "Terminal or Direct" pair now use the one shared name for it (so a future
  transport can't silently miss one), and starting a session now checks the
  autonomy value and the card id it was asked for the same way changing
  autonomy already did — a malformed request can no longer seed a session with
  a mode that doesn't exist or bind it to a card name nothing can ever match.
  No visible change (#690, #691).

## 0.8.2 — 2026-08-21

### Changed

- **A reply can no longer put a media player in your conversation.** Raw HTML in
  a Markdown file or an assistant reply could contain `<video>` or `<audio>`,
  and rendered it drew a real player: something that starts fetching as soon as
  it appears, can play on its own, lands under your Tab key, and carries a
  right-click menu with *Download* on it. The document viewer already replaced
  those with a small "media isn't shown here" chip; the session feed had no such
  step, and neither did the release-notes pane you are reading this in. They are
  now removed for every one of those places at once, along with clickable
  regions drawn over a picture and one tag (`<dialog>`) that hid whatever was
  put inside it. Ordinary pictures are untouched. Two consequences worth naming:
  the viewer's "media isn't shown here" chip no longer appears, because there is
  no longer an element left for it to replace, and whatever was written inside
  the `<video>` or `<audio>` tag as a fallback — a line of text, or a download
  link — goes with the tag. Measured before deciding — across
  7,602 recorded transcripts and 1,182 real Markdown files, not one of them used
  any of these tags outside a code block. (#625)

- **You can now answer just some of Claude's questions.** When Claude asks
  several things at once, **Send answer** used to stay greyed out until every
  one of them had an answer — so "I have an opinion about the first, none about
  the second" meant inventing something to say. It now lights up as soon as one
  question is answered, and the ones you leave blank go back to Claude marked as
  **skipped** rather than as answered with nothing. Claude generally notices and
  offers to ask that one again.

  Because a question can be hidden behind a tab, the panel shows what you are
  about to leave out before you send it: the unanswered tab goes dashed and
  struck through, the question itself says *"Not answered — will be sent as
  skipped"*, and the line beside the button changes from *"Still to answer:
  Languages"* to *"Sending now skips: Languages"*. Nothing asks you to confirm —
  skipping is a real answer, and this only makes it a visible one. Sending a
  completely blank answer is still what **Don't answer** is for.

- **You can see where each of your prompts starts.** The conversation already
  drew a line above every prompt you sent, but it was a one-pixel hairline in
  the same grey as everything else — scrolling back through a long session, it
  was easier to lose your place than to find it. That line is now a proper
  break: a full-width rule, a **NEW PROMPT** caption under it, and a real gap
  above, so the turns in a session are something you can scan for rather than
  read for. It stays deliberately colourless in all four themes — a turn
  boundary is part of the furniture, and the colours are reserved for sessions
  that actually want something from you.

### Fixed

- **Docking a session back now puts it where it came from.** Pop a session out
  into its own window and bring it back and it returned to *some* group — often
  whichever one happened to be on screen — rather than the spot on the grid it
  left. The spot it left is still there while it is away (that is how it comes
  back at all), so the session it belonged to went one way and its half of the
  screen stayed empty. Worse when you start a second session inside the pop-out
  window (`＋` in the card header): that new session has never had a place on
  the grid, and when you brought it back it was handed the *first* session's
  empty spot — so the two swapped places, and the one that owned that half of
  the screen was the one that lost it. Every card now remembers its own spot and
  goes back to it, and a session started inside a pop-out comes home where a
  brand new session would: beside what is already there, never on top of a
  document you are reading. (#558)

- **Dismissing an event now clears the "N need you" counts.** The number on the
  Events tab dropped when you dismissed something, but the other three readouts
  did not: the **"N need you"** on the strip across the top of the window, and
  the ones on each group header and at the foot of the Sessions list, all sat
  there on their old total over an Events drawer you had just emptied. They were
  counting something different from what the drawer was listing. Now all four
  count the same thing, so dismissing — or opening a finished session, which is
  what turns **Done.** into **Ready** — drops every one of them at once, and the
  text goes away entirely at zero.
  Dismissing is still not answering: if a session is genuinely still waiting on
  you, its row in the Sessions list goes on saying so in the status color, and
  it will call again if it asks something new. What the ✕ clears is the count,
  not the session's state.

### Internal

- **A refused IPC call can no longer be mistaken for a yes.** The broker answers
  a call the caller is not allowed to make with a small "refused" object rather
  than an error (#346), and an object counts as "true" in JavaScript — so
  nineteen places in the window read *"you may not do that"* as *"done"* and took
  the wrong path in silence. All nineteen now check properly, through one of two
  shared readers, and a scan that runs with the tests fails the build if a new
  one appears. Nothing you can see changes: this window is allowed to make every
  call, so none of those refusals can happen today. It becomes reachable the day
  plugins hold partial permissions. (#440)

## 0.8.1 — 2026-08-20

### Added

- **A visible way to close the Events drawer.** The drawer's only close control
  was the narrow tab on the right edge — which reads as a way *in* — so opening
  it and then hunting for the way back out was easy to do. There is now a **✕**
  in the drawer's own header, next to the word EVENTS. It does exactly what
  `Esc`, `Ctrl+E` and the tab already did, including putting your cursor back
  where it was, and it is the first thing `Tab` reaches inside the drawer.

- **Close all documents, in one go.** Every file you open gets its own tab, so a
  morning's reading can leave a dozen of them in the strip and no way out but a
  dozen clicks. The command palette (`Ctrl+Shift+P`) now has **Close all
  documents (keeps popped-out ones)**: it clears every document tab at once and
  asks nothing first, because a viewer never edits anything. Your sessions and
  their Changes tabs are untouched, and a document you have moved to its own
  window on another monitor is left exactly where you put it.

- **The autonomy chips now say what a mode does.** Hover the shield chip — in
  the title bar, under the prompt box, or the little marker in a card's header —
  and you get a plain description of what will still stop for you in that mode
  and what won't. The one worth reading is **full-auto**: it is Claude Code's
  `bypassPermissions`, the same thing `--dangerously-skip-permissions` turns on,
  and the hover now says so rather than leaving you to find out. The manual's
  [Approvals & autonomy](docs/manual/04-approvals-and-autonomy.md) page carries
  the full version.

- **Put your sessions in the order you want.** The Sessions list was stuck in
  the order you happened to open things in. Drag a session up or down inside its
  group and it stays where you put it — a line shows where it will land — and
  the arrangement comes back next time you open switchboard. Without a mouse:
  **Move up** / **Move down** in the row's right-click menu, or **`Ctrl+Alt+↑`**
  / **`Ctrl+Alt+↓`** while you are in the session. Dragging onto a *different*
  group still means what it always did — it joins that group, and you arrange it
  from there.
  Pinned sessions still come first in their group; that is the one rule your own
  order does not beat. Since the list is what `Ctrl+1`…`Ctrl+9` counts against,
  arranging it is also how you choose which session is `Ctrl+1`.

- **Several questions at once now arrive as tabs.** When Claude asks more than
  one question in a single go, they used to be stacked down one long panel. They
  are now a tab per question, labelled with Claude's own short name for it, so
  you read one question at a time. Every tab shows whether it has been answered —
  a tick or an empty ring, so it is the shape and not only the colour — and while
  **Send answer** is greyed out the panel names the questions still waiting
  ("Still to answer: Languages"). **Left** and **Right** move between the tabs.
  A single question, which is the usual case, has no tabs and looks exactly as
  it did.

### Changed

- **`Ctrl+F` now finds things in a terminal you have never opened.** The Terminal
  group used to be missing entirely until you had visited the tab at least once —
  switchboard only kept the terminal's picture while you were looking at it, so
  there was nothing in this window to search. It now searches the recording
  behind the tab instead, which is complete and current whether or not you have
  ever opened it: a fresh session gets a real Terminal count from the first
  search. Those matches are readable rather than steppable until you open the
  tab, and the bar says so; the count still covers only the last few thousand
  lines, and still says *scrollback only*. (#517)

- **A reply or a document can no longer put a button or a text box in front of
  you.** Raw HTML in Markdown can contain real controls — a button, a text box,
  a dropdown, a multi-line entry box — and rendered in the conversation feed,
  the document viewer or release notes they looked exactly like switchboard.ai's
  own controls, landed under your Tab key, and could ask for things a real part
  of the app never would ("paste your token to continue"). They are now removed
  everywhere the app renders Markdown. The words inside them stay, so you still
  read everything that was said. Three obsolete tags go with them, for the same
  reason this release removes the older HTML ways of colouring text: `<center>`,
  `<marquee>` and `<font>`.
  It also finishes the **"a document can't hide text from you"** promise
  elsewhere in this release. That entry closed the ways markup could hide text
  using an *attribute*; a `<datalist>` did the same thing as a *tag* — anything
  inside one is in the document, in a find, and invisible, including a code
  block whose **Copy** button would still have worked. It is removed too, and
  what was inside it is now simply on screen.
  Two things this deliberately does **not** change: links in a reply are still
  links — Markdown writes those, and they stay reachable by keyboard — and
  Markdown's own **checklists** keep their box. They are drawn with ☐ and ☑
  characters now rather than a real checkbox, which is why they take your
  theme's colour; they were never clickable in the first place. (#612)

- **Quitting with a document open in its own window no longer leaves an empty
  window behind the next time you start up.** switchboard.ai does not reopen
  document viewers across a restart (that is still to come), but it was
  reopening the *window* one had been in and then emptying it — so you could
  come back to a blank second window that belonged to nothing. Now that window
  is simply not reopened. A window that also holds a session is unaffected: it
  comes back with its session, minus the document tab. (#494)

### Fixed

- **Right-click menus now stay on the screen.** A session row's menu drew at
  the pointer and simply ran off the bottom of a short window — on a small
  laptop screen or a half-height window, the lower menu items (including the
  whole focus-stealing section) were unreachable, with no scrollbar and no
  hint anything was missing. The menu now flips above the pointer when there
  is no room below, sits against the edge when neither side fits, and scrolls
  itself if it is taller than the window.
- **The `ask` autonomy mode asks again.** `ask` never told Claude Code which
  permission mode to use — it let the CLI pick its own, and for years the CLI
  picked "stop and ask a person". Recent versions changed that pick: on a Pro,
  Max or Team plan the CLI now starts sessions in **auto** mode, where a second
  model reviews each action instead of you. So a session you had set to `ask`
  was quietly being reviewed by a classifier. switchboard's own approval bar
  hid most of it — that still held every shell command and every edit — but
  anything it does not cover went through without you. `ask` now names the mode
  outright, and a session started at `ask` is back to stopping for you. You may
  see a few more prompts than you did last week; that is the mode doing what its
  name says. Auto mode is still one **Shift+Tab** away inside a session's
  terminal if you want it. (#587)

- **A suspended session can now be maximized by double-clicking it.** A session
  that came back with the app and hasn't been resumed yet drew
  no card header at all, so the double-click that fills the workspace with one
  session had nothing to land on — the keyboard shortcut worked, the mouse did
  not, and the manual had to write the exception down. Its card now keeps a
  header with the session's name, colour, badge and the word *suspended*.
  Maximizing it doesn't wake it up: it stays suspended, with its **Resume**
  button, until you press that. (#216)

- **A document tab's ✕ no longer claims it ends your session.** Every tab in
  the app was labelled "Close (ends the session)" — true of a session card, and
  simply wrong on a document or a Changes tab, neither of which ends anything. A
  document's ✕ now says **Close document** and a Changes tab's says **Close**.

- **A prompt that is just a picture is no longer lost.** An unsent prompt has
  been kept since 0.7.0, but only the words: the files you had attached
  vanished the moment the card was rebuilt — switching it to Terminal and back
  was enough — so a card holding nothing but a pasted screenshot lost the whole
  prompt. The chips now come back with the words. Their contents are still
  never written to disk, so a full restart does drop them; when it does, the
  composer now says which files it lost and asks you to attach them again
  rather than emptying itself in silence.

- **switchboard now tells you when it has moved a card's conversation, and two
  cards can no longer share one.** A card whose conversation had gone missing was
  already being reconnected to the right one automatically, but it said so only
  in the log — so a session that came back somewhere unexpected looked exactly
  like a bug. It now says so in the Events drawer, in a notice you can dismiss.
  A separate old fault could leave two cards pointing at the **same**
  conversation, with both resuming into one transcript; that pair is now
  untangled on the next launch — the card actually in the conversation keeps it
  (or, if both are, the older card does), and the other one starts a new
  conversation. Nothing is deleted doing it: the given-up conversation is still
  recorded on the card that gave it up, no other card can take it, and the manual
  explains how to swap the two back by hand. Both notices stay put until you
  dismiss them, so quitting without opening the drawer can't lose them.

### Internal

- **When a session's CLI dies badly, the log now says what it said on the way
  out.** The stream transport kept the last few KB of the CLI's error output and
  its framing counters, and showed them to nobody. A session whose stderr or
  framing had anything to report now writes one summary line as it ends — exit
  code, the counters, and the tail of what the CLI printed, which is the part
  that a flood of error output used to push out of the log. A healthy session
  still says nothing at all. (#593)
- The fake CLI the automated tests run against now gives every session its own
  conversation id instead of one shared constant, so a test with two sessions is
  two conversations, the way two real sessions are. Nothing changes for anyone using
  switchboard.ai; it removes a state the real CLI cannot produce, which the code
  that repairs and de-duplicates conversation pointers was being handed. (#603)
- **A part of the window that breaks can come back on its own.** The crash
  barrier around each contributed surface (status-bar items, session panels,
  document viewers) used to latch: one error and that piece of the window was
  an empty gap until switchboard was restarted. It now retries the surface on
  its next update, and only gives up — quietly, as before — after three
  failures in a row, so a piece that is genuinely broken cannot spin.
- **A broken conversation block can no longer blank the window.** The crash
  barrier the rest of the window already had now wraps each block in the
  conversation feed too. Before this, a block that failed while being drawn —
  from one malformed line in a transcript — took down the whole switchboard.ai
  window, every session's terminal included; now it leaves a gap where that one
  block would have been, comes back on the next update, and everything else in
  the conversation keeps working. (#594)
- Accessibility markup written by a document or a reply is now removed along
  with everything else the renderer refuses. Nothing in switchboard.ai ever
  acted on it, but a screen reader did — so a file could label a button
  "Cancel" while it said Approve, hide a line of text from the accessibility
  tree while leaving it on screen, or interrupt an announcement the app was
  making. Every accessible name, role and announcement in a rendered document
  or reply is now one switchboard.ai wrote. (#509)
- Finished the job 0.4.0 started: the older HTML ways of styling text — `<font
  color size face>`, `<hr color size>`, `bgcolor`, `background` — are now
  removed everywhere the app renders Markdown (the conversation feed, the
  document viewer, release notes), so "a reply can't repaint itself in colours
  your theme didn't choose" is true without the footnote that used to follow it.
  Four more go with them, and they are not about looks at all: `hidden` and
  `popover`, either of which left text in the document — and in a code block's
  **Copy** button — while taking it off the screen; `inert`, which left it on
  screen while taking it away from a screen reader and the keyboard; and
  `tabindex`, which let content add itself to, or jump the queue in, your Tab
  order. Nothing Markdown itself writes is affected; table alignment is the one
  legacy attribute that stays, because that is how Markdown aligns a column.
  (#466, #598)
- Gave every test that starts a real child process — `git`, or node running one
  of the build scripts — an explicit time limit. They had been running under the
  test runner's five-second default, which is a budget for a pure function and
  not for a test that shells out a dozen times: one of them took 7.1 seconds on
  a busy Windows CI machine and was killed, turning a pull request that had not
  touched it red. Nothing about the tests themselves changed — only the ceiling
  that decides whether a slow machine reports the test's own verdict or an
  opaque timeout. (#512)
- Extracted the Direct-session setup the end-to-end tests open with — make a
  project folder, launch on the default transport, prove it really is Direct,
  drive a turn of tool calls — into one shared helper. Two specs had grown their
  own copy of the same twenty lines and a third was about to; they now call the
  helper instead, so the next test that needs a Direct session starts from a
  single line rather than a copy that can quietly drift. No test's behaviour
  changed. (#497)
- One default for a session's transport, not two. A live session record always
  carries the transport it was spawned on, so the type now says so and the card
  reads main's answer verbatim — the stray `'pty'` fallback that contradicted
  the shared default is gone, with typecheck-level pins on both ends (#445).
- The renderer's picture of a running session is no longer a hand-copied one.
  What the main process sends about a live session and what the window expects
  to receive were two separate declarations that nothing compared, so they had
  quietly stopped matching — the shared description of a session's status said
  "any text at all" rather than the seven states it can actually be in. Both
  sides now read
  one declaration, and a new field has to say whether it is for the window or
  for main before it will compile (#590).
- **Stream-transport diagnostics now reach the log.** Parse failures, overlong
  lines, CLI stderr and dead-pipe writes were produced by the stream-json
  transport and dropped on the floor — nothing subscribed. They are written to
  `switchboard.log` under the `transport` subsystem, throttled so a wedged
  session cannot rotate the rest of the log away. Nothing changes on screen.

## 0.8.0 — 2026-08-19

### Added

- **A File menu, with Open File and Exit.** Opening a file used to be possible
  only from the command palette, which meant knowing it was there at all. There
  is now a **File** menu at the top left, where every desktop app has put one:
  **Open File…** browses for any file and shows it in a document tab, and
  **Exit** quits. The browser starts in the folder of the session you are
  looking at, and after that wherever you last browsed to — so opening a second
  file from the same place is one click, not a journey. **Ctrl+O** does the same
  thing from anywhere in the app, including while you are typing a prompt. Inside
  a session's **Terminal** the key still belongs to Claude Code, which uses it
  for its own transcript view.
- **A file opens next to the session you are in.** Documents used to appear
  wherever the workspace happened to have room. The first one now opens beside
  the session you were looking at, splitting that part of the workspace, and the
  ones after it join it as tabs. It is still never a tab inside the session
  itself — your session tabs stay sessions.

### Fixed

- **A question now waits as long as you need.** Questions used to be declined on
  your behalf after half an hour — so stepping away mid-question and coming back
  to answer it meant your answer went nowhere, and Claude had already been told
  nobody replied. There is no time limit now: a question waits until you answer
  it, for as long as switchboard is open. (Permission requests keep their
  five-minute limit — those are a glance and a click.)
- **A popped-out session comes to the front when you click it.** With a session
  torn off into its own window and that window behind another one, clicking its
  row in the sidebar focused it invisibly — the window stayed buried. It now
  comes forward. Clicking the main switchboard.ai window still leaves your
  popped-out windows exactly where they are: they only come forward when you ask
  for that particular session.
- **The Changes tab comes back to the file you were reading.** Switching a
  session to another tab and back used to return the Changes tab with nothing
  selected at all — you picked your file again and found your place again, every
  time. It now reopens on the same file, at the same line. If that file has
  stopped being a change in the meantime — you committed it, or discarded it —
  the tab opens clean rather than showing you a blank comparison. It remembers
  until you quit, not across a restart.
- **A document keeps your place when you glance at another one.** With two
  documents open side by side as tabs, reading halfway down one and clicking the
  other took you back to the top of the first when you came back. Both now stay
  where you left them.

## 0.7.0 — 2026-08-17

### Added

- **Claude can ask you a question, and you can click the answer.** Sometimes
  Claude doesn't want permission — it wants a decision: *"which of these three
  approaches should I take?"*, *"which file did you mean?"* Until now those
  questions had nowhere to go in a Direct-mode session. They now appear as a
  panel just above the prompt box, in the same place permission requests appear,
  with the question written out and its answers as a list you can click. Round
  buttons mean pick one; square boxes mean pick as many as you like. **There is
  always an "Other"** — tick it and a text box opens where you type your own
  answer in your own words, and Claude reads it exactly as if it had offered it
  as an option, which is what keeps a question with the wrong four choices
  answerable instead of answerable-wrongly. Claude can ask several questions in
  one go: they are shown stacked, each with a tick once it is answered, and
  **Send answer** stays greyed out until every one of them has one. It all works
  from the keyboard — arrow keys move between answers, Space picks, Enter sends.
  **Don't answer** is a real answer too, and a safe one: Claude is told you
  declined and asks again in ordinary conversation rather than getting stuck.
  Take your time — a question waits half an hour rather than a permission
  request's five minutes, and a half-finished answer survives leaving the panel,
  so you can go and read the diff on the **Changes** tab and come back to your
  ticks and your typed text still there.
- Two things it deliberately does not do, both for the same reason — a question
  can only be answered by a person. **"Allow all (this session)" does not answer
  questions**: it is a standing yes to *tool use*, not to *you*, so questions
  still wait even in a session where everything else is automatic. And the
  desktop pop-up for a question carries **no Allow button** — it says what is
  being asked and clicking it brings you to the panel, because a button on a
  pop-up could only ever skip the question, never answer it.
- **Terminal-mode sessions keep their questions in the terminal.** Claude Code
  draws them there itself and switchboard cannot reach in, so you will find
  them on the **Terminal** tab rather than as a panel. Switch a session to
  Direct mode for the clickable version.

### Changed

- **Find is a bar first, not a list.** Ctrl+F used to swing the results list
  open before you had typed anything useful. Now the bar does the ordinary job
  on its own — the match count, Enter and Shift+Enter to walk them — and the
  list stays behind its **▸** until you ask for it.

### Fixed

- **Sessions come back where you left them.** Restarting switchboard used to
  drop every session's conversation at the very top, so the first thing you saw
  was the beginning of a conversation you had been reading the end of. Feeds now
  land at the tail where they belong, and stay put when a panel is dragged to a
  different part of the workspace.
- **Find works in a resumed session.** Resuming a session used to leave its
  search able to list matches but not jump to them, with a notice over the whole
  session saying so. Now each match is resolved on its own: everything from
  after the resume jumps normally, only the older hydrated part of the
  conversation stays unjumpable, and it says so about that one match instead of
  over the whole session.

## 0.6.0 — 2026-08-16

### Added

- **Right-click menus.** Right-clicking anywhere in switchboard used to do
  nothing at all. Now a right-click in the prompt box — or any other text box —
  gives you **Cut, Copy, Paste and Select All**, greyed out when they would do
  nothing (no Cut with nothing selected, no Paste with an empty clipboard).
  Right-clicking text you have selected in a session's conversation, or in a
  document, offers **Copy**. Pasting from the menu works exactly like Ctrl+V,
  pictures included: a screenshot pasted from the menu becomes the same chip
  under the box. Popped-out session windows get the menus too. Right-clicking
  in the **Terminal** tab is left alone deliberately — the terminal has its own
  conventions and they are the CLI's, not ours.
- **Start a new session without leaving a popped-out window.** Tearing a session
  into its own window used to leave you with no way to start another one from
  there: every "new session" control lives in the main window's sidebar, so a
  second monitor meant going back to the first one to ask. A popped-out card's
  header now has a **＋** next to the pop-out button, and **Ctrl+N** works in
  that window too. The new session opens as a tab right beside the one you asked
  from, on the monitor you are already looking at, and the folder picker opens
  over that window instead of dragging the main window in front of you. It is an
  ordinary session in every other way — it gets a row in the Sessions list, it
  can ask for your attention, and **⤡** docks it back into the main window on
  its own. Sessions started from the main window are unchanged: they still open
  there, at full size, and never on top of a document you have open.
- **Quiet hours.** Set two times — press **Ctrl+Shift+P** and type *quiet
  hours*, or use the button in **About** — and between them switchboard will not
  make a noise at you. Pop-ups, session sounds, spoken announcements and phone
  push all stop; your sessions keep running and everything still lands in the
  Events panel, you just are not told about it until the window is over. A
  window that runs past midnight is fine (`22:00` until `07:00` means
  overnight), the times are your machine's clock so they follow you across
  timezones, and daylight saving needs no thought: they mean the numbers on the
  clock on the wall. The dialog's bottom line tells you whether the window is
  open right now and how many notifications it has held, because a feature whose
  whole job is to do nothing is otherwise impossible to trust.
- **Nothing is lost while it is quiet.** Every notification the window holds
  back is written down — what happened, when, which session, and which channels
  were held — and that list survives closing the app. The *missed-events digest*
  that shows it to you on return is the next thing to land; this release is what
  fills it. The list keeps the 200 most recent.

### Changed

- **Every file you open now gets its own tab, and the 📌 is gone.** Opening a
  second document used to *replace* the one you were reading, and the pin was
  how you stopped it. That is over: a new file opens beside the ones already
  open, nothing closes on its own, and a document goes away only when you close
  its tab with the **✕**. Opening a file that is already open still just brings
  its tab to the front. If you liked a tidy tab strip, closing the ones you are
  done with is now your call rather than the app's.
- **Quiet hours no longer silence webhooks.** They used to stop every channel
  including the webhook; now they stop everything aimed at *you* and let the
  webhook through. A webhook goes to a program — usually the very program you
  set up so that something would be watching while you are not — and a
  dashboard or log with a hole in it every night from 22:00 to 07:00 is a broken
  one, in a way whose cause (a notification setting on another screen) is
  miserable to track down. If your webhook really is person-facing — it flashes
  a lamp, it pages you — a rule can be marked to obey quiet hours anyway; see
  the manual. The 🔔 title-bar switch is unchanged and still silences
  everything, webhooks included.
- **A quiet-hours time that switchboard cannot read is now refused** rather than
  stored. A workspace file carrying something like `"10pm"` used to look
  configured while silencing nothing at all.
- **The Events panel is a drawer now, and your sessions get the space back.**
  It used to be a permanent column down the right-hand side, about an inch wide,
  present in every layout whether or not anything was in it. That inch now
  belongs to your sessions — in every layout, all the time. What is left on the
  right edge is a **narrow tab with a number on it**: how many sessions are
  waiting on you. Click it — or press **Ctrl+E**, or find *"Show or hide the
  events drawer"* in the command palette — and the drawer slides out over the
  workspace with exactly what the panel always held: one entry per session, in
  the order you should deal with them. **Esc** closes it and puts your cursor
  back where it was.

  Nothing inside it changed and nothing moved out of it: the same rows with the
  same **✕**, the same click-to-jump, and the same three notices — a new version
  is ready, a monitor came back and your pop-outs can be restored, or Anthropic
  is having an incident. It opens *over* your sessions rather than shoving them
  aside, so glancing at the queue never re-lays-out the window you were reading.
  And it starts closed each time you launch.

  You do not have to open it to know whether it is worth opening. The tab
  carries the count, tints itself with the most urgent thing waiting, and grows
  **a small dot when there is a notice inside** — so an update or an incident
  still catches your eye from behind a closed drawer. If you use a screen
  reader, the tab reads all three out in words, and a notice arriving behind a
  closed drawer is announced when it lands rather than waiting to be found.
- **The status bar now says how many sessions are waiting on you.** Bottom
  right, next to the session count, permanently: *"3 waiting"*. It never needs
  opening and never moves, so the question the Events column used to answer just
  by being there is still answerable with a glance — and it is the same number
  **Ctrl+Space** walks through.

### Fixed

- **`Ctrl+F` now works in a document.** Press it with a document tab in front of
  you and switchboard's find bar opens over that document: type and matches
  light up, `Enter` and `Shift+Enter` step, the count reads "3 of 12", `Esc`
  closes it and takes the highlights with it, and the ▸ button lists every
  match. It was silently doing nothing before. Only the document you are
  reading is searched — never another document, never a session — and it works
  the same in a popped-out document window. Any file that is not Markdown (and
  Markdown under **Source**) hands you to the editor's own find box instead,
  which is the fuller one, exactly as the **Changes** tab does.
- **Find now shows you where the word is.** Stepping through matches in a
  session used to scroll the conversation up and down without highlighting
  anything, so you had to re-read the block to find the word you searched for.
  The match you are standing on is now highlighted brightly, the other
  occurrences on screen get a quieter highlight, and if the match is buried
  a long way down a tall tool output the view scrolls again so the word itself
  is on screen. Closing the bar takes the highlights with it, and they are
  never part of what you copy — selecting highlighted text, or pressing
  **Copy** on a code block containing a match, gives you the text exactly as
  the session wrote it.
- **An update now actually brings the app back.** Installing a release from
  inside switchboard.ai did everything it said it would — downloaded, checked,
  installed — and then left you staring at a closed app, having promised on
  screen that it "will close and reopen on the new version". The update was
  fine; only the reopening was missing. The silent installer is now told to
  relaunch us, so pressing **Update** ends with the app back on your screen on
  the new version, as it always claimed it would.
- **Links in a session's answers open in your browser.** A link in a reply
  looked like a link, went blue like a link, and did absolutely nothing when
  you clicked it — the click was swallowed on the way out and never reached
  anything. Now it opens in your normal web browser, including from a
  popped-out card, and switchboard.ai itself never navigates away from the
  session you were reading. Ordinary web links only (`http`, `https`,
  `mailto`): anything else in a link — a scheme that would run a program or
  open a file off your disk — still does nothing at all, on purpose, because
  the text of an answer is written by whatever the session was reading.
- **A card can no longer forget which conversation it was in.** switchboard
  records a session's conversation the moment Claude Code names one — but Claude
  Code doesn't write that conversation to disk until you actually send
  something. Open a session, close it again without typing, and the card was
  left pointing at a conversation that had never been written down; the next
  launch found nothing there, gave up, and **erased the card's only pointer to
  the conversation it really had**. The same thing happened if the lookup simply
  failed for a moment — one antivirus scan or file-indexer at the wrong instant
  and a working card was reset for good. Both are gone. A card now remembers the
  conversations it has been in, not just the latest one: if the newest has
  nothing on disk it falls back to the one that does, and a lookup that fails is
  treated as "not right now" instead of "gone for ever". Nothing about your
  history is ever deleted on the strength of a failed look.
- **Cards that were already orphaned repair themselves on the next launch.** If
  a card lost its conversation to the bug above, switchboard now notices at
  start-up that its conversation isn't on disk, looks in that project's own
  history for the one it walked away from, and reattaches it — you get your
  session back with its transcript, and the app writes a line in the log saying
  what it reattached and why. It only ever does this for a card that *had* a
  conversation and lost it, it never takes one another card is already in, and
  it never guesses off a folder it couldn't read, and it leaves alone anything
  written to in the last few minutes — that's far more likely to be a `claude`
  session you have open in a terminal than a conversation a card mislaid.
- **A prompt you started writing is no longer thrown away.** Text typed into a
  session's prompt box and not yet sent used to vanish the moment that view went
  away — switching the card to its **Terminal** or **Changes** tab and back, or
  quitting switchboard. It is now kept per session, saved as you type, and it
  comes back: on the Session tab, in a popped-out window and when you dock the
  card back in, and after you quit and reopen — including for a session that was
  suspended and resumes later. Sending the prompt clears it, as you would
  expect, and a box you emptied stores nothing.
- **The Changes tab shows side-by-side diffs again, and now lets you say so.**
  A diff was arriving in one column no matter how much room it had, with no
  visible way to ask for two. The tab had in fact been asking for side-by-side
  all along — Monaco quietly overrides that below 900 pixels of editor width,
  and a Changes tab in a normal window sits just under it, so the override
  fired every time and said nothing. That silent rule is gone. There is now a
  **Side by side / Inline** pair of buttons above the diff, side by side is the
  default, your choice applies to every Changes tab and is remembered across
  restarts, and the command palette has *Toggle side-by-side / inline diff*.
  Genuinely tiny panes — under 400 pixels, where two columns hold about 18
  characters each — still fall back to one column, but the tab says so in
  words, the button stays selected, and the second column returns the moment
  there is room for it.

### Internal

- Fixed the end-to-end test that kept failing on the Windows CI machine and
  nowhere else — five red runs in two days, on branches that had not touched
  anything near it. The tests walk the conversation with the keyboard and then
  expect one more Tab to land in the prompt box, which was true until the
  "↓ Jump to latest" button was added between the two. That button only appears
  when the conversation has scrolled off the bottom *and* is taller than its
  pane — true on the CI machine's small screen, false on a developer's — so the
  Tab landed on the button there and in the prompt box here. The walks now
  expect either order, and a test that states the CI machine's screen size pins
  the two-step one down everywhere.

## 0.5.0 — 2026-08-14

### Added

- **Paste a picture into the prompt box.** Copy a screenshot, something from
  Paint, or an image off a web page, press **Ctrl+V** in a session's prompt
  box, and it attaches as a small chip with a thumbnail — then type your
  question and press Enter, and Claude actually looks at it. The ✕ on the chip
  removes it before you send, several images can ride one prompt, and an image
  on its own is a perfectly good prompt. If your clipboard holds text *and* a
  picture, you get both. Pasting ordinary text is completely unchanged.
  Anything it cannot send it says so about, under the box, before you have
  waited on a reply: an image that is too big, a format Claude cannot read
  (only PNG, JPEG, GIF and WebP work — for anything else, put its file path in
  the prompt), or a session running in **Terminal mode**, where pictures have
  to be pasted into the Terminal tab instead. And if a prompt with a picture
  does not go, nothing is cleared — your words and your image stay where they
  are.
- **Drag files onto the prompt box — not just pictures.** Drag one or more
  files from Explorer onto a session's prompt box and they attach as chips, the
  same ones a pasted picture uses. Markdown, plain text and source files
  (`.md`, `.ts`, `.py`, `.json`, `.log`, `.csv`, `LICENSE`, `Makefile`,
  `.gitignore` and a hundred-odd more), images, SVGs and PDFs all work, and
  each one is sent in the form Claude reads best — a text file arrives as its
  **contents**, labelled with its name, not as a path Claude has to go and open.
  Up to eight per prompt, mixed kinds welcome, in the order you dropped them.
  Anything it cannot use it says so about, under the box: a file too big, a
  type Claude cannot read (it names the file-path escape hatch instead), an
  empty file, or a **folder** — which cannot be attached to a prompt, though
  dropping one anywhere *else* in the window still opens it as a session, as it
  always did.
- **Copy the code a session just gave you.** Code blocks in an answer now carry
  a small header with the language on the left and a **Copy** button on the
  right — one click puts the whole block on your clipboard, exactly as written.
  Open a command box and its **IN** and **OUT** sections get one too: **OUT**
  copies the entire output, not just the line the collapsed box was showing.
  It's the same button the document viewer has always had on its code blocks,
  it's reachable with the arrow keys along with everything else in a
  conversation, and it works in a popped-out card.
- **`Ctrl+F` now searches the session's terminal too, and says which is which.**
  One press searches both the conversation and the terminal's scrollback, and
  the bar reports them as two counts rather than one — "12 in Session · 3 in
  Terminal (scrollback only)". A match in the terminal is highlighted where it
  sits and `Enter` scrolls to it, reaching back through the whole scrollback and
  not just the visible screen. The two numbers are never added together, because
  they are not the same depth: the conversation is the whole session, the
  terminal is the last 5,000 lines. That is why a terminal group showing **0**
  still says "scrollback only" — it means *not in the last 5,000 lines*, not
  *never printed*. `Ctrl+F` pressed with your cursor inside the terminal still
  goes to the program running there, deliberately: it is a real key in the CLI.
  From there, `Ctrl+Shift+P` → **Find in session** opens the bar.
- **An open document updates itself.** Leave a file open in the document
  viewer — a README, a plan, a running log — while a session rewrites it, and
  it re-renders on the spot instead of going stale until you close and reopen
  it. You keep your scroll position, so you can read the middle of a file that
  is being rewritten around you. A burst of writes (which is what one "save"
  from a session usually is) settles into a single update rather than ten, and a
  file that is deleted while you are reading it gets a strip saying so with the
  last version still on screen — not an error page, and not a blank one. If the
  file comes back, so does the live view.
- **Every session can have its own sound, and switchboard can say which one
  wants you.** Turn on **🔊 session sounds** in the title bar and each session
  rings a different short cue instead of everything sharing one beep — so with
  six cards open you can tell which one needs you without looking. Sounds are
  handed out automatically in the order you open sessions; pick a different one
  from a session's **⋯ menu**, where each click plays the next of the eight and
  pins it to that session for good. Turn on **🗣 announce** and it will *say* it
  out loud — *"Add markdown preview needs your input"* — using your computer's
  own voice, with nothing sent anywhere. The voice prefers a session's task
  label and falls back to its title, and it only speaks while you are not in
  switchboard, like the desktop pop-ups. Both are off until you ask for them,
  the cue replaces the beep rather than adding to it, and if a sound cannot be
  played you get the plain beep instead of silence.

### Changed

- **The 🔓 auto-trust / 🔒 ask trust chip is now greyed out when nothing could
  ask you.** Claude Code only ever raises its folder-trust question in Terminal
  mode, so on a workspace where every session is in Direct mode — the default —
  picking **🔒 ask trust** could never actually get you asked. The chip is now
  disabled there, and hovering it says why. Switch any session to Terminal mode
  from its **⋯** menu and the chip comes straight back, including while that
  session is still running and waiting for its restart. Whatever you had chosen
  is kept and still shown: being greyed out takes away the switch, never your
  answer.
- **Direct-mode sessions no longer accept a folder on your behalf.** With
  auto-trust on, switchboard records your acceptance in Claude Code's own
  settings before a session starts — so that the trust prompt never interrupts
  you. It now does that only for Terminal-mode sessions, the only ones Claude
  Code would ever have asked. A Direct session leaves the setting exactly as it
  found it, so a folder you have only ever run in Direct mode still has the
  question waiting the first time you open it in Terminal mode — set the chip to
  **🔒 ask trust** before that first Terminal start if you want to answer it
  yourself, since auto-trust is what answers it otherwise. (Nothing is lost by
  not writing it: measured against claude 2.1.226, an untrusted folder in Direct
  mode runs normally, with your project settings and hooks.)

### Fixed

- **A reply can no longer take over a conversation's own controls.** Replies are
  rendered Markdown, and Markdown can carry raw HTML. If that HTML happened to
  copy the small markers switchboard.ai puts on its own expanders and blocks, the
  app believed them — so a single message could stop the arrow keys moving
  between the real tool blocks below it, put a fake control on the keyboard path,
  or send **Find** to the wrong paragraph and highlight it as the match. Nothing
  a message or a document contains counts as the app's own markup any more, on
  every surface that renders Markdown: the conversation, the document viewer and
  the update notes.
- **Find can now jump in Direct-mode sessions.** Clicking a result in the
  find bar's list scrolls to that match and opens whatever was covering it,
  in every session — Direct mode included, which used to list matches but
  could not take you to them. Matches from further back than the loaded view
  are still list-only and labelled as such, exactly as before.
- **A new session no longer opens into a sliver you cannot see, or on top of the
  file you are reading.** Popping a session into its own window leaves a gap in
  the main window for it to dock back into — and starting a session while every
  card was popped out put the new one into that gap, a couple of dozen pixels
  wide, with only its row in the sessions list to say it existed. It now opens
  at full size in that space instead. It also stays out of the document
  area: with a file open and the session popped out, the new card used to arrive
  as a tab over the document instead of beside it.
- **A Direct session that can't find its transcript no longer sends you to a
  terminal it hasn't got.** When the Session tab gave up looking for a
  conversation file it signed off with "The Terminal tab is unaffected — your
  session is still running there" — which is true in Terminal mode and was
  being said in Direct mode too, where the Terminal tab's entire content is "No
  terminal for this session". Two honest sentences in one window adding up to a
  wild goose chase. A Direct session now gets the sentence that fits it: its
  replies come into that window over its own connection and were never read out
  of that file, the status on the card header says what it's doing, and what
  the missing file actually costs is usage totals and resuming the conversation
  later. Terminal-mode sessions read exactly as before.
- **A `↓ Jump to latest` button, for when the conversation has left you
  behind.** Scrolling up in a session — or walking it with the arrow keys —
  deliberately unsticks the view from the newest message, so that a reply
  arriving mid-read can't drag you off what you were reading. Getting back
  meant scrolling all the way to the bottom by hand, and nothing on screen even
  said the view had stopped following: on a small window, where a single turn
  can be taller than the pane, it was easy to end up parked at the top of a
  session that looked idle and was in fact still talking. A button now appears
  just above the prompt box whenever you're away from the bottom of a
  conversation that has a bottom to be away from — one press and you're back at
  the newest message and following again. It's one `Tab` from the conversation
  and one `Shift+Tab` from the prompt box, and it takes itself away when it has
  nothing to offer.

### Internal

- The end-to-end tests can now run on a second monitor, so a local run stops
  throwing app windows across the screen you are working on: set
  `SWITCHBOARD_E2E_MONITOR=2` (monitor 1 is always your primary one). With it
  unset — and on any machine with a single display, which is every CI runner —
  nothing changes at all. It quietens the screen and not the keyboard: showing
  a window still takes the focus wherever it is.
- Tightened up the housekeeping that clears out the files switchboard writes
  for each session. The startup pass that removes leftover access files now
  checks that a folder's name is one switchboard actually created before it
  deletes anything inside it — previously anything that happened to be sitting
  in that folder was fair game — and it leaves alone anything belonging to a
  session that is running right now, stopping after a couple of seconds if
  there is a large backlog so that starting the app is never held up. And when
  a session fails to start at all, the access it had been granted is now handed
  back immediately instead of being held until you quit. Nothing about this is
  visible while things are working; it is the tidy-up behind the scenes.

## 0.4.0 — 2026-08-13

### Added

- **Answer a permission from the desktop pop-up.** When a session asks
  permission while you are in another app, the pop-up now carries **Allow** and
  **Deny** — press one and the tool runs, or Claude is told no, without
  switchboard ever coming to the front. The pop-up names what it would allow
  ("Allow Bash? npm run build"), not just that something is waiting. Clicking
  the pop-up *body* is never an answer: it brings switchboard forward onto the
  card that is asking. Answer it anywhere else — the approval bar, the Events
  panel, the batch bar — and the pop-up is withdrawn, so a stale **Allow** can
  never sit in your notification centre for a settled question. Buttons on
  notifications are the operating system's to grant: Windows and macOS get
  them (an installed build on Windows, a signed one on macOS); Linux gets the
  click-to-jump path instead. The approval bar in the app is unchanged and is
  always there.

- **A session's task label now fills itself in.** Claude Code gives every
  conversation a short title of its own; if you have not typed a label, the card
  shows that instead — so a screen full of sessions reads "Add markdown
  preview", "Fix the login redirect" rather than three copies of your folder
  name. It usually turns up a turn or two after your first prompt, keeps up when
  Claude rewords it, and rides into desktop notifications ("Add markdown preview
  needs your input"). Anything you type wins permanently, clearing the box hands
  it back, and a conversation Claude never names simply has no label — exactly
  as before. Costs nothing: the transcript was already being read, and no tokens
  are spent.
- **🏷 auto labels** in the title bar turns that off. The label is derived from
  what you asked, so this takes it off the card, out of the sessions list and
  out of notifications in one click — for a screen-share or a demo. Labels you
  typed yourself are never hidden, nothing is deleted, and turning it back on
  restores them instantly.
- **Tell me when *this* one is done.** Each session's ⋯ menu now has a **Notify
  when done** tick-box. Tick it and that session pops up a desktop notification
  when it finishes a turn — only while you're in another window, and only for
  the sessions you asked about. Every other session goes quiet on finishing,
  because a pop-up for every five-second turn is noise. The tick is remembered
  across restarts.
- Notifications are now driven by **rules** — *when [event] in [this session or
  any], and [the window is or isn't in front] → [do something]*. The checkbox
  above is the first one, and the Allow/Deny buttons and the phone push below
  are rules as well — so a per-session sound, or a spoken announcement, can be
  added the same way later rather than each needing a setting of its own.
- **A session can now reach your phone.** Point switchboard at an
  [ntfy](https://ntfy.sh) topic or a [Pushover](https://pushover.net) account
  and it will buzz your phone when a session needs permission, needs input, or
  crashes — but only while you are away from the app, and never at an urgency
  that overrides your phone's do-not-disturb. Set it up with `Ctrl+Shift+P` →
  *phone push*, or from the About panel; there is a **Send test** button so you
  find out it works before you need it to.
- **Webhooks.** The same events can be POSTed as JSON to a URL you own — a
  dashboard, a Slack relay, a home automation. The body is documented in the
  manual and carries the event type, the session and card ids, the title and a
  timestamp, and nothing else: no folder, no file paths, no prompt text. Unlike
  the phone push it fires whatever the window is doing, and includes finished
  turns.
- **Your credentials go into your operating system's credential store** —
  Windows DPAPI, the macOS Keychain, your Linux keyring — never into a
  switchboard file, and never into the logs. switchboard cannot show a saved
  value back to you: the box stays empty and says "saved" instead. Paste a new
  value over it to change it, or press Forget. On a Linux box with no keyring
  it says so and refuses to store anything rather than writing a token to a
  plain file. All of this is off until you set it up, and the app is entirely usable
  with none of it configured — a phone that is off, or a webhook host that has
  gone away, can never hold a session up, and the failure is logged once rather
  than on every event.
- **The app now knows when Anthropic is having a day.** A small dot at the
  right-hand end of the bottom bar reflects Anthropic's public status page —
  green for all clear, amber for degraded, red for an outage, hollow grey when
  it could not find out. Hover it for the page's own summary, any open
  incidents, and when it last checked. Open incidents also appear as a card at
  the top of the Events panel, and disappear when they resolve.
- **"Several sessions just hit errors — this may not be you."** Status pages
  lag reality, so switchboard also watches your own window: when three
  different sessions hit errors within about five minutes, an amber strip says
  so. It clears itself the moment one of them completes normally, and it works
  even with the status check turned off — that half never touches the network.
- **Check provider status** can be turned off in About this build, next to the
  update setting. The check is a plain read of a public page: nothing about
  your sessions, your machine or your work is ever sent.
- **Read a file in the app, rendered.** A new document viewer opens Markdown as
  Markdown — tables, task lists, code blocks with a Copy button, an outline for
  long documents, and links to other files in the project that open right there
  with back and forward. Open one from **Open file…** in the command list
  (`Ctrl+Shift+P`), or by clicking a file's path in the Changes tab. Anything
  that isn't Markdown opens as read-only, syntax-coloured source; the
  `Rendered | Source` buttons switch between them and each keeps its own scroll
  position. `Ctrl+F` finds text in the document you are reading, and nowhere
  else. PDFs, images and other binaries aren't rendered — you get a card naming
  the file with **Open externally** and **Reveal in folder**, which are in the
  header of every document too. The viewer never saves anything, never loads a
  picture from the internet, and only opens files inside a folder you already
  have a session in, or files you picked yourself.
- **One document at a time, unless you say otherwise.** Opening a second file
  reuses the same viewer instead of stacking up tabs — glance at six files and
  you still have one panel, not six. When you want to keep one, click the 📌 in
  its header: that document stays put and the next file you open gets a fresh
  panel of its own. Click 📌 again to hand the slot back.
- **A document can have its own window.** The ⤢ beside the pin moves the
  document you are reading onto its own OS window — a second monitor, your
  reference open beside the work — and the same button puts it back. Closing the
  window puts it back too.
- **A document opened from a session says so.** Open a file from a session's
  Changes tab and the viewer wears that session's colour down its edge with a
  small `↳ name` chip. It is a label, not a leash: the document is not part of
  that session, does not appear in the sessions list, is never picked up by
  **Close all sessions**, and stays open after the session it came from is
  closed.

- When two or more sessions are waiting on **exactly the same** permission
  request, it now appears once, on a single card above the workspace, with
  every session named — answer all of them with one click, or allow one and
  decline another. Requests only share a card when the tool and every argument
  match character for character, so `rm -rf build` and `rm -rf /` are never
  answered together.
- **`Ctrl+F` finds things in a session.** A find bar, the way a browser means
  it: type, `Enter` and `Shift+Enter` to step, a count beside the box, `Esc` to
  close and get your cursor back. It searches the *whole* session rather than
  what happens to be on screen — including the older part a long conversation
  has scrolled out of memory, the tool output your detail level is hiding, and
  anything folded — and jumping to a match opens whatever was covering it.
  Open the results list for the matches with their surrounding text. On the
  **Changes** tab the same key hands you the diff editor's own find rather than
  putting a second, worse one on top of it. Two boundaries worth knowing:
  matches from further back than the loaded view are readable in the list but
  can't be scrolled to, and are labelled as such; and sessions in Direct mode
  currently get the list without the jump, because their conversation and their
  transcript can't yet be lined up. The Terminal tab greys the bar and says so
  instead of pretending.

### Changed

- **Rendered Markdown can no longer position itself over the app.** Anywhere
  the app shows Markdown — the conversation feed, the document viewer, release
  notes — an inline `style` written into the text is now ignored. So a reply or
  a file can't float a box over the app's own controls, hide text underneath
  one, or repaint itself in colours your theme didn't choose. A few older HTML
  tags (`<font color>` and its relatives) can still tint text; shutting those
  down is still to come. Nothing Markdown itself produces changes: tables still
  align, task lists still tick, code blocks are untouched.

### Fixed

- **A reopened session shows its conversation again.** Since 0.3.0, quitting
  switchboard and opening it again left every Direct-mode card looking blank —
  no prompts, no replies, nothing — as though the session had been wiped.
  Nothing ever was: the conversation was on disk the whole time, and Claude
  still remembered every word of it. The Session view now reads that history
  back when a session resumes, so the card comes back with the conversation you
  left in it and your next prompt carries on at the bottom of it. Very long
  conversations show their most recent stretch rather than the entire archive,
  the same as they do while running.
- **The manual was wrong about 🔒 ask trust in Direct mode.** It said you had to
  put a session on Terminal mode to answer Claude Code's folder-trust prompt.
  In fact Claude Code raises no trust question at all in Direct mode — it just
  runs in the folder — so nothing hangs and nothing needs working around. The
  real consequence is the other way round: **ask trust only does anything for
  Terminal-mode sessions.** Settings and Direct mode now say so.
- The ring that shows you which session `Ctrl+Space` just sent you to now lasts
  a second and a half **from the moment it appears on screen**. It used to be
  counted from the keypress, so on a busy machine the whole beat could pass
  before the window caught up and you saw no ring at all.
- **No more ring fireworks after a spell in a pop-out window.** `Ctrl+Space`
  works from a pop-out, but the ring it draws lives on the main window's lamp
  strip — so if that window was behind something, every jump you made while it
  was hidden used to save up its ring and fire them all off the moment you came
  back. Now only the last jump is waiting for you: one ring, on the session you
  actually landed on. A ring that is already **up on screen** is untouched —
  jump to one session, then a moment later to another, and both rings are there
  together, each fading on its own count.
- The little language badge beside a session's name (`TS`, `PY`, `JS`) is now
  filled with the session's own color and lettered in dark, instead of being
  written in that color. On the light theme it was barely visible against the
  card header; it is now readable on every theme and in every session color.
- **The prompt box now grows to fit what you actually pasted.** It used to
  count only the times you pressed Shift+Enter, so a pasted paragraph that
  filled eight lines on screen still sat in a one-line slot with the rest
  hidden. It now grows with the text as it wraps, up to twelve lines, scrolls
  inside itself past that, and shrinks back down as you delete.
- **Sessions no longer leave a folder behind on disk for ever.** Every session
  switchboard starts gets a small private folder to hold the settings file it
  hands the CLI, and nothing ever deleted it — one folder per session you had
  ever started, kept until you reinstalled. They now go when the session ends,
  however it ends, and the ones already piled up from earlier versions are
  cleared out over the next few times you open the app — a day's worth at a
  time, and never more than a couple of seconds of it per launch. Nothing you
  can see changes; you get the disk space back.
- **Opening Changes on a popped-out session no longer buries the diff in that
  session's window.** If a card was in its own pop-out window, "Open changes"
  put the diff inside that window as an extra tab — behind the session you were
  watching, and nowhere near the main window you asked from. It now always
  opens in the main window, the same as a new session does.

### Internal

- The session controls (`/clear`, `/compact`, Stop, and sending a prompt) no
  longer go quiet if the internal call behind them fails outright. They used to
  ask the app to take the message and, if that request *errored* rather than
  answering, do nothing at all and say nothing — the same shape as the Stop
  button that did nothing in Direct mode. They now fall back to the terminal
  route and leave a line in the console explaining why — for a Direct-mode
  session there is no terminal to fall back to, so what changes there is that
  the failure is visible at all rather than silent. Plus the batch of tests
  that pins the transport rules already in place: which transport a session
  ends up on is the provider's answer, not the caller's request; a mistyped
  `SWITCHBOARD_TRANSPORT` warns instead of silently landing on the opposite
  transport; and a card that explicitly chose Terminal still comes back on
  Terminal after a restart.
- A Direct-mode session now learns the conversation id it will resume with
  from the stream itself (`system:init`), instead of only from hook events —
  so "reopen the same conversation after an app restart" no longer depends on
  the hook listener staying alive, which is the path being retired. Nothing
  changes visibly today (measured 2026-08-10: the CLI does still fire hooks in
  Direct mode); this is the groundwork and the coverage. The stream test fake
  now honours `--resume`, and a new end-to-end test relaunches the app and
  proves the conversation continues.
- Where a session's transcripts live is now worked out once and handed to
  everything that reads them — the "can this session resume?" check, the
  watcher, and the replay of a resumed conversation — instead of each deciding
  for itself. Nothing changes for the sessions switchboard runs today; it
  closes the way a future non-Claude agent could have passed the resume check
  and then come back with an empty conversation.

## 0.3.0 — 2026-08-09

### Changed

- **Desktop pop-ups got quieter** — this only affects you if you had turned them
  on. They used to pop for every attention event regardless of what you were
  doing. Now: **needs permission** and **needs input** pop up only while you're
  away from the switchboard window, a **crash** still pops up even if you're
  looking right at it, and **finishing** no longer pops up at all unless you
  tick **Notify when done** on that session. The sound and the Events panel are
  unchanged.
- **New sessions now start in Direct mode** instead of Terminal mode.
  Permission requests — including the `.claude` ones that used to escape into
  the terminal and ask you twice — are answered in the card, and replies arrive
  a word at a time. The trade is that a Direct session has no Terminal tab: if
  a session needs one, switch that session to Terminal from its **⋯** menu and
  it stays there. Sessions you had already switched by hand keep exactly what
  you chose; ones you never touched move to Direct.

### Fixed

- When switchboard can't write its workspace file — a full drive, a permission,
  a backup or anti-virus tool holding the file — a banner now says so and names
  the file, instead of the failure going only to the log. It retries on its own
  and takes the banner back down the moment saving works again.
- A pop-out window that dies without warning — killed from the task bar, force
  closed, or lost with a crash — no longer takes its session with it. The card
  comes back to the main window suspended, with its **Resume** button, exactly
  as it does when you close the window normally; it used to be left in a window
  that no longer existed, visible nowhere.
- Code in the **Changes** tab is now syntax-coloured for its language instead
  of arriving as one undifferentiated wall of text — TypeScript, Python, Rust,
  Go, Markdown, Dockerfiles and around a hundred other names and extensions,
  in both light and dark. Files switchboard doesn't recognise stay plain rather
  than being coloured wrongly. Switching theme with a file open also stops
  blanking the diff.
- The installed app carries about 18 MB less: it had been shipping four
  language-server bundles it could never load.

### Internal

- Every IPC seam — groups, sessions and the capability broker — now refuses a
  call by answering rather than by throwing, so a refusal can be read and
  logged instead of surfacing as an unhandled error.
- A card left sitting on a session that crashed no longer keeps reading the
  disk for it. The transcript watch finishes what it was reading, then stops;
  everything the crashed session said stays on the card exactly as before.
- Once no card is still looking for a conversation to show — every one that was
  looking has said it couldn't find it — switchboard stops rescanning your
  transcripts folder several times a second and settles into an occasional
  check. Anything that could change the answer, from a transcript appearing to
  your next prompt, puts it straight back to looking properly, so a card that
  gave up can still pick a conversation up later on its own. Each card now
  settles down on its own account rather than waiting for every other card to
  give up too: one card still searching no longer keeps its neighbours
  rescanning, and a card you opened and never typed into stops rescanning as
  well, since Claude Code writes nothing for it until your first prompt.
  Prompting it picks straight back up.

## 0.2.0 — 2026-08-09

### Added

- Screen readers now announce a session card's **Session ended**, **Session
  didn't start** and **Session suspended** panels the moment they appear, and
  they say which session it was first — "trading-app. Session ended. Exited
  unexpectedly (code 137)" rather than an anonymous "Session ended" with
  several cards open. It waits for a gap rather than cutting across what you
  were listening to, and a card that was *already* suspended when you reopened
  switchboard stays quiet — that is how you left it, not news. Nothing on
  screen changed.

### Changed

- The app calls itself **switchboard.ai** everywhere you read its name: the
  window title, desktop notifications, the Start-menu and desktop shortcuts,
  and the Add/Remove Programs entry. The program file, the installer's
  filename and your existing settings folder are deliberately unchanged, so
  nothing you already have installed moves.

### Fixed

- A session card that never got going now says **Session didn't start**,
  explains the usual cause, points at the log line with the exact reason, and
  offers **Try again**. It used to claim "Session ended — Exited unexpectedly
  (code -1)": three things that had not happened and an exit code the app
  invented because it had nowhere to get one. Any card whose folder has been
  renamed, deleted, or lives on a drive that isn't plugged in lands here. A
  session that really ran and then stopped keeps exactly the words it had, and
  its real exit code.
- When a workspace file is too damaged to read, switchboard sets it aside so
  there is something to look at afterwards. Every copy used to go to the same
  name, so a second bad launch destroyed the copy from the first — the one that
  shows how the damage started. Each copy now carries the date and time in its
  name and can never overwrite another. Five are kept: the oldest, deliberately,
  plus the most recent; the extras in between are deleted and named in the log.
  Files you have renamed yourself are never touched.
- If setting that damaged file aside *fails* — a full disk, an anti-virus
  sitting on the folder — the damaged file is no longer written over seconds
  later by the first save of your now-empty workspace, on exactly the machine
  most likely to need the post-mortem. The save waits and tries again three
  different ways, the last of which simply renames the damaged file out of the
  way and works with no room left at all. If none of them work, the save is
  held back a few seconds, the live workspace then wins, and the log says the
  copy was lost. Nothing in the app is blocked while any of this happens.

### Internal

- Starting a session on a folder that has gone missing, and renaming a live
  session, now answer with a refusal instead of throwing an error into the
  running app — and the log names the folder and the reason, which previously
  went to a stream nothing records. On screen this is identical.
- `npm test` now spends a moment clearing the scratch folders older test runs
  left in the system temp directory — 115,314 of them had built up on one
  machine — and `npm run sweep:temp` clears the whole backlog in one go. It
  only ever touches folders our own tests named, and it is deliberately not in
  the app, which never creates them.
- The last test files making scratch folders outside the shared bookkeeping
  were moved onto it — two had no cleanup at all — and the end-to-end runner
  sweeps now as well as the unit runner. A run leaves nothing behind.
- The rule that stops hand-written colours in the interface code no longer
  reads an issue number such as `#358` as a colour, so citations in test names
  work again.
- The "Session ended" panel is now tested the real way — a session that runs
  and is then killed — rather than only through the card that never started.

## 0.1.2 — 2026-08-08

> **Errata, added at 0.2.0:** the set-aside filename named below,
> `workspace.json.corrupt`, is what 0.1.2 actually shipped and the note is left
> as released. From 0.2.0 the copy is named
> `workspace.json.corrupt-<timestamp>` and five are kept — see 0.2.0's Fixed
> group, and the manual's troubleshooting page, which describes the current
> build.

### Fixed

- Sessions with **Allow all** switched on are now genuinely silent in Direct
  mode. Before, every tool call still rang the bell — a beep, a taskbar flash,
  and a "needs permission" entry in the events panel for a question the app
  had already answered itself. Now those calls are answered inside the app
  without involving the window at all: no banner, no beep, no log spam.
- Closing (or crashing) a window can no longer strand a session that was
  waiting on a permission answer. An unanswerable question now times out to a
  safe "no" — the tool is denied and the session carries on, instead of
  hanging forever on a prompt nobody can see.
- Direct-mode sessions no longer flip to "needs permission" on background
  notification noise when nothing is actually being asked. Real questions
  still come through exactly as before.
- A group can no longer be renamed to an empty name — the edit simply ends and
  the old name stands, matching how session renames already behave. And if a
  hand-edited (or damaged) workspace file contains a blank group name, it now
  loads as "Untitled group" instead of producing an invisible, unclickable
  group.
- Pressing **Update** on a release that was withdrawn while the dialog sat
  open now says the release is no longer available, instead of the misleading
  "no installer this app can verify".
- Each session tab now shows the session's identity color and language badge,
  matching its card header. They previously always painted a grey dot.

### Added

- Screen readers now announce the "reconnect your pop-out window" offer in the
  events panel, the same way they announce update notices.
- The manual's troubleshooting page now explains what the app does with a
  damaged workspace file — both when the whole file is unreadable (it is set
  aside as `workspace.json.corrupt` and the app starts fresh) and when
  individual fields are quietly repaired.
- Every one of those load-time repairs now says so in the log: what was
  repaired or dropped, and — when the whole file was set aside — why it
  couldn't be read and where it went. Nothing about a damaged workspace is
  silent anymore.

### Internal

- The end-to-end test suite now refuses to run against a stale build, failing
  in seconds with a clear message instead of minutes of misleading failures.
- Group operations refuse bad input with a result the interface can react to
  instead of throwing, closing off a class of invisible background errors.
- Two tests that had quietly stopped proving anything were rebuilt so they
  fail when the behavior they name is actually broken.

## 0.1.1 — 2026-08-06

### Added

- One-click updates. The "there's a new release" dialog's **Update** button now
  does the whole job instead of opening a web page: it downloads the installer
  with a real progress bar and a working Cancel, checks the file against the
  checksum the release published — a download that doesn't match is deleted and
  never run — installs silently, and restarts the app. The next run confirms
  the update actually landed with a "You're now on vX" note in the events
  panel. Closing the dialog without answering leaves a small "ready to install"
  reminder there too; choosing Ignore or Skip doesn't. Every failure ends with
  a plain sentence and a link to the release page.

### Fixed

- Direct-mode sessions no longer show the "Claude is asking permission in the
  terminal" bar — there is no terminal in that mode, and the [Open Terminal]
  button it offered went nowhere. This includes the version of the bug where
  a session with "Allow all" switched on flashed that bar for a few seconds on
  every single permission, while nothing was actually waiting on you.
- A session can no longer be renamed to nothing: an empty rename box (or one
  with only spaces) now means "never mind", the same as pressing Escape, and a
  blank name can no longer sneak into the saved workspace.
- A very long session name now shortens with `…` in the card header instead of
  pushing the status pill and window buttons off the edge of the card.

### Internal

- Line endings are pinned repo-wide (`.gitattributes`, `eol=lf`).
- Build stamps on push builds name the real branch instead of "detached".
- The urgency lamp's timing-dependent tests now run on a clock the tests own.
- Every always-visible notice bar carries a height guard pinned by one shared
  regression roster.
- Group edits the app refuses now come back as an answer instead of an error
  nobody was listening for, so a refused edit can never surface as a crash
  report in the background.

---

## 0.1.0 — 2026-08-05

The first packaged build. This section describes what the app *is*, not what
changed — there is no earlier release to differ from.

### Added

- Run many Claude Code sessions in one window: a sessions rail, and a dockable
  workspace of terminal, changes and event-feed panels that can be popped out
  into their own windows.
- Attention routing — the app tells you which session needs you, and why.
- Approvals and autonomy settings, surfaced in the session's event feed where
  you can act on them.
- Per-session git status and diff viewing.
- Slash commands, a command palette, and full keyboard operation with
  screen-reader support.
- Selectable themes, including a high-contrast one.
- Session pinning (a pinned session sorts first and bulk actions skip it) and
  a focus-stealing policy that decides whether a session that needs you may
  jump to the front.
- The app checks for new releases once a day and offers the update in a small
  dialog with the release notes; checking is fail-open — no credentials or no
  network simply means no check, never an error.

### Internal

- Windows installer via electron-builder: per-user, one-click, no UAC
  (P2-E19-01).
