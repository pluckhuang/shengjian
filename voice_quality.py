"""Local timbre and delivery estimates for comparing takes of the same line."""
from pathlib import Path
import sys

import numpy as np

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / ".voice-libs"))
RATE = 16000


def speaker_session():
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    options.inter_op_num_threads = 1
    return ort.InferenceSession(str(ROOT / "review_model/cnceleb_resnet34.onnx"),
                                options, providers=["CPUExecutionProvider"])


def embedding(session, samples):
    import kaldi_native_fbank as kaldi

    options = kaldi.FbankOptions()
    options.frame_opts.dither = 0
    options.mel_opts.num_bins = 80
    bank = kaldi.OnlineFbank(options)
    bank.accept_waveform(RATE, (samples * 32768).tolist())
    bank.input_finished()
    features = np.stack([bank.get_frame(i) for i in range(bank.num_frames_ready)])
    features -= features.mean(axis=0)
    vector = session.run(None, {session.get_inputs()[0].name: features[None]})[0].ravel()
    norm = np.linalg.norm(vector)
    if not np.isfinite(norm) or norm < 1e-8:
        raise ValueError("No usable voice embedding")
    return vector / norm


def voice_profile(samples):
    """Estimate Mandarin phrasing using the middle 80% of voiced pitch and energy."""
    import parselmouth

    if len(samples) < 1.5 * RATE:
        return None
    pitch = parselmouth.Sound(samples, sampling_frequency=RATE).to_pitch(
        time_step=.01, pitch_floor=68, pitch_ceiling=480)
    hz = pitch.selected_array["frequency"]
    voiced = hz[hz > 0]
    if len(voiced) < 65:
        return None

    frame = RATE // 50
    blocks = samples[:len(samples) // frame * frame].reshape(-1, frame)
    level = np.sqrt(np.mean(blocks ** 2, axis=1))
    active = np.flatnonzero(level > max(.002, np.percentile(level, 95) * .05))
    if len(active) < 45:
        return None
    span = active[-1] + 1 - active[0]
    gaps = [(float(i + 1) / 50, float(j) / 50)
            for i, j in zip(active, active[1:]) if j - i >= 12]
    return {
        "pitch": float(np.ptp(np.percentile(12 * np.log2(voiced), [10, 90]))),
        "energy": float(np.ptp(np.percentile(20 * np.log10(level[active]), [10, 90]))),
        "duration": span / 50,
        "gaps": gaps,
    }


def delivery(reference, output, original, script, words):
    """Heuristic comparison, not a human opinion score or an emotion classifier."""
    import re

    notes = []
    pitch_ratio = output["pitch"] / max(3, reference["pitch"])
    pitch_loss = min(40, 20 * abs(np.log2(max(.1, pitch_ratio))))
    if output["pitch"] < 2 or pitch_ratio < .55:
        notes.append("音高起伏偏小")
        pitch_loss = max(30, pitch_loss)
    elif pitch_ratio > 1.8:
        notes.append("音高变化比原声明显")
        pitch_loss = max(25, pitch_loss)
    energy_ratio = output["energy"] / max(4, reference["energy"])
    energy_loss = min(12, 10 * abs(np.log2(max(.1, energy_ratio))))
    if energy_ratio < .55:
        notes.append("轻重变化偏少")

    def mandarin_rate(text, profile):
        count = len(re.findall(r"[一-鿿]", text))
        if count < 5 or count < .8 * sum(c.isalnum() for c in text):
            return None
        gaps = sum(end - start for start, end in profile["gaps"])
        return count / (profile["duration"] - gaps)

    tempo_loss = 0
    ref_rate = mandarin_rate(original, reference)
    out_rate = mandarin_rate(script, output)
    if ref_rate and out_rate:
        ratio = out_rate / ref_rate
        tempo_loss = min(40, 34 * abs(np.log2(ratio)))
        if ratio > 1.5 or out_rate > 8.5:
            notes.append("语速偏快")
            tempo_loss = max(27, tempo_loss)
        elif ratio < .66 or out_rate < 1.8:
            notes.append("语速偏慢")
            tempo_loss = max(27, tempo_loss)

    # Only map pause positions to the script when word lengths align.
    compact = re.sub(r"[^\w]", "", script)
    lengths = [sum(c.isalnum() for c in word.word) for word in words]
    boundaries = []
    if sum(lengths) == len(compact):
        marks = {len(re.sub(r"[^\w]", "", script[:m.start()]))
                 for m in re.finditer(r"[，。！？；：、…—,.!?;:]", script)}
        for i, count in enumerate(np.cumsum(lengths)[:-1]):
            if count in marks:
                boundaries.append((words[i].end + words[i+1].start) / 2)

    pauses = 0
    for start, end in output["gaps"]:
        if end - start >= 1.2:
            pauses += 28
        elif end - start >= .55 and boundaries:
            if not any(start - .22 <= mark <= end + .22 for mark in boundaries):
                pauses += 16
    if pauses:
        notes.append("有较长或不合句意的停顿")
    score = 100 - pitch_loss - energy_loss - tempo_loss - min(40, pauses)
    return int(np.clip(round(score), 0, 100)), notes


def assess(reference, output, original, script, words):
    result = {"similarity": None, "naturalness": None, "notes": []}
    if min(len(reference), len(output)) < 1.5 * RATE:
        result["reason"] = "配音过短，无法可靠比较"
        return result
    try:
        before = voice_profile(reference)
        after = voice_profile(output)
        if not before or not after:
            result["reason"] = "清晰人声不足，无法可靠比较"
            return result
        score, notes = delivery(before, after, original, script, words)
        result.update(naturalness=score, notes=notes)
    except Exception:
        result["reason"] = "语气分析不可用"
    try:
        session = speaker_session()
        ref = embedding(session, reference)
        take = embedding(session, output)
        result["similarity"] = round(float(np.clip(np.dot(ref, take), -1, 1)), 3)
    except Exception:
        result["reason"] = "音色比较不可用"
    return result
