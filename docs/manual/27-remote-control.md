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

## Turning it on

1. Open the session's **⋯** menu (top right of the session).
2. Click **Remote Control**.
3. A small **phone** appears beside the session's name: on its tab, in its
   header, on its row in the Sessions list and on its pill along the top.
   Hover it to see the name the session is listed under.
4. On your phone, open the Claude app (or go to claude.ai/code in a browser).
   The session is listed there under its switchboard name.

While it is turning on, the phone is drawn faint. It normally takes under a
second. It is also drawn faint if the connection to claude.ai drops and Claude
Code is trying to get it back: it is still on then, and hovering it says so.
When the connection comes back the phone goes solid again on its own.

**Or type it.** In the session's prompt box, type `/remote-control` and press
**Enter**. To list it on your phone under a different name, add the name:
`/remote-control Fixing the build`. The command is answered by switchboard
and is never sent to Claude.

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
- **Restarting switchboard.** Remote Control is never remembered. After a
  restart every session starts with it off, and you turn it on again if you
  want it.

## Good to know

- **Anyone signed in to your Claude account can drive the session while it is
  on.** That is the point of it, and also why switchboard never turns it on by
  itself. It is always one person clicking or typing, one session at a time.
  Other sessions, and anything talking to switchboard from outside, cannot
  turn it on. The phone badge is shown wherever the session is, for exactly
  as long as it might be reachable.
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
