"""游戏动作帧后处理，算法沿用资料包中的参考实现。"""

import json
import math
import subprocess
from collections import deque

import numpy as np
from PIL import Image

from . import seam_blend

# ---- 色键参数（整段一致）----
KEY_HI_MARGIN = 18    # 背景 key 强度 5 分位以下多少开始变透明
KEY_SOFT = 150        # 从全透明到全不透明的 key 强度跨度（软边宽度）
A_CUT_LO, A_CUT_HI = 0.03, 0.96
SPILL_TOL = 4         # min(R,B) 高出 G 多少以上视为品红溢色
CELL = 384
MARGIN = 0.06         # 共同范围四边安全边距（相对共同范围长边）
SAMPLE_FPS = 12
PAPER = (239, 230, 210)


def sh(*a):
    return subprocess.run(a, check=True, capture_output=True, text=True).stdout


def probe(v):
    d = json.loads(sh("ffprobe", "-v", "error", "-select_streams", "v:0", "-count_frames",
                      "-show_entries", "stream=width,height,r_frame_rate,avg_frame_rate,nb_read_frames,duration,codec_name,pix_fmt",
                      "-of", "json", v))["streams"][0]
    n, dd = d["r_frame_rate"].split("/")
    d["fps"] = int(n) / int(dd)
    return d


def read_frames(v, w, h):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", v, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, h, w, 3)


def border(fr, b=24):
    # fr: (帧, 高, 宽, 3)；取每帧四周 b 像素的边框
    return np.concatenate([fr[:, :b].reshape(-1, 3), fr[:, -b:].reshape(-1, 3),
                           fr[:, :, :b].reshape(-1, 3), fr[:, :, -b:].reshape(-1, 3)])


def keystr(c):
    c = c.astype(np.int16)
    return np.minimum(c[..., 0], c[..., 2]) - c[..., 1]


def main_component(mask, keep_frac=0.002):
    """在 1/4 分辨率上做连通域，去掉远离主体的孤立小块（返回全分辨率保留掩码）。"""
    h, w = mask.shape
    sm = mask[::4, ::4]
    H, W = sm.shape
    lab = np.zeros((H, W), np.int32); sizes = [0]; cur = 0
    ys, xs = np.nonzero(sm)
    for y0, x0 in zip(ys, xs):
        if lab[y0, x0]:
            continue
        cur += 1; q = deque([(y0, x0)]); lab[y0, x0] = cur; n = 0
        while q:
            y, x = q.popleft(); n += 1
            for yy in range(max(0, y - 1), min(H, y + 2)):
                for xx in range(max(0, x - 1), min(W, x + 2)):
                    if sm[yy, xx] and not lab[yy, xx]:
                        lab[yy, xx] = cur; q.append((yy, xx))
        sizes.append(n)
    if cur == 0:
        return np.zeros_like(mask)
    big = max(sizes)
    keep = np.array([s >= max(big * 0.05, sm.size * keep_frac) for s in sizes]); keep[0] = False
    km = keep[lab]
    # 保留块外扩 2 格（8px），容纳软边
    k2 = km.copy()
    for dy in (-2, -1, 0, 1, 2):
        for dx in (-2, -1, 0, 1, 2):
            k2 |= np.roll(np.roll(km, dy, 0), dx, 1)
    return np.repeat(np.repeat(k2, 4, 0), 4, 1)[:h, :w]


def key_all(frames):
    bg = border(frames).astype(np.float32)
    K = np.median(bg, 0)
    ks_bg = keystr(bg)
    hi = float(np.percentile(ks_bg, 5)) - KEY_HI_MARGIN
    lo = hi - KEY_SOFT
    params = dict(bg_rgb_median=[round(float(x), 2) for x in K], bg_key_p5=float(np.percentile(ks_bg, 5)),
                  key_hi=hi, key_lo=lo, a_cut=[A_CUT_LO, A_CUT_HI], spill_tol=SPILL_TOL,
                  bg_rgb_p1=[float(x) for x in np.percentile(bg, 1, 0)], bg_rgb_p99=[float(x) for x in np.percentile(bg, 99, 0)])
    out = []
    for fr in frames:
        c = fr.astype(np.float32)
        a = np.clip((hi - keystr(fr)) / (hi - lo), 0, 1)
        a[a < A_CUT_LO] = 0; a[a > A_CUT_HI] = 1
        a *= main_component(a > 0.25)
        # 反混合：C = aF + (1-a)K
        F = np.where(a[..., None] > 0.01, (c - (1 - a[..., None]) * K) / np.maximum(a[..., None], 0.01), 0)
        F = np.clip(F, 0, 255)
        ex = np.clip(np.minimum(F[..., 0], F[..., 2]) - F[..., 1] - SPILL_TOL, 0, None)
        F[..., 0] -= ex; F[..., 2] -= ex
        rgba = np.dstack([np.clip(F, 0, 255), a * 255]).round().astype(np.uint8)
        rgba[a == 0, :3] = 0
        out.append(rgba)
    return np.stack(out), params


def bbox(a, t=8):
    ys, xs = np.nonzero(a > t)
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def descriptor(rgba, box):
    x0, y0, x1, y1 = box
    im = rgba[:, y0:y1, x0:x1].astype(np.float32)
    pm = im[..., :3] * im[..., 3:] / 255
    d = np.concatenate([pm, im[..., 3:]], -1)
    n, h, w, c = d.shape
    f = 6
    d = d[:, :h // f * f, :w // f * f].reshape(n, h // f, f, w // f, f, c).mean((2, 4))
    return d


def pick_loop(desc, fps, cy, tail, min_s=1.5):
    """外观差（含前后一帧）+ 身体质心位置/速度差 + 巾尾区速度差；只取偶数长度，便于 24→12fps 整除。
    只看外观会选到"姿态像、但身体一升一降"的段，接缝会弹。"""
    n = len(desc)
    D = np.empty((n, n), dtype=np.float32)
    for i, frame in enumerate(desc):
        D[i] = np.abs(frame - desc).mean((1, 2, 3))
    v = np.gradient(cy); vt = np.gradient(tail)
    cands = []
    for i in range(1, n - 1):
        for j in range(i + int(min_s * fps), n - 1):
            if (j - i) % 2:
                continue
            s = D[i, j] + 0.5 * (D[i + 1, j + 1] + D[i - 1, j - 1])
            k = 4 * abs(v[i] - v[j]) + 2 * abs(cy[i] - cy[j]) + 2 * abs(vt[i] - vt[j])
            cands.append((float(s + k), float(s), float(k), i, j))
    cands.sort()
    return cands[:10], D


def on_paper(rgba):
    base = Image.new("RGBA", rgba.size, PAPER + (255,))
    base.alpha_composite(rgba)
    return base.convert("RGB")


def gif_durations(n, total_ms):
    edges = [round(total_ms * k / n / 10) * 10 for k in range(n + 1)]
    return [max(20, edges[k + 1] - edges[k]) for k in range(n)]


def save_gif(frames, path, durs):
    pal = [f.convert("P", palette=Image.ADAPTIVE, colors=255) for f in frames]
    pal[0].save(path, save_all=True, append_images=pal[1:], duration=durs, loop=0, disposal=1, optimize=False)


def prepare(video):
    info = probe(video)
    frames = read_frames(video, int(info["width"]), int(info["height"]))
    if len(frames) < 3 or info["fps"] < SAMPLE_FPS:
        raise ValueError("视频至少需要 3 帧，帧率至少为 12 fps")
    rgba, keying = key_all(frames)
    return rgba, dict(info=info, keying=keying)


def make_review(rgba, prepared, source_video, source_sha256, name, in_frame, out_frame, blend):
    info = prepared["info"]
    kp = prepared["keying"]
    W, H, fps = int(info["width"]), int(info["height"]), info["fps"]
    N = len(rgba)
    if in_frame is not None and not 0 <= in_frame < out_frame < N:
        raise ValueError(f"循环范围须满足 0 ≤ 入点 < 出点 < {N}，出点不计入循环")

    # 共同范围（全片并集）→ 一次裁切与缩放
    try:
        boxes = [bbox(f[..., 3]) for f in rgba]
    except ValueError as exc:
        raise ValueError("至少有一帧抠像后没有主体") from exc
    ux0 = min(b[0] for b in boxes); uy0 = min(b[1] for b in boxes); ux1 = max(b[2] for b in boxes); uy1 = max(b[3] for b in boxes)
    side = max(ux1 - ux0, uy1 - uy0); side = int(math.ceil(side * (1 + 2 * MARGIN)))
    cx, cy = (ux0 + ux1) / 2, (uy0 + uy1) / 2
    sx0, sy0 = int(round(cx - side / 2)), int(round(cy - side / 2))
    scale = CELL / side
    touch = [b for b in boxes if b[0] <= 1 or b[1] <= 1 or b[2] >= W - 1 or b[3] >= H - 1]

    def to_cell(f):
        can = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        can.paste(Image.fromarray(f, "RGBA"), (-sx0, -sy0))
        return can.resize((CELL, CELL), Image.LANCZOS)

    # 循环选段
    # 运动测量（90px = 整格画到 90×90，与 pippali-game HERO_ART_SIZE 口径一致）
    s90 = 90 / side
    cy_all = []; tail = []
    tx1 = ux0 + (ux1 - ux0) * 0.28
    for f in rgba:
        al = f[..., 3].astype(np.float32) / 255
        ys = np.arange(H)[:, None]
        cy_all.append(float((al * ys).sum() / al.sum()))
        sub = al[:, ux0:int(tx1)]
        tail.append(float((sub * ys).sum() / max(sub.sum(), 1)))
    cy_all = np.array(cy_all); tail = np.array(tail)
    desc = descriptor(rgba, (ux0, uy0, ux1, uy1))
    top, D = pick_loop(desc, fps, cy_all, tail)
    auto = None
    if top:
        score, _, _, i_in, i_out = top[0]
        auto = dict(
            i_in=i_in, i_out=i_out, score=score,
            top10=[dict(total=round(t[0], 2), appearance=round(t[1], 2),
                        kinematic=round(t[2], 2), i=t[3], j=t[4]) for t in top],
        )
    manual = in_frame is not None
    if manual:
        i_in, i_out = in_frame, out_frame
    elif auto is None:
        raise ValueError("视频太短，无法自动选段，请指定入点和出点")

    L = i_out - i_in
    step = fps / SAMPLE_FPS
    n_loop = int(round(L / step))
    if n_loop < 2:
        raise ValueError("循环至少需要 2 张输出帧")
    if not 0 <= blend <= n_loop:
        raise ValueError("补接缝的帧数不能超过循环帧数")
    src_idx = [i_in + int(round(k * step)) for k in range(n_loop)]
    if blend and src_idx[-blend] < L:
        raise ValueError("循环前缺少补接缝所需的源帧，请调整入点或减少补接缝的帧数")
    seam = float(D[i_in, i_out])
    seam_step = float(D[src_idx[-1], i_in])
    adj = float(np.median([D[k, k + 2] for k in range(N - 2)]))
    loop_dur = L / fps
    frame_ms = loop_dur * 1000 / n_loop

    # 接缝过渡：最后 M 张与提前一个循环长度的源帧做光流形变插值（原时序帧不改）
    loop_src = [rgba[s] for s in src_idx]
    seam_info = []
    for m in range(blend):
        k = n_loop - blend + m
        s_ = src_idx[k]
        partner = s_ - L
        w = (m + 1) / (blend + 1)
        out_, F = seam_blend.morph(rgba[s_], rgba[partner], w)
        before, after = seam_blend.residual(rgba[s_], rgba[partner], F)
        loop_src[k] = out_
        seam_info.append(dict(loop_index=k, src_frame=s_, partner_frame=partner, weight_partner=round(w, 4),
                              flow_residual_before=round(before, 3), flow_residual_after=round(after, 3),
                              flow_p99_px=round(float(np.percentile(np.hypot(F[..., 0], F[..., 1]), 99)), 2)))
    # 新循环序列的逐步差（含首尾回绕），衡量接缝是否与平常一步相当
    ld = descriptor(np.stack(loop_src), (ux0, uy0, ux1, uy1))
    steps = [float(np.abs(ld[(k + 1) % n_loop] - ld[k]).mean()) for k in range(n_loop)]
    cells = [to_cell(f) for f in loop_src]
    cols = math.ceil(math.sqrt(n_loop))
    rows = math.ceil(n_loop / cols)
    rects = [[k % cols * CELL, k // cols * CELL, CELL, CELL] for k in range(n_loop)]

    # 锚点：全片 alpha 底边均值（剑底）与共同范围中心 x，映射到格内后固定
    bottoms = np.array([b[3] for b in boxes])
    anchor_src = [cx, float(bottoms.mean())]
    anchor = [round((anchor_src[0] - sx0) * scale, 2), round((anchor_src[1] - sy0) * scale, 2)]

    loop_rng = slice(i_in, i_out)
    tops = np.array([b[1] for b in boxes])
    motion = dict(
        body_centroid_y_pp_src=float(np.ptp(cy_all[loop_rng])), body_centroid_y_pp_90px=float(np.ptp(cy_all[loop_rng]) * s90),
        top_y_pp_90px=float(np.ptp(tops[loop_rng]) * s90), bottom_y_pp_90px=float(np.ptp(bottoms[loop_rng]) * s90),
        tail_region_centroid_y_pp_90px=float(np.ptp(tail[loop_rng]) * s90),
        tail_region_relative_to_body_pp_90px=float(np.ptp((tail - cy_all)[loop_rng]) * s90),
        tail_region_def=f"共同范围左侧 28%（x<{int(tx1)}）的 alpha 质心")
    # alpha 闪烁：相邻帧 alpha 差（半透明带/全帧）
    al = rgba[..., 3].astype(np.float32) / 255
    dif = np.abs(np.diff(al, axis=0))
    band = ((al[1:] > 0.05) & (al[1:] < 0.95)) | ((al[:-1] > 0.05) & (al[:-1] < 0.95))
    flick = dict(mean_abs_dalpha_all=float(dif.mean()), mean_abs_dalpha_softband=float(dif[band].mean()),
                 softband_px_per_frame=float(band.sum() / (N - 1)),
                 softband_px_count_std_over_mean=float(np.std([((x > 0.05) & (x < 0.95)).sum() for x in al]) / np.mean([((x > 0.05) & (x < 0.95)).sum() for x in al])),
                 opaque_px_count_cv=float(np.std((al > 0.95).sum((1, 2))) / np.mean((al > 0.95).sum((1, 2)))))
    resid = rgba[..., :3].astype(np.int16)
    sp = (np.minimum(resid[..., 0], resid[..., 2]) - resid[..., 1] > 20) & (rgba[..., 3] > 30)
    flick["magenta_residual_px_per_frame"] = float(sp.sum() / N)

    meta = dict(
        source_video=source_video, source_sha256=source_sha256,
        source=dict(width=W, height=H, fps=fps, frames=N, duration_s=N / fps, ffprobe=info),
        keying=dict(method="品红 key 强度 min(R,B)-G 线性软 alpha + 反混合 + 残余溢色压制 + 1/4 分辨率连通域去孤立块", **kp),
        common_crop_src=dict(union_bbox=[ux0, uy0, ux1, uy1], square=[sx0, sy0, side, side], margin_frac=MARGIN,
                             frames_touching_video_edge=len(touch)),
        transform=dict(note="所有帧共用：先按 square 裁切原帧（越界补透明），再等比缩放到 CELL", scale=scale, cell=CELL,
                       src_to_cell="cell = (src - [sx0, sy0]) * scale"),
        anchor=dict(cell_xy=anchor, src_xy=anchor_src, definition="共同范围中心 x、全片 alpha 底边（剑底）均值 y 的固定注册点；非逐帧"),
        loop=dict(in_frame=i_in, out_frame=i_out, out_exclusive=True, in_t=i_in / fps, out_t=i_out / fps,
                  duration_s=loop_dur, seam_diff_out_vs_in=seam, seam_step_last_to_first=seam_step, median_diff_2frame=adj,
                  body_v_in=float(np.gradient(cy_all)[i_in]), body_v_out=float(np.gradient(cy_all)[i_out]),
                  manual_override=manual, auto_pick=auto,
                  note="选段 [in,out)，out 帧与 in 帧姿态最接近，不重复首帧，不倒放、不淡化混合"),
        sampling=dict(target_fps=SAMPLE_FPS, frames=n_loop, frame_ms=frame_ms, frame_s=frame_ms / 1000),
        atlas=dict(file=f"{name}_atlas_{cols}x{rows}_{CELL}.png", cols=cols, rows=rows, cell=CELL),
        frames=[dict(i=k, src_frame=s, src_t=round(s / fps, 5), rect=rects[k], duration_ms=round(frame_ms, 3),
                     png=f"透明帧/循环12fps/loop_{k:02d}.png",
                     seam_blend=next((x for x in seam_info if x["loop_index"] == k), None)) for k, s in enumerate(src_idx)],
        seam_blend=dict(frames=blend, method="稠密光流(金字塔 Lucas-Kanade, numpy 实现)对齐后按权重混合；与 t-L 源帧形变插值",
                        loop_steps=[round(x, 3) for x in steps], wrap_step=round(steps[-1], 3),
                        median_step=round(float(np.median(steps)), 3), detail=seam_info),
        motion_90px=motion, alpha_qc=flick)
    return cells, meta
