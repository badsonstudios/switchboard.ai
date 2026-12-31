<p align="right"><a href="contents.md">☰ Contents</a></p>

# Settings → AIs

> Status: draft

Switchboard can run sessions on more than one AI. The **AIs** tab in Settings
shows which AIs are on this computer and whether each one is signed in. It is
also where you choose the AI that new sessions start on, and where you add an
AI Switchboard does not already know about.

Open Settings (**`Ctrl+,`**) and click **AIs**. It is the third tab.

## New sessions start on

The box at the top says which AI a new session starts on. Pick another one
from the list and it changes straight away. There is nothing to save.

- Only AIs Switchboard can actually start a session on are in that list.
- Sessions that are already open keep the AI they have.
- If the AI you chose is no longer set up (for example, you removed it), a line
  under the box says so, and names the AI new sessions use instead. Choose
  again to get rid of it.

Each row under **Found on this computer** also has a **Make default** button,
which does the same thing. The row that is the default has a **default** tag.

## Found on this computer

Switchboard looks for the AIs it knows about **every time it starts**. It does
this after the window is on screen, so it never slows down starting the app.
Each row shows:

- **the AI's icon, in that AI's colour**: the same mark and colour you see on
  its sessions' tabs (Claude Code coral, Codex green, Gemini blue, and so on).
  An AI with no icon of its own shows its first letter on a plain tile;
- **the AI's name and its maker**;
- **whether it is signed in**: *Logged in*, *Logged in as* an account and a
  plan when the AI reports them, or *Not logged in*;
- **its version**.

Sometimes a row says **unknown** for the sign-in or the version. That means
the AI did not tell us. Some AIs can only report it by starting up, which for
some of them means downloading something first, so Switchboard does not ask.
If the AI did not answer in time, the row says it could not tell, and why.
**Look again** asks once more.

A row may also say **Switchboard cannot start sessions on this one yet**. That
AI is installed and was found, but this version of the app cannot run it yet.

### Log in

When an AI is installed but not signed in, its row has a **Log in…** button.
It runs **that AI's own sign-in**. Usually that opens your browser on the AI
maker's own page. Switchboard never sees your password and never stores it.
There is no password box anywhere in Switchboard.

Some AIs can only be signed in from a terminal. Claude Code is one: pressing
**Log in…** on its row tells you the command to type (`claude auth login`).
When an AI offers more than one way to sign in, the row asks you to pick one.

## Not found

These are AIs Switchboard knows about that are not on this computer. Each one
shows how to install it:

- **a command** in a box, with a **Copy** button. Paste it into a terminal.
- or **How to install**, which opens the maker's own page in your browser.

Switchboard does not install anything itself. After you install one, press
**Look again** and it moves up to **Found on this computer**.

Just after the app starts, a row may say **checking…**. That means the search
has not finished yet. It is not the same as "not found".

## Look again

**Look again** searches this computer again. Use it after you install an AI or
sign in to one. The button says **Looking…** while it works.

## Add an AI

Press **+ Add an AI…**. The window that opens has two tabs.

### From the list

This is the list of AIs that Switchboard ships with. All of them speak the
same protocol for coding tools (the Agent Client Protocol), which is how
Switchboard can host any of them in the same way.

- Type in the search box to find one by its name or maker.
- Tick **Runs local models** to see only the ones that can use a model running
  on your own computer (for example through Ollama).
- An AI that is already installed is marked **✓ installed**. For the rest, the
  row shows how to install it.

**Adding from this list does not install anything.** It shows you how to
install the AI. Install it, sign in with the AI's own sign-in, then press
**Look again** on the AIs tab.

**Check for new AIs** asks the public list of these AIs (the ACP registry)
whether anything has been added or changed since this version of Switchboard
was made. It tells you how many AIs are new, updated or gone, and names the new
ones. **This is the only thing on these screens that uses the internet, and it
only happens when you press the button.** The date of the last check is shown
under it.

### Something else

Use this for an AI that is not on the list, as long as it speaks the Agent
Client Protocol.

1. **Name**: what you want to call it. This is the name you will see in
   Switchboard.
2. **Command**: the program to run. Use the program's name if it is on your
   PATH, or its full path (for example `C:\Tools\agent\agent.exe`). A relative
   path is not accepted. A folder with spaces or brackets in its name, such as
   `C:\Program Files (x86)\Agent\agent.exe`, is fine.
3. **Arguments** (optional): separate them with spaces. Every space starts a
   new argument, so an argument typed here cannot contain one.
4. Press **Test**. Switchboard starts the program once, checks that it
   answers, and then stops it. When it works, you see the AI's name, its
   version and the protocol version. When it does not, you see why.
5. **Add** only becomes available after a Test has passed. If you change the
   command or the arguments, test again. Changing the name does not need
   another test.

The AI you added appears under **Found on this computer**, with an **added by
you** tag. You can make it the default and start sessions on it straight away.
Its row has a **Remove** button, which asks you to confirm first.

Some characters are refused in the arguments: `( ) % ! ^ " < > & |`. Windows
can treat them specially when it starts a program, so Switchboard keeps them
out. The command may contain any of them except `"`. Test tells you when one
of them is in the way.

**What Test does not tell you:** Test does not open a conversation with the
AI, so it cannot list the AI's models.

## Extra command-line options for Claude

Claude Code has options you can only switch on when it starts, such as
`--add-dir` (another folder it may use), `--append-system-prompt` (text added
to its instructions) or a newer one you read about in its release notes. You
can have Switchboard add them every time it starts a Claude Code session.

Near the bottom of the **AIs** tab, under **Extra command-line options for
Claude**, type them **one per line**, then press **Save**. It is empty to begin
with, and nothing changes until you put something there.

```
--model opus
--add-dir C:/Shared/notes
--append-system-prompt Keep answers short.
```

- **A value goes on the same line as its option.** Put a space or an `=`
  between them: `--model opus` and `--model=opus` are the same. A value with
  spaces in it needs no quotes; everything after the option's name is its
  value.
- **A line that is not an option is refused.** Every line starts with `--`
  (or a single `-` and one letter, on its own, such as `-d`). A word on a line
  of its own would be read by Claude Code as a command or a prompt.
- **Some options are refused, with the reason under the box.** Switchboard
  sets some options itself to host the session, and an extra copy would break
  it or replace Switchboard's. These include the ones that choose how
  Switchboard talks to Claude Code (`--output-format`, `--input-format`,
  `--verbose`, `--permission-prompt-tool`), which conversation the session is
  in (`--resume`, `--continue`, `--session-id`, `--worktree`), how it asks
  permission (`--permission-mode`, `--dangerously-skip-permissions`,
  `--allowedTools`; use the session's mode instead), how it connects to
  Switchboard (`--settings`, `--mcp-config`, `--bare`, `--safe-mode`), and
  options that make Claude Code print something and stop (`--help`,
  `--version`, `--print`).
- **Fast mode is yours to choose.** Switchboard never turns Claude Code's
  fast mode on or off itself, so `--fast-mode on` (or `off`) is allowed here.
  The **Fast mode** badge in a session's footer shows whether fast mode is really
  serving that session, whichever way it was asked for. On a subscription,
  fast mode draws from usage credits.
- **Some characters are refused**, the same ones as for an AI you add
  yourself: `( ) % ! ^ " < > & |`. Windows can treat them specially when it
  starts a program, so they are kept out on every computer.
- **Save waits** until every line is accepted, so a set you saved always
  starts.
- At most 32 options, of up to 1,000 characters each.

**Which sessions get them.** Claude Code sessions you start after you save.
Sessions already running are not changed; they get the new options the next
time they start (for example when you press **Restart** after one ends). Other
AIs never get them.

**Options for one session.** When you start a new session, the box that asks
for its name has **Use different Claude options for this session**. Tick it
and a box opens with the options from Settings already in it; change them for
this one session. Leave the box empty for none at all. The session keeps its
own options when it restarts, and they do not change when you change the
setting. (The tick box only shows when new sessions start on Claude.)

**Seeing what a session runs with.** Hover the AI icon at the start of a
session's header. Under the AI's name it says **Started with:** and the
options, when the session has any.

**When Claude Code refuses one.** If Claude Code does not know an option, or
its value is wrong, the session stops as it starts. The card says **Claude
Code refused the option …** and names it.

- If the option came from Settings, the card has a **Settings → AIs** button.
  Take the line out, Save, then press **Restart**.
- If it was one of the session's own options, Switchboard takes it out of
  that session's options for you, so **Restart** starts without it.

If a session with extra options stops for some other reason, the card lists
the options it was started with, in case one of them is the cause.

## Folders with Codex or Claude settings of their own

A project can bring its own settings for Codex, and for Claude. The card of a session
there shows them, and you choose whether to use them. The last part of the **AIs** tab
lists the answers Switchboard keeps: each project, the AI, and whether its settings are
**used** or **left out**.

A yes for Claude is usually not in this list. Claude Code keeps it itself, as it does
when you trust the folder in a terminal.

**Ask again** takes an answer back. Sessions already running are not changed; the
next session that starts in that project on that AI asks. When a yes could not be taken
back for good, because the file with your answers could not be written, the line says
so: it counts again when switchboard.ai next starts. Press **Ask again** once more. See
[A folder with Codex settings of its own](23-using-codex.md#a-folder-with-codex-settings-of-its-own)
and [A project with Claude settings of its own](04-approvals-and-autonomy.md#a-project-with-claude-settings-of-its-own).

## Good to know

- Switchboard never asks for a password or an API key. Each AI keeps its own
  sign-in, in the AI's own place.
- AIs you added under **Something else** are kept when you restart the app.
- The list of known AIs ships inside Switchboard. Nothing is fetched until you
  press **Check for new AIs**.
- If the tab cannot reach the list just now, it keeps showing what it last
  knew, with a note saying so.

## If something goes wrong

- **An AI I installed still shows under "Not found"**: press **Look again**.
  If it is still not found, check that its program is on your PATH. A new
  PATH entry may only be seen after you restart Switchboard.
- **A row says "unknown"**: that AI did not report it, or did not answer in
  time. Press **Look again**. On a slow computer, a first check can take a few
  seconds.
- **Test says the program was not found**: give its full path in **Command**.
- **Log in does nothing in Switchboard**: the sign-in happens in the AI's own
  window or in your browser. Finish it there, then press **Look again**.

---

[← Back to Contents](contents.md)
