<p align="right"><a href="contents.md">☰ Contents</a></p>

# Slash commands

> Status: draft

Claude Code's slash commands work from switchboard's prompt box, with
autocomplete.

## Autocomplete

![The prompt box with a slash typed in it, and the list of commands open above it](img/slash-commands.png)

Type **`/`** at the start of a line and a list appears:

- **↑ / ↓** to move through it.
- **Tab** to insert the highlighted command (and a space after it, ready for
  arguments).
- **Enter** to insert it too — *unless you've already typed the whole command*,
  in which case Enter simply **sends** it. Typing `/usage` and pressing Enter
  runs `/usage`; there's nothing left to complete.
- **Esc** to dismiss.

Typing another letter always moves the highlight back to the top row, the best
match for what you have typed so far, even if you had arrowed down the list.
It moves in the same instant the list changes, so a Tab or Enter pressed
straight after typing takes the top match, however fast you type.

If you press **Enter** before the list has even appeared (easy to do when you
paste a command and hit Enter in one motion), the press isn't lost. Switchboard
holds it for the moment the list takes to arrive: a command you gave in full
is then sent, and one that matches nothing is sent as you typed it. A
half-typed command is not sent or completed for you; the list opens and waits.
Changing the text, moving the cursor or clicking elsewhere cancels the held
press.

The list covers Claude Code's built-in commands *and* your own — project
commands and skills from the folder this session is running in, plus your
personal ones. Each row is tagged with where it came from: **CLI**,
**project**, **user**, or **skill**. A skill that one of your MCP servers
provides is tagged with **that server's name** instead (see below).

The same keys work in the **`@`** list of other sessions — see
[Talking to the session](03-session-view.md#talking-to-the-session).

A `/` typed mid-sentence is just a slash; the list only opens at the start of a
line. While it's open it won't submit a *half-typed* command out from under
you — only a complete one, which is what you asked for by typing it in full.

**With a screen reader,** you're told when the list opens and how many commands
are in it, and each ↑ / ↓ reads out the command you've moved to. Your cursor
stays in the prompt box the whole time — the list never takes it — so you can
keep typing to narrow the list down, and Tab or Enter still does what it does
above. The same is true of the **`@`** list of sessions.

## Where the list comes from

In the normal mode, switchboard builds the list itself: a built-in catalogue of
Claude Code's own commands, plus a scan of your project's and your personal
`.claude` folder. It's accurate, but the built-in half is a copy — a command
added in a newer Claude Code won't be in it until switchboard is updated.

In **[Direct mode](12-direct-mode.md)**, Claude Code tells switchboard its real
list instead, so the popup shows exactly what that version of Claude Code
actually accepts — including commands from plugins and anywhere else switchboard
can't see. Two things to expect:

- **The list only arrives after your first prompt in that session.** Claude Code
  says nothing until you talk to it. Until then you get the built-in list, which
  is nearly always the same thing.
- **A few descriptions may be blank.** Claude Code sends the command *names*;
  switchboard fills the descriptions back in from what it knows, and there won't
  be one for a command it has never heard of. The command still works.

If Claude Code's commands change while a session is running — you install a
plugin, say — the next time you open the list it's up to date. (A list that's
already open on screen doesn't change under you.)

### Skills from MCP servers

Claude Code (version 2.1.332 and later) can offer skills that come from your
MCP servers rather than from files on your computer. They appear in the list
as `server:skill`, for example `/DeepWiki:ask`.

- **Each one is tagged with the server's name**, at the right of its row,
  where other rows say **CLI** or **skill**. Hover over the tag to read
  "A skill from the MCP server …".
- **Typing the server's name finds its skills.** `/deep` narrows the list to
  the DeepWiki server's skills. For a server whose name has a space or a dot
  in it, Claude Code writes those as `_` in the command (`claude.ai Gmail`
  becomes `/claude_ai_Gmail:…`); typing the start of the name as you know it,
  `/claude.ai`, finds them too.
- **They show up only after your first message.** These skills aren't files
  switchboard can find on disk, so the list switchboard builds for a new
  session can't include them. Until Claude Code sends its own list, a line
  under the commands says so: *Skills from your MCP servers are added to this
  list after your first message, when Claude Code sends its own list.*
- **A row switchboard can't place for certain keeps its usual tag.** A
  plugin's commands look the same (`plugin:command`), so when a plugin and an
  MCP server share a name, switchboard leaves the tag as **CLI** rather than
  guess. The command works either way.

## When the list is empty, or a skill is missing

If nothing matches what you've typed, the list says so: *No commands match
“/alpaca”*. Press **Esc** to close it. Pressing **Enter** still sends what you
typed to Claude Code, which decides what it means.

**A skill that isn't in the list is usually in the wrong shape.** Claude Code
only loads a skill that is a *folder* with a file called `SKILL.md` inside it:

```
.claude/skills/alpaca-trading/SKILL.md
```

A loose file such as `.claude/skills/alpaca-trading.md` is ignored. That's
Claude Code's rule, so it wouldn't work in a plain terminal either. When
switchboard finds loose `.md` files in a skills folder, the list shows a line
like this under the commands:

> *Claude Code ignores loose .md files in .claude/skills (13 here). A skill must
> be .claude/skills/<name>/SKILL.md.*

Hover over that line to see which files it means. To fix it, move each file
into a folder of its own named after the skill, rename the file `SKILL.md`, and
give it a short header at the top:

```
---
name: alpaca-trading
description: What the skill is for, in one sentence. Claude reads this to decide when to use it.
---
```

The same check covers your personal skills folder, `~/.claude/skills`. A
`README.md` in a skills folder is left alone, and so is a folder without a
`SKILL.md`, because Claude Code keeps folders of its own there.

## Clearing and compacting

There are two shortcuts for this, and they do exactly the same thing:

- **Clear conversation** — starts the context over. It asks first, since this
  can't be undone. Afterwards the Session tab shows a
  **"Conversation cleared — context starts fresh"** divider so you know it took.
- **Compact conversation** — has Claude summarize the conversation so far to
  free up context. The summary is Claude Code's own working note, not
  something you said, so it is not shown in the Session tab. Instead, a
  **"Conversation compacted"** divider marks the spot where it happened, and
  the conversation carries on below it. Everything above the divider is still
  there for you to read; Claude now remembers it only as a summary. Hover over
  the divider to be reminded of that.

  The divider says how much context was freed, when Claude Code reports it,
  and who asked:
  - *Conversation compacted — 33k → 4.8k tokens (you asked)* — you pressed
    **Compact** or typed `/compact`.
  - *Conversation compacted — 969k → 21k tokens (automatically)* — Claude Code
    compacted on its own because the context was filling up.

  If Claude Code doesn't send the numbers, the divider just says
  *Conversation compacted*. It stays after you quit and reopen the app, and
  it shows at every verbosity setting (quiet, normal and firehose).

  **Reading the summary.** If you want to see what Claude now remembers of the
  conversation above the line, press **Show summary** on the divider. From the
  keyboard: Tab into the conversation, use the arrow keys to reach
  **Show summary**, and press Enter. Claude Code's summary opens just under the divider,
  word for word as Claude Code wrote it, in a box you can scroll and copy from.
  **Hide summary** folds it away again. It works the same in a popped-out
  window and after you reopen the app. If the divider has no **Show summary**,
  Claude Code didn't hand one over for that compaction. If it says the summary
  is no longer available, the app has let go of it to save memory (this only
  happens after a great many compactions); it is still in the saved
  conversation, and reopening the app brings it back.

You'll find both on the row just under the prompt box, beside the autonomy and
model chips, as **Compact** and **Clear** — and in the **⋯** menu in the card
header under their full names. **Clear** asks you to confirm either way; on the
row the question appears in the row itself, and you answer it there.

Both simply send the real `/clear` and `/compact` to the session — the same
thing you'd do by hand, and they work the same in either mode.

## Good to know

- **`/model` and `/mcp` open switchboard's own panels**, in either mode. Type
  either one and you get a picker you can finish in — the model list comes from
  Claude Code itself, and `/mcp` opens the [MCP servers](17-mcp-servers.md)
  panel. Neither needs a terminal any more.
- **`/remote-control` is switchboard's too.** It turns Remote Control on or
  off for the session, so you can work on it from the Claude app on your
  phone; add a name to list it under that name. It is marked **switchboard**
  in the list rather than **CLI**, and is never sent to Claude. See
  [Work on a session from your phone](27-remote-control.md).
- **Everything else is passed straight through.** A command switchboard has no
  panel for is sent to Claude Code exactly as you typed it, and Claude Code
  answers it however it normally would.
- **Commands Claude Code answers itself show their answer here like any other
  reply.** `/usage`, `/cost` and `/context` are worked out on your machine rather
  than by asking the model, so they cost you nothing and take a couple of
  seconds. The answer appears in the conversation as ordinary text.

  One thing that surprises people: **your command does not appear above the
  answer.** Ordinary prompts show up in the conversation as you send them;
  these don't, because Claude Code never sends them back. You type `/usage`, the
  composer clears, and the numbers appear on their own. That is working
  correctly. (`/cost` and `/usage` give the same answer — Claude Code treats
  them as one command.)
- **Clear and Compact are greyed out while a session is still starting, or
  once it has ended** — with a note saying which. That's true of both the
  buttons and the ⋯ menu; they're the same two actions, so they're unavailable
  at the same times and for the same reasons.
- **Clear pressed right after a session opens can take a few seconds.** A
  session that is picking up an earlier conversation has to load it first, and
  on a long conversation or a slow machine that takes a while. Your Clear isn't
  lost — it runs the moment loading finishes — and the card says **working**
  until it has. Pressing it again isn't needed (and does no harm: the second
  one clears a conversation that's already empty).
- On a narrow card the row wraps onto a second line rather than pushing
  anything off the end.
- `/clear` gives no visible reply from Claude Code itself. That's expected; the
  divider in the Session tab is your confirmation.

---

[← Back to Contents](contents.md)
