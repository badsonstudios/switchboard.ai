# Does a page the app shows get a name looked up? (issue 2126)

Electron 43.1.1, Chromium 150, Windows 11, 2026-12-23. Probe:
`spike/probes/2126/snapshot-names-probe.cjs`. It drives the app's own code for the
picture of a page and for the HTML preview, and hears lookups with a DNS-over-HTTPS
server on the same machine. All names were made up, under `.invalid`. Background:
`2090-html-preview-box.md`.

What stops `<link rel="dns-prefetch">` is Blink's `dnsPrefetchingEnabled=false`. **Where
it is given matters.** Names heard, by where that was:

| | nowhere | to the window (`additionalArguments`) | to the whole app, or to both |
|---|---|---|---|
| Picture of a page (3 pages each) | all of them | those in a sandboxed frame, 3 of 3 | none |
| HTML preview, local or allowed onto the web | all of them | none | none |
| A page over http from this machine, as the app's own window is: a `dns-prefetch` link | yes | not given to it | none |
| The same: a plain link, on load | no | no | none |
| The same: a plain link **with the pointer on it** | yes | not given to it | none |
| A window which that page opened, as a popout is | yes | not given to it | none |

"All of them" is `dns-prefetch` in the page, in a `srcdoc` frame, in a sandboxed one
(also with `allow-scripts`, also inside another frame), in a shadow root and in an SVG;
in the preview, where script runs, also one that script added.

- **A sandboxed frame gets a process of its own**, and the window's `additionalArguments`
  are not given to it. The first version of this fix had only those, and missed it: an
  independent review found that. The preview is not split that way, because the whole
  page is sandboxed by its policy already: six frames, one process.
- **For the whole app** it is a switch added before `ready`. Settings the app was started
  with are kept, and the last word counts: started with
  `--blink-settings=dnsPrefetchingEnabled=true,...` nothing is heard either. The window's
  own does no harm beside it.
- **Links in the app's own window were looked up when the pointer went over them.** That is
  stopped too. Nothing else about that window is changed by it.
- **WebRTC is not reachable from a picture**, because no script runs, and `javascript:
  false` and the page's policy each see to that alone. With both off TURN is heard, in the
  page and in a sandboxed frame, whatever the setting: a window that ran scripts would
  need `src/preload/page-guard.ts`. With that guard the preview's page and its sandboxed
  frame were not heard.
- **An ordinary page's picture is the same**, byte for byte, in all five setups.
- **Nothing was heard, with or without the setting,** from `preconnect`, `prefetch`,
  `prerender`, `preload`, `modulepreload`, speculation rules, `<meta refresh>`, an icon, a
  manifest, a stylesheet, `@import`, a font, pictures, video, audio, `object`, `embed`, or
  a frame from the web or from a `data:` address. The proxy that is not there, the
  session's own refusals and the page's policy see to those.
- **Electron's network log is the whole app's**, whichever session it is asked of. It shows
  `dns-prefetch`; it does not show WebRTC's lookups.
