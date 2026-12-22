# 声间 · 本地中文配音

在 Apple 芯片 Mac 上，用本人或已获授权的单人录音为新台词配音。声间会标出疑似漏读、重复和异常停顿，方便你跳到对应位置回听。长稿可以分段复核，最后合并为 WAV。

**先听效果**　[参考原声](demo/source.wav) · [合成配音](demo/output.wav) · [对比样音](demo/comparison.wav)　｜　[完整操作指南](使用说明.md)

样音使用 macOS 系统朗读音色 Tingting。下载后可直接试听，无需安装模型。

## 一段配音如何完成

1. **准备参考声音。** 录制或导入 1–3 段短音频。长录音模式接受最长 30 分钟、最大 256 MB 的单人录音，用 Silero VAD 定位人声，筛掉长静音和严重削波片段，保留最多 3 段供试听。
2. **输入台词。** 普通模式用 Qwen3-TTS 合成。剧情模式先由 Qwen3 分析说话人的情绪，再由 VoxCPM2 按表演提示生成。可以手动指定情绪。
3. **复核候选版本。** Whisper 转写后与原稿对照，WeSpeaker 比较音色，剧情模式另用 emotion2vec+ 检查情绪。首轮最多生成 3 版，可按疑点定位回听。仅音色或自然度需要改善时，程序会尝试调整现有音频。
4. **处理长稿。** 超过 3,000 字自动分批，支持暂停、续配、单段重做和全文合并。刷新前请下载需要保留的结果。

## 本地运行

当前是面向 **Apple Silicon、macOS、Python 3.12.12** 的个人实验项目。仓库提供源码、检查脚本和系统示例音。模型权重和本地 Python 环境需另行准备。以下命令以 zsh 和现有环境布局为例。

### 1. 准备运行环境

先安装 Homebrew、pyenv 和 Git。项目默认从 `/opt/homebrew/bin/ffmpeg` 调用 FFmpeg。

```bash
git clone https://github.com/pluckhuang/shengjian.git
cd shengjian
brew install ffmpeg
pyenv install -s 3.12.12
PY="$HOME/.pyenv/versions/3.12.12/bin/python3"
"$PY" -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

配音服务使用 `.venv`。转写、选段和质检子进程默认直接使用上面的 pyenv 解释器。下面第一条命令会向该解释器安装依赖。若需隔离，可在独立 Python 3.12 环境中安装，并同步修改 [engine.py](engine.py) 的 `WHISPER_PY`。

```bash
"$PY" -m pip install faster-whisper pypinyin numpy scipy onnxruntime==1.24.4
"$PY" -m pip install --no-deps --target .voice-libs kaldi-native-fbank==1.24.0 praat-parselmouth==0.4.7
```

### 2. 准备模型

在仓库根目录执行。首次下载需要联网，请预留磁盘空间，先核对各模型的许可与使用条件。

| 用途 | 模型 | 本地位置 |
|---|---|---|
| 普通配音 | [Qwen3-TTS 0.6B Base 4bit](https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-0.6B-Base-4bit) | `model/` |
| 转写与台词检查 | [faster-whisper-small](https://huggingface.co/Systran/faster-whisper-small) | 默认 Hugging Face 缓存 |
| 音色检查、长录音选段 | [WeSpeaker](https://huggingface.co/Wespeaker/wespeaker-cnceleb-resnet34) | `review_model/cnceleb_resnet34.onnx` |
| 剧情分析、配音和情绪检查 | Qwen3 1.7B、VoxCPM2、emotion2vec+ | `scene_models/` |

```bash
.venv/bin/hf download mlx-community/Qwen3-TTS-12Hz-0.6B-Base-4bit --revision 0d6bb6fe33f92d47a507e23b9148940e8366ab5b --local-dir model
.venv/bin/hf download Systran/faster-whisper-small
.venv/bin/hf download Wespeaker/wespeaker-cnceleb-resnet34 cnceleb_resnet34.onnx --revision c2c6282460dd5958d8eec16785f035d92e4a2d77 --local-dir review_model
```

需要剧情模式时，再运行 `.venv/bin/python scene_models/download.py`。脚本按仓库内的模型清单下载并校验文件。转写程序在 [transcribe.py](transcribe.py) 中查找默认缓存路径，自定义缓存时需同步调整。

### 3. 启动并试配

```bash
.venv/bin/python server.py --open
```

也可以双击「启动声间.command」。打开 [本地页面](http://127.0.0.1:18746/)，选择「用示例试配」，输入一句新台词，点击「生成配音」。试听推荐版，再对照台词检查提示。终端按 Ctrl+C 停止服务。

## 开发与验证

| 入口 | 负责内容 |
|---|---|
| [server.py](server.py) · [engine.py](engine.py) | 本地 HTTP 服务、音频解码和合成 |
| [long_audio.py](long_audio.py) · [voice_library.py](voice_library.py) | 长录音选段和本地声音库 |
| [scene.py](scene.py) · [emotion_review.py](emotion_review.py) | 剧情分析、表演提示和情绪复核 |
| [inspector.py](inspector.py) · [voice_quality.py](voice_quality.py) | 台词、停顿、音色和语调检查 |
| [feedback.py](feedback.py) · [refine.py](refine.py) | 根据反馈调整重试和微调参数 |
| [app.js](app.js) · [narration.js](narration.js) | 浏览器交互与长稿处理 |

```bash
# 反馈规则
.venv/bin/python check_feedback.py
# 音色与节奏检查，使用系统示例音和本地质检环境
"$HOME/.pyenv/versions/3.12.12/bin/python3" check_voice.py
# 转写和台词对照，需要本地 Whisper 模型
.venv/bin/python check_inspector.py
```

部分浏览器检查脚本依赖开发机的 Chrome、Playwright 和 Python 路径。其他设备运行前请调整路径。

## 使用边界

- 只使用本人或明确获授权的声音。对外分享时请说明音频由 AI 合成。商业使用前请分别核查声音、模型和素材授权。
- 服务监听 `127.0.0.1:18746`。已保存的参考声音位于 `.local/voices.sqlite3`，未额外加密。请勿公开该文件、个人录音和模型缓存。
- 多人同时说话、背景音乐、方言和复杂情绪可能影响选段及评估。相似度分数不代表身份概率，最终效果请人工试听。
- 声音库可跨会话复用，未下载的成品和进行中的长稿进度可能随页面刷新丢失。
