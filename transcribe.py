"""Local speech recognition used by recording import and the voice inspector."""
import os
from pathlib import Path
import sys

os.environ["HF_HUB_OFFLINE"] = "1"

import numpy as np
from faster_whisper import WhisperModel


def recognize(samples, *, timestamps=False):
    root = Path.home() / ".cache/huggingface/hub/models--Systran--faster-whisper-small/snapshots"
    model_path = next(path.parent for path in root.glob("*/model.bin") if path.exists())
    model = WhisperModel(str(model_path), device="cpu", compute_type="int8",
                         cpu_threads=4, local_files_only=True)
    # Keep the intended line out of the recognizer prompt so it can catch omissions.
    segments, _ = model.transcribe(
        samples, language="zh", beam_size=3, word_timestamps=timestamps,
        initial_prompt="以下是普通话简体中文的录音。", condition_on_previous_text=False,
    )
    return list(segments)


if __name__ == "__main__":
    samples = np.frombuffer(sys.stdin.buffer.read(), dtype="<f4")
    print("".join(segment.text for segment in recognize(samples)).strip())
