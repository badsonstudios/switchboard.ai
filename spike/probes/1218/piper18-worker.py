"""piper1-gpl 1.8 as a long-lived worker speaking the kokoro-worker.mjs line
protocol, with onnxruntime's threads under our control (issue 1218).

    python -I piper18-worker.py --site <venv>/Lib/site-packages --model voice.onnx [--threads N] [--no-spin]

Piper's own CLI (`piper18-cli.py`) builds its session with onnxruntime's
default options: a thread per core, idle threads spinning. This worker swaps in
tuned options before `PiperVoice.load` builds the session, which is what an
integration that owns the process would do. Everything else is Piper's own code.

stdin  : {"id":1,"text":"...","out":"C:/path/file.wav"}
stdout : {"ready":true,...} once, then {"id":1,"ok":true,"firstAudioMs":..,"totalMs":..,"audioSec":..}
"""

import argparse
import json
import sys
import time
import wave

t0 = time.perf_counter()
ap = argparse.ArgumentParser()
ap.add_argument("--site", required=True)
ap.add_argument("--model", required=True)
ap.add_argument("--threads", type=int, default=0)
ap.add_argument("--no-spin", action="store_true")
a = ap.parse_args()
sys.path.insert(0, a.site)

import onnxruntime  # noqa: E402

_Default = onnxruntime.SessionOptions


def tuned_options():
    o = _Default()
    if a.threads:
        o.intra_op_num_threads = a.threads
        o.inter_op_num_threads = 1
    if a.no_spin:
        o.add_session_config_entry("session.intra_op.allow_spinning", "0")
        o.add_session_config_entry("session.inter_op.allow_spinning", "0")
    return o


onnxruntime.SessionOptions = tuned_options
from piper import PiperVoice  # noqa: E402

t_import = time.perf_counter()
voice = PiperVoice.load(a.model)
t_load = time.perf_counter()
print(json.dumps({"ready": True, "importMs": (t_import - t0) * 1000, "loadMs": (t_load - t_import) * 1000,
                  "threads": a.threads or "default", "spinning": not a.no_spin}), flush=True)

for line in sys.stdin:
    if not line.strip():
        continue
    req = json.loads(line)
    try:
        start = time.perf_counter()
        first = None
        pcm = bytearray()
        rate = voice.config.sample_rate
        for chunk in voice.synthesize(req["text"]):
            if first is None:
                first = time.perf_counter()
            pcm += chunk.audio_int16_bytes
            rate = chunk.sample_rate
        total = time.perf_counter()
        if req.get("out"):
            with wave.open(req["out"], "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(rate)
                w.writeframes(bytes(pcm))
        print(json.dumps({"id": req["id"], "ok": True, "firstAudioMs": (first - start) * 1000,
                          "totalMs": (total - start) * 1000, "audioSec": len(pcm) / 2 / rate}), flush=True)
    except Exception as err:  # noqa: BLE001
        print(json.dumps({"id": req.get("id"), "ok": False, "error": str(err)}), flush=True)
