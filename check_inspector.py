"""Run with .venv/bin/python. Use only generated demo speech for end-to-end checks."""
import base64
import subprocess
from unittest.mock import patch
import wave

import numpy as np
from demo_test import DEMO, LINES, SCRIPT
from engine import FFMPEG, decode, inspect_output, wav_bytes, RATE


def read(name):
    with wave.open(str(DEMO / name), "rb") as source:
        return np.frombuffer(source.readframes(source.getnframes()), "<i2").astype(np.float32) / 32768


def request(audio, script):
    return {"audio": base64.b64encode(wav_bytes(audio)).decode(), "text": script}


if __name__ == "__main__":
    a, b, c = [read(f"{i}.wav") for i in range(1, 4)]
    text = "".join(LINES)
    silence = np.zeros(2 * RATE, dtype=np.float32)
    prefix = a[:int(2.25 * RATE)]
    fast = decode(subprocess.check_output([
        FFMPEG, "-v", "error", "-i", str(DEMO/"1.wav"),
        "-filter:a", "atempo=2.0,atempo=1.2", "-f", "wav", "-",
    ]))
    cases = [
        ("连读三遍", np.r_[prefix,prefix,a], LINES[0], {"repeat"}),
        ("有意重复", np.r_[a,b,c,c], text + LINES[2], set()),
        ("语速过快", fast, LINES[0], {"fast"}),
        ("同音字", read("output.wav"), SCRIPT, set()),
        ("正常长句", np.r_[a,b,c], text, set()),
        ("末尾重复", np.r_[a,b,c,c], text, {"repeat"}),
        ("漏一句", np.r_[a,c], text, {"missing"}),
        ("多一句", np.r_[a,b,c], LINES[0]+LINES[2], {"extra"}),
        ("长停顿", np.r_[a,silence,b,c], text, {"pause"}),
        ("错词", a, LINES[0].replace("小鸟","小猫"), {"different"}),
        ("无声", silence, text, {"unclear"}),
    ]
    failures = []
    for name, audio, script, kinds in cases:
        report = inspect_output(request(audio,script))
        found = {issue["kind"] for issue in report["issues"]}
        print(name, report["status"], report["issues"], flush=True)
        if found != kinds or (not kinds and report["status"] != "clear"):
            failures.append(name)
        if name == "末尾重复" and not any(i["start"] > 13 for i in report["issues"]):
            failures.append("未定位到第 13 秒后的重复")
    with patch("engine.WHISPER_PY", "/unavailable/python"):
        assert inspect_output(request(a, text))["status"] == "incomplete"
    assert not failures, failures
