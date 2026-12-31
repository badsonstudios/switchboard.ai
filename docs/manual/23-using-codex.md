<p align="right"><a href="contents.md">☰ Contents</a></p>

# Using Codex

> Status: draft

switchboard.ai can run **Codex**, OpenAI's coding AI, as well as Claude Code. A
Codex session uses the same Session view: its replies, the commands it runs,
its approval questions, and a Stop button.

⚠️ **Not everything is in yet.** A new session still starts on Claude Code.
To put a card on Codex, switch it with the AI chip. See
[Starting a Codex session](#starting-a-codex-session).

## What you need

- **The Codex CLI, logged in with your ChatGPT account.** Install it, run
  `codex` once in a terminal, and sign in the way it asks. switchboard.ai uses
  that same sign-in. It never asks for your password, never stores an OpenAI
  key, and never signs you in or out.
- **Node.js**, because its `npx` is what starts Codex's connector. The
  connector and its copy of Codex download the first time, about 175 MB. On a
  slow line that takes several minutes. The card tells you after ten seconds,
  and a message you send meanwhile waits until Codex is ready. **Stop** takes
  such a message back.

If you are not signed in when a Codex session starts, Codex opens its own
sign-in page in your browser. That is Codex's own sign-in, not ours.

## Which Codex your sessions run

switchboard.ai runs **its own copy of Codex, at a fixed version**, and downloads
it together with the connector. It does not run the Codex you installed, and
updating yours does not change your sessions. The two share your sign-in. We
move the fixed version forward in a new release of switchboard.ai, after
checking that Codex still asks you before it acts.

The bottom bar shows the version your sessions run. Hover it to also see the
one you installed, when that is a different one.

## Starting a Codex session

Open a session, click the **AI chip** before the model chip, and pick
**Codex**. The card's session closes and a Codex session starts in the same
card. The first time, Codex is handed a summary of the conversation so far,
and the summary tells it that it reads `AGENTS.md`, not the `CLAUDE.md`
Claude was working under. Click **see what it was told** on the switch line
to read exactly what Codex was given. Pick **Claude Code** again to go back.
Claude then carries on in the conversation it had, exactly where it stopped.
See [Switching a session to another AI](25-switching-ais.md).

## What works

- **The conversation.** Codex's replies stream in as Claude's do. Each command
  it runs is a step box that shows the first line of what the command
  printed. Click **OUT** in the box to read the rest and the exit code. If a
  command prints a lot, the box keeps the end and says that the start is cut. When Codex changes several files in one step, the box shows the change
  in the first one and names the others under **Also in this step**.
- **Approvals.** When Codex asks before doing something, you get the usual
  approval bar. It shows the command, or the files and what would change in
  them, and anything else Codex wants with it, such as network access to a
  site. **Allow** lets it do that one thing once. switchboard.ai never
  picks Codex's "don't ask again" answer for you. **Deny** stops the whole
  turn. That is how Codex works: tell it what to do differently in your next
  message.
- **Stop.** Stop ends the turn. Any question still waiting is withdrawn. Stop
  is there while an approval bar is up, too.
- **A message that was not sent.** A message waits while Codex starts or works.
  If you press Stop, or Codex refuses the mode you picked, or the session does
  not open or ends, it is not sent. The conversation then shows it, marked
  **Not sent**, and you can use it again from the list of your prompts. When the
  session has ended, the panel over it shows the message with a **Copy** button.
  Copy it before you press Restart, which starts the view again without it.
- **Model and effort.** The model chip lists Codex's models, and the effort
  button sets how hard it thinks. Both switch live.
- **Modes.** The mode chip switches Codex live, with no restart needed. A
  message you send right after you pick a mode waits until Codex has taken it.
  The table below shows what each mode means for Codex.
- **Resume.** Closing and reopening a Codex card picks up the same
  conversation. Codex replays it, so you see what was said. The model and
  effort you picked for it are put back too, also after you quit and restart
  the app.
- **The other sessions.** A Codex session is connected to the other sessions
  the same way a Claude session is, so it can read their work and send them
  messages. They can read its work too.
- **Handing it over.** Everything that hands a session's work to another one works
  from a Codex session as well: **Hand to the PM…**, **Dispatch…**, the **context**
  chip, naming the session with `@`, and moving the card to another AI. A [PM](#a-pm-on-codex) can run on
  Codex itself, and can
  look at what its worker did when that worker runs on Codex.
- **Notes and reports need no approval**, as on Claude: writing the note on its own
  card, setting the stage of its item, and reporting to a PM. Codex used to ask first.
  Starting a session is still a question.

### What each mode means for Codex

| Mode chip | Codex mode | What Codex says it does |
|---|---|---|
| **ask** | Workspace access | Edits files in the session's folder; asks before writing outside it or using the network |
| **plan** | Read-only | Asks before editing any file or using the internet |
| **auto-edit** | Workspace access | The same as ask: Codex has no mode between these two |
| **full-auto** | Full access | Anything, anywhere on your computer, without asking |

**Codex has a fourth mode, "Auto review", that switchboard.ai never uses.**
It is Codex's own default. In it, a second model decides on your behalf whether
something is safe enough to go ahead without asking you. Newer versions of Codex
also use that second model in Workspace access, unless they are told not to.
switchboard.ai tells every Codex session that **you** are the one who approves,
over Codex's default and over the `approvals_reviewer` in your own Codex
settings. So its questions are put to you, unless you choose **full-auto**,
which asks nothing.

**One setting of your own still wins: a reviewer you set for a connected app.**
If your Codex `config.toml` has `approvals_reviewer = "auto_review"` under
`[apps.…]`, for an app or for one of its tools, Codex's second model answers
for that app here too. Take that line out if you want to be asked.

If Codex does not accept the mode a card asks for, the session does not start,
and the card says so. **Full-auto** is the exception: that session starts, in a
mode that asks you more than full-auto does. If Codex refuses a mode you pick
while a session is open, and stays in one that asks you less, the card says so
and does not send any message that was still waiting.

Codex's **ask** lets it change files in the folder without asking. That is
looser than Claude's **ask**, which asks before every file change. If you want
Codex to ask before it edits anything, use **plan**.

**A question about a tool names the server the tool comes from.** Switchboard's own is
called **switchboard**. If a project or your own Codex settings bring another one of that
name, the question begins with **another server, not this app's**.

### A worker session on Codex

A PM starts its worker sessions on Claude Code, unless you ask for Codex or make it your
worker default. How to do that is in
[Projects](26-projects.md#worker-sessions-on-another-ai). You can also move a worker
session to Codex with the AI chip, and it is told the same as one started there. These things
are different from a Codex session of your own:

- **It gets modes of its own, and never more than its PM has:**

  | Its mode | What it does without asking | What it asks you about |
  |---|---|---|
  | **plan**, **ask** | Reads files anywhere, and runs commands that write nothing | Changing a file, each commit, each push, the internet |
  | **auto-edit** | The same, and changes files and runs commands that stay in its own folder and off the internet | Each commit, each push, the internet, files outside its folder |
  | **full-auto** | Everything | Nothing |

  If you allowed a command for always in Codex itself, Codex doesn't ask about it here either.
  The same goes for a command that a project's
  [own Codex settings](#a-folder-with-codex-settings-of-its-own) allow, once you chose to use them.

  If you pick a mode that allows more than the PM's own mode, it gets the PM's, and the
  card says why. If the PM gets a stricter mode, its workers on Codex get it too.
- **A question waits five minutes.** If nobody answers it by then, that is a no.
- **When you deny something, it doesn't just stop there.** A **Deny** ends Codex's
  turn. Switchboard then writes to the session what you said no to, with your reason
  if you gave one, and that it should go on without it or report. The same happens
  when nobody answers in time. If a second thing in a row is refused, Switchboard
  tells the PM what it was, with your reason, and sends the session nothing more. "In a
  row" means that no turn has finished by itself since the first one. It counts also when
  you allowed other things in between.
- **Not every no ends the turn.** When you deny a tool, such as starting a session, Codex
  goes on by itself, and Switchboard writes nothing.

Switchboard writes nothing after you press **Stop**, in a session you wrote to yourself,
in your own sessions, or while the PM's work is paused. In that last case it writes, to
the session or to the PM, when the work goes on.

### A PM on Codex

A [PM](26-projects.md#the-projects-pm) can run on Codex. Choose it before the PM's first message, or later with the AI
chip: see [Which AI a PM runs on](26-projects.md#which-ai-a-pm-runs-on). It does everything a PM on Claude does.

- **Its modes are those of a worker session**, in the [table above](#a-worker-session-on-codex). In
  **plan** and **ask** it reads and plans without asking. It asks before it changes a file, before each commit and push, and
  before it uses the internet, which is also where the tickets of most projects are.
- **It keeps its board, and reads what its worker sessions report, without asking.** Starting or closing a worker
  session, ending an item and merging one are questions for you, unless it is in **full-auto**.
- **If you deny a command**, Codex ends its turn. Switchboard then tells the PM what you said no to, and that it
  should go on with the rest of its work. After a second no in a row it is told nothing: write to it yourself.
- **If the project has Codex settings of its own**, its card asks you about them, as
  [below](#a-folder-with-codex-settings-of-its-own). The PM works without them until you have answered.
- **What only Claude has**, such as Remote Control, is in
  [the list there](26-projects.md#which-ai-a-pm-runs-on).

## A folder with Codex settings of its own

A project can bring its own settings for Codex, in a folder called `.codex`. They
can name tools to start, commands to run and rules about what needs your approval.

**The card of a Codex session shows them, and you choose whether to use them.** Until
you have chosen, the session works in that folder without them. It is not held up, and
neither is a worker session that a PM starts there.

The notice lists the tools the settings would start or connect to, with the exact
command and everything set for them, then every other setting with its value, and the
names of the files that are not shown. When there is more than fits, it says so, and
**Show all of it** opens the rest. A line break shows as `↵`, and a character you could
not see as its number, like `<U+200B>`. All that is only shown; nothing of it is run.
You have two choices:

- **Use them and open the session again.** The session closes and opens again with
  the settings, and the conversation goes on. If it is busy, you are asked first.
- **Leave them out.** The session goes on as it is.

Good to know:

- **Your answer is for the settings as they are now.** It is kept for that repository
  and its worktrees for as long as the settings, and the files they name, stay the
  same. When they change, you are asked again.
- **A script that a command starts is not part of that.** If the settings run
  `node tools/x.js`, another branch or your next pull can bring a different `x.js`,
  and your answer still counts.
- **Hooks:** Codex asks once more, by itself, before it runs a project's hook.
- **Only you can answer, in the app.** A PM or another session cannot, and there is
  no button for it in a notification.
- **What you decided in Codex itself stays.** If your own Codex settings already say
  that you trust this folder, or that you don't, Codex goes by that and the card
  does not ask. switchboard.ai looks up that one thing and never changes your
  Codex settings.
- **Settings that cannot be read are left out**, and so are settings that are too large
  or too many to show. The card says which it was. "Cannot be read" also covers
  settings that name a file outside the project, and a repository that cannot be made
  out. To use them anyway, start Codex itself in that folder, in a terminal, and say
  there that you trust it. The next session here then uses them. Look at the files first.
  After that you are not asked here again, also not when they change.
- **Skills** in `.codex/skills` belong to the settings. Skills in `.agents/skills` are
  instructions, like `AGENTS.md`: they are always there, and are no reason to ask.
  While a project's skills are left out, Codex's own list of conversations shows the
  session under the folder's name.
- **When a project's skills cannot be left out one by one** (more than 200 of them, or
  some that cannot be read), Codex is told of no skills at all in that session, not
  even your own; one you name yourself, like `$name`, is still loaded.
- **A skill cannot add tools to your Codex settings** from a session here. If one needs
  a tool server, add it in Codex.
- **`AGENTS.md` is no such setting.** While the settings are left out, the session is
  told to read the project's `AGENTS.md` itself.
- **To change an answer,** go to **Settings → AIs → Folders with Codex or Claude
  settings of their own** and press **Ask again**. The next session that starts there asks. If
  that could not be saved, the line says so.

## What is different from Claude

- **No Fork.** A Codex conversation cannot be forked yet.
- **What is handed over comes from the card.** Codex keeps its conversations to
  itself, so another session gets what this card has: the newest 1,000 entries, each
  message up to 20,000 characters. That includes the name of every file it touched
  and the end of what its commands printed. If Codex stopped with an error, such as a usage limit, that is handed over too,
  marked as a line from switchboard.ai and not as Codex's words. Other lines that
  switchboard.ai wrote on the card are left out. A long conversation is given from its
  recent end, and a message you never sent is marked. If Codex could not open at all,
  for example because you are not signed in, whoever asks is told so, with the reason
  on the card. After a restart Codex sends the conversation again. If it can't, the
  hand-over says that it holds only what was said since the app was last started.
- **No live MCP controls.** The MCP list cannot switch Codex's servers on or
  off, or reconnect them, while it runs.
- **`AGENTS.md`, not `CLAUDE.md`.** Codex reads a project's instructions from
  `AGENTS.md` and ignores `CLAUDE.md`. If a project's rules live only in
  `CLAUDE.md`, Codex does not see them.
- **Usage shows tokens and your plan's limits, with no dollar figure.** Codex
  reports the tokens each turn used, and they add up in the session's usage line and in the
  status-bar total. switchboard.ai also reads your ChatGPT plan's **5-hour** and
  **weekly** windows when a Codex session opens and after each turn. To see
  them, hover over the usage total in the status bar. You'll see lines such as
  "5-hour limit: 37% used, resets …" and "Weekly limit: 17% used, resets …".
  The read costs nothing and runs no model. You are on a plan, not paying per
  token, so no price is shown, and the total reads `no price` when Codex is
  the only AI with usage.
- **Some tokens are not counted.** Codex reports nothing for a turn you
  stopped or denied, and it does not count the short title it writes for each
  new conversation.

## Good to know

- **Nothing changes for Claude.** With Codex not installed, the app behaves
  exactly as before. A new session is still a Claude session either way, until
  you switch it.
- **Codex keeps its own history.** Its conversations are saved in Codex's own
  folder (`.codex` in your user folder), where the Codex CLI can see them too.

## If something goes wrong

- **"Codex is not signed in"** — run `codex` in a terminal, sign in, and start
  the session again.
- **The first session takes a long time to open** — the connector and its copy
  of Codex are downloading, and the card says so. Later starts are quick. This
  also happens once after an update of switchboard.ai that brings a newer Codex.
- **"Codex did not start within 20 minutes"** — the download did not finish, or
  it is stuck. Check your internet connection and start the session again.
- **"Codex did not switch to the mode this session asked for"** — nothing was
  started. Close the session and start it again. If it keeps happening, your
  organization may not allow that mode in Codex; start the session in another
  one.
- **No 5-hour or weekly lines in the tooltip** — either the Codex CLI is not
  on your PATH, or you are signed out. The token numbers still show.
- **A Codex card's usage starts again from zero after a restart** — Codex
  keeps no record that switchboard.ai can read back, so the count begins
  again from the next turn.

---

[← Back to Contents](contents.md)
