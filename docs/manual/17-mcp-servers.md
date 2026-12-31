<p align="right"><a href="contents.md">☰ Contents</a></p>

# MCP servers

> Status: current

MCP servers are the extra tools you give Claude Code — a connection to your
issue tracker, your error monitor, a database, a local script. Claude Code owns
them: it holds the configuration, makes the connections, and decides what a
session can reach. switchboard shows you what's there.

## Opening it

Two ways, and they do the same thing:

- **Type `/mcp`** in a session's prompt box and press Enter.
- Open the command palette (`Ctrl+Shift+P`) and pick **MCP servers…**

Either way you get a list of the servers **the session you're in** has
configured — see [Where the list comes from](#where-the-list-comes-from)
below for the ones that don't come from your files. If no session is active, it
says so rather than showing you an empty list — an empty list would look like
"you have none", which is a different thing.

## Making the box bigger

The box opens at its usual size, and everything in it fits at that size even on
a small or zoomed screen. If you want more room:

- **Drag the bottom-right corner** to make it wider and taller at once, or drag
  the **right edge** or the **bottom edge** for just one direction. The box stays
  centred, so it grows on both sides as you drag.
- It won't go smaller than about 420 × 320, or bigger than the window it's in.
- **It remembers.** The next time you open it, it's the size you left it at.
- **Double-click the corner** to put it back to its usual size.

At any size:

- **The list scrolls; the top and bottom don't.** The title stays at the top,
  and **Add server…** and the other buttons along the bottom stay in view however
  long the list is. The notes about what the list does and doesn't show are at
  the end of the list.
- **A long name or command is shortened with "…"** — hover over it to see the
  whole thing.
- **When a row is short of room, its buttons move to a line of their own** under
  the server's name, instead of squeezing the name down to nothing.

## What you're looking at

![The MCP servers box, listing two servers from the project file, each waiting for approval](img/mcp-servers.png)

Servers are grouped by **where they come from**, most specific first:

| Group | What it means |
|---|---|
| **This project (shared via `.mcp.json`)** | Configured in the project folder itself and checked into the repo, so everyone who clones it gets the same servers |
| **This project (just you)** | Yours, for this one project. This is what you get by default when you add a server without saying otherwise |
| **All your projects** | Yours everywhere |
| **Set by your organisation** / **Managed for you** | Configured centrally, not by you |
| **Added at startup** | Brought in by a plugin, by the editor bridge, or by a command-line option when the session started |
| **From a skill** | Comes with a skill you're using |
| **Built into Claude Code** | Ships with Claude Code itself |
| **In your files, not loaded by this session** | See below — usually something you just added |

On a session that isn't running, the same name can appear in two groups. That's
not a display bug — it's a real situation worth knowing about, and hiding it
would leave you wondering why a server isn't behaving the way the file you were
reading says it should. A running session resolves one winner per name, so you
won't see it there.

### "In your files, not loaded by this session"

**Claude Code reads its MCP servers once, when the session starts.** So if you
add a server — here or from the command line — a session that's already running
won't have it, and it appears in this group instead of with the others. Same if
you remove one: it leaves this list, but the running session is still using it.

That's what **Reconnect** is for. Use it, or restart the session, and these rows
join the others.

Each row shows the server's name, its version once it's connected, the command
or web address it uses, its current state, and **how many tools it's giving
you** — which is usually the fastest way to spot a server that's connected but
not actually doing anything.

## Where the list comes from

**switchboard asks the running session directly.** That means you see everything
it really has, including the two kinds of server that live in no file at all:

- **Connectors from your claude.ai account** — the ones you turn on in your
  claude.ai account settings, under Connectors: Atlassian, Microsoft 365,
  Stripe and the rest. They come with your signed-in account, not from your
  disk.
- **Servers that plugins bring with them** — installed as part of a plugin
  rather than added by hand.

Some of those rows are marked **read-only**. That's not a permission problem:
they aren't written down in any configuration file, so Claude Code's own
commands have nothing to edit. You can see them here; you change them where they
came from — your claude.ai account settings, or the plugin that installed them.

**When the panel can't ask, it says so.** Three cases, and the panel names which
one you're in:

- **The session isn't running.** Start it and the full list appears.
- **The session didn't answer.** Rare; try closing and reopening the panel.

In all three the panel falls back to reading your configuration files, which is
a shorter list — so if it looks short and says one of those things, nothing is
broken. You're seeing what's on disk rather than what the session has.

## The states

| State | What it means |
|---|---|
| **connected** | Claude Code is talking to it right now |
| **connecting…** | Still shaking hands. Normal for a few seconds after a session starts |
| **not connecting** | It tried and couldn't — a wrong command, a server that isn't running, a network it can't reach |
| **needs sign-in** | It's waiting for you to authorise it — see **Signing in to a server** |
| **no yes or no from you yet** | See below |
| **turned off** | Switched off for this project — by you with **Turn off**, or by declining a shared server |
| **status unknown** | We haven't heard back yet, or couldn't tell |

A server with a long name, such as `plugin:atlassian:atlassian`, has its name
cut short with "…" so the state beside it stays readable. Hover over the name
to see it in full.

**Seeing everything say "connecting…" right after you start a session is
expected.** Servers connect a few seconds after the session comes up, and the
panel re-checks on its own until they settle — you don't need to close and
reopen it.

**"no yes or no from you yet" only happens to shared project servers**, the ones in
a repo's own `.mcp.json`, when no session has started the server. It means that
Claude Code has no answer from you about this one server. See **Approving a shared
server** below.

On a session that isn't running, the status column takes longer to fill in, and
that's deliberate: with no session to ask, switchboard has to connect to every
server itself, which can take a few seconds if one of them is behind a VPN
that's off. The list appears immediately and the states land when they land — so
a slow server never stops you reading the page.

## What it shows about credentials

If a server carries an API key or an authorization header, the panel names it —
*Carries: API_KEY, Authorization* — and never shows the value. That's enough to
answer "did I set my key up?" without putting a live credential on your screen
in the middle of a screen-share. Web addresses get the same treatment: a
password or a token in the address is stripped before it's shown.

**One place a secret can still be visible:** if a server was set up by passing
the key as a command-line option — `npx some-server --api-key sk-live-…` — that
option is part of the command, and the command is what the panel shows. There's
no reliable way to tell which of an arbitrary program's options are secrets, so
switchboard doesn't guess.

That's why the **Add server** form has a separate **Environment variables** box,
and says so next to the Arguments box: put your key there instead. Values you
type into Environment variables or Headers go straight to Claude Code and never
come back — the panel can only ever show you their *names*. Anything you type
into Arguments will be visible in the list.

All these values sit in plain text in Claude Code's own configuration files
either way. This panel doesn't show them, but anyone with your files can read
them.

## Adding a server

Click **Add server…** at the bottom of the panel. You'll be asked for:

- **Name** — letters, numbers, dots, dashes and underscores. This is what you'll
  see in the list and what Claude Code calls the server.
- **Available in** — which of the three groups above it goes into. The default,
  *This project (just you)*, is almost always the right one.
- **Kind** — *A program on this machine*, or a web address over HTTP or SSE.
- **Command** and **Arguments** (for a program), or **Web address** and
  **Headers** (for a web address). Put each argument on its own line — that way
  an argument containing a space needs no quoting.
- **Environment variables** — where API keys belong. See above.

switchboard runs Claude Code's own `claude mcp` command for you; it never edits
the configuration files itself. **The keys and headers you enter are passed to
Claude Code privately**, not on its command line, where other programs on your
computer could read them while it runs. (With a Claude Code older than 2.1.327,
which can't take them that way, switchboard uses the command line as before.)
If Claude Code turns the request down — most often
because a server of that name already exists — you'll see its exact words, and
the form stays open so you can change something and try again.

**Double quotes: fine in a key or header value, not in the name, the command
or the arguments.** The values of Environment variables and Headers are passed
to Claude Code privately, and a double quote in one arrives exactly as you typed
it. The name, the command or web address, and the arguments still go to Claude
Code on its command line, and on Windows that passes through a small script that
can't receive a double quote reliably, so switchboard refuses one there rather
than write something into your configuration that isn't what you typed. In
practice this almost never comes up: a quote you'd type at a command prompt
isn't part of the value anyway.

With a Claude Code older than 2.1.327 the values go on its command line too, so
a double quote in one is refused when you click **Add server**, and the form
says so: update Claude Code to use it, or take the quote out.

## Removing a server

Rows that came from a configuration file have a **Remove** button. It asks once
— **Remove it** or **Cancel** — and then deletes the server from the group it's
actually in, which matters when the same name appears in two groups. This runs
`claude mcp remove`; it doesn't edit any files directly.

Rows marked **read-only** have no Remove button, because there's no file to
remove them from. Those come from your claude.ai account, from a plugin, or from
Claude Code itself, and that's where you change them. They can still be signed
in to, turned off and reconnected — see below.

## The "switchboard" server

You'll see a server called **switchboard** in every session's list. That one is
switchboard.ai's own, and it's how a session can find out about the others you
have open — see [Sessions](02-sessions.md). It's added automatically when a
session starts and it's read-only, so there's no Remove button.

It's shown rather than hidden on purpose. If it ever says anything other than
**connected**, that's your signal that a session can't see its siblings, and
that's worth knowing rather than being tucked away.

**It doesn't replace anything.** Your own servers are all still there alongside
it — adding switchboard's server to a session leaves every other one exactly as
it was.

## Signing in to a server

Some servers need you to sign in before they'll do anything — the connectors
from your claude.ai account are the usual case, and a row that's waiting says
**needs sign-in**.

Those rows have a **Sign in** button. Clicking it asks Claude Code to start the
sign-in. Claude Code answers with the web page you need to sign in on, and
switchboard opens that page in your usual browser. The panel then says **a
browser window was opened — finish signing in there**. Sign in on that page, then
come back. The panel doesn't claim you're signed in: the row's own state changes
when it really works, and the panel keeps checking for about a minute.

A few other answers are possible, and the panel says which one you got:

- **Already signed in.** Claude Code didn't need a browser for that server.
- **No web address to open.** Claude Code accepted the request but didn't say
  where to sign in, so nothing opened. Try again in a moment.
- **Your computer wouldn't open a browser.** Check that you have a default
  browser set, then try again.
- **Claude Code took too long to hand back a sign-in page.** It gets about 30
  seconds, because the server it's signing you in to has to answer first. If
  that runs out, no browser window was opened, so just try again. A server
  that's having a slow moment usually answers the second time.

**Sign out** does the opposite: it makes Claude Code forget your sign-in for
that server. Use it if a sign-in got stuck halfway and you want to start again,
or if you're handing the machine to someone else. The server will need signing
in again before it works.

Servers that run as a program on your own machine normally don't have either
button: signing in only applies to servers reached over the web, and Claude Code
refuses it for the local kind. Where switchboard can't tell which kind a server
is — some servers don't say — the buttons are offered anyway, and Claude Code's
own refusal is shown if it turns out not to apply. That's on purpose: hiding a
control we're unsure about would hide it from the connectors that need it most.

**Worth knowing:** the address you sign in on is never written to
switchboard's log, and neither is the server's name. A sign-in that behaves
oddly is still worth reporting: the full sign-in round trip has not yet been
tried against a real account connector.

## Turning a server off

Most rows have a **Turn off** button, and a row you've turned off has
**Turn on** instead of Reconnect.

**This sticks.** Turning a server off keeps it off for that project — in this
session and in every new one — until you turn it back on. It isn't a "just for
now" switch, which is why the panel says so when you use it.

Use it when a server is noisy, slow, or getting in the way of a particular
piece of work, and you'd rather not delete its configuration to be rid of it.

**Shared project servers don't have this button**, and that's on purpose.
A server from a repo's `.mcp.json` is governed by whether you *approved* it,
which is a different question with a different answer — see **Approving a
shared server** below. Two switches that both said "turned off" would be a
good way to get a server stuck off with no way back.

## Making a session pick up your changes

Adding or removing a server changes the configuration. A session that's already
running loaded its servers when it started, so it won't notice on its own —
that's why a server you just added shows up under **In your files, not loaded by
this session** rather than beside the rest.

You have three ways, and none of them needs a restart any more:

- **Load one server** — the row under *In your files, not loaded by this
  session* has a **Load it now** button. That's the quickest fix after adding
  something.
- **Reconnect one server** — rows have **Reconnect**. Use it when a server says
  *not connecting* and you've fixed whatever was wrong.
- **Reconnect all** — the button at the bottom does every server at once, and
  tells you if any didn't come back. **It skips servers you've turned off**, so
  it can't quietly switch them back on behind you.

**A session that isn't running** has nothing to reconnect; start it first.

## Approving a shared server

**Approving is not the same as turning on**, even though they sound alike.
*Turn off* is your switch for a server you already use. *Approval* is about a server
a repo brought with it, in its `.mcp.json`.

**In a session here, a shared server starts once you use the project's own
settings.** The session's card asks you about them, all together: see
[A project with Claude settings of its own](04-approvals-and-autonomy.md#a-project-with-claude-settings-of-its-own).
A session that leaves them out does not start the server, and does not list it. In a
terminal, Claude Code also asks about each shared server by itself. A no you gave there
counts here as well: the server stays **turned off**.

**Where your yes is kept.** Claude Code saves it in the project's
`.claude/settings.local.json` (older versions kept it in your home folder's
`.claude.json`, and Claude Code moves it across on its own). Switchboard reads
both, plus your own `~/.claude/settings.json`, including the setting that
approves every shared server at once. The project's **committed**
`.claude/settings.json` can say no to a server but can't say yes for you: a repo
doesn't get to approve the programs it brings with it.

**When a running session has started the server, the row shows what the session
says**: connected, connecting, or asking you to sign in. That is so with and without a
yes for this one server.

If you want to be asked about *all* the project's shared servers again — because
you said no to one by mistake, or the repo's `.mcp.json` has changed — click
**Reset approvals**. It asks first. This clears every yes and every no for this
project's shared servers at once. A server you had said no to can start again in the
sessions that use the project's settings.

## When something's wrong

**A message at the top says a file couldn't be read.** There's a syntax error in
it — a stray comma, a missing quote. The message names the file and which groups
it affects. Everything in the other groups still shows, so you can see what *is*
working while you fix it.

**"Could not check whether Claude Code is connected."** The list is still
correct — it comes from the configuration files — but the states beside each
server are stale or missing, because the check itself didn't run. Usually that
means the `claude` command isn't where switchboard expected it. You'll only see
this on a session that isn't running; a running session reports its own states.

**The list is shorter than `/mcp` shows.** Read the note at the bottom of the
panel: it says which of the two reasons applies — the session isn't running, or
it didn't answer. Starting the session gets you the full list.

**A server says "not connecting".** The command is the first thing to check: the
row shows exactly what Claude Code is trying to run. A typo, a program that
isn't installed, or a script that isn't executable all land here.

**A server you added isn't listed at all.** Check which project you added it to.
Servers added "just you" are tied to a specific project folder, and the panel
shows the session you're currently in.

---

[← Back to Contents](contents.md)
