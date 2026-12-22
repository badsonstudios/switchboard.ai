# What an untrusted HTML page can do in Electron, and what stops it (issue 2090)

Electron 43.1.1, Chromium 150, Windows 11 at 150% scaling, 2026-12-21 and 22.
Probes: `spike/probes/2090/`. Everything "remote" was a listener on the same machine
or a name under `.invalid`. The design that came out of it is DESIGN §5.37, "As
built, step 4c".

## Which shape

| | `<iframe sandbox>` in the app's window | hidden offscreen window, own session |
|---|---|---|
| HTTP and TCP that got out | 1 TCP connection (WebRTC) | 0 |
| UDP that got out | 3 packets (WebRTC) | 0 |
| Names looked up | yes (`dns-prefetch`) | yes, until the Blink setting below |
| Navigates itself away | yes | no: `will-navigate` |
| The app's policy | needs `frame-src` | unchanged |
| Process | its own | its own |

`box-probe.cjs`: sections `frame`, `box`, `bare` (our own policy taken off: the
session alone still stopped everything), `loop`, `input`, `paint`.

## Things that look like they work and do not

- **An offline session still looks names up** for `<link rel=dns-prefetch>`. So do
  `x-dns-prefetch-control: off` and `--dns-prefetch-disable`. What stops it is
  `--blink-settings=dnsPrefetchingEnabled=false`, for one window through
  `additionalArguments`. (`dns-probe.cjs`)
- **`Page.setInterceptFileChooserDialog` answers "ok" and does nothing** unless
  `Page.enable` was sent as well. (`file-box-probe.cjs`)
- **A debugger command sent before the first load is not answered until something
  loads.** Waiting for it first is a deadlock.
- **`Emulation.setDeviceMetricsOverride` crashes the app**, not the page, before a page
  is loaded or after its process has died. A page can end its own process, so it could
  use that. Moving, sizing, painting, input, focus emulation and scripts all survived
  25 dying pages each. (`size-probe.cjs`)
- **A hidden window is not the size it was asked for** when the display is scaled: one or
  two CSS pixels bigger. At 150% `setBounds` gives only even widths at x -32000, and every
  width at -31999. `getBounds` says at once what it became, and the page agrees, so the
  right question is found by asking: 400 widths of 400. (A first version measured a picture
  150 ms later, and on a busy computer that picture was still of the size before.)

- **WebRTC looks up any name it is given**, for a TURN server over TCP and for an ICE
  candidate, past the offline session, the dead proxy and `disable_non_proxied_udp`.
  The netlog does not show it: only a name server that listens does. `webrtc 'block'`
  in a policy does nothing in this Chromium. Taking the constructor away does.
  (`names-probe.cjs`)
- **A `javascript:` frame has a document that no preload runs in**, so what a preload
  took away is back there. `require-trusted-types-for 'script'` refuses it. Tried as
  well, and guarded: `srcdoc`, `document.open`, shadow roots, XSLT.
- **`document.open` takes every listener off**, a preload's too.
- **A colour box opening while the page's process dies crashes the app**, in Electron
  itself; a dropdown did in ours. (`dropdown-probe.cjs`)
- **Checking an address and then fetching by name is two lookups.** A name server that
  said `3ffe::1` first and `127.0.0.1` second got a page to this machine, 3 times of 3.
- **`stat` on a path through a link to a share** asks that computer, before anything
  is refused.
- **100,000 `document.title`s held main for 5.8 s, and took 256 MB.** 150,000 changes of a
  `<title>`'s text: 17.8 s. Counting the events and ending the process at 1500 holds it
  for 0.2 s.
- **`workingSetSize` does not see memory that was taken and not touched** (69 MB for
  2 GB): `privateBytes` does. Neither sees canvases, which the graphics process holds.
- **Work asked for by a page that is gone goes on**, unless it is looked at again when its
  turn comes. 600 requests for one 19 MB file: after the fix, 2 reads finished after the stop.
- **Passing `ca` with every request builds the certificate store each time**: 7.6 ms of
  main with 238 certificates. `os.networkInterfaces()` is another 4.4 ms. Both are kept.
- **A page whose script goes somewhere, or says `stop()`, while it loads never gets a
  `dom-ready`**, and after `stop()` no `did-finish-load`. If something is still on its way,
  `loadURL` rejects as well, before or after the debugger has answered. The page is there
  all the same. CI on Windows found it: 2 of 2 runs lost the page. What is sent every time is
  `did-stop-loading`. (`called-off-probe.cjs`)

## Costs

- A page in an endless loop: the app's main process was never held up for more than
  7 ms. `unresponsive` does not fire without input, so the page has to be asked.
- `destroy()` on a looping page takes 2 ms, and its process is gone after 63 ms.
- With 200 busy processes on 32 cores a page was shown in 0.6 s, 0.95 s at worst, and one
  that was open answered within 36 ms. The limits are 10 s, and two answers of 5 s missed.
- One picture out of Chromium: 0.8 ms at 1000x700, 5.7 ms at 27 MB.

## Allowing the web

Handled `https:` works in an offline session, so main can fetch for the page while the
page itself has no network. Redirects can be checked one at a time in the session that
fetches. Chromium does not apply CORS to a handled answer. (`allow-probe.cjs`) What was
built fetches with Node instead of a second session, so that the address that was checked
is the address that is connected to.
