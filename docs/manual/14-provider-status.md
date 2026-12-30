<p align="right"><a href="contents.md">☰ Contents</a></p>

# Is it me or is it them?

> Status: draft

Some days the model is slow, or refuses, or a session just stops working. Before
you go hunting through your prompt, the app can tell you whether the company
behind your AI is having a bad afternoon.

Two things answer that question, and they're independent.

## The dot in the bottom bar

![The bottom bar saying provider degraded, after the dot of the AI new sessions start on](img/provider-status.png)

At the right-hand end of the bottom status bar there's a list of **every AI on
this computer, with its version**: Claude Code first, then any other AI
switchboard found when it started (for example
`Claude Code 2.1.288 ● Codex 0.48.0`). Each one has its icon in front of it. If the window
is too narrow for them all, the list is cut short with **…**; hover it to see
every AI.

The version is the one **your sessions run**. For Codex that can differ from the
Codex you installed yourself, because switchboard runs a fixed version of its
own (see [Which Codex your sessions run](23-using-codex.md#which-codex-your-sessions-run)).
When the two differ, hovering the list names the installed one too.

The small dot sits after **the AI new sessions start on**. It reflects that
AI's public status page, which switchboard checks every few minutes. (For
Claude that is Anthropic's.) The other AIs in the list have no dot, because
switchboard only checks one status page. An AI that has no public status page
gets a hollow dot, and hovering it says so.

| What you see | What it means |
|---|---|
| **●** green, no words | All systems operational. Nothing to worry about. |
| **●** blue, *"provider degraded"* | The status page reports degraded performance. |
| **●** red, *"provider outage"* | The status page reports an outage. |
| **●** green, *"provider incident"* | The page still says all is well, but lists an incident that isn't resolved yet. |
| **○** hollow grey | We don't know — see below. |

Hover the dot for the details. The first line says whose page it is and what
it reports — *"Anthropic: all systems operational"* for Claude Code — then the
status page's own summary, any open incidents, and when it was last checked.

**Grey isn't an error.** It just means nothing useful came back. That happens
when you're offline, when the status page can't be reached, or when you've
turned the check off. Nothing in the app behaves differently because of it — no
warning, no dialog, nothing to dismiss.

## Open incidents are named at the dot

When the status page is reporting an unresolved incident, the bottom bar says so in words,
and hovering the dot names it and what stage it's at —
*investigating*, *identified*, *monitoring*. There's nothing
for you to decide. The words go away on their own when the incident is resolved, and a screen
reader reads them out when they appear.

## "Several sessions just hit errors"

Status pages lag reality. They're written by people, after somebody notices.

So switchboard also watches your own sessions. If **three different sessions hit
errors within about five minutes**, a red strip appears across the window:

> Several sessions just hit errors — this may be a problem at the provider
> rather than anything you did.

That's a hint, not a verdict. It appears before the status page catches up, and
it goes away by itself the moment one of those sessions completes a turn
normally. There's nothing to click and nothing to dismiss.

One session failing never raises it, and neither do two — one session in trouble
is usually about that session. Three at once is when "the thing they have in
common" becomes the better explanation.

## Turning the check off

Press **`Ctrl+,`** for Settings and look on the **General** tab:

- **Check provider status** — on by default, beside the update check. Those two
  are the only things switchboard fetches over the network without being asked,
  which is why they sit together.

Unticking it stops switchboard from contacting the status page at all. The dot
goes hollow and its tooltip says the check is off.

**The "several sessions" strip keeps working either way** — that one never
talks to the internet. It only looks at what's happening in your own window.

## What gets sent

Almost nothing, and nothing about you. The status check is a plain read of a
public page — the same one you'd open in a browser at *status.anthropic.com*.
The request carries the app's name and version, the way a browser identifies
itself, and that's all. No account, no identifier, and nothing about your
sessions, your files or your work. Nothing is uploaded, and the app never sends
anything back.

---

[← Back to Contents](contents.md)
