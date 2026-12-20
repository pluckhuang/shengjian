"""Make small edits to the existing performance, preserving timing and words."""
from pathlib import Path
import sys

import numpy as np
from scipy import signal
from scipy.ndimage import gaussian_filter1d

sys.path.insert(0, str(Path(__file__).parent / ".voice-libs"))
import parselmouth

RATE = 24000


def pitch_profile(sound):
    hz = sound.to_pitch(time_step=.01, pitch_floor=68, pitch_ceiling=480).selected_array["frequency"]
    voiced = hz[hz > 0]
    if len(voiced) < 50:
        raise ValueError("可分析的人声太短，无法微调。")
    low, middle, high = np.percentile(voiced, [10, 50, 90])
    return middle, np.log2(high / low)


def envelope(samples):
    _, power = signal.welch(samples, RATE, nperseg=1024)
    db = 10 * np.log10(np.maximum(power, 1e-12))
    smooth = gaussian_filter1d(db, 7)
    return smooth - smooth[8:160].mean()


def equalize(reference, samples, strength, limit=7):
    gain = np.clip(envelope(reference) - envelope(samples), -limit, limit) * strength
    kernel = signal.firwin2(257, np.linspace(0, 1, len(gain)), 10 ** (gain / 20))
    return signal.fftconvolve(samples, kernel, mode="same")


def refine(reference, samples, flags, strength, variant=None):
    source = parselmouth.Sound(samples, RATE)
    middle, span = pitch_profile(source)
    target, ideal_span = pitch_profile(parselmouth.Sound(reference, RATE))
    shift = spread = 1.
    changes = []
    formant = 1.
    voice_only = "voice" in flags and "natural" not in flags
    if variant is not None:
        if voice_only:
            # Vary resonance slightly in both directions. Never stretch timing.
            formant, strength = [(1.01, .4), (.99, .4), (1.015, .8), (1., .6)][variant]
        else:
            strength = [.8, .45, 1., .65][variant]
    if "voice" in flags:
        shift = np.clip((target / middle) ** strength, .8, 1.25)
        changes.append("向原声靠拢音区和频谱")
    if "natural" in flags:
        spread = np.clip((ideal_span / max(span, .1)) ** strength, .75, 1.65)
        changes.append("微调语调起伏")
    if shift != 1 or spread != 1 or formant != 1:
        # Praat randomizes unvoiced synthesis. Repeating a setting should reproduce the same edit.
        parselmouth.praat.run("random_initializeWithSeedUnsafelyButPredictably: 7")
        changed = parselmouth.praat.call(source, "Change gender", 68, 480, formant, middle * shift, spread, 1.)
        samples = changed.values[0]
    if "voice" in flags:
        if voice_only and variant is not None:
            samples = equalize(reference, samples, 1.)
            samples = equalize(reference, samples, .5, limit=5)
            changes.append("微调共鸣，保留语调起伏和节奏")
        else:
            samples = equalize(reference, samples, strength)
    return samples, "，".join(changes)
