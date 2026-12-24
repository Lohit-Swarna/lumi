"""Lumi's camera picture: a looping violet orb, written as a raw Y4M clip for Chromium's fake camera.

Chromium plays the file given with ``--use-file-for-fake-video-capture`` in a loop, so Lumi shows up in
the call as the same orb as the desktop companion (packages/ui/mascot.svg), gently floating, glowing and
blinking. Drawn with numpy only (no ffmpeg or imaging library needed on the user's computer), cached in
the data directory.
"""
from __future__ import annotations

import logging
import os
import tempfile
from pathlib import Path

import numpy as np

log = logging.getLogger(__name__)

ORB_VERSION = 1
WIDTH, HEIGHT, FPS, SECONDS = 640, 360, 15, 5


def _hex(c: str) -> np.ndarray:
    c = c.lstrip("#")
    return np.array([int(c[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


# colours from packages/ui/mascot.svg and tokens.css
BG_TOP, BG_BOTTOM = _hex("#17161f"), _hex("#221d3a")
BODY_STOPS = [(0.0, _hex("#e9e3ff")), (0.35, _hex("#b9a4ff")), (0.75, _hex("#7f6cf2")), (1.0, _hex("#5b7be8"))]
GLOW = _hex("#a78bfa")
EYE = _hex("#17161f")


def _smooth(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _gradient(t: np.ndarray) -> np.ndarray:
    out = np.zeros(t.shape + (3,), dtype=np.float32)
    t = np.clip(t, 0.0, 1.0)
    for (p0, c0), (p1, c1) in zip(BODY_STOPS, BODY_STOPS[1:]):
        m = (t >= p0) & (t <= p1)
        f = ((t[m] - p0) / (p1 - p0))[:, None]
        out[m] = c0 * (1 - f) + c1 * f
    return out


def _blend(dst: np.ndarray, color: np.ndarray, alpha: np.ndarray) -> None:
    a = alpha[..., None]
    dst *= 1 - a
    dst += color * a


def render_frame(i: int, frames: int, width: int = WIDTH, height: int = HEIGHT) -> np.ndarray:
    """RGB float frame (0..255) number ``i`` of a seamless loop of ``frames`` frames."""
    phase = 2 * np.pi * i / frames
    y, x = np.mgrid[0:height, 0:width].astype(np.float32)
    img = np.empty((height, width, 3), dtype=np.float32)
    v = (y / (height - 1))[..., None]
    img[:] = BG_TOP * (1 - v) + BG_BOTTOM * v

    scale = height / 360.0
    r = 84 * scale * 0.95
    cx = width / 2
    cy = height / 2 + 6 * scale * np.sin(phase)  # float
    d = np.hypot(x - cx, y - cy)

    # glow: pulses with the loop
    glow_r = r * (1.55 + 0.08 * np.sin(phase * 2))
    glow = (1 - _smooth(r * 0.9, glow_r, d)) * (0.42 + 0.12 * np.sin(phase * 2))
    _blend(img, GLOW, glow * (d > r * 0.9))

    # body: radial gradient centred up-left like the SVG (cx 0.38, cy 0.32, r 0.78 of the bounding box)
    gx, gy, gr = cx - r + 0.76 * r, cy - r + 0.64 * r, 1.56 * r
    body = _gradient(np.hypot(x - gx, y - gy) / gr)
    mask = 1 - _smooth(r - 1.2, r + 1.2, d)
    img = img * (1 - mask[..., None]) + body * mask[..., None]

    # highlight
    hx, hy = cx - 0.33 * r, cy - 0.43 * r
    ang = np.deg2rad(-24)
    dx, dy = x - hx, y - hy
    u = (dx * np.cos(ang) + dy * np.sin(ang)) / (0.31 * r)
    w = (-dx * np.sin(ang) + dy * np.cos(ang)) / (0.18 * r)
    _blend(img, np.array([255, 255, 255], np.float32), 0.35 * (1 - _smooth(0.85, 1.05, np.hypot(u, w))))

    # eyes: rounded bars that blink once per loop
    blink = 1.0
    k = i / frames
    if 0.62 < k < 0.70:
        blink = max(0.12, abs((k - 0.66) / 0.04))
    eye_h = 0.36 * r * blink
    eye_w = 0.19 * r
    for ex in (cx - 0.31 * r, cx + 0.17 * r):
        ey = cy - 0.14 * r + 0.18 * r
        ry = max(eye_h / 2, eye_w / 2)
        # capsule distance
        px = np.abs(x - (ex + eye_w / 2))
        py = np.maximum(np.abs(y - ey) - (ry - eye_w / 2), 0)
        dist = np.hypot(px, py)
        _blend(img, EYE, 1 - _smooth(eye_w / 2 - 1, eye_w / 2 + 1, dist))
    return np.clip(img, 0, 255)


def rgb_to_i420(rgb: np.ndarray) -> bytes:
    """Full-range BT.601 (JPEG) 4:2:0 planes, as Y4M ``C420jpeg`` expects."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    yy = 0.299 * r + 0.587 * g + 0.114 * b
    cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b
    cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b
    h, w = yy.shape

    def sub(p: np.ndarray) -> np.ndarray:
        return p.reshape(h // 2, 2, w // 2, 2).mean(axis=(1, 3))

    planes = [yy, sub(cb), sub(cr)]
    return b"".join(np.clip(np.rint(p), 0, 255).astype(np.uint8).tobytes() for p in planes)


def write_orb_y4m(path: Path, width: int = WIDTH, height: int = HEIGHT, fps: int = FPS, seconds: float = SECONDS) -> Path:
    if width % 2 or height % 2:
        raise ValueError("width and height must be even")
    frames = max(1, int(round(fps * seconds)))
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".orb-", suffix=".y4m", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(f"YUV4MPEG2 W{width} H{height} F{fps}:1 Ip A1:1 C420jpeg\n".encode())
            for i in range(frames):
                f.write(b"FRAME\n")
                f.write(rgb_to_i420(render_frame(i, frames, width, height)))
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
    return path


def orb_video_path(data_dir: Path | str) -> Path | None:
    """The cached orb clip in ``<data_dir>/bot``, generated on first use; None when it cannot be written."""
    path = Path(data_dir) / "bot" / f"lumi-orb-v{ORB_VERSION}-{WIDTH}x{HEIGHT}.y4m"
    expected = len(f"YUV4MPEG2 W{WIDTH} H{HEIGHT} F{FPS}:1 Ip A1:1 C420jpeg\n") + FPS * SECONDS * (6 + WIDTH * HEIGHT * 3 // 2)
    try:
        if path.is_file() and path.stat().st_size == expected:
            return path
        return write_orb_y4m(path)
    except OSError as e:
        log.warning("could not write Lumi's camera clip: %s", e)
        return None


def read_y4m_header(path: Path) -> dict[str, str]:
    with open(path, "rb") as f:
        line = f.readline().decode().strip().split()
    if not line or line[0] != "YUV4MPEG2":
        raise ValueError("not a Y4M file")
    return {tok[0]: tok[1:] for tok in line[1:]}
