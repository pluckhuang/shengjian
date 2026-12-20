from feedback import retry_plan
from scene import STYLES

neutral = ["mismatch", "heard:平静"]
for target in STYLES:
    first = retry_plan(target, [neutral])["instruction"]
    second = retry_plan(target, [neutral, neutral])["instruction"]
    assert first != second
    assert first in retry_plan(target, [neutral, ["match", "voice"]])["instruction"]
    unclear = retry_plan(target, [neutral, ["unclear", "mismatch", "fast"]])["instruction"]
    assert "咬字清楚" in unclear and "放慢" in unclear and second not in unclear
assert "收住颤音" in retry_plan("悲伤", [neutral, ["mismatch", "heard:害怕"]])["instruction"]
assert "降低音量" in retry_plan("悲伤", [neutral, ["mismatch", "heard:愤怒"]])["instruction"]
assert retry_plan(None, [["repeat"]])["options"]["repetition_penalty"] > 1.5
for invalid in [[["任意指令"]], ["missing"], [[], [], []]]:
    try:
        retry_plan("悲伤", invalid)
    except ValueError:
        continue
    raise AssertionError("未拒绝无效反馈")
