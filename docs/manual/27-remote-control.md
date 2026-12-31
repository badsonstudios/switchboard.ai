<p align="right"><a href="contents.md">☰ Contents</a></p>

# Work on a session from your phone

> Status: draft

**Remote Control** makes one of your sessions reachable from the **Claude app
on your phone** and from **claude.ai/code** in a browser. You can read what it
is doing, answer it, and send it new prompts while you are away from your
desk. The session keeps running on this computer, in switchboard, the whole
time: your phone is a second window onto it, not a copy.

It works for Claude Code sessions only, and it uses the Claude account you are
already signed in to. Nothing extra to install, no API key.

Other tools that work through your Claude account reach a session the same
way, so a session has to have Remote Control on before they can see it.

## On for every session, by itself

To start with, **every Claude Code session has Remote Control on from the
moment it starts**: a new one, one you reopen, and every session that comes
back when you restart switchboard. You don't click anything. Each one shows
the **phone** badge (below) as soon as it is on, which normally takes about a
second.

This is a setting: **Settings ▸ Sessions ▸ Remote Control for every session**.

- **Untick it** if you would rather turn Remote Control on yourself, one
  session at a time. Sessions you start after that begin with it off. Sessions
  that already have it on keep it until you turn them off or they end.
- **Tick it again** and every Claude Code session that is open gets it at
  once, including any you had turned off by hand.
- **One session off, the rest on:** turn that session off from its **⋯** menu
  (see [Turning it off](#turning-it-off)). It stays off until that session
  restarts.

If you leave it ticked, read **Good to know** below: it says who can reach
your sessions while it is on.

## Turning it on yourself

With the setting above ticked you don't need this. It is how you turn one
session on when the setting is unticked, or back on after turning it off.

1. Open the session's **⋯** menu (top right of the session).
2. Click **Remote Control**.
3. A small **phone** appears beside the session's name: on its tab, in its
   header, on its row in the Sessions list and on its pill along the top.
   Hover it to see the name the session is listed under.
4. On your phone, open the Claude app (or go to claude.ai/code in a browser).
   The session is listed there under its name (see
   [What it is called on your phone](#what-it-is-called-on-your-phone)).

While it is turning on, the phone is drawn faint. It normally takes under a
second. It is also drawn faint if the connection to claude.ai drops and Claude
Code is trying to get it back: it is still on then, and hovering it says so.
When the connection comes back the phone goes solid again on its own.

**Or type it.** In the session's prompt box, type `/remote-control` and press
**Enter**. To list it on your phone under a different name, add the name:
`/remote-control Fixing the build`. The command is answered by switchboard
and is never sent to Claude.

## What it is called on your phone

The list on your phone shows one line for each session, so the name has to say
what the session is:

| Session | Its name on your phone | For example |
|---|---|---|
| An ordinary session | The name it has in switchboard | *Fixing the build* |
| A project's [PM](26-projects.md#the-projects-pm) | **PM:** and the project | *PM: ClaudeMon* |
| A worker session on an item of a PM's job | The project, the item's number and the item's title | *ClaudeMon · 14 · footer fix* |
| A worker session that reviews that item | The same, with **review** after the number | *ClaudeMon · 14 review · footer fix* |

- In switchboard itself every session keeps the name it has there. Rest the
  pointer on the phone badge to see what it is called on your phone.
- With no project, the name of the folder stands where the project's would.
- **Renamed an item, a project or a session?** Your phone keeps the old name until Remote Control is turned on
  again for that session: turn it off and on from its **⋯** menu. With **Remote
  Control for every session** ticked, restarting the session does it too.
- A name you give yourself, with `/remote-control <name>`, always wins, until
  Remote Control is next turned on without one.

A PM on [another AI](26-projects.md#which-ai-a-pm-runs-on) is not in the list: Remote Control is Claude's.

A worker session is listed for a reason: when it asks for an approval, that
session is the only place on your phone where you can answer it.

## Copying its link

While it is on, the **⋯** menu also has **Copy Remote Control link**. That is
the session's address on claude.ai: open it in a browser, or send it to
yourself, to go straight to this session. Only someone signed in to your
Claude account can open it.

## Turning it off

Any of these turns it off, and the phone disappears everywhere:

- **⋯ → Remote Control** again (the row shows a tick while it is on).
- Typing `/remote-control` again in the prompt box.
- **Ending the session.** Closing it, or the session stopping for any other
  reason, ends the remote session too: it is not left behind on your phone.
- **Restarting switchboard** ends every remote session, like ending the
  sessions. What happens next depends on the setting: with **Remote Control
  for every session** ticked, each session turns it on again as it comes back
  (as a new entry on your phone); unticked, every session starts with it off.

## Good to know

- **Anyone signed in to your Claude account can drive the session while it is
  on.** That is the point of it. With **Remote Control for every session**
  ticked, that means every Claude Code session you have open, without you
  doing anything; untick it in **Settings ▸ Sessions** if you don't want that.
  Only switchboard itself, following that setting, and you, clicking or
  typing, can turn it on: other sessions, and anything talking to switchboard
  from outside, cannot. The phone badge is shown wherever the session is, for
  exactly as long as it might be reachable.
- **The worker sessions a project's PM starts get it too**, so a big job
  can put a dozen entries in the list on your phone. The
  [names](#what-it-is-called-on-your-phone) say which is which.
- **Prompts typed on your phone show up in the session's conversation** like
  any you type here, and the session works on them the same way.
- **Approvals and questions still come to switchboard.** If the session asks
  to run something while you are away, the request shows here as normal.
  Claude may offer it on your phone as well; if you answer it there, the
  request disappears from switchboard on its own.
- **Turning it off and on again lists it as a new session on your phone.** The
  conversation is the same; the entry on claude.ai is new.
- **Typing `/remote-control <a new name>` while it is on** turns it off and
  back on under the new name.
- The menu row is only there for sessions running Claude Code. Other AIs do
  not have it, and `/remote-control` is sent to them as an ordinary message.

## If something goes wrong

- **Every session shows a note "Remote Control could not be turned on: …" as
  it starts.** The setting tried and Claude Code refused, for the reason after
  the colon (usually one of the two below, or no network when the app
  started). The sessions work as normal. Each session tries once more by
  itself when its next reply finishes. If the cause is fixed after that, turn
  it on from the session's **⋯** menu, or untick and re-tick **Settings ▸
  Sessions ▸ Remote Control for every session** to do them all. To stop it
  trying at all, leave that setting unticked.
- **A note says "Remote Control could not be turned on: …"** — the words after
  the colon are Claude Code's own reason. The usual ones are not being signed
  in with a Claude account (an API key cannot do this), or your organisation
  having Remote Control turned off. The session itself carries on as normal.
  Click **Dismiss** to put the note away.
- **A note says "Remote Control went off: …"** — the connection to claude.ai
  dropped and Claude Code gave up on it, so the phone badge has gone. Turn it
  on again from the **⋯** menu. (If Claude Code reconnects by itself after
  all, the badge comes back on its own: switchboard shows the badge whenever
  Claude Code says the session is reachable.)
- **A note says "Remote Control could not be turned off, so it may still be
  on"** — switchboard could not get an answer. The phone badge stays until it
  knows. Try again, or end the session, which always ends the remote one.
- **The session is not in the Claude app** — check the phone badge is solid,
  not faint, and that the app is signed in to the same Claude account as this
  computer. Pull down to refresh the list.

---

[← Back to Contents](contents.md)
