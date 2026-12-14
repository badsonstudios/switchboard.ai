<p align="right"><a href="contents.md">☰ Contents</a></p>

# Keeping the computer awake while sessions work

> Status: draft

A long run should not die halfway because your computer went to sleep. While
any session is working, switchboard asks your computer not to sleep, and lets
it sleep again as soon as every session is finished or waiting for you. On a
laptop running on battery it does not do this, and instead tells you once when
the charge is getting low.

## What you see

A small **cup** appears in the status bar at the bottom of the window, next to
the token count, while switchboard is keeping the computer awake. Hold the
mouse over it to see which sessions are the reason:

> Keeping the computer awake while these sessions work: api-server, docs

When nothing is working, the cup is not there. There is no sound and no
animation.

## When it keeps the computer awake

- **A session counts as working** while it is in the middle of a turn
  (thinking, running tools), or while it has something still running in the
  background, such as a build it started and is waiting on.
- **A session does not count** when it is idle, finished, or waiting for you
  to answer a question or approve something. If every session is like that,
  your normal power settings apply again.
- **It only stops the computer going to sleep.** Your screen can still turn
  off and lock as usual.

## On battery

On battery, switchboard does **not** keep the computer awake. The cup goes away
when you unplug, and comes back when you plug in again while sessions are
still working.

If the charge drops below **15%** while sessions are still working, you get
**one** notification:

> On battery at 12%: 3 sessions are still working.

You get it once per discharge. It can come again only after you have plugged
the computer in and it goes back on battery later.

The warning is a desktop notification, and it follows your notification
settings: nothing is shown while notifications are switched off with the
**🔔 / 🔕** chip in the title bar, or during your
[quiet hours](09-notifications.md#quiet-hours). It does appear even though
desktop pop-ups for sessions are off by default, because it is one warning
about your computer, not about a session.

## Turning it off

**Settings ▸ Notifications ▸ Keep the computer awake.** It is on unless you
turn it off. Untick **Keep the computer awake while a session is working** and
all of it stops at once: switchboard no longer keeps the computer awake, the
cup goes, and there is no battery warning.

## Good to know

- **Quitting switchboard always gives the request back**, so your computer's
  own sleep settings apply as soon as it closes.
- **The battery warning needs the battery level**, which switchboard reads the
  same way a web page can. On a computer that does not report one, there is no
  warning. A desktop with no battery never gets one.
- **If your computer refuses the request**, nothing else changes: your sessions
  carry on exactly as they would have, and the cup does not appear.

## If something goes wrong

- **The computer went to sleep while a session was working** — check the
  setting is on and the computer was plugged in. A session that was waiting for
  you does not keep it awake.
- **The cup stays after everything finished** — a session may still have
  something running in the background; its row in the Sessions list says
  "background". Something left running for good, such as a dev server a
  session started, keeps the computer awake for as long as it runs. Stop that
  job, or close the session.

---

[← Back to Contents](contents.md)
