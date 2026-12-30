<p align="right"><a href="contents.md">☰ Contents</a></p>

# Troubleshooting

> Status: draft

## Is it me or is it them?

If several sessions are misbehaving at once — slow, refusing, erroring — check
the small dot at the right-hand end of the bottom status bar before you start
debugging your own prompt. It sits after the AI new sessions start on and
reflects that AI's public status page (Anthropic's, for Claude); hovering it
tells you what that page says.

Full details, including the "several sessions just hit errors" strip and how to
turn the check off: [Is it me or is it them?](14-provider-status.md).

## The Help menu

These live under **Help** at the top of the window, and all of them are in
the command list too (`Ctrl+Shift+P`):

| Entry | What it does |
|---|---|
| **User Manual** | Opens this manual inside the app, starting at its [Contents](contents.md) page. The links between pages work, and it is the copy that shipped with the version you are running. See [Reading files in the app](15-document-viewer.md). |
| **What the Update Changed** | The list you saw after the last update that changed how your sessions and jobs are saved, with the numbers and the folder of the copy. Only there when the update changed something. See [What the update changed](36-what-changed.md). |
| **Check for Updates…** | Asks whether there is a newer version right now. See [Updates](13-updates.md). |
| **Report a Problem…** | Collects the logs and sends them with your description — [below](#sending-a-problem-report). |
| **Feature Request…** | The same box without the logs, for something you wish the app did — [below](#asking-for-a-feature). |

## Which version am I running?

**Before you chase any bug, check you're looking at the build you think you
are.** It's the first thing to rule out, and it takes five seconds.

At the top left of the window, next to the switchboard name, is the version and
a short code — something like **`v0.1.0  a1b2c3d4`**. That code is the exact
snapshot of the source this copy was built from. Click it and you get the full
picture:

| Field | What it tells you |
|---|---|
| **Version** | The release number. Changes when a new version ships. |
| **Commit** | The exact source snapshot this was built from. |
| **Branch** | Which line of development it came from. `main` is the normal one. |
| **Built** | When this copy was built. |
| **Build age** | How long ago that was — *"just now"*, *"3 h ago"*, *"4 days ago"*. |
| **Platform** | Which operating system it's running on. |

**Build age is the one that catches the usual mistake.** If you were told a fix
just landed and this build is four days old, you're running an old copy — you
haven't found a bug, you've found a stale build. Rebuild or reinstall and try
again.

**A star after the code (`a1b2c3d4*`)** means the copy was built from a working
folder with unsaved edits in it, so the code shown doesn't completely describe
what you're running. Normal while someone is developing; unexpected in a
released copy.

**If it says `unknown`** instead of a code, the build was made somewhere the
source history wasn't available. Everything still works — the app just can't
tell you where it came from.

You can also reach this from the keyboard: press `Ctrl+Shift+P` and type
*build*.

**The window's own title bar helps too.** A normal release just says
**switchboard**. Anything else — a test build, a development branch — adds the
branch and code, so you can tell two copies apart from the taskbar without
even opening them.

Use **Copy** in the panel when you report a problem; it puts all of this on the
clipboard in one go.

<!-- screenshot: the About this build panel, showing a recent build -->

## I launched switchboard and no new window appeared

That's the intended behaviour: only one copy runs at a time, and launching it
again brings the copy you already have forward — unminimizing it if it was
minimized. If nothing at all seems to happen, the window is most likely on
another monitor or another desktop/workspace; check there before assuming the
launch failed.

## Sessions

**A banner says the claude CLI wasn't found.**
Install it and sign in, then restart switchboard:
`npm install -g @anthropic-ai/claude-code`, then run `claude` once in a
terminal. New sessions stay disabled until it's found.

If you use a screen reader, you don't have to go looking for that banner: the
check runs a moment after the window opens, and the message is read out as soon
as it appears. It's the only warning that explains why nothing will start, so
it announces itself rather than waiting to be found.

**A session sits on "starting" and won't finish.**
Sessions run in [Direct mode](12-direct-mode.md), which draws no start-up
dialog at all — so a session stuck on "starting" is not waiting behind a prompt
you cannot see. [The log](#where-the-logs-are) has the reason; restarting the
card is the usual fix.

**A card says "Session didn't start" the moment I open it.**
The usual cause is that **the folder isn't there any more** — it was renamed or
deleted, or it lives on a drive or network share that isn't connected right now.
Cards remember the folder they were opened on, so a card can outlive its folder,
and a session can't start in a folder that doesn't exist.

The card shows **Session didn't start**, a line that names the folder, and
three buttons: **Try again**, **Choose its new folder…** and **Close**. (The
middle one is only there when the folder really is missing.) That panel is
deliberately different from the **Session ended** one — this session never ran,
so there was no crash, no exit code, and nothing was lost. Check the folder:

- **Drive or share not connected?** The card says so when the whole drive is
  missing, and when a drive or network share doesn't answer within a few
  seconds. A disk that was only asleep needs no click: switchboard goes on
  looking for a minute, and starts every session on that drive when it answers.
  Otherwise connect it and click **Try again**. The card, its name and its
  conversation history are all still there.
- **Folder renamed or moved?** Click **Choose its new folder…** and pick the
  folder where it is now. The same card starts there and goes on with its
  conversation. Its name, colour and note stay as they were. See
  [Moving a session to its new folder](#moving-a-session-to-its-new-folder).
- **Folder deleted?** Click **Close**. The conversation stays in
  [History](02-sessions.md#opening-a-conversation-you-had-before), and you can
  open it again from there in another folder.
- **Not sure which folder the card was on?** [The log](#where-the-logs-are) has
  it: a start that was refused writes one line naming the card and the exact
  folder it tried.

The card is also **in the Sessions list**, like every other session, with the
status *not started*. That matters more than it sounds: it means you can find
it, click it to bring it back to the front, close it from the list, pin it, and
give it a number for `Ctrl+1`…`Ctrl+9` — and that maximizing another session
arranges the workspace around it properly instead of ignoring it. One thing in
its right-click menu is **greyed out**: you can't **Rename** it, because switchboard has nothing to
remember the name against until the session actually starts. Click **Try again**
successfully and it comes straight back.

Any other reason a session can't start writes a line to the log too, so if the
folder is definitely there, that line is what to report.

If the card says **Session ended** instead, that is the other panel and a
different story: a session that *did* run and has stopped — see
[Restarting a dead session](02-sessions.md#restarting-a-dead-session).

**Permissions are answered in the card, never in a terminal.**
[Direct mode](12-direct-mode.md) exists to stop permission requests escaping
into a terminal and asking you twice: Claude hands the decision to switchboard
properly and you answer it right there in the card. There is no terminal behind
the app to be sent to, so switchboard never shows a bar pointing at one.

**Nothing gets auto-approved.**

**A Direct-mode session says a request was declined and I never saw it.**
Because nobody could be asked. In Direct mode there is no second prompt behind
switchboard — Claude Code is waiting on this app and on nothing else — so a
question that can't be put in front of you is declined rather than left hanging,
which would wedge the session for good. Four things cause it:

1. the window was closed while the session kept running;
2. the window's display crashed;
3. the window was open but nowhere you could see it: hidden, on a monitor that
   was turned off or unplugged so that Windows no longer listed it, or off the
   edge of every screen;
4. the question went five minutes unanswered.

A window that is merely **minimized** is not one of them: requests wait for you
as usual, and if you have notifications turned on, the notification can answer
them.

If it happens while you're sitting in front of the computer, the app log says
where the window was. Look for lines starting `main window` — every minimize,
restore, hide and move is there, with the window's position and which monitor
it was on, and a warning when it lands off every monitor.

There is one more cause, and it is a bug in switchboard rather than anything you
did: the running session had lost track of the card it belongs to, so its
question had no card to appear on. That one is declined immediately instead of
after five minutes, and Claude is told that "switchboard lost track of which of
its cards this session belongs to" — deliberately different wording from the
others, so you can tell them apart. You should not see it; if you do, the
app log has a matching line and it is worth reporting.

The message Claude gets says it was nobody being available, not a restriction,
and tells it to stop and wait for you rather than look for another route or ask
the same thing again. Just tell it to carry on. To keep a session moving while you're away, turn on **Allow all
(this session)** before you go — that answers at the source and needs no window
at all.

**The Session tab is empty.**
The tab itself tells you which case you're in — read what it says before doing
anything:

- *"No conversation yet"* — nothing is wrong. Claude Code only starts a
  conversation file when you send your first prompt. Send one.
- *"Looking for this session's transcript…"* — it's matching the conversation
  to this card; give it a moment.
- *"Couldn't find this session's transcript"* — see below.

There is no terminal inside the app to fall back to, and you don't need one —
see below.

**The Session tab says it couldn't find the transcript.**
The conversation view reads the file Claude Code writes for each session. When
that file can't be found, the message names what switchboard did see:

- *"Transcripts are being written for this folder, but none match this
  session"* — most often two cards open on one folder, where the conversation
  you're looking for belongs to the other card. Check the other card first.
- *"…and Claude Code has not reported any activity"* — Claude Code's hooks
  aren't reaching switchboard, so status pills and the attention queue will be
  quiet too. Check that this session's folder isn't blocking hook scripts, and
  see **"Statuses never change"** below.
- *"No transcript for it has turned up in `…`"* — the path is in the message.
  If a Claude Code update moved where conversations are stored, that's what
  this looks like; please report it with the path shown.

**As long as the card is still running, the session itself is fine**, and this
costs you less than it looks like it might. A session's conversation arrives in
the window over its own connection ([Direct mode](12-direct-mode.md)) and never
came from that file, so what you see in the Session tab is unaffected, your work
is not lost, and the CLI is still running. Restarting the app is safe and often
enough, since matching starts fresh.
What the missing file does cost is the **usage totals** for that session and
**resuming the conversation** the next time you open switchboard — so if this
sticks around, it is worth reporting with the path shown.
A card that has given up — or one you simply haven't typed into yet — still
keeps half an eye out: send it a prompt, or let a conversation file turn up,
and it will pick it up — within a few seconds normally, and within a minute even
when Claude Code's hooks have gone quiet as well.
(A card showing **Session ended** can also land on this message: switchboard
keeps looking for a crashed session's conversation for a short while, then
stops and says so rather than searching for ever.)

**A session ended on its own.**
The card stays with **Session ended** and a **Restart** button. If it exited
unexpectedly you'll see the exit code.

**My session didn't come back after restarting the app.**
Sessions you **closed** with the tab ✕ are forgotten on purpose — that's what
the confirmation warns about. Sessions that were merely open, or suspended,
come back.

**A session came back EMPTY after a restart, in a folder with an underscore
(or another unusual character) in its name.**
Fixed in 0.8.134. Before that, a folder such as `SOLOServerInstances_svn` was
looked up under the wrong name: Claude Code saves a folder's conversations under
a name where *every* character that isn't a letter or a digit becomes a dash,
and switchboard only swapped slashes, colons, dots and spaces. So the
conversation was on disk the whole time, switchboard could not see it, and the
card opened a blank session instead (the log says *"the conversation could not
be reopened"*). The **🕘** list for that folder was empty for the same reason.

**Your conversation is not lost.** On 0.8.134 or later, open a session on the
same folder, click **🕘**, and it is in the list. Pick it and the card carries
on from where it left off.

This also explained a Session tab saying it couldn't find the transcript in
such a folder, and missing usage totals for those sessions.

**I'm hearing notification sounds and don't know why.**
Every session that needs permission, needs input, finishes, or crashes makes a
sound. The session's row is lit in the Sessions list, and `Ctrl+Space` takes you to
it. Silence
everything with the 🔔 chip in the title bar.

**A banner says nothing in this workspace will be saved.**
You're running an older switchboard than the one that last saved this
workspace, and it won't rewrite that file because doing so would delete what
the newer version had put in it. Your sessions work normally; the layout you
build now just won't come back. Go back to the newer version and it saves
again — the full explanation, and the alternative if you'd rather stay put, is
in [Organizing your workspace](07-workspace.md#when-your-workspace-cant-be-saved).
Pop-out windows carry the same banner, so it's still in front of you when you
work in one.

**A banner says this workspace isn't being saved.**
Different problem from the one above: this time the file is perfectly ordinary
and switchboard simply can't write it. The banner names the file, and the usual
causes are a drive with no room left, a permission on that folder, or another
program — a backup tool, an anti-virus, a sync client — holding the file open.
Free up some space or close whatever has it, and the banner goes away by itself:
switchboard keeps retrying in the background, and the moment a save works it
takes the notice down and writes everything you've done since. Your sessions run
normally the whole time. The full explanation is in
[Organizing your workspace](07-workspace.md#when-saving-keeps-failing).

**A session's card disappeared when I clicked a different session.**
Look in the Sessions list first: if the session is still listed, it is still
running, and clicking it brings the card back — it was folded away (its
row or pill has a dashed edge), not closed. Then look at the layout chip in the title bar:

- **It ends in · maximized.** A session is still maximized, perhaps from long
  ago. Older versions folded every busy card you clicked away from while a
  maximize was on. That no longer happens in the Grid layout, and a leftover
  maximize can no longer surprise you either: if that session isn't filling the
  workspace any more, double-clicking its header just maximizes it, and undoing
  one only puts back the parts of the arrangement you haven't changed since. So
  there's nothing you need to do. If you want the chip clear anyway, either
  double-click that session's header twice — the workspace will fold around it
  and come straight back — or run **Layout: Grid — every session gets a card**
  from the command palette — which also brings back every
  session you'd folded or hidden.
- **It says Focus or Queue.** Folding the card you leave is that layout doing
  its job. Click the chip until it goes away: there is no chip while the
  layout is Grid, and the five arrangement pictures are back in its place.

If a card still goes missing, [the log](#where-the-logs-are) has a `[ladder]`
line every time a card is folded, hidden or tabbed, saying which rule did it —
that line is what to report.

**My layout didn't come back and there was no banner.**
A *single* failed write doesn't raise a banner — a scanner touching the file for
a moment is an everyday event on Windows and the next attempt works, so a notice
for it would just be noise. It takes about three seconds of failing before the
banner appears. The one case that can therefore go unannounced is a write that
fails **as you quit**, because there's no time left to retry or to show you
anything. Check the log (below) for a line from `workspace` saying the save
failed; relaunching is enough.

**My computer crashed, and afterwards switchboard was missing my last few
changes.**
Everything on the [workspace page](07-workspace.md) — your sessions, projects,
layout and settings, the theme included — is kept in one file, `workspace.json`.
Switchboard makes sure every save has actually reached the disk before it
replaces the old file, so a crash, a power cut or a blue screen should leave you
with the last save, never a damaged one.

As a second line, it also keeps the save *before* that one, as
**`workspace.json.bak`** in the same folder. If `workspace.json` is ever missing
or unreadable when switchboard starts, it opens that backup instead, and the
log has a line from `workspace` saying it restored from the last good backup and
when that backup was saved. The backup is one save behind, so you may find the
last thing you changed — a renamed session, a project you just opened — needs
doing again. Everything older than that is back. The damaged file is still kept
aside, as described below.

This also means deleting `workspace.json` on its own no longer gives you a
fresh start, because the backup comes back instead. To start from an empty
workspace on purpose, quit switchboard and move **both** files somewhere else.

**My workspace came back completely empty, and there's a `.corrupt-…` file next
to it.**
If switchboard can't read `workspace.json` at all — it isn't valid JSON any
more, usually because a write was interrupted or the file was hand-edited —
*and* the backup above is missing or unreadable too, it doesn't refuse to start.
It copies the unreadable file aside under a name stamped with the date and time,
like **`workspace.json.corrupt-2026-08-08T14-23-05.123Z`**, and opens with an
empty workspace, which it then saves over the original as you work.

Nothing announces this in the app — there's no banner. But the log says exactly
what happened: a line from `workspace` names what it couldn't parse and the file
it copied the damaged one into (or, if it couldn't even make that copy, says
that instead). In the app itself, an empty workspace where you left eight
sessions is the whole symptom.

**If that copy can't be made, the damaged file isn't overwritten anyway.** A
disk with no room left, or an anti-virus sitting on the folder, can stop
switchboard making the copy — and then the damaged `workspace.json` is the only
record of what went wrong. So the empty workspace is *not* saved over it. The
save is held back for a second or two and tried again: first by writing out the
bytes switchboard already read (or, if it never managed to read them, by copying
the file), and failing that by simply renaming the damaged file out of the way,
which works even when there is no room left to write anything at all.

Whichever way it goes, you end up with the same dated copy, and the log line
says which route it took. Nothing about the app is held up while this happens —
your sessions run normally. If none of the attempts ever work, switchboard says
so in the log and saves your live workspace rather than never saving again;
that's the one case where the damaged file is lost.

A folder stubborn enough to refuse all three of those attempts will usually
refuse that save too — and *that* you do get told about, by the banner in **"A
banner says this workspace isn't being saved"** above.

**A second failure can't overwrite the first copy.** The stamped name is never
reused, so if this happens twice you still have the copy from the *first* time —
the one that shows how the damage started. Switchboard keeps five of them: the
oldest, deliberately, plus the most recent ones. If there are ever more than
five, the copies in the middle are deleted and the same log line names the ones
it deleted. They live next to `workspace.json` — `%APPDATA%\switchboard` on
Windows, `~/Library/Application Support/switchboard` on macOS,
`~/.config/switchboard` on Linux.

**Your work isn't lost.** Conversations belong to Claude Code and are untouched;
what's gone is the arrangement — which sessions and projects were open, the
layout. If you want to keep a copy for a bug report, move it out of that folder
(or rename it — switchboard only ever deletes the dated names it wrote itself),
then open the sessions you need again.

**Something small in my workspace changed after a restart.**
When the file *does* read but a piece of it doesn't make sense, switchboard
repairs that piece rather than throwing the whole file away. You only ever see
the result:

- a session missing something it can't do without — no folder, no
  colour — is dropped entirely;
- a saved window position that isn't a sensible rectangle is ignored, so that
  window opens centred at its default size;
- notification and update settings that don't make sense fall back to their
  defaults: notifications on, OS toasts off, update checks on.

None of these interrupt you on purpose: they cost you a setting, not your work,
and a repaired workspace is better than no workspace. Each one does write a line
to the log saying what it repaired, so a workspace that comes back subtly
different is always explainable after the fact.

**A pop-out window vanished after I unplugged a monitor.**
It was rescued back onto a visible screen. Plug the monitor back in and a banner
over your sessions will offer to restore the layout.

**A pop-out window died — closed from the task bar, killed, or crashed — and
its session is nowhere.**
Wait a few seconds. switchboard checks its pop-out windows on a short timer,
and a window that goes without warning is noticed on the next check; the card
then comes back to the main window suspended, with a **Resume** button, exactly
as if you had closed the window normally. Nothing is lost while it's away — the
conversation belongs to Claude Code — and **Resume** picks the session up again.
If the card is still missing well after that, say so in a report with your log:
the app writes a line whenever it brings a stranded card home.

**A pop-out came back in the wrong place after a restart.**
Pop-out windows are meant to reopen exactly where you left them, on whichever
monitor that was. If one comes back somewhere else — drifted, or sitting across
two monitors — that's a bug worth reporting with your log; it isn't something
you need to work around.

**The main window disappeared, or moved, after the monitors slept.**
When the monitors wake, switchboard waits for them and their taskbars to
settle and then moves the window once. A window whose title bar would be off
the screen is nudged back within reach, and one left where no screen shows it
is brought back to the main monitor. If it still goes missing, send a report
with your log: every minimize, restore, hide, show and move of the main window
is recorded there, with its position and monitor.

### Moving a session to its new folder

You renamed `C:\work\shop` to `C:\work\web-shop`, and the session that worked
there says **Session didn't start**.

1. Click **Choose its new folder…**. The folder picker opens in the nearest
   folder that still exists. switchboard never guesses the new place: you pick
   it.
2. Answer the questions, if there are any. **Cancel** at any of them leaves
   everything as it was.
   - **"3 other sessions used this folder. Move them too?"** You see this when
     other cards were in the old folder, or in a folder inside it. **Move them
     too** takes them all along, so you don't have to repeat this on every card.
     A session in a subfolder goes to the same subfolder in the new place. If
     that subfolder isn't there, the session stays where it was and the question
     names it. **Only this one** moves just the card you are on.
   - **"This looks like another project"** You see this when the folder you
     picked is a different Git repository than the one the session worked in, or
     isn't a repository at all (easy to do by picking the folder above it). The
     question names both folders. If you meant it, click **Use it anyway**. A
     repository whose remote was renamed is still the same one, and isn't asked
     about. The exception is a shallow clone (made with `git clone --depth`): it
     doesn't have its first commits, so after a renamed remote nothing shows
     that it is the same one. The project stays behind then. To keep it, change
     the remote back, choose the folder, and rename the remote afterwards.
   - **"Is this the same project?"** You see this when the folder was a project
     and nothing shows whether the new one is the same repository, for example
     because it has no commits yet. **Yes, move the project too** takes the
     project along. **No, leave the project** moves only the session.
   - **"The conversation may not come along"** You see this for an AI that may
     not be able to carry on a conversation in another folder. Claude can. For
     Codex and other AIs it isn't known yet. You choose whether to start there
     anyway.
3. The session starts in the new folder, with its conversation. If Claude
   doesn't know that folder yet, it asks whether you trust it, as for any new
   folder.

**Sometimes the card waits first.** It says **"Moved to"** and the folder, with
two buttons, and says why. This happens when there is something you should read,
and when nothing shows for certain that this is the folder you had before. Two
examples: a folder that isn't a repository, and a repository with the same
history but **another remote**. The second is your own repository if you renamed
its remote, but a fork, or another project made from the same starter kit, looks
just like that. The card names both remotes. Check the folder, then click
**Start the session**.

**Picked the wrong folder?**

- **The card still says "Moved to":** click **Choose another folder…** and pick
  the right one. Everything that went to the wrong folder goes to the right one:
  the other sessions, the project and its worktrees. You can also pick the old
  folder, if it is back: then all of it is as it was before. A session that has
  started in the wrong folder in the meantime stays there.
- **Another card says "This session already moved to …":** it went along with
  the first one. Click **Try again** to start it there.
- **The session has already started there,** or you closed switchboard in
  between: close the card. Open History on any card, switch it to **All
  projects** and pick the conversation. It is marked **folder removed**, so
  **Choose a folder…** lets you open it in the right one. If a project went along,
  remove it from the Sessions list and open it again from the right folder. See
  [Opening a conversation you had before](02-sessions.md#opening-a-conversation-you-had-before).

**If the folder was a project,** the project in the Sessions list moves with it:
its name, colour, settings and worktrees. A
[job of its PM](26-projects.md#the-projects-pm) that names the old folder follows too. If the
new folder already belongs to another project, or is another repository, the
project stays as it was and the card says so.

**If the repository has worktrees,** Git keeps the full path of each one, so
moving the repository breaks those links. switchboard has Git repair them
(`git worktree repair`) and tells you on the card. This also works when the
repository and its worktrees moved together, because the folder above them was
renamed or the drive has another letter. If Git can't repair them, the card gives
you the command to run and where to run it.

Other things the card may tell you:

- **"Git could not read"** the new folder, with Git's own reason. If the reason
  is *dubious ownership*, the folder belongs to another user account, which
  happens on external drives. Git gives a command that says you trust the
  folder, and the card shows it. Run it in a terminal, then click **Choose
  another folder…** and pick the same folder again. Until then a project stays
  where it was.
- **"switchboard doesn't use Git on a network share."** The session can still
  run there. A project can't move there.
- **"… is a copy"** You picked a copy of a worktree while the original is still
  there. Git goes on using the original, so nothing is repaired.
- **"These stay …"** These sessions worked in a part of the old folder that the
  new one doesn't have. Choose a new folder on each of them.

## Where the logs are

Useful when reporting a problem — they record what each session did, with
timestamps.

| Platform | Location |
|---|---|
| Windows | `%APPDATA%\switchboard\logs` |
| macOS | `~/Library/Logs/switchboard` |
| Linux | `~/.config/switchboard/logs` |

TODO: confirm these paths against a packaged build.

**These files are the originals.** They hold session names, folder paths and
addresses as they are, so don't put them on a public page. The zip that
[Report a problem](#sending-a-problem-report) makes is the copy to share: the
names in it are replaced.

## switchboard is slowing my whole computer down

If the app starts pegging your processor — fans up, everything sluggish, the
mouse itself going stiff — **the log already has what's needed to work out
why, and you don't have to catch it in the act.**

Once a minute switchboard writes a `cpu heartbeat` line recording how hard each
of its own processes is working. That matters because switchboard isn't one
program: there's a main process doing the background work, a separate one for
each window, and one for graphics. Knowing *which* was busy is most of the
answer, and it's the thing that's impossible to check by hand on a machine
that's already too slow to open Task Manager.

Two things on that line are worth knowing how to read:

- **`cores` — the one listed against each process, and `totalCores` for the
  whole app — is a count of processor cores' worth of work**, not a percentage.
  `1.0` means one core completely busy; `0.1` is a tenth of one. It's written
  this way on purpose so a reading from a laptop and a reading from a fast
  desktop mean the same thing. (`coreCount`, separately, is just how many cores
  the machine has — it's there so the two readings can be compared.)
- **`lagMaxMs` is how long the app went unable to respond** during that minute,
  in thousandths of a second. A small number is normal and always present. A
  number in the thousands means it genuinely froze.

The same line also counts **programs**, because a pile of leftover background
programs can slow a computer down just as badly as one busy one:

- **`children`** is how many programs switchboard itself has running right now,
  sorted by what started them: `stream` for your sessions, `git` for the
  changes pane, `oneshot` for small background jobs such as naming a session.
- **`git`** is about the whole minute, where `children` is one look at the end of it.
  `started` is how many `git` programs switchboard started, `startMs` how long starting
  them held the app up altogether, and `startMaxMs` the longest single one, both in
  thousandths of a second. `mostAlive` is the most that ran at the same moment.
  Switchboard reads with at most 6 at once, so a higher number means something you asked
  for, such as a commit, was running beside them, or that a read took more than half a
  minute. In a folder where `git` hangs, on a drive that is gone for example, at most two
  `git status` run at a time, and they are ended after five minutes.
  A `startMaxMs` in the hundreds means that starting any program is slow on this
  computer, which usually is the antivirus.

**All the programs on the computer** are counted too, in a line of their own that
says `running programs`. Switchboard does that only when there is a reason, which
is the `why` on the line:

- **`slow`**: switchboard itself had not answered for a second or more. Waking
  up from sleep doesn't count when Windows says that the computer slept. On some
  laptops it doesn't say so after standby, and then there can be such a line
  though nothing was slow. If it stays slow, it counts again after ten
  minutes at the earliest, and after up to an hour when counting is slow as well.
- **`report`**: you sent a [problem report](#sending-a-problem-report).

While nothing is wrong it doesn't count at all. So leftover programs that don't
slow switchboard down show only in a problem report. (Up to version 0.9.1 it
counted every minute, which on Windows kept *WMI Provider Host* busy.)

- **`sysProcs`** is how many programs are running on the whole machine, and
  **`sysTop`** lists the most common ones by name, for example
  `"node.exe": 122`. If one number is far higher than you would expect,
  something is leaving programs behind. If `children` is small on the `cpu heartbeat`
  line nearest to it, the leftovers aren't switchboard's own. Windows
  shortens long names here: `runtimebroke...` is `runtimebroker.exe`.
- **`sysEnumMs`** is how long counting took, in thousandths of a second. On a
  healthy machine that's well under a second. If it's many seconds, starting
  any program on the machine has become slow, which usually means antivirus or
  the disk is struggling. A count that takes more than half a minute is given up,
  and the line says so with `sysEnumError`.

Busy minutes are recorded as warnings, so they stand out when you read back
through the file, and the first line covers the minute from launch onwards —
including startup, which is usually the busiest minute of a run.

If you hit a freeze, the useful thing to send is the log itself; it covers the
whole period, including the part where the machine was too slow to use.

## Sending a problem report

![The Report a problem box, with a subject typed in and the choices of where to send it](img/report-problem.png)
**Help ▸ Report a problem…** does the collecting for you. (It is in the command
palette too — press `Ctrl+Shift+P` and type *report*.)

Give it a **subject** and describe **what happened**, then choose where it
should go:

| Choice | What happens |
|---|---|
| **Create a GitHub issue** | If this computer is signed in to GitHub, it files the issue straight away and opens it in your browser. If it isn't, your browser opens GitHub's new-issue page with the report already filled in, and you press **Submit** there. |
| **Just build the zip** | Writes the file and shows it to you. Send it however you like. |

Press **Send report** (it stays greyed out until you've typed a subject). **When
the report goes through, the dialog closes by itself** — the issue (or GitHub's
form) opening in your browser, or the folder with the zip, is your
confirmation. **If something goes wrong** — no network, GitHub refusing it,
your browser not opening — the dialog stays open with the reason written next
to the button, and everything you typed is still there, so you can pick another
option and send again.

**Closing the box before the report has gone out takes it back**, with **Cancel** or
`Esc`. No browser opens, and a line above your sessions says that nothing was sent.
What you typed is still there the next time you open the box. While the button says
**Sending…**, a click beside the box does nothing, so clicking back from Explorer
does not stop the report.

Once GitHub is getting the issue, it is too late: then the issue is there, and it
opens in your browser. If GitHub doesn't answer, the line says that the report may have
reached it already. Look there before you send it again.

If you quit switchboard while a report is being sent, it doesn't wait for the report. The log
says that it was not sent, or that this isn't known.

**Whichever you choose, the zip is always written and always shown to you in
Explorer**, unless you cancelled. What is in it, and what is not, is [below](#what-is-in-the-zip).
The box says the same in short.

**Reports about speed carry their numbers in the text**, not only in the zip: how
long typing and switching sessions actually took, how often the app was too busy
to redraw, and whether anything measured the page layout while you typed. That
means a report about sluggishness is useful the moment it arrives, without
anyone having to ask for the file first. If the detailed recording has never
been switched on, the report says so rather than leaving a gap.

**It also says how many programs are running on the computer, and which ones the
most often**, because leftover programs can slow everything down. The report waits
up to ten seconds for that list. If it takes longer, the report goes out without
it and says so.

**The zip is never attached for you.** GitHub only accepts file attachments
through its website. So the report carries the useful details as text — your
description, the version and system information, any recent minutes where the
app was working unusually hard, the programs that were running when it was slow, and the performance summary — and the zip waits
in your folder. Drag it onto the issue to attach it.

Those busy-minute lines also record **how long it had been since you last
touched the keyboard or mouse**, and **how much memory the app was using**. The
first matters more than it sounds: a stall while you were away is a very
different thing from a stall while you were typing, and without that number the
two look identical afterwards.

### What is in the zip

**The ticket is public: anyone can read it and download the zip from it.** So
the zip holds what is needed to find the fault, and not what you are working on.

It contains:

- switchboard's log files;
- your saved layout and settings (`workspace.json`);
- a short summary of your build and your computer: versions, Windows version,
  number of processor cores, memory, how many programs are running and the most
  common ones;
- the performance summary and, if you ever switched it on, the detailed timings
  described in [When it feels slow](19-performance.md).

**Names are replaced before anything goes in.** Each one gets a stand-in, and it
is the same one everywhere in that zip, so the log can still be followed:

| In your files | In the zip |
|---|---|
| the name of a project, a session or a PM | `project 1`, `session 4` |
| a folder, a worktree, a file | `folder 3`, `folder 3\file 7.ts` |
| a branch | `branch 2` (`main` stays `main`) |
| a repository, ticket or pull request address | `repository 1/pull/12` |
| your user name, your computer's name, an e-mail address | `user`, `computer`, `e-mail 1` |
| another computer or server, by name or by number | `address 5` |
| an AI you added yourself | `AI 1` |
| a program that isn't widely known | `program 2` |
| a commit | `hash 4` |
| an extra option you gave Claude | its name, not what you set it to: `--agent=[...]` |
| job texts, reports, notes, drafts, reasons, your own commands | left out; only how long they were |

Numbers, times, versions and the processor readings stay as they are. Error
messages stay too, but the names in them are replaced, and so is most of what
stands in quotes. **Your conversations are never in it.**

If the names in a file can't be replaced, that file is left out, and
`bundle-info.txt` in the zip says which one.

Two things to know:

- **What you type in the box is posted exactly as you typed it.** Don't put a
  name there that you want to keep to yourself.
- **A name can still be in the middle of an error message.** That can happen to
  a name switchboard doesn't know, when nothing marks it as one. It can also
  happen to a name it does know, when that is an ordinary word (a project called
  `Build` or `Sandbox Home`) or has only one or two letters: replacing those
  everywhere would make the log unreadable. In its own field, in quotes and in a
  folder's path such a name is replaced like any other. If you work on something
  nobody may hear of, open the zip and read through it before you drag it onto
  the ticket. It is all plain text.

### Filing to GitHub

**You need a GitHub account** — there is no way to file without one. There are
two ways the report can reach GitHub, and the app picks for you:

- **This computer is signed in** — with the GitHub command-line tool (`gh`), or
  with a token you saved (below). The issue is filed straight away, with no
  further clicks, and opens in your browser.
- **It isn't.** Your browser opens GitHub's new-issue page with your subject,
  your description and the system details already filled in. You need to be
  signed in to GitHub **in that browser** (GitHub asks you to sign in first if
  you aren't). **Before you press Submit, drag the zip onto the issue** — the
  folder with it is already open, and a web link cannot carry a file. The box
  says this before you send, too.

On the browser route, very long system details are trimmed to fit a web link,
and the issue says so; the full version is in the zip. **What you typed is never
trimmed.** If your description alone is too long to fit in a link, the dialog
stays open and tells you, with your words still in it: shorten it, save a token
so it can be filed directly, or build the zip and attach it yourself.

To file directly from a computer without `gh`, paste a **GitHub token** into the
box and press **Save token**; it is kept in your operating system's own secure
store, is never displayed back to you, and never appears in the log. To remove
it, save an empty box. If a machine cannot store secrets at all, the app says so
plainly rather than accepting a token it would have to throw away — the browser
route still works.

**If GitHub turns down a saved sign-in** (an expired token, or one without
permission to create issues), the dialog says so and files nothing. It does not
quietly switch to the browser, because a broken sign-in is something you may
want to fix.

A token you save here is also used by update checking. Updates don't need one —
they work on any machine without signing in — but with a token GitHub allows
far more checks an hour, which helps on a busy shared network.

## Asking for a feature

Nothing is broken, you just wish the app did something it doesn't. That's
**Help ▸ Feature request…** — the twin of the box above, without the log
collecting. (It's in the command palette too: press `Ctrl+Shift+P` and type
*feature*.)

There are two boxes. **Title** is optional — leave it blank and the first line
of what you write becomes the title. **What would you like the app to do?** is
the one that has to have something in it; the **Send** button stays greyed out
until it does. Say what you want and what it would let you do that you can't do
today — the second half is usually the more useful one.

**Send** opens the project's new-issue page on GitHub in your browser, with the
title and text already filled in.

**Nothing is sent from switchboard.** All the app does is open *your* browser
with the form already written out. You read it, change anything you like, and
press **Submit** there. Nothing happens until you do, and if you close the
window instead, nothing was sent.

**Only what you type is included.** No log files, no diagnostic zip, nothing
about your sessions or your folders. That's the difference from a problem
report, which deliberately does collect those things.

**You need a GitHub account, signed in in your browser.** If you aren't signed
in, GitHub asks you to sign in first. That's all that happens: nothing in
switchboard breaks.

**When it goes through, the dialog closes by itself** — your browser appearing
with the text in it is the confirmation. If your browser can't be opened at all,
the dialog stays open with the reason next to the button and everything you
typed still there.

**Very long requests are trimmed**, and say so where they were cut — a web
address can only carry so much. If you're writing an essay, send a short
version this way and add the rest as a comment on the issue.

---

[← Back to Contents](contents.md)
