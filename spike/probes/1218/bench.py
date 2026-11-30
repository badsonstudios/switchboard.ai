"""Issue 1218: latency, CPU and memory of local text-to-speech engines.

Standard library only. Run with the system Python 3.10+, isolated:

    python -I bench.py --root C:/tmp/tts-spike --engine piper-legacy --mode cold --runs 5
    python -I bench.py --root C:/tmp/tts-spike --engine piper-legacy --mode warm --runs 5 --idle 60

--root is the scratch folder laid out as the README describes (engines and
voices downloaded there, never into the repo). Results: a JSON file per run in
<root>/results/ and a summary printed to stdout.

What is measured, per request:
  firstAudioMs  time from handing over the text to the first audio being
                available. For engines that stream (raw PCM per sentence on
                stdout, or a worker that reports per-sentence chunks) this is the
                first chunk; for engines that only write a whole file it equals
                totalMs. Audio device start-up is NOT included.
  totalMs       time until the last audio for the request is available.
  audioSec      length of the audio produced.
  rtf           totalMs / 1000 / audioSec (below 1 = faster than real time).
  cpuMs         CPU time (user + kernel) charged to the engine's processes
                during the request plus a quiet window of --gap seconds after
                it (so threads still spinning after the work count, alike for
                every engine): every process the engine started, via a Windows
                job object.
Per process lifetime:
  peakWsMB      the highest peak working set of any process in the engine's
                job (exact: read from handles held open until the end).
Idle (warm mode with --idle N): CPU time and working set of the loaded,
unused engine over N seconds.

cold = a new process per request (process start + model load + synthesis).
warm = one process, model loaded, one discarded warm-up request, then the runs.

Windows is fully supported. On macOS/Linux the timings work and the CPU and
memory columns are read from getrusage for cold runs only (warm shows n/a).
"""

from __future__ import annotations

import argparse
import json
import os
import queue
import statistics
import subprocess
import sys
import threading
import time
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
SENTENCES: dict[str, str] = json.loads((HERE / "sentences.json").read_text(encoding="utf-8"))
IS_WIN = os.name == "nt"

# ── Windows process accounting (job object + retained handles) ──────────────
if IS_WIN:
    import ctypes
    from ctypes import wintypes

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    ntdll = ctypes.WinDLL("ntdll")

    class BASIC_ACCOUNTING(ctypes.Structure):
        _fields_ = [
            ("TotalUserTime", ctypes.c_int64),
            ("TotalKernelTime", ctypes.c_int64),
            ("ThisPeriodTotalUserTime", ctypes.c_int64),
            ("ThisPeriodTotalKernelTime", ctypes.c_int64),
            ("TotalPageFaultCount", wintypes.DWORD),
            ("TotalProcesses", wintypes.DWORD),
            ("ActiveProcesses", wintypes.DWORD),
            ("TotalTerminatedProcesses", wintypes.DWORD),
        ]

    class BASIC_LIMIT(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64),
            ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD),
            ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t),
            ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t),
            ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class IO_COUNTERS(ctypes.Structure):
        _fields_ = [(n, ctypes.c_uint64) for n in ("r", "w", "o", "rb", "wb", "ob")]

    class EXTENDED_LIMIT(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", BASIC_LIMIT),
            ("IoInfo", IO_COUNTERS),
            ("ProcessMemoryLimit", ctypes.c_size_t),
            ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t),
            ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    class PMC(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
        ]

    k32.CreateJobObjectW.restype = wintypes.HANDLE
    k32.OpenProcess.restype = wintypes.HANDLE
    k32.QueryInformationJobObject.argtypes = [
        wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p]
    k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    k32.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    ntdll.NtResumeProcess.argtypes = [wintypes.HANDLE]

    CREATE_SUSPENDED = 0x00000004
    CREATE_NO_WINDOW = 0x08000000
    KILL_ON_JOB_CLOSE = 0x00002000

    class Job:
        """Every process the engine starts lands in this job: CPU time is the
        job's total, peak working set the max over the processes seen."""

        def __init__(self) -> None:
            self.h = k32.CreateJobObjectW(None, None)
            lim = EXTENDED_LIMIT()
            lim.BasicLimitInformation.LimitFlags = KILL_ON_JOB_CLOSE
            k32.SetInformationJobObject(self.h, 9, ctypes.byref(lim), ctypes.sizeof(lim))
            self.handles: dict[int, int] = {}
            self._stop = threading.Event()
            self._t = threading.Thread(target=self._watch, daemon=True)

        def adopt(self, popen: subprocess.Popen) -> None:
            if not k32.AssignProcessToJobObject(self.h, int(popen._handle)):  # noqa: SLF001
                raise OSError(ctypes.get_last_error(), "AssignProcessToJobObject")
            ntdll.NtResumeProcess(int(popen._handle))  # noqa: SLF001
            self._t.start()

        def _pids(self) -> list[int]:
            buf = (ctypes.c_size_t * 258)()
            if not k32.QueryInformationJobObject(self.h, 3, buf, ctypes.sizeof(buf), None):
                return []
            n = ctypes.cast(buf, ctypes.POINTER(wintypes.DWORD))[1]
            return [int(buf[1 + i]) for i in range(n)]

        def _watch(self) -> None:
            while not self._stop.is_set():
                self.scan()
                time.sleep(0.02)

        def scan(self) -> None:
            for pid in self._pids():
                if pid not in self.handles:
                    h = k32.OpenProcess(0x1000 | 0x0010, False, pid)
                    if h:
                        self.handles[pid] = h

        def cpu_ms(self) -> float:
            a = BASIC_ACCOUNTING()
            k32.QueryInformationJobObject(self.h, 1, ctypes.byref(a), ctypes.sizeof(a), None)
            return (a.TotalUserTime + a.TotalKernelTime) / 10_000

        def mem(self) -> tuple[float, float]:
            """(peak working set MB of the single largest process,
            current working set MB summed over every live process seen)."""
            peak = cur = 0
            for h in self.handles.values():
                c = PMC()
                c.cb = ctypes.sizeof(c)
                if k32.K32GetProcessMemoryInfo(h, ctypes.byref(c), c.cb):
                    peak = max(peak, c.PeakWorkingSetSize)
                    cur += c.WorkingSetSize
            return peak / 2**20, cur / 2**20

        def processes(self) -> int:
            return len(self.handles)

        def close(self) -> None:
            self._stop.set()
            for h in self.handles.values():
                k32.CloseHandle(h)
            k32.CloseHandle(self.h)
else:
    import resource

    class Job:  # minimal POSIX stand-in
        def __init__(self) -> None:
            self.handles = {}

        def adopt(self, popen) -> None:
            pass

        def scan(self) -> None:
            pass

        def cpu_ms(self) -> float:
            r = resource.getrusage(resource.RUSAGE_CHILDREN)
            return (r.ru_utime + r.ru_stime) * 1000

        def mem(self) -> tuple[float, float]:
            r = resource.getrusage(resource.RUSAGE_CHILDREN)
            return (r.ru_maxrss / (2**20 if sys.platform == "darwin" else 2**10), float("nan"))

        def processes(self) -> int:
            return 1

        def close(self) -> None:
            pass


def spawn(cmd: list[str]) -> tuple[subprocess.Popen, Job, float]:
    job = Job()
    flags = (CREATE_SUSPENDED | CREATE_NO_WINDOW) if IS_WIN else 0
    t0 = time.perf_counter()
    p = subprocess.Popen(
        cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=flags
    )
    job.adopt(p)
    return p, job, t0


class Reader:
    """Timestamps every stdout chunk (raw mode) or line (worker mode)."""

    def __init__(self, stream, lines: bool) -> None:
        self.q: queue.Queue = queue.Queue()
        self.lines = lines
        self.stream = stream
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self) -> None:
        try:
            if self.lines:
                for line in iter(self.stream.readline, b""):
                    self.q.put((time.perf_counter(), line))
            else:
                while True:
                    b = self.stream.read1(65536) if hasattr(self.stream, "read1") else self.stream.read(4096)
                    if not b:
                        break
                    self.q.put((time.perf_counter(), b))
        finally:
            self.q.put((time.perf_counter(), None))


def save_pcm(path: Path, pcm: bytes, rate: int) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)


def wav_seconds(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / w.getframerate()


# ── engines ─────────────────────────────────────────────────────────────────
def site_packages(root: Path) -> Path:
    venv = root / "piper" / "venv"
    if IS_WIN:
        return venv / "Lib" / "site-packages"
    found = sorted((venv / "lib").glob("python3*/site-packages"))
    return found[0] if found else venv / "lib" / "site-packages"


def engines(root: Path, a: argparse.Namespace) -> dict[str, dict]:
    node = a.node or "node"
    exe = ".exe" if IS_WIN else ""
    sherpa = root / "sherpa" / "bin" / "sherpa-onnx-v2.0.3-win-x64-shared-MD-Release" / "bin"
    sk = root / "sherpa" / "models" / "kokoro-int8-multi-lang-v1_0"
    kokoro = [node, str(HERE / "kokoro-worker.mjs"), "--kokoro-node", str(root / "kokoro" / "node"),
              "--model-root", str(root / "kokoro" / "dl"), "--voice", a.kokoro_voice]
    return {
        # rhasspy/piper 2023.11.14-2 (MIT code, links GPL espeak-ng). Raw PCM per sentence on stdout.
        "piper-legacy": {
            "kind": "raw", "rate": 22050,
            "cmd": [str(root / "piper" / "bin" / "piper" / f"piper{exe}"), "-m",
                    str(root / "piper" / "dl" / f"{a.piper_voice}.onnx"), "--output_raw", "-q"],
        },
        # OHF-Voice/piper1-gpl 1.8.0 (GPL-3.0), official CLI, Python wheel in a venv.
        # (run under the base interpreter: see piper18-cli.py for why)
        "piper-1.8": {
            "kind": "raw", "rate": 22050,
            "cmd": [sys.executable, "-I", str(HERE / "piper18-cli.py"), str(site_packages(root)), "-m",
                    str(root / "piper" / "dl" / f"{a.piper18_voice}.onnx"), "--output-raw"],
        },
        # The same engine and voice, with onnxruntime told to use N threads and not to spin.
        "piper-1.8-tuned": {
            "kind": "worker",
            "cmd": [sys.executable, "-I", str(HERE / "piper18-worker.py"), "--site", str(site_packages(root)),
                    "--model", str(root / "piper" / "dl" / f"{a.piper18_voice}.onnx"),
                    "--threads", str(a.threads), "--no-spin"],
        },
        "kokoro-js-fp32": {"kind": "worker", "cmd": kokoro + ["--dtype", "fp32", "--device", "cpu"]},
        # The same, with onnxruntime told to use N threads and not to spin idle ones.
        "kokoro-js-fp32-tuned": {"kind": "worker",
                                 "cmd": kokoro + ["--dtype", "fp32", "--device", "cpu",
                                                  "--threads", str(a.threads), "--no-spin"]},
        "kokoro-js-q8": {"kind": "worker", "cmd": kokoro + ["--dtype", "q8", "--device", "cpu"]},
        "kokoro-js-wasm-fp32": {"kind": "worker", "cmd": kokoro + ["--dtype", "fp32", "--device", "wasm"]},
        # Kokoro on onnxruntime-web (WASM) in a hidden Electron renderer: no native module.
        # Every Electron process (browser, GPU, renderer, utility) is in the job.
        "kokoro-wasm-electron": {
            "kind": "worker",
            "cmd": [node, str(HERE / "electron-kokoro-wasm" / "relay.mjs"),
                    a.electron or str(HERE.parents[2] / "node_modules" / "electron" / "dist" /
                                      ("electron.exe" if IS_WIN else "electron")),
                    str(HERE / "electron-kokoro-wasm" / "main.cjs"), "--root", str(root),
                    "--dtype", "fp32", "--voice", a.kokoro_voice,
                    f"--user-data-dir={root / 'electron-profile'}"],
        },
        # k2-fsa/sherpa-onnx 2.0.3 CLI, Kokoro v1.0 int8; one process per request, file output only.
        "sherpa-kokoro-int8": {
            "kind": "oneshot",
            "cmd": [str(sherpa / f"sherpa-onnx-offline-tts{exe}"), f"--kokoro-model={sk / 'model.int8.onnx'}",
                    f"--kokoro-voices={sk / 'voices.bin'}", f"--kokoro-tokens={sk / 'tokens.txt'}",
                    f"--kokoro-lexicon={sk / 'lexicon-us-en.txt'}", f"--num-threads={a.threads}",
                    "--sid=0", "--output-filename={out}", "{text}"],
        },
        # Windows OneCore voice through WinRT, as a worker (the API Chromium's
        # speechSynthesis reaches on Windows; see the findings note).
        "windows-onecore": {
            "kind": "worker",
            "cmd": ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                    str(HERE / "windows-onecore-worker.ps1"), "-Voice", a.win_voice],
        },
    }


# ── one request, per engine kind ────────────────────────────────────────────
def raw_request(p, rd: Reader, text: str, t_send: float, gap: float, close_after: bool) -> dict:
    p.stdin.write((text + "\n").encode("utf-8"))
    p.stdin.flush()
    if close_after:
        p.stdin.close()
    t, chunk = rd.q.get(timeout=120)
    if chunk is None:
        raise RuntimeError("engine closed stdout before any audio")
    first, last, pcm = t, t, bytearray(chunk)
    while True:
        try:
            t, chunk = rd.q.get(timeout=gap)
        except queue.Empty:
            break
        if chunk is None:
            break
        last = t
        pcm += chunk
    return {"firstAudioMs": (first - t_send) * 1000, "totalMs": (last - t_send) * 1000, "pcm": bytes(pcm)}


def parse_line(line: bytes) -> dict:
    """A protocol line, or {} for anything else on stdout (Electron prints its
    own blank and log lines there)."""
    try:
        msg = json.loads(line)
    except ValueError:
        return {}
    return msg if isinstance(msg, dict) else {}


def worker_request(p, rd: Reader, text: str, out: Path, t_send: float, rid: int) -> dict:
    p.stdin.write((json.dumps({"id": rid, "text": text, "out": str(out)}) + "\n").encode("utf-8"))
    p.stdin.flush()
    while True:
        t, line = rd.q.get(timeout=300)
        if line is None:
            raise RuntimeError("worker exited")
        msg = parse_line(line)
        if msg.get("id") == rid:
            break
    if not msg.get("ok"):
        raise RuntimeError(msg.get("error"))
    round_trip = (t - t_send) * 1000
    # cold: the request waited in the pipe while the model loaded, so first audio
    # is the round trip minus the part of synthesis after the first chunk.
    first = round_trip - (msg["totalMs"] - msg["firstAudioMs"])
    extra = {k: v for k, v in msg.items() if k not in ("id", "ok", "firstAudioMs", "totalMs", "audioSec")}
    return {"firstAudioMs": first, "totalMs": round_trip, "audioSec": msg["audioSec"],
            "workerFirstAudioMs": msg["firstAudioMs"], "workerTotalMs": msg["totalMs"], "worker": extra}


def wait_ready(rd: Reader) -> dict:
    while True:
        _t, line = rd.q.get(timeout=300)
        if line is None:
            raise RuntimeError("worker exited before ready")
        msg = parse_line(line)
        if msg.get("ready"):
            return msg


# ── modes ───────────────────────────────────────────────────────────────────
def run_cold(eng: dict, a, outdir: Path) -> list[dict]:
    rows = []
    for r in range(a.runs):
        for key, text in SENTENCES.items():
            out = outdir / f"cold-{key}.wav"
            kind = eng["kind"]
            cmd = [c.replace("{out}", str(out)).replace("{text}", text) for c in eng["cmd"]]
            p, job, t0 = spawn(cmd)
            rd = Reader(p.stdout, lines=(kind == "worker"))
            if kind == "raw":
                res = raw_request(p, rd, text, t0, a.gap, close_after=True)
                save_pcm(out, res.pop("pcm"), eng["rate"])
                res["audioSec"] = wav_seconds(out)
            elif kind == "worker":
                res = worker_request(p, rd, text, out, t0, 1)
                p.stdin.close()
            else:  # oneshot: the file exists when the process exits
                p.stdin.close()
                p.wait(timeout=300)
                t = (time.perf_counter() - t0) * 1000
                res = {"firstAudioMs": t, "totalMs": t, "audioSec": wav_seconds(out)}
            p.wait(timeout=120)
            res["exitMs"] = (time.perf_counter() - t0) * 1000
            job.scan()
            res["cpuMs"] = job.cpu_ms()
            res["peakWsMB"] = job.mem()[0]
            res["processes"] = job.processes()
            job.close()
            res.update(sentence=key, run=r + 1, words=len(text.split()))
            res["rtf"] = res["totalMs"] / 1000 / res["audioSec"] if res["audioSec"] else None
            rows.append(res)
            print(f"  cold {key:8s} run {r + 1}: first {res['firstAudioMs']:7.0f} ms  total {res['totalMs']:7.0f} ms"
                  f"  audio {res['audioSec']:5.2f} s  cpu {res['cpuMs']:7.0f} ms  peakWS {res['peakWsMB']:6.0f} MB",
                  flush=True)
    return rows


def run_warm(eng: dict, a, outdir: Path) -> tuple[list[dict], dict]:
    if eng["kind"] == "oneshot":
        raise SystemExit("this engine is a one-shot CLI; there is no warm mode")
    p, job, t0 = spawn(eng["cmd"])
    rd = Reader(p.stdout, lines=(eng["kind"] == "worker"))
    info: dict = {}
    if eng["kind"] == "worker":
        info["ready"] = wait_ready(rd)
        info["readyMs"] = (time.perf_counter() - t0) * 1000
    rid = 0

    def one(text: str, out: Path) -> dict:
        nonlocal rid
        rid += 1
        c0 = job.cpu_ms()
        t_send = time.perf_counter()
        if eng["kind"] == "raw":
            res = raw_request(p, rd, text, t_send, a.gap, close_after=False)
            save_pcm(out, res.pop("pcm"), eng["rate"])
            res["audioSec"] = wav_seconds(out)
        else:
            res = worker_request(p, rd, text, out, t_send, rid)
            # settle as long as raw mode's gap, so onnxruntime threads that keep
            # spinning after the work is done are charged to this request in
            # every engine alike.
            time.sleep(a.gap)
        # raw mode waits `gap` seconds of silence to know the request is over;
        # the engine is idle then, so the CPU delta still belongs to this request.
        res["cpuMs"] = job.cpu_ms() - c0
        return res

    warm_up = one(SENTENCES["short"], outdir / "warmup.wav")
    info["warmupRequest"] = {k: v for k, v in warm_up.items() if k != "pcm"}
    info["wsAfterWarmupMB"] = job.mem()[1]
    rows = []
    for r in range(a.runs):
        for key, text in SENTENCES.items():
            res = one(text, outdir / f"warm-{key}.wav")
            res.update(sentence=key, run=r + 1, words=len(text.split()))
            res["rtf"] = res["totalMs"] / 1000 / res["audioSec"] if res["audioSec"] else None
            rows.append(res)
            print(f"  warm {key:8s} run {r + 1}: first {res['firstAudioMs']:7.0f} ms  total {res['totalMs']:7.0f} ms"
                  f"  audio {res['audioSec']:5.2f} s  rtf {res['rtf']:.3f}  cpu {res['cpuMs']:7.0f} ms", flush=True)
    job.scan()
    info["peakWsMB"], info["wsAfterRunsMB"] = job.mem()
    if a.idle:
        c0, w0 = job.cpu_ms(), time.perf_counter()
        time.sleep(a.idle)
        cpu = job.cpu_ms() - c0
        wall = (time.perf_counter() - w0) * 1000
        info["idle"] = {"seconds": a.idle, "cpuMs": cpu, "cpuPctOfOneCore": 100 * cpu / wall,
                        "wsMB": job.mem()[1]}
        print(f"  idle {a.idle}s: cpu {cpu:.0f} ms ({info['idle']['cpuPctOfOneCore']:.3f}% of one core),"
              f" working set {info['idle']['wsMB']:.0f} MB", flush=True)
    info["processes"] = job.processes()
    try:
        p.stdin.close()
        p.wait(timeout=30)
    except Exception:  # noqa: BLE001
        p.kill()
    job.close()
    return rows, info


def summarise(rows: list[dict]) -> dict:
    out = {}
    for key in SENTENCES:
        rs = [r for r in rows if r["sentence"] == key]
        if not rs:
            continue
        s = {"n": len(rs), "words": rs[0]["words"]}
        for f in ("firstAudioMs", "totalMs", "audioSec", "rtf", "cpuMs", "peakWsMB"):
            v = [r[f] for r in rs if r.get(f) is not None]
            if v:
                s[f] = {"median": statistics.median(v), "worst": max(v)}
        out[key] = s
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", required=True, type=Path, help="scratch folder with engines and voices")
    ap.add_argument("--engine", required=True)
    ap.add_argument("--mode", choices=["cold", "warm"], required=True)
    ap.add_argument("--runs", type=int, default=5)
    ap.add_argument("--idle", type=int, default=0, help="warm mode: seconds to sample idle cost after the runs")
    ap.add_argument("--gap", type=float, default=1.5, help="seconds of quiet after a request: ends a raw-mode request, and is the "
                         "settle window whose CPU is charged to the request in every mode")
    ap.add_argument("--threads", type=int, default=4,
                    help="sherpa-onnx --num-threads, and onnxruntime threads for kokoro-js-fp32-tuned")
    ap.add_argument("--node", help="node executable (default: node on PATH)")
    ap.add_argument("--electron", help="electron executable (default: this repo's node_modules)")
    ap.add_argument("--piper-voice", default="en_US-lessac-medium")
    ap.add_argument("--piper18-voice", default="en_US-joe-medium")
    ap.add_argument("--kokoro-voice", default="af_heart")
    ap.add_argument("--win-voice", default="Microsoft David")
    ap.add_argument("--tag", default="", help="suffix for the results file name")
    a = ap.parse_args()

    table = engines(a.root, a)
    if a.engine not in table:
        raise SystemExit(f"unknown engine {a.engine}; one of: {', '.join(table)}")
    eng = table[a.engine]
    name = f"{a.engine}{('-' + a.tag) if a.tag else ''}"
    outdir = a.root / "out" / name
    outdir.mkdir(parents=True, exist_ok=True)
    (a.root / "results").mkdir(exist_ok=True)
    print(f"{name} {a.mode} x{a.runs}", flush=True)
    info: dict = {}
    if a.mode == "cold":
        rows = run_cold(eng, a, outdir)
    else:
        rows, info = run_warm(eng, a, outdir)
    result = {
        "engine": a.engine, "tag": a.tag, "mode": a.mode, "runs": a.runs, "cmd": eng["cmd"],
        "when": time.strftime("%Y-%m-%dT%H:%M:%S"), "host": os.environ.get("COMPUTERNAME", ""),
        "python": sys.version.split()[0], "info": info, "summary": summarise(rows), "rows": rows,
    }
    path = a.root / "results" / f"{name}-{a.mode}.json"
    path.write_text(json.dumps(result, indent=1), encoding="utf-8")
    print("summary (median / worst):")
    for key, s in result["summary"].items():
        f = s["firstAudioMs"]
        t = s["totalMs"]
        print(f"  {key:8s} {s['words']:2d} words  first {f['median']:7.0f} / {f['worst']:7.0f} ms"
              f"  total {t['median']:7.0f} / {t['worst']:7.0f} ms  rtf {s['rtf']['median']:.3f}"
              f"  cpu {s['cpuMs']['median']:7.0f} ms")
    print(f"results: {path}")


if __name__ == "__main__":
    main()
