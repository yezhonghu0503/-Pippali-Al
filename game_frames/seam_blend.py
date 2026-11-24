#!/usr/bin/env python3
"""循环接缝的光流引导过渡（只用 numpy + Pillow）。

思路：循环 [in, out) 的最后 M 张循环帧 t，与"提前一个循环长度"的源帧 t-L 做形变插值，
权重从 1/(M+1) 线性升到 M/(M+1)。这样最后一张已经接近 in 之前的那一帧，自然接回 in。
插值按稠密光流把两帧往中间位置对齐后再混合，不是直接叠加，避免发丝、巾尾出双影。
原时序透明帧不改；只改循环导出里的这几张，并在帧 JSON 里标注。
"""
import numpy as np
from PIL import Image


def _box(a, r):
    if r < 1:
        return a
    out = a
    for ax in (0, 1):
        c = np.cumsum(np.pad(out, [(r + 1, r) if k == ax else (0, 0) for k in range(out.ndim)], mode="edge"), axis=ax)
        n = out.shape[ax]
        out = (np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=ax) - np.take(c, np.arange(0, n), axis=ax)) / (2 * r + 1)
    return out


def blur(a, r):
    for _ in range(3):
        a = _box(a, r)
    return a


def sample(img, x, y):
    """双线性采样；img (H,W) 或 (H,W,C)；越界按边缘。"""
    H, W = img.shape[:2]
    x = np.clip(x, 0, W - 1.001); y = np.clip(y, 0, H - 1.001)
    x0 = np.floor(x).astype(int); y0 = np.floor(y).astype(int)
    fx = x - x0; fy = y - y0
    if img.ndim == 3:
        fx = fx[..., None]; fy = fy[..., None]
    return (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x0 + 1] * fx * (1 - fy)
            + img[y0 + 1, x0] * (1 - fx) * fy + img[y0 + 1, x0 + 1] * fx * fy)


def feat(rgba):
    a = rgba[..., 3:4].astype(np.float32) / 255
    pm = rgba[..., :3].astype(np.float32) * a
    lum = pm @ np.array([0.299, 0.587, 0.114], np.float32)
    return np.stack([lum, a[..., 0] * 255], -1)


def _down(f):
    H, W = f.shape[:2]
    f = f[:H // 2 * 2, :W // 2 * 2]
    return f.reshape(H // 2, 2, W // 2, 2, -1).mean((1, 3))


def lk_flow(A, B, levels=5, iters=6, win=4, reg=1.0):
    """A→B 的稠密光流：A(x) ≈ B(x+F)。A、B 为 (H,W,C) 特征。"""
    pa, pb = [A], [B]
    for _ in range(levels - 1):
        pa.append(_down(pa[-1])); pb.append(_down(pb[-1]))
    F = np.zeros(pa[-1].shape[:2] + (2,), np.float32)
    for lv in range(levels - 1, -1, -1):
        a, b = pa[lv], pb[lv]
        H, W = a.shape[:2]
        if F.shape[:2] != (H, W):
            F = np.stack([np.array(Image.fromarray(F[..., k]).resize((W, H), Image.BILINEAR)) * 2 for k in (0, 1)], -1)
        yy, xx = np.mgrid[:H, :W].astype(np.float32)
        for _ in range(iters):
            bw = sample(b, xx + F[..., 0], yy + F[..., 1])
            gx = (np.roll(bw, -1, 1) - np.roll(bw, 1, 1)) / 2
            gy = (np.roll(bw, -1, 0) - np.roll(bw, 1, 0)) / 2
            it = bw - a
            Ixx = blur((gx * gx).sum(-1), win); Iyy = blur((gy * gy).sum(-1), win); Ixy = blur((gx * gy).sum(-1), win)
            Ixt = blur((gx * it).sum(-1), win); Iyt = blur((gy * it).sum(-1), win)
            Ixx += reg; Iyy += reg
            det = Ixx * Iyy - Ixy * Ixy
            du = -(Iyy * Ixt - Ixy * Iyt) / det
            dv = -(Ixx * Iyt - Ixy * Ixt) / det
            F[..., 0] += np.clip(du, -2, 2); F[..., 1] += np.clip(dv, -2, 2)
            F = np.stack([blur(F[..., 0], 1), blur(F[..., 1], 1)], -1)
    return F


def morph(rgbaA, rgbaB, w, F=None):
    """在 A(权重 1-w) 与 B(权重 w) 之间按光流做中间帧；返回 uint8 RGBA。"""
    A = rgbaA.astype(np.float32); B = rgbaB.astype(np.float32)
    if F is None:
        F = lk_flow(feat(rgbaA), feat(rgbaB))
    H, W = A.shape[:2]
    yy, xx = np.mgrid[:H, :W].astype(np.float32)

    def prem(x):
        a = x[..., 3:4] / 255
        return np.concatenate([x[..., :3] * a, x[..., 3:4]], -1)
    pA, pB = prem(A), prem(B)
    wa = sample(pA, xx - w * F[..., 0], yy - w * F[..., 1])
    wb = sample(pB, xx + (1 - w) * F[..., 0], yy + (1 - w) * F[..., 1])
    m = (1 - w) * wa + w * wb
    a = m[..., 3:4]
    rgb = np.where(a > 0.5, m[..., :3] / np.maximum(a / 255, 1e-3), 0)
    return np.dstack([np.clip(rgb, 0, 255), np.clip(a, 0, 255)]).round().astype(np.uint8), F


def residual(rgbaA, rgbaB, F):
    """光流对齐前后的平均差（检查光流有没有起作用）。"""
    fa, fb = feat(rgbaA), feat(rgbaB)
    H, W = fa.shape[:2]
    yy, xx = np.mgrid[:H, :W].astype(np.float32)
    bw = sample(fb, xx + F[..., 0], yy + F[..., 1])
    return float(np.abs(fb - fa).mean()), float(np.abs(bw - fa).mean())
