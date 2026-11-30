"""Print the issue 1218 results as Markdown tables (the ones in the findings note).

    python -I summarise.py --root C:/tmp/tts-spike
"""

import argparse
import json
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument("--root", required=True, type=Path)
a = ap.parse_args()

results = []
for p in sorted((a.root / "results").glob("*.json")):
    d = json.loads(p.read_text(encoding="utf-8"))
    d["name"] = p.stem
    results.append(d)


def ms(x):
    return f"{x:,.0f}"


print("| run | sentence | first audio ms (median / worst) | total ms (median / worst) | RTF | CPU ms per request | peak WS MB |")
print("|---|---|---|---|---|---|---|")
for d in results:
    for key, s in d["summary"].items():
        f, t = s["firstAudioMs"], s["totalMs"]
        peak = s.get("peakWsMB", {}).get("worst")
        if peak is None:
            peak = d["info"].get("peakWsMB")
        print(f"| {d['name']} | {key} ({s['words']}w) | {ms(f['median'])} / {ms(f['worst'])} | "
              f"{ms(t['median'])} / {ms(t['worst'])} | {s['rtf']['median']:.3f} | {ms(s['cpuMs']['median'])} | "
              f"{ms(peak) if peak is not None else 'n/a'} |")

print()
print("| warm run | ready after ms | warm-up request ms | idle s | idle CPU ms | idle working set MB (all processes) |")
print("|---|---|---|---|---|---|")
for d in results:
    if d["mode"] != "warm":
        continue
    i = d["info"]
    idle = i.get("idle") or {}
    print(f"| {d['name']} | {ms(i['readyMs']) if 'readyMs' in i else 'n/a'} | "
          f"{ms(i['warmupRequest']['totalMs'])} | {idle.get('seconds', '-')} | "
          f"{ms(idle['cpuMs']) if idle else '-'} | {ms(idle['wsMB']) if idle else ms(i['wsAfterRunsMB'])} |")
