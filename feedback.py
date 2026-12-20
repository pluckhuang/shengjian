"""Translate compact inspector findings into bounded, non-spoken controls."""
from scene import STYLES, validate_style

# Deliberately keep even strong cues speakable, without asking for actual sobs.
STRONG = {
    "悲伤": "悲痛欲绝，含着眼泪，压低声音，尾音微颤，吐字清楚",
    "喜悦": "欣喜若狂，笑意明显，声音明亮，语调上扬",
    "愤怒": "怒不可遏，咬紧牙关，语气强烈，重音分明",
    "害怕": "惊恐万分，声音压低发颤，紧张地说",
    "惊讶": "极为震惊，难以置信，突然提高语调",
    "平静": "十分平静，语调平稳，轻声自然地说",
}
# A wrong expressive category calls for a change in delivery, not more intensity.
REDIRECT = {
    "害怕": "稳住气息，收住颤音",
    "愤怒": "放松喉咙，降低音量",
    "惊讶": "收住突然上扬的尾音",
    "喜悦": "收起笑意",
    "悲伤": "收住哭腔",
    "厌恶": "放松语气",
}
CONTENT = {"repeat", "extra", "missing", "different", "unclear"}
ALLOWED = CONTENT | {"fast", "slow", "pause", "flat", "excess", "voice", "natural",
                     "mismatch", "uncertain", "match"} | {"heard:" + label for label in (*REDIRECT, "平静")}


def retry_plan(emotion, history):
    if not isinstance(history, list) or len(history) > 2:
        raise ValueError("最多参考前两版的检查结果。")
    level = 0
    redirect = None
    for findings in history:
        if not isinstance(findings, list) or any(
                not isinstance(code, str) or code not in ALLOWED for code in findings):
            raise ValueError("检查意见无效。")
        flags = set(findings)
        if flags & CONTENT:
            level = 0
            redirect = None
        elif "mismatch" in flags:
            redirect = next((label for label in REDIRECT if "heard:" + label in flags), None)
            level = 0 if redirect else level + 1
        elif "uncertain" in flags:
            level = max(level, 1)
    if not history:
        return {}
    if not emotion:
        options = {}
        changes = []
        if "repeat" in flags:
            options["repetition_penalty"] = 1.65
            changes.append("提高重复惩罚，减少复读")
        if flags & CONTENT:
            options["temperature"] = .55
            changes.append("降低采样随机性，优先读准台词")
        elif "voice" in flags:
            options["temperature"] = .60
            changes.append("降低采样随机性，减少音色变化")
        else:
            options["temperature"] = .78
            changes.append("调整采样随机性，尝试不同的节奏和语调")
        return {"options": options, "note": "，".join(changes)}

    validate_style(emotion)
    if flags & CONTENT:
        cues = ["克制地表达" + emotion, "咬字清楚，完整读准每个字"]
        if flags & {"repeat", "extra"}:
            cues.append("每句话只说一遍")
    elif redirect:
        target = "悲伤，带着深切的失落轻声诉说，尾音低落" if emotion == "悲伤" else STYLES[emotion][0]
        cues = [target, REDIRECT[redirect]]
    elif level == 2:
        cues = [STRONG[emotion]]
    elif level == 1:
        cues = [STYLES[emotion][1]]
    else:
        cues = [STYLES[emotion][0]]
    if "voice" in flags:
        cues.append("保持原声的音色和音区")
    if "fast" in flags:
        cues.append("放慢语速")
    elif "slow" in flags:
        cues.append("稍加快语速")
    if "pause" in flags:
        cues.append("句间短暂停顿，连贯地说")
    if "excess" in flags:
        cues.append("减小音调跳动")
    elif "flat" in flags and redirect and emotion == "悲伤":
        cues.append("轻柔地强调关键词")
    elif "flat" in flags and emotion != "平静":
        cues.append("加强重音和语调起伏")
    elif "natural" in flags:
        cues.append("像日常对话一样自然")
    instruction = "，".join(cues)
    return {"instruction": instruction, "note": instruction}
