"""Use local system voices to check timbre, speed, pitch and missing evidence."""
from unittest.mock import patch
import subprocess

import numpy as np
from faster_whisper.audio import decode_audio
from demo_test import LINES, DEMO, SCRIPT
from voice_quality import assess, RATE, voice_profile
import parselmouth
from parselmouth.praat import call


def flatten(audio):
    sound = parselmouth.Sound(audio, sampling_frequency=RATE)
    manipulation = call(sound, "To Manipulation", .01, 68, 480)
    tier = call(manipulation, "Extract pitch tier")
    call(tier, "Remove points between", 0, sound.duration)
    for t in (.01, sound.duration - .01):
        call(tier, "Add point", t, 220)
    call([tier, manipulation], "Replace pitch tier")
    return call(manipulation, "Get resynthesis (overlap-add)").values[0].astype(np.float32)


if __name__ == "__main__":
    ref = decode_audio(str(DEMO / "source.wav"))
    a = decode_audio(str(DEMO / "1.wav"))
    # No overlap of reference and target for the same-voice comparison.
    ref_other = np.concatenate([decode_audio(str(DEMO / f"{n}.wav")) for n in (2,3)])
    ref_text = "".join(LINES[1:])
    def check(name, audio, text=LINES[0]):
        voice = assess(ref_other, audio, ref_text, text, [])
        print(name, voice, flush=True)
        return voice

    same = check("同音色不同内容", a)
    other = check("不同音色同内容", decode_audio(str(DEMO / "comparison.wav")))
    cloned = check("合成配音", decode_audio(str(DEMO / "output.wav")), SCRIPT)
    assert same["similarity"] > cloned["similarity"] > .60 > other["similarity"]
    flat = check("抹平语调", flatten(a))
    fast = np.frombuffer(subprocess.check_output([
        "/opt/homebrew/bin/ffmpeg","-v","error","-i",str(DEMO/"1.wav"),
        "-af","atempo=1.85","-ar","16000","-f","f32le","pipe:1"
    ]),dtype="<f4")
    quick = check("加速",fast)
    pause = check("长停顿",np.r_[a[:RATE],np.zeros(2*RATE),a[RATE:]])
    assert min(same["naturalness"],cloned["naturalness"]) >= 75
    assert max(flat["naturalness"],quick["naturalness"],pause["naturalness"]) < 75
    for audio in (a[:RATE],np.zeros(3*RATE)):
        result = check("证据不足",audio)
        assert result["similarity"] is None and result["naturalness"] is None
    with patch("voice_quality.speaker_session",side_effect=OSError):
        partial = check("说话人模型不可用",a)
        assert partial["similarity"] is None and partial["naturalness"] == same["naturalness"]
