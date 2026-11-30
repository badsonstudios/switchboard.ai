"""Run piper1-gpl's own CLI (`python -m piper`) from a venv's site-packages,
under the base interpreter.

    python -I piper18-cli.py <venv>/Lib/site-packages -m voice.onnx --output-raw

Why not just `<venv>/Scripts/python.exe -m piper`: on Windows that is a
launcher that starts the real interpreter as a separate process, and with the
Microsoft Store Python that second process escaped bench.py's job object, so
its CPU time and memory were not counted (measured: 31 ms CPU and 11 MB for a
run that synthesised 13 s of audio). Running the same module under the base
interpreter keeps it a single, measurable process. The code that runs is the
same `piper.__main__`.
"""

import runpy
import sys

site = sys.argv.pop(1)
sys.path.insert(0, site)
runpy.run_module("piper", run_name="__main__", alter_sys=True)
