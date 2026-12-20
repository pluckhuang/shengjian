import base64
import io
import json
import os
from pathlib import Path
import re
import subprocess
import wave
from tempfile import TemporaryFile

import numpy as np

from scene import Actor, validate_style
import voice_library

ROOT = Path(__file__).resolve().parent
RATE = 24000
FFMPEG = "/opt/homebrew/bin/ffmpeg"
WHISPER_PY = Path.home() / ".pyenv/versions/3.12.12/bin/python3"
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"


def decode(data, rate=RATE):
    try:
        args = [FFMPEG, "-v", "error", "-nostdin", "-protocol_whitelist"]
        output = ["-map", "0:a:0", "-ac", "1", "-ar", str(rate),
                  "-t", "13", "-f", "f32le", "pipe:1"]
        if data[4:8] == b"ftyp":
            # An M4A index may follow the audio. Give ffmpeg a seekable, unlinked file.
            with TemporaryFile() as source:
                source.write(data)
                source.seek(0)
                result = subprocess.run(
                    args + ["fd", "-i", "fd:"] + output, stdin=source,
                    capture_output=True, timeout=15, check=True,
                )
        else:
            result = subprocess.run(
                args + ["pipe", "-i", "pipe:0"] + output, input=data,
                capture_output=True, timeout=15, check=True,
            )
    except (subprocess.SubprocessError, OSError) as exc:
        raise ValueError("读不到这段录音，请换成 WAV、MP3 或 M4A 文件。") from exc
    audio = np.frombuffer(result.stdout, dtype="<f4")
    if len(audio) > 12.3 * rate:
        raise ValueError("录音超过了 12 秒，请截取一句完整的话。")
    if len(audio) < 1.5 * rate or not np.isfinite(audio).all():
        raise ValueError("请录一段至少 2 秒的清晰人声。")
    peaks = np.abs(audio)
    peak = peaks.max()
    active = np.flatnonzero(peaks > max(0.006, peak * .035))
    if not len(active) or active[-1] - active[0] < rate or len(active) < rate * .09:
        raise ValueError("这段录音声音太小或停顿太长。请靠近麦克风再试。")
    pad = int(rate * .09)
    audio = audio[max(0, active[0] - pad):active[-1] + pad]
    return audio * (.85 / peak)


def transcribe(raw):
    speech = decode(raw, 16000)
    try:
        result = subprocess.run(
            [str(WHISPER_PY), str(ROOT / "transcribe.py")], input=speech.tobytes(),
            capture_output=True, check=True, timeout=45,
        )
        return result.stdout.decode().strip()
    except (subprocess.SubprocessError, OSError):
        return ""


def wav_bytes(audio):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes((audio.clip(-1, 1) * 32767).astype("<i2").tobytes())
    return buffer.getvalue()


def prepare(data):
    if data.get("consent") is not True:
        raise ValueError("请确认录音是你本人的，或已获得说话人授权。")
    text = data.get("text", "").strip()
    if not re.search(r"[\w]", text) or len(text) > 120:
        raise ValueError("请输入 1 到 120 字的配音台词。")
    if "voiceId" in data:
        if "clips" in data:
            raise ValueError("请选择声音库或参考录音中的一种。")
        ref, transcript = voice_library.load(data["voiceId"])
    else:
        ref, transcript = prepare_reference(data)
    return ref, transcript, " ".join(text.split())


def prepare_reference(data):
    if data.get("consent") is not True:
        raise ValueError("请确认你有权保存并使用这些录音。")
    clips = data.get("clips", [])
    if not 1 <= len(clips) <= 3:
        raise ValueError("请先准备 1 到 3 段同一个人的录音。")
    mode = data.get("referenceMode", "audio" if all("text" not in c for c in clips) else "transcript")
    if mode not in ("audio", "transcript"):
        raise ValueError("参考录音模式无效。")
    audio, words = [], []
    for clip in clips:
        if mode == "transcript":
            transcript = clip["text"].strip()
            if not re.search(r"[\w]", transcript) or len(transcript) > 160:
                raise ValueError("请核对每段录音对应的原文。")
            words.append(transcript if transcript[-1] in "。！？.!?" else transcript + "。")
        samples = decode(base64.b64decode(clip["audio"], validate=True))
        audio.append(samples)
    ref = np.concatenate(audio)
    if len(ref) < RATE * 2.5:
        raise ValueError("有效人声不足 2.5 秒，请再加一段。")
    if len(ref) > RATE * 26:
        raise ValueError("有效人声合计超过 26 秒，请选短一些的片段。")
    return ref, "".join(words)


class Synthesizer:
    def __init__(self):
        self.model = None
        self.actor = Actor()

    def generate(self, ref, transcript, text, emotion=None, attempt=1, plan=None):
        plan = plan or {}
        import mlx.core as mx
        from mlx_audio.tts.utils import load_model
        if emotion:
            try:
                audio = self.actor.perform(ref, text, emotion, attempt, plan.get("instruction"))
                return output_wav(audio)
            finally:
                mx.clear_cache()
        if self.model is None:
            self.model = load_model(str(ROOT / "model"))
        model = self.model
        try:
            results = model.generate(
                text=text, lang_code="chinese", ref_audio=mx.array(ref),
                ref_text=transcript or None, top_k=40,
                **{"temperature": .7, **plan.get("options", {})},
                max_tokens=min(900, max(100, len(text) * 7 + 50)),
            )
            audio = np.concatenate([np.array(r.audio, dtype=np.float32).reshape(-1) for r in results])
            return output_wav(audio)
        finally:
            getattr(model, "_icl_cache", {}).clear()
            mx.clear_cache()


def output_wav(audio):
    if len(audio) < RATE * .2 or not np.isfinite(audio).all() or np.max(np.abs(audio)) < .001:
        raise RuntimeError("Empty output")
    return wav_bytes(audio * (.94 / np.abs(audio).max()))


def read_take(encoded):
    raw = base64.b64decode(encoded, validate=True)
    try:
        with wave.open(io.BytesIO(raw)) as source:
            if (source.getnchannels() != 1 or source.getsampwidth() != 2
                    or source.getframerate() != RATE or not 0 < source.getnframes() <= RATE * 90
                    or len(source.readframes(source.getnframes())) != 2 * source.getnframes()):
                raise ValueError("无法检查这段配音，请使用声间生成的音频。")
    except (wave.Error, EOFError) as exc:
        raise ValueError("无法读取配音文件。") from exc

    return raw


def refine_take(reference, data):
    from refine import refine

    raw = read_take(data["baseAudio"])
    with wave.open(io.BytesIO(raw)) as wav:
        samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(float) / 32768
    index = data.get("baseIndex", len(data["feedback"]) - 1)
    if type(index) is not int or not 0 <= index < len(data["feedback"]):
        raise ValueError("请指定用于微调的版本。")
    flags = data["feedback"][index]
    if not ("natural" in flags or "voice" in flags):
        raise ValueError("缺少微调目标。")
    strength = .45 if data.get("gentle") else .8
    variant = data.get("variant")
    if variant is not None and (type(variant) is not int or not 0 <= variant < 4):
        raise ValueError("微调方案无效。")
    edited, note = refine(reference, samples, flags, strength, variant)
    return output_wav(edited), note


def inspect_output(data):
    text = data["text"].strip()
    if not text or len(text) > 120:
        raise ValueError("请提供本次配音的台词。")
    raw = read_take(data["audio"])
    reference = b""
    original = ""
    if "clips" in data or "voiceId" in data:
        samples, original, _ = prepare(data)
        reference = wav_bytes(samples)
    header = {"script": text, "original": original, "reference_bytes": len(reference)}
    if data.get("emotion"):
        header["emotion"] = validate_style(data["emotion"])
    try:
        result = subprocess.run(
            [str(WHISPER_PY), str(ROOT / "inspector.py")],
            input=json.dumps(header).encode() + b"\n" + reference + raw,
            capture_output=True, check=True, timeout=90,
        )
        return json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError):
        return {"status": "incomplete", "transcript": "", "issues": []}
