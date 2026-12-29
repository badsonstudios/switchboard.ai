<p align="right"><a href="contents.md">☰ Contents</a></p>

# Getting started

> Status: draft

switchboard.ai runs many Claude Code sessions side by side in one window —
each pointed at its own project folder — so you stop juggling a dozen terminal
windows and can see, at a glance, which one needs you.

## Before you start

You need **Claude Code** installed and signed in. switchboard runs *your*
`claude` command on *your* subscription: there's no API key to enter, no
account to create, and nothing is sent to us.

```
npm install -g @anthropic-ai/claude-code
```

Then run `claude` once in a terminal and sign in. If switchboard can't find it,
a banner appears along the top of the window and new sessions are disabled
until it's sorted.

Sign in with your Claude account. If Claude Code finds an API key instead (an
`ANTHROPIC_API_KEY` left in your environment, say), it bills that key per
token rather than using your subscription, and the session's footer shows a
small **Billing an API key** badge; hover it to see how to switch back. See
[API key billing badge](10-settings.md#api-key-billing-badge).

## Installing switchboard

**Windows:** download `switchboard-Setup-<version>.exe` from the
[latest release](https://github.com/badsonstudios/switchboard.ai/releases/latest)
on GitHub and run it. The Releases page is public, so there's nothing to sign
in to. The installer isn't code-signed, so Windows may show a *"Windows
protected your PC"* box first — [Day one](00-day-one.md#1-install) says what to
click. After that the app tells you when a newer version is out and installs it
when you say so — see [Updates](13-updates.md).

**macOS and Linux:** switchboard is built to run there too, but only the Windows
build is published so far. On a Mac or Linux, run it from source: get a copy
of the [repository](https://github.com/badsonstudios/switchboard.ai) and, inside
it, run these (you'll need Node 22 and npm):

```
npm ci
npm run build
npm start
```

## Your first session

![The + session button, among the buttons at the top of the Sessions list](img/new-session-button.png)

*Where a new session starts.*

1. Click **+ session** at the top of the Sessions list, on the left. (With
   nothing open yet, the middle of the window also says **No sessions open**
   and has a **Start a session** button that does the same thing.)
2. Pick the project folder you want Claude to work in.
3. Name the session. The box comes up already filled in with the folder's
   name, so **Enter** keeps it; type over it to call the session something
   else.
4. A card appears and Claude starts up inside it. The first moments show
   *starting*; once it's ready the status changes to *calm*.
5. Type into the box at the bottom of the card and press **Enter**.

You can also drag a folder from your file manager straight onto the window —
same result, without the folder picker.

## What you're looking at

![The whole window: the Sessions list on the left, one session open in the middle, and its prompt box at the bottom](img/overview.png)

*The whole window. The numbers match the labels.*

- **Title bar** (top) — the version and build code on the left (click it to see
  exactly which build you're running — see
  [Troubleshooting](11-troubleshooting.md#which-version-am-i-running)), then
  app-wide switches: task labels, sounds, spoken announcements,
  notifications, where the Sessions list sits, and how the workspace is
  arranged. (Each session's mode is set under its own prompt box, and a new
  session starts at the mode set in **Settings ▸ Sessions**, **ask** unless you
  change it.) Everything you set once and forget — theme, language,
  quiet hours, phone push — is in the Settings window instead: press
  **`Ctrl+,`**. See [Settings](10-settings.md).
- **The activity bar** (the thin strip of icons, far left) — switches the column
  beside it between your **Sessions** and the **Explorer**, which shows the files
  of the session you're in. See [The Explorer](21-files.md).
- **Sessions** (left, or across the top if you prefer) — from top to bottom: what needs
  you, your [projects](26-projects.md) with the work running in them, and the sessions you
  started yourself. Each has the icon of the AI it runs on, ringed in the colour of what
  it is doing. Click one to jump to it. See [The Sessions list](34-sessions-list.md).
- **The grid** (middle) — the session cards themselves. Each has its own tabs:
  Session, Changes, History, Review map.
- **Events** (right) — what needs you right now. Empty is good; it says
  "Nothing to deal with right now".
- **Status bar** (bottom) — how many sessions are open, total tokens and
  estimated cost, each AI on this computer with its version, and the current
  theme.


## Good to know

- Your sessions, layout, and window position come back when you reopen the app.
- **Only one copy runs at a time.** Launch switchboard again — from the icon,
  the taskbar, wherever — and the window you already have comes forward instead
  of a second copy opening. That's on purpose: two copies would share the same
  saved sessions and quietly tread on each other. Everything already running
  keeps running; nothing restarts.
- Nothing leaves your machine. There's no cloud sync, no telemetry, no login.
- If switchboard itself breaks, your sessions keep running — the real `claude`
  is doing the work, not us. Sessions talk to it in
  [Direct mode](12-direct-mode.md) and there is no terminal inside the app to
  drop into, so the fallback is a terminal of your own: run `claude` in the same
  project folder. It is the same CLI, with the same conversation history.

---

[← Back to Contents](contents.md)
