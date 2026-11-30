# Probe 1218: local text-to-speech engines

Findings: `spike/findings/1218-local-tts-engines.md`.

Measures time to first audio, total synthesis time, real-time factor, CPU time
and peak memory for local text-to-speech engines, cold (new process) and warm
(model loaded), plus the idle cost of keeping a model loaded. Nothing here is
product code, nothing is installed into this repo, and nothing is sent over the
network: every engine runs from a scratch folder outside the repo.

## Files

| File | What it does |
|---|---|
| `sentences.json` | The three announcement sentences: 6, 15 and 40 words. |
| `bench.py` | The harness. Standard library only. Spawns the engine, times it, and charges it every process it starts (Windows job object). |
| `kokoro-worker.mjs` | Kokoro 82M via `kokoro-js` + `onnxruntime-node` as a long-lived worker (line protocol on stdin/stdout). |
| `electron-kokoro-wasm/main.cjs` | Kokoro via the `kokoro-js` web bundle on `onnxruntime-web` (WASM) in a hidden Electron renderer: the no-native-module path. Offline by construction (every request is served from local files or refused). |
| `electron-kokoro-wasm/relay.mjs` | Bridges the line protocol to `main.cjs` over Node IPC: Electron's main process on Windows does not receive piped stdin. |
| `piper18-cli.py` | Runs piper1-gpl's own `python -m piper` from a venv's site-packages under the base interpreter (why: see the file). |
| `piper18-worker.py` | piper1-gpl as a line-protocol worker with onnxruntime threads and spinning under control (`--threads N --no-spin`). |
| `summarise.py` | Prints every results file as the Markdown tables used in the findings note. |
| `windows-onecore-worker.ps1` | A Windows OneCore voice via `Windows.Media.SpeechSynthesis`, same line protocol. |
| `windows-voices.ps1` | Lists the voices installed through each Windows API. Read-only. |
| `electron-voices/main.cjs` | What `speechSynthesis.getVoices()` returns inside Electron on this machine. Hidden window, never speaks. |
| `lib/wav.mjs` | WAV writing and duration helpers. |
| `run-all.sh` | The whole batch, one engine at a time. |

## Scratch folder layout

Download into `<root>` (the desktop run used `C:\tmp\tts-spike`). Exact URLs,
sizes and SHA-256 are in the findings note; check them after downloading.

```
<root>/
  piper/dl/        piper_windows_amd64.zip (rhasspy/piper 2023.11.14-2)
                   piper_tts-1.8.0-cp39-abi3-win_amd64.whl (OHF-Voice/piper1-gpl v1.8.0)
                   en_US-lessac-medium.onnx(.json), en_US-joe-medium.onnx(.json)  + MODEL_CARD each
                   (optional: en_US-ljspeech-medium, the old-format public-domain voice)
  piper/bin/piper/ the zip, extracted (piper.exe, espeak-ng-data, ...)
  piper/venv/      python -m venv piper/venv; piper/venv/Scripts/python -m pip install piper/dl/<wheel>
  kokoro/dl/Kokoro-82M-v1.0-ONNX/
                   config.json, tokenizer.json, tokenizer_config.json,
                   onnx/model.onnx (fp32), onnx/model_quantized.onnx (q8), voices/af_heart.bin
  kokoro/node/     npm init -y; npm install kokoro-js@1.2.1
  sherpa/bin/      sherpa-onnx-v2.0.3-win-x64-shared-MD-Release.tar.bz2, extracted
  sherpa/models/   kokoro-int8-multi-lang-v1_0.tar.bz2, extracted
```

Treat every download as untrusted: no installers are run, only the documented
CLI binaries and ONNX models through a runtime, never elevated.

## Commands

From this folder, in Git Bash. Python 3.10+ and Node 22 on PATH.

```bash
ROOT=C:/tmp/tts-spike

# everything (about 30 minutes on the dev desktop; one engine at a time).
# The Electron/WASM Kokoro rows need this repo's node_modules/electron.
bash run-all.sh $ROOT
# or the two halves the desktop ran: `main`, then `extra`
bash run-all.sh $ROOT main
bash run-all.sh $ROOT extra
# the tables
python -I summarise.py --root $ROOT

# one engine
python -I bench.py --root $ROOT --engine piper-legacy --mode cold --runs 5
python -I bench.py --root $ROOT --engine piper-legacy --mode warm --runs 5 --idle 60

# Windows voices
powershell -NoProfile -ExecutionPolicy Bypass -File windows-voices.ps1
../../../node_modules/electron/dist/electron.exe electron-voices/main.cjs --user-data-dir=$ROOT/electron-profile
```

Engines: `piper-legacy`, `piper-1.8`, `piper-1.8-tuned` (`--threads N`),
`kokoro-js-fp32`, `kokoro-js-fp32-tuned` (`--threads N`), `kokoro-js-q8`,
`kokoro-wasm-electron`, `sherpa-kokoro-int8` (`--threads N`), `windows-onecore`.

Results: `<root>/results/<engine>[-tag]-<mode>.json` (every run, plus median
and worst per sentence) and `<root>/results/run-all-<section>.log`. The WAV of the last
run per sentence is in `<root>/out/<engine>/`; listen to one if you want a
quality impression, but nothing here plays audio.

## Repeating on the laptop

The issue asks for laptop numbers too. The laptop runs VIPRE, which taxes
every process start and file read, so expect **cold** numbers (process start,
model file read) to move most, and warm numbers to move with the core count.

1. Copy the scratch folder as-is (or re-download; check the hashes).
2. Check out this branch, `npm ci` (for `node_modules/electron`).
3. `bash run-all.sh <root>`.
4. Send back `<root>/results/` (JSON + logs). Do not run anything else heavy
   at the same time: the CPU columns charge the engine for whatever competes
   with it.

## Caveats built into the harness

- **firstAudioMs** is the first chunk for engines that stream per sentence
  (Piper's raw stdout, Kokoro's sentence stream) and the whole synthesis for
  engines that only produce a file. Audio-device start-up is not included.
- **Raw-mode engines** (Piper's CLIs) have no end-of-utterance marker: a
  request ends after `--gap` seconds (1.5 s) with no new audio. `totalMs` is the
  time of the last byte, so the gap does not inflate it.
- **CPU per request includes a quiet window of `--gap` seconds** after the
  audio for every engine (raw mode waits for it anyway; worker mode sleeps it),
  so onnxruntime threads still spinning after the work are charged to the
  request that woke them, the same way everywhere.
- **Peak working set** is the largest single process; the idle working set is
  the sum over every live process in the engine's job.
- **CPU below about 16 ms is noise**: Windows accounts CPU time in timer ticks.
- The `sherpa-onnx` engine path is hard-wired to the win-x64 build folder name.
