# #1218: a nicer voice for announcements, measured: local engines, what they cost, what ships

**Date:** 2026-11-29 · **Probe:** `spike/probes/1218/` (`bench.py` and friends; the
README has the exact commands) · **Machine:** the dev desktop: Intel i9-13900K
(24 cores / 32 threads), 64 GB RAM, Windows 11 Pro build 26300, Node 22.20.0,
Python 3.13.14, Electron 43.1.1 (Chromium 150.0.7871.114) · **Scope:** the
research step of the issue only. The OS voice picker shipped separately (issue
1390); no product code changes here.

> ⚠️ **ONE MACHINE, NOT TWO.** The issue's acceptance asks for numbers on the dev
> desktop AND the owner's laptop. This run had only the desktop, which is about
> the fastest CPU an announcement will ever meet. The laptop runs VIPRE, which
> taxes every process start and file read, so the numbers most likely to move
> there are **cold start** (process start plus reading a 63 to 325 MB model) and
> anything that leans on core count (the untuned engines below use every core).
> The laptop run is a copy-paste: `spike/probes/1218/README.md` → "Repeating on
> the laptop". Until it is done, read every "clears the bar" below as "clears it
> on a 13900K".

**Headline: Piper is the only local engine that clears both latency bars with
room to spare, and it does so at a CPU cost the app can carry, but only once
two things are settled: the engine is GPL-3.0 (an owner decision), and the
maintained version, the only one that runs 11 of the 18 English voices we are
allowed to ship, has no prebuilt standalone binary (a CI build).** The archived
2023 binary runs the other 7 but cannot be told to stop using every core. Kokoro sounds better on paper and is too slow to be an
announcement voice on this desktop; it gets slower, not faster, when told to
behave. sherpa-onnx is GPL-free and silently drops ordinary English words. The
Windows voices Electron already reaches answer in about 10 ms and stay the
fallback.

---

## The bars

The issue: *"an announcement that arrives 3 s late is a different feature"*.
The dispatch set the bars at **about 500 ms to first audio warm** (model
loaded) and **about 1.5 s cold** (new process, model not yet loaded).

Real announcements are short: `announcementFor()` produces sentences like
*"switchboard.ai is done"* and *"Trading app needs permission"*
(`src/main/events/notification-text.test.ts`). The 6-word sentence is the
everyday case; 15 and 40 words are headroom. The sentences are in
`spike/probes/1218/sentences.json`.

## What was measured, and how

`bench.py` starts each engine in a Windows job object, so it is charged for
**every** process the engine starts (launchers, Electron helpers), and holds a
handle to each one so peak working set is exact rather than sampled. The
accounting was checked against two known loads before use: a 1-second busy
loop read 1,000 ms CPU, a 1-second sleep read 31 ms.

- **cold** = a new process per request: start, model load, synthesis.
- **warm** = one process, model loaded, one discarded warm-up request, then
  5 runs of each sentence (15 requests).
- **first audio** = the first sentence's audio for engines that stream per
  sentence (Piper's raw stdout, Kokoro's sentence stream), otherwise the whole
  synthesis. Audio-device start-up is not included.
- **CPU per request** includes a 1.5 s quiet window after the audio, so
  onnxruntime threads still spinning after the work are charged to the request
  that woke them, the same way for every engine.
- **idle** = 60 s with the model loaded and nothing to say.
- **Voices:** Piper archived `en_US-lessac-medium`, Piper 1.8
  `en_US-joe-medium` (both medium VITS, 22,050 Hz), Kokoro `af_heart`
  (24,000 Hz), sherpa-onnx Kokoro speaker 0, OneCore "Microsoft David".

Every engine ran alone, one after another (`run-all.sh`). **The desktop was not
otherwise idle**: other orchestrated sessions were running on it, and the CPU
load read 22% just before the first batch. In 103 of 132 median/worst pairs
the worst run was within 15% of the median. The wide ones are the tuned,
few-thread runs (Piper at 1 or 2 threads: worst up to 1.68× median, still
514 ms at most) and OneCore's tiny numbers (6 ms median, 22 ms worst). With
few threads, a competing process costs a larger share; on a quiet machine the
worst runs could be lower.

Raw results, every run: `C:\tmp\tts-spike\results\*.json` on the desktop (not
committed). The tables below are `summarise.py`'s output, rounded.

## The candidates, as they actually are in November 2026

The issue's table was a starting list, and two of its premises have moved:

| Engine | Version run | Engine licence (from the licence file) | Voices / weights | How it turns text into sounds |
|---|---|---|---|---|
| **Piper, archived** | rhasspy/piper 2023.11.14-2 (repo archived; README: "Development has moved") | MIT (`LICENSE.md`) | per voice, see below | links espeak-ng (`espeak-ng.dll` ships in the zip) |
| **Piper, current** | OHF-Voice/piper1-gpl v1.8.0 (Python wheel) | **GPL-3.0** (`COPYING`; README: *"embeds espeak-ng for phonemization"*) | per voice | espeak-ng, embedded |
| **Kokoro 82M** | `kokoro-js` 1.2.1 on onnxruntime-node 1.21.0, and its web bundle on onnxruntime-web 1.22.0-dev | Apache-2.0 (kokoro-js, hexgrad/kokoro) | **Apache-2.0** weights; model card: trained on *"permissive/non-copyrighted audio"* | `phonemizer` 1.2.1 (xenova/phonemizer.js), labelled Apache-2.0, but its 1.3 MB bundle **is espeak-ng compiled to WASM** (it creates `/usr/share/espeak-ng-data` and calls `espeak_VOICE_*`); espeak-ng is GPL-3.0-or-later |
| **sherpa-onnx** | 2.0.3 | Apache-2.0 | per model | **lexicon only** since 2.0.0: PR #4055 (merged 2026-10-20) removed espeak-ng and piper-phonemize so *"sherpa-onnx is GPL-free"* |
| **Windows OneCore voices** | OS | OS | OS | OS |

**The espeak-ng thread runs through all of them.** espeak-ng's own README:
*"released under the GPL version 3 or later"*. Every candidate that can say an
arbitrary English word either contains it (Piper, either line; Kokoro through
phonemizer.js) or cannot say arbitrary words (sherpa-onnx 2.x, below).
switchboard.ai is `"license": "UNLICENSED"` in `package.json`. The FSF's own
FAQ draws the line this note relies on:

> *"pipes, sockets and command-line arguments are communication mechanisms
> normally used between two separate programs. So when they are used for
> communication, the modules normally are separate programs."* and *"If modules
> are designed to run linked together in a shared address space, that almost
> surely means combining them into one program."*
> (gnu.org/licenses/gpl-faq.html#MereAggregation)

So a GPL engine **in its own process, spoken to over a pipe** is the shape the
FAQ calls an aggregate; espeak-ng compiled into the app's renderer bundle (the
Kokoro WASM path) is the shape it calls one program. This is not legal advice
and the decision is the owner's (open question 1).

### Voice licences are a separate question, and the common voice fails it

Piper's licensing page (piper1-gpl `docs/LICENSING.md`) says the project makes
*"no license grant of its own over voice models"*, and of the most-used voice:
*"`en_US-lessac-medium` was trained on the Lessac Blizzard 2013 corpus, whose
license limits use to 'research and exploration of speech technologies' and
excludes commercial use"*, with *"a large share of the voices"* fine-tuned from
it. `docs/COMMERCIAL_USE.md` lists the voices whose whole training chain is
permissive. **18 English voice files**, in two groups that matter here:

- **11 retrained in the new format:** `en_US-joe-medium`, `en_US-mike-medium`
  (CC0), `en_US-sam-medium` (Apache 2.0), `en_US-hifi_tts_92-medium` (CC BY 4.0),
  `en_US-kathleen-medium` (CC0), `en_GB-northern_english_male-medium` (CC BY-SA
  4.0), `en_GB-alba-medium`, `en_GB-aru-medium` (12 speakers),
  `en_GB-cori-medium`, `en_GB-vctk-medium` (109 speakers) (CC BY 4.0), and
  `en_GB-jenny_dioco-medium` (custom: *"the voice must be called 'Jenny'"*).
  **Every one of these MODEL_CARDs says "Requires Piper 1.5 or higher"** (all
  11 read).
- **7 older voices "trained from scratch":** `en_US-ljspeech-medium`,
  `en_US-ljspeech-high`, `en_US-kristin-medium`, `en_US-john-medium`,
  `en_US-norman-medium` (public domain), `en_US-libritts-high` (CC BY 4.0),
  `en_GB-cori-high` (public domain). Their MODEL_CARDs carry no version line.

CC BY voices carry an attribution duty into the UI.

**Measured: the archived binary cannot load the new-format voices and can load
the old ones.** `piper.exe -m en_US-joe-medium.onnx` exits with `"aɪ" is not a
single codepoint`; the same binary synthesises `en_US-ljspeech-medium` (public
domain) and lessac. So the archived build is limited to the 7 older clean
voices. It does **not** sidestep the GPL either: its zip ships `espeak-ng.dll`
next to `piper.exe`, and the project relicensed to GPL-3.0 when it moved,
naming espeak-ng as the reason it embeds. It is also unmaintained since 2023
and has no way to cap its CPU (below).

Kokoro's voices are all one Apache-2.0 model plus a 0.5 MB style vector each.

## Latency (median / worst of 5, ms)

`>` marks a miss against the bar.

| Engine (setting) | 6 words warm | 15 words warm | 40 words warm, first / all | 6 words cold | 15 words cold | 40 words cold, first / all |
|---|---|---|---|---|---|---|
| Piper archived (default threads) | 111 / 128 | 230 / 237 | 150 / 567 | 362 / 369 | 474 / 550 | 459 / 906 |
| Piper 1.8 CLI (default threads) | 54 / 60 | 109 / 120 | 79 / 277 | 713 / 768 | 740 / 748 | 713 / 914 |
| Piper 1.8, 4 threads, no spin | 109 / 122 | 212 / 236 | 136 / 429 | 626 / 640 | 685 / 707 | 657 / 866 |
| Piper 1.8, 2 threads, no spin | 105 / 169 | 284 / 302 | 163 / 632 | not run | | |
| Piper 1.8, 1 thread, no spin | 152 / 206 | 306 / 514 | 217 / 797 | not run | | |
| Kokoro fp32, native (default threads) | 510 / 578 > | 1,035 / 1,053 > | 596 / 2,278 > | 1,501 / 1,532 > | 2,054 / 2,145 > | 1,654 / 3,409 > |
| Kokoro fp32, native, 4 threads, no spin | 771 / 1,043 > | 1,585 / 1,760 > | 1,067 / 3,770 > | 1,589 / 1,642 > | 2,234 / 2,260 > | 1,698 / 3,886 > |
| Kokoro fp32, native, 2 threads, no spin | 1,114 / 1,216 > | 2,040 / 2,207 > | 1,272 / 4,848 > | not run | | |
| Kokoro q8, native (default threads) | 1,876 / 2,034 > | 3,435 / 3,616 > | 2,183 / 8,280 > | not run | | |
| Kokoro fp32, **WASM in an Electron renderer** | 1,973 / 2,322 > | 3,762 / 4,113 > | 2,431 / 9,403 > | 4,257 / 4,457 > | 6,258 / 6,947 > | 4,596 / 11,420 > |
| sherpa-onnx Kokoro int8, 4 threads (CLI) | no warm mode | | | 2,920 / 2,955 > | 4,262 / 4,314 > | 9,557 > (file only) |
| sherpa-onnx Kokoro int8, 1 thread (CLI) | no warm mode | | | 3,676 / 3,806 > | 5,336 / 5,497 > | 12,235 > |
| Windows OneCore "Microsoft David" | 6 / 22 | 12 / 16 | 22 / 25 | 356 / 397 | 359 / 363 | 357 / 375 |

How to read it:

- **The OS voice's cold number is PowerShell starting** (the probe hosts the
  WinRT call in `powershell.exe`); Chromium keeps its synthesiser in the
  browser process, so the warm column is the one that describes today's
  announcements.
- **Clears both bars: Piper (every setting) and the OS voice.** Piper's cold
  number through the Python CLI (626 to 740 ms) is mostly Python starting and
  importing numpy and onnxruntime; the archived native binary, same model
  family, starts in 362 to 474 ms, which is what a native Piper 1.x build
  should look like (not measured: no such build exists yet).
- **Kokoro misses on this desktop.** The everyday sentence lands at 510 ms
  warm only with onnxruntime using every core (and see the CPU table for what
  that costs). Capped to 4 threads it is 771 ms, to 2 threads 1,114 ms. The
  15-word sentence is one sentence, so streaming cannot help it: about 1 s at
  best. Cold, it is at or past 1.5 s for every sentence.
- **Quantising Kokoro makes it slower here, not faster:** q8 is 3.7× fp32
  (1,876 vs 510 ms). sherpa-onnx's int8 Kokoro is slower than real time.
- **Kokoro on WASM (no native module) is about 4× native**: 1,973 ms warm,
  4,257 ms cold. It ran threaded (`crossOriginIsolated: true`, 32 cores
  reported). It is not an announcement voice on any machine slower than this
  one.
- **Real-time factor** (synthesis time / audio length, lower is better), 6-word
  sentence warm: OneCore 0.002, Piper 1.8 0.021 (0.043 at 4 threads), Piper
  archived 0.047, Kokoro native 0.164 (0.249 at 4 threads), Kokoro WASM 0.636,
  sherpa Kokoro int8 1.126 (cold).

## CPU and memory

CPU per request, median, warm, with the 1.5 s settle window. Below about 16 ms
is timer noise.

| Engine (setting) | 6 words | 15 words | 40 words | peak working set | idle, 60 s: CPU / working set |
|---|---|---|---|---|---|
| Piper archived (default) | 3,062 ms | 5,531 ms | 13,531 ms | 177 MB | 0 ms / 105 MB |
| Piper 1.8 CLI (default) | 10,125 ms | 11,172 ms | 15,562 ms | 273 MB | 0 ms / 270 MB |
| **Piper 1.8, 4 threads, no spin** | **250 ms** | **703 ms** | **1,219 ms** | 271 MB | 0 ms / 267 MB |
| Piper 1.8, 2 threads, no spin | 188 ms | 469 ms | 1,109 ms | 327 MB | not run |
| Piper 1.8, 1 thread, no spin | 141 ms | 312 ms | 781 ms | 346 MB | not run |
| Kokoro fp32 native (default) | 11,438 ms | 22,516 ms | 51,594 ms | 959 MB | 0 ms / 713 MB |
| Kokoro fp32 native, 4 threads, no spin | 2,172 ms | 5,078 ms | 11,125 ms | 980 MB | 0 ms / 701 MB |
| Kokoro q8 native (default) | 33,078 ms | 46,469 ms | 124,375 ms | 457 MB | not run |
| Kokoro fp32 WASM in Electron | 7,609 ms | 14,047 ms | 35,266 ms | 1,461 MB (one process) | 578 ms / 1,176 MB (all 8 Electron processes) |
| sherpa Kokoro int8, 4 threads, cold | 8,891 ms | 14,125 ms | 34,828 ms | 383 MB | n/a |
| Windows OneCore (PowerShell host) | 0 ms | 16 ms | 47 ms | 138 MB | 0 ms / 132 MB |

**The CPU story is onnxruntime's defaults, not the models.** Out of the box,
onnxruntime starts a thread per core and lets idle pool threads spin. Piper
1.8 used 10 s of CPU on a 6-word sentence it synthesised in 54 ms: dozens of
threads busy during the request and for a short while after it. With 4 threads and spinning off, the same voice costs
250 ms, a 40× cut, for 55 ms more latency. **Any engine we ship must set its
own thread count and turn spinning off**; the archived Piper CLI exposes no
flag for either, and kokoro-js does not forward session options (the probe
works around it by building the session itself).

The settle window does not hide much: the same Piper 1.8 run with a 0.3 s
window charged 8,234 ms to the 6-word sentence, with a 4 s window 10,062 ms. The
CPU is burned during and right after the work, not trickled out afterwards.

**Idle is free.** Every native engine, model loaded and unused, used 0 ms CPU
over 60 s. A loaded engine is not a burner in the sense of issue 716. What it
costs is memory: about 105 MB (native Piper) to 270 MB (Piper under Python) to
700 MB (Kokoro native) to 1.2 GB (Kokoro in an Electron renderer). The WASM
run's 578 ms idle CPU (about 1% of one core) is the 8 Electron processes'
own housekeeping, not the model; it was not separated out.

## Size shipped

Windows sizes are files on disk on this machine. macOS and Linux sizes are
from release pages and npm packages: **not run, not measured on those systems.**

| Engine | Windows x64, on disk | macOS / Linux (release pages, not measured) | One good voice |
|---|---|---|---|
| Piper archived | 38 MB folder: 10.6 MB of program (`piper.exe` 0.5, `onnxruntime.dll` 9.3, `espeak-ng.dll` 0.4, `piper_phonemize.dll` 0.4 MB) + 18 MB `espeak-ng-data` + 9.8 MB Arabic diacritics model (not needed for English) | archives: macOS x64 and arm64 19.1 MB each, Linux x86_64 26.5 MB | 63.2 MB per medium voice |
| Piper 1.8 | no standalone build: wheel 34.1 MB (compressed) + a Python runtime (not measured) + numpy 52 MB + onnxruntime 53 MB on disk. libpiper builds a CLI from source (README: *"the installed CLI and runtime DLLs are in install/bin/"*); not built here | wheels 34.1 MB for macOS x86_64, macOS arm64, Linux x86_64 and aarch64 | 63.2 MB per medium voice |
| Kokoro native | `onnxruntime-node` win32/x64 34 MB (18.5 MB of it is `DirectML.dll`) + transformers.js `dist` 45 MB (all builds; one is needed) + phonemizer 2.6 MB + kokoro-js voices 27 MB | onnxruntime-node files in the npm package: darwin arm64 31 MB, x64 35 MB; linux x64 43 MB, arm64 34 MB | one model, 325.5 MB fp32 (92.4 MB q8, slower) + 0.5 MB per voice |
| Kokoro WASM | `ort-wasm-simd-threaded.jsep.wasm` 21.6 MB + `kokoro.web.js` 2.1 MB, identical on every platform | same files | 325.5 MB + 0.5 MB per voice |
| sherpa-onnx | `sherpa-onnx-offline-tts.exe` 2.7 MB + `onnxruntime.dll` 17.1 MB | shared-lib archives with all tools: macOS universal2 46.9 MB, Linux x64 29.9 MB | Kokoro int8: 114.2 MB model + 28.2 MB voices + 6.0 MB US lexicon |
| Windows OneCore | 0 (part of Windows) | n/a | 0 |

## Voices: how many, and how they would ship

- **Piper:** the voice catalogue at the pinned commit (`voices.json`,
  piper-voices `7d19129`) lists 189 voices, 40 English, 33 of them medium or
  high quality. **18 English voice files are commercially clean** (list above):
  11 need Piper 1.5+, 7 older ones also run on the archived binary. A medium
  voice is 63.2 to 63.5 MB.
- **Kokoro:** 28 English voices (20 US, 8 UK) in one model; the author's own
  grades (`VOICES.md`): 4 at B- or better (`af_heart` A, `af_bella` A-,
  `af_nicole` B-, `bf_emma` B-), 10 at C+ or better; the best male voices are
  C+.
- **OneCore on this desktop:** David, Mark, Zira (en-US).

At 63 MB a voice, Piper voices should be **downloaded on demand** when the user
picks one, not bundled: the installer stays as it is, the download is the
opt-in, and a missing or half-downloaded voice is just rung 2 of the ladder.
The same argument applies to the engine itself (10 to 20 MB native), and
downloading it rather than bundling it also keeps the GPL program a separate,
user-requested component (open question 1). Each voice must travel with its
`MODEL_CARD`; Piper's licensing page: *"Dropping it strips the only licensing
information that exists."*

## sherpa-onnx drops words, and says so only in a log

sherpa-onnx 2.x turns text into sounds by dictionary lookup alone. **Measured:
it skips any word not in the dictionary, and the audio is simply shorter.** On
the three test sentences plus a few app words, its log reported: `OOV word
skipped: 'payments'`, `'minutes'`, `'opens'`, `'GitHub'`, `'frontend'` (twice),
`'README'`. Plain plurals and verb forms are missing, not only names. Its
40-word audio was 11.5 s against 14.4 s from kokoro-js (a different voice and
front end, so only indicative), and the latency rows above are for that
shortened audio. Announcements are made of session names, which are exactly
the words a dictionary lacks. The Piper and Kitten models from its model
release do not run at all on 2.x (*"no lexicon, and no frontend available"*).
Usable only with a G2P of our own in front of it, which is the espeak-ng
question again.

## Windows voices, and what Electron can see

`windows-voices.ps1` on this desktop:

- SAPI 5 desktop voices (what `System.Speech` lists): Microsoft David Desktop,
  Microsoft Zira Desktop.
- OneCore voices (`HKLM\SOFTWARE\Microsoft\Speech_OneCore\Voices`, what
  `Windows.Media.SpeechSynthesis` lists): Microsoft David, **Mark**, Zira.
- Natural (Narrator) voice packages: **none installed.**

`electron-voices/main.cjs` (a hidden window in a throwaway Electron 43.1.1
process, not the app) got **three voices: "Microsoft David - English (United
States)", "Microsoft Mark - English (United States)", "Microsoft Zira -
English (United States)"**, all `localService: true`, David default. Mark
exists only in the OneCore list, so Chromium reads the OneCore voices. That
matches Chromium's source: `content/browser/speech/tts_win.cc`
`GetVoiceTokens()` calls `SpEnumTokens` on
`HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices` first and falls
back to `SPCAT_VOICES` (SAPI 5) only if that fails.

Also seen: the **first `voiceschanged` event fired with an empty list** and
the voices arrived on a second one. `announcer.ts` already treats an empty list
as "speak in the default voice", which is the right reading.

**Natural voices: not measured.** None is installed here, and installing one
(Settings ▸ Accessibility ▸ Narrator ▸ Add natural voices, a Store download)
changes the owner's machine, so it was not done. From documentation only: the
third-party NaturalVoiceSAPIAdapter project exists precisely because the
Narrator natural voices are not exposed as SAPI voices, which suggests
Chromium's lookup above will not find them. Treat as unconfirmed.

## Driving it from Electron, and the existing seam

`AnnouncerDeps.speak` is `(text: string) => boolean`: synchronous, `false` =
nothing could speak, which is what sends main its beep. The renderer is
sandboxed and cannot start processes, and Electron's main process has no audio
output of its own. Three shapes:

| Shape | Native module? | Measured fit | Fail-open |
|---|---|---|---|
| **Child process owned by main, line protocol** (JSON text in, PCM out; what `piper18-worker.py` and `kokoro-worker.mjs` do) | no | Piper: ~110 ms warm, 0 idle CPU | process dies → main marks the engine down, the renderer falls back to `browserSpeech()`; restart with backoff |
| Node native addon in main (`onnxruntime-node`, `sherpa-onnx-node`) | **yes**, per-platform builds, the thing the app dropped with node-pty | Kokoro native numbers above | an addon crash takes main down with it; the opposite of fail-open |
| WASM in the renderer or a worker (`onnxruntime-web`) | no | Kokoro: 2 s warm, 4.3 s cold, 1.2 GB | contained, but too slow, and puts espeak-ng (via phonemizer.js) in the app's own bundle |

The child process is the only shape that is fast, native-module-free and
contained. Fitting it to the seam without changing the seam's contract:

- main owns the engine (spawn on first use, health known in advance), and
  tells the renderer whether the AI voice is **ready**;
- the renderer's `speak` stays synchronous: when the AI voice is selected and
  ready it asks main for audio and returns `true`; when it is not, it is
  today's `browserSpeech()`;
- PCM comes back over IPC and plays through the AudioContext the announcer
  already owns for its cues;
- an engine failure *after* `speak` returned `true` falls back to
  `browserSpeech()` for that same text, logged once (the `reportFailure`
  pattern);
- the backlog rule in `browserSpeech()` (one in flight, one waiting, the rest
  refused) applies to the AI path too.

## Quality

**An impression, not a measurement, and not from listening:** no sample was
played on this machine. The WAVs are in `C:\tmp\tts-spike\out\<engine>\`.
What was checked numerically: every engine produced audio of plausible length
and level (40-word sentence: Piper 12.8 to 13.0 s, Kokoro 14.4 s, OneCore
15.0 s, all non-silent), and Kokoro's WASM output matches its native output
(same length, 14.40 s, and the same RMS level). From published material only:
Kokoro's author grades 4 English voices B- or better; Piper's samples page
(rhasspy.github.io/piper-samples) is the reference for its voices; the
OneCore David/Mark/Zira voices are the "robotic" baseline the issue was filed
about.

## Cloud, as an optional bring-your-own-key path (documentation only, NOT measured)

Nothing was sent to any service. From the vendors' own pages:

- **ElevenLabs** (elevenlabs.io/docs/models): Eleven Flash v2.5 and v4 Turbo
  quote *"~100ms"* median latency, *"excluding application and network
  latency"*.
- **OpenAI** (developers.openai.com/api/docs/guides/text-to-speech):
  `gpt-4o-mini-tts`, `tts-1`, `tts-1-hd`, streamed audio; the page says all
  three are *"scheduled to shut down on January 6, 2027"*, and that usage
  policies *"require you to provide a clear disclosure to end users that the
  TTS voice they are hearing is AI-generated"*.
- **Azure AI Speech**: subscription key, per-character billing (not read in
  detail).
- `edge-tts`-style free endpoints are still cloud calls.

All of them send the announcement text, which contains session and project
names, to a third party. As the issue says: an opt-in extra at most.

## What was NOT proven

- **The laptop.** No numbers. Most likely to differ: cold start and anything
  core-bound.
- **macOS and Linux.** Nothing was run there; sizes are from release pages.
- **A native Piper 1.x build.** Piper 1.8 was measured through its Python CLI
  and a Python worker. The archived native binary suggests cold start would
  drop to about 360 to 470 ms; that is an inference, not a measurement.
- **Audio-device start-up** after the first audio is available: not measured
  for any engine (Chromium's `speechSynthesis` included).
- **Natural voices** in Chromium: none installed.
- **Quality**, beyond the above.
- **The licence reading.** The FSF FAQ is quoted, not applied by a lawyer.

## Recommendation

**Engine:** Piper, the piper1-gpl line (1.5 or later), because it is the only
engine that can run the commercially clean voices and the only local one with
real latency headroom: about 110 ms warm and well under 1 s cold for the
everyday sentence, 0 idle CPU, and about 250 ms of CPU per announcement once
its threads are capped.

**Driven how:** a separate, long-lived child process owned by main, speaking a
line protocol (JSON text in, PCM out), started on the first announcement after
the user picks an AI voice, with onnxruntime capped at 2 to 4 threads and
spinning off. The renderer keeps `speak(text): boolean` and plays the PCM
through its existing AudioContext.

**Shipped how:** not in the installer. The engine (a native CLI built from
libpiper in our CI, per platform) and each voice (63 MB, with its MODEL_CARD,
checked against a pinned SHA-256) are downloaded when the user first chooses
an AI voice. CC BY voices show their attribution in the picker.

**Stopgap, if the seam is built before the CI build exists:** the archived
2023 binary with one of the 7 older clean voices (`en_US-ljspeech-medium`,
public domain, measured to load) is a drop-in for the same line-protocol
shape. Same GPL question, prebuilt for all three systems, but about 3 s of CPU
per everyday announcement with no way to cap it; not something to ship to
users as-is.

**Fallback ladder:** chosen AI voice → OS `speechSynthesis` with the voice
chosen in the issue 1390 picker (David/Mark/Zira here, about 10 ms) → the cue
beep. Each step down is logged once.

**Not now: Kokoro.** It misses both bars on the fastest machine it will ever
run on, costs 2 to 11 s of CPU per everyday announcement, and needs 700 MB to
1 GB resident. Revisit only as an opt-in "slower, nicer" voice if the laptop
numbers and the owner's ears say so. **Not at all: sherpa-onnx** without a
G2P of our own; **WASM in the renderer** for any of them.

## Open questions (owner)

1. **GPL-3.0.** Is shipping Piper (GPL-3.0, embedding espeak-ng) as a
   separate, downloaded program spoken to over a pipe acceptable for a
   publicly distributed, UNLICENSED app? That is the aggregate shape in the
   FSF's FAQ, and it carries the usual duties (licence text, source offer for
   that component). If the answer is no, there is no local engine in this
   list that can say arbitrary words, and the next step is a permissive G2P
   (dictionary plus fallback), which is a project of its own.
2. **Is 100 to 200 ms later than today acceptable?** The OS voice answers in
   about 10 ms. Piper warm is about 110 ms at 4 threads, plus audio start-up
   (not measured).
3. **Bundle or download the engine?** This note recommends download; bundling
   is 10 to 20 MB per platform and makes the GPL component part of every
   install.
4. **Which voices to offer first.** Suggested: `en_US-joe` / `en_US-kathleen`
   (CC0, no attribution), `en_GB-cori` (CC BY).

## Suggested follow-up work items (not filed)

1. **Laptop run of this probe.** Done when: `run-all.sh` and the two
   `kokoro-wasm-electron` lines have run on the laptop and their results are
   added to this note next to the desktop's.
2. **Licence decision (owner).** Done when: DESIGN.md records whether a GPL
   engine may ship as a separate downloaded program, with the duties it
   brings.
3. **Native Piper CLI built in CI** (libpiper; win-x64, macOS arm64 and x64,
   Linux x64), with thread-count and no-spin options and the JSON-in/PCM-out
   line protocol. Done when: the artifacts are published with SHA-256, and
   this probe (pointed at the build) shows warm 6-word first audio under
   250 ms and cold under 1 s on the desktop, CPU per short request under
   500 ms, idle CPU 0.
4. **Engine seam in main.** A TTS engine interface, a supervisor (lazy spawn,
   crash → down + backoff, optional idle shutdown), IPC to the renderer, PCM
   playback through the announcer's AudioContext, the backlog rule, and the
   ladder. Done when: unit tests with a fake engine cover ready, absent,
   crashing and slow engines; an absent or broken engine always ends in the
   OS voice or the beep; nothing blocks.
5. **Voice catalogue and on-demand download.** The clean English voices at a
   pinned commit, with SHA-256, MODEL_CARD and attribution text; download with
   progress into userData; integrity check; delete. Done when: picking a voice
   downloads, verifies and previews it; a corrupt or partial file is refused
   and the ladder takes over.
6. **Picker integration.** Engine + voice in the issue 1390 picker (Settings ▸
   Notifications), Preview, attribution line for CC BY voices; manual page
   `09-notifications.md`. Done when: the manual page and a dogfood row exist
   and the e2e for the picker covers "AI voice selected but engine absent".
7. **(Later, optional) Kokoro as an opt-in voice**, only if item 1's numbers
   and a listening test justify it.

## Method notes

- **The first CPU numbers for Piper 1.8 were wrong, and looked fine.** Started
  through the venv's `python.exe`, it read 31 ms CPU and 11 MB for a run that
  produced 13 s of audio: the venv launcher started the real interpreter
  outside the job object. The fix (`piper18-cli.py`: same module, base
  interpreter) brought it to 10,906 ms. A tool that measures processes has to
  be checked against a known load, and against its own implausible output.
- **kokoro-js 1.2.1's `stream(text)` never ends**: it does not close its own
  sentence splitter, so the loop waits for more text after the last sentence.
  The workers pass an already-closed `TextSplitterStream`. Anyone integrating
  kokoro-js would hit this.
- **Electron's main process on Windows did not receive piped stdin** (requests
  written to it never arrived); the WASM probe talks over Node's IPC channel
  through `relay.mjs` instead.
- The WASM probe answers every network request from local files or refuses it;
  in the runs where its stderr was visible, nothing was refused.

## Downloads (scratch folder `C:\tmp\tts-spike`, nothing committed)

| File | Source | Bytes | SHA-256 |
|---|---|---|---|
| `piper_windows_amd64.zip` | github.com/rhasspy/piper/releases/download/2023.11.14-2/ | 22,477,236 | `f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea` |
| `piper_tts-1.8.0-cp39-abi3-win_amd64.whl` | github.com/OHF-Voice/piper1-gpl/releases/download/v1.8.0/ | 34,119,688 | `5da9bfdb05dfe15da3536859d422e605483ffa6d2b3ec2c5b9593bae6b5aa6a4` |
| `en_US-lessac-medium.onnx` | huggingface.co/rhasspy/piper-voices/resolve/7d1912925c997866f80a3948d2122926c87a6058/en/en_US/lessac/medium/ | 63,201,294 | `5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f` |
| `en_US-joe-medium.onnx` | same commit, `en/en_US/joe/medium/` | 63,221,984 | `abf4b998e34045cbd00eaf050de2de620f81ded6eb8b85a24b022a1c2b3f08d2` |
| `en_US-amy-medium.onnx` | same commit, `en/en_US/amy/medium/` (downloaded, not benchmarked) | 63,221,984 | `cf9ccdec59f05adee47173f6fb4d89e8b0c5f30c178748d2572fe4efd1d2724c` |
| `en_US-ljspeech-medium.onnx` | same commit, `en/en_US/ljspeech/medium/` (load test on the archived binary only) | 63,531,379 | `6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22` |
| `onnx/model.onnx` (Kokoro fp32) | huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/ | 325,532,232 | `8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb` |
| `onnx/model_quantized.onnx` (Kokoro q8) | same commit | 92,361,116 | `fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478` |
| `voices/af_heart.bin` | same commit (plus af_bella, am_michael, bf_emma, 522,240 bytes each) | 522,240 | `d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b` |
| `sherpa-onnx-v2.0.3-win-x64-shared-MD-Release.tar.bz2` | github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/ | 27,162,680 | `dd1eea0b1f88733aefebd8397412b7f17d00fa1d44140f4c69d11f060c0156d5` |
| `kokoro-int8-multi-lang-v1_0.tar.bz2` | github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/ | 132,353,410 | `72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653` |
| `vits-piper-en_US-lessac-medium.tar.bz2` | same release (does not run on 2.x) | 67,230,653 | `9e3febfacf0abf4270172d2958bcec246032b7e88efc2720840cc80c93de334e` |
| `kitten-nano-en-v0_8-int8.tar.bz2` | same release (does not run on 2.x) | 31,220,690 | `6fa5be852612ce761094ba74ee6123b4fc4acfefa79bf64dc63acae4a83af2fd` |

Plus, installed from the registries into scratch projects (never into this
repo): `kokoro-js@1.2.1` via npm (424.7 MB of `node_modules` on disk; pulls
`@huggingface/transformers` 3.8.1, `onnxruntime-node` 1.21.0, `onnxruntime-web`
1.22.0-dev, `phonemizer` 1.2.1) and the Piper wheel's dependencies via pip
(venv 171.3 MB on disk: onnxruntime 1.32.0, numpy 2.5.5). The three download
folders held 924.5 MB when measured, before the ljspeech voice (63.5 MB) was
added: 988.0 MB of downloads in all. With the two installed trees the scratch
folder is about 1.58 GB on disk (download sizes of the npm and pip packages,
compressed, were not recorded). Small files not listed: each voice's
`.onnx.json` and `MODEL_CARD`, Piper's `voices.json`, and Kokoro's config and
tokenizer files.
