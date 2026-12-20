import base64
from pathlib import Path
import time

from engine import prepare, Synthesizer, wav_bytes

DEMO = Path(__file__).parent / "demo"
LINES = [
    "清晨的阳光照进房间，窗外的小鸟已经开始唱歌了。",
    "走过前面的石桥，沿着小路，就能看见那片竹林。",
    "你还记得吗？我们上次来这里，正好赶上下雪。",
]
SCRIPT = "昨晚的雨停了，山谷里升起了薄雾。我们出发吧！"


def payload():
    clips = []
    for n, line in enumerate(LINES, 1):
        raw = (DEMO / f"{n}.wav").read_bytes()
        clips.append({"text": line, "audio": base64.b64encode(raw).decode()})
    return {"clips": clips, "text": SCRIPT, "consent": True}


if __name__ == "__main__":
    start = time.monotonic()
    args = prepare(payload())
    (DEMO / "source.wav").write_bytes(wav_bytes(args[0]))
    print("三段有效时长", len(args[0])/24000, flush=True)
    result = Synthesizer().generate(*args)
    (DEMO / "output.wav").write_bytes(result)
    print("输出时长", (len(result)-44)/48000, "耗时", time.monotonic()-start)
