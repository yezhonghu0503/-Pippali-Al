# 游戏动作帧命令行

用已有的恒定帧率品红底视频生成循环动画。运行目录保存抠像缓存、审核版本和已批准的交付物。

需要 macOS 或 Linux、Python 3.11 或更新版本、NumPy、Pillow，以及 PATH 上的 `ffmpeg` 和 `ffprobe`。

首次配置时，在项目根目录创建并启用独立的 Python 环境。

```sh
uv venv --python 3.13 .venv
source .venv/bin/activate
uv pip install -r game_frames/requirements.txt
```

## 用资料包的样例跑一次

在项目根目录运行以下命令。把 `video` 换成资料包中解压出来的 `样例/输入/qingyi_q_idle_v1_771204598_00001_.mp4` 路径。

```sh
run_dir="$(mktemp -d /tmp/pippali-game-frames.XXXXXX)"
video='/实际路径/qingyi_q_idle_v1_771204598_00001_.mp4'
mkdir -p "$run_dir/原始视频"
cp "$video" "$run_dir/原始视频/"
python3 -m game_frames --run-dir "$run_dir" run \
  "$run_dir/原始视频/${video##*/}" --name 青衣剑修_御剑待机_v1 \
  --in 52 --out 100 --seam-blend 3
```

输出的 `state` 为 `awaiting_review`。打开 `preview` 指向的 90px GIF，确认后用输出中的 `revision` 批准该版本。

```sh
revision='从输出复制的版本号'
python3 -m game_frames --run-dir "$run_dir" approve "$revision"
python3 -m game_frames --run-dir "$run_dir" status
```

批准后，`delivery` 指向图集、帧与锚点 JSON、循环帧 PNG 和 GIF。样例应得到一张 5×5 图集和 24 帧、2 秒的循环。

要返工，在同一运行目录再次执行 `run`，例如把 `--seam-blend 3` 改为 `--seam-blend 2`。视频内容相同时，命令会提示「复用抠像缓存」。新版本需要单独批准，已交付的旧版本仍可从原目录取用。

`--in` 和 `--out` 使用从 0 开始的源帧编号，出点不计入循环。两个参数可以一起省略，交给脚本自动选段。
