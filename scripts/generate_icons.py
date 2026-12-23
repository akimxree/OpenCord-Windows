"""Generate the OpenCord application icon set.

The mark is a minimalist "open cord": one continuous stroke forming an open
ring (a speech loop with an opening) rendered with a warm ember -> magenta
gradient, finished by a small mint terminal bead at the open end. Everything
is rasterised from a signed-distance field at 4x supersampling, so edges stay
clean at 16 px and at 1024 px alike.

Requires Pillow and NumPy. Run from the repository root:
    python scripts/generate_icons.py
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "src-tauri" / "icons"
PUBLIC = ROOT / "public"
OUT = 1024
S = OUT * 4  # supersampled working canvas


def smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def rounded_square_sdf(x: np.ndarray, y: np.ndarray, half: float, radius: float) -> np.ndarray:
    """Signed distance to a rounded square centred at the origin."""
    qx = np.abs(x) - (half - radius)
    qy = np.abs(y) - (half - radius)
    outside = np.sqrt(np.maximum(qx, 0.0) ** 2 + np.maximum(qy, 0.0) ** 2)
    inside = np.minimum(np.maximum(qx, qy), 0.0)
    return outside + inside - radius


def arc_sdf(x: np.ndarray, y: np.ndarray, cx: float, cy: float, radius: float,
            start_deg: float, end_deg: float) -> np.ndarray:
    """Signed distance to an open circular arc with round caps.

    Angles are measured in the image coordinate system (y grows downward),
    counter-clockwise visually when degrees increase from the +x axis.
    """
    dx = x - cx
    dy = y - cy
    r = np.sqrt(dx * dx + dy * dy)
    angle = np.degrees(np.arctan2(-dy, dx))  # y up for visual angles
    span = (end_deg - start_deg) % 360.0
    rel = (angle - start_deg) % 360.0
    on_arc = rel <= span
    d_ring = np.abs(r - radius)
    sx = cx + radius * math.cos(math.radians(start_deg))
    sy = cy - radius * math.sin(math.radians(start_deg))
    ex = cx + radius * math.cos(math.radians(end_deg))
    ey = cy - radius * math.sin(math.radians(end_deg))
    d_start = np.sqrt((x - sx) ** 2 + (y - sy) ** 2)
    d_end = np.sqrt((x - ex) ** 2 + (y - ey) ** 2)
    d_caps = np.minimum(d_start, d_end)
    return np.where(on_arc, d_ring, d_caps)


def linear_ramp(x: np.ndarray, y: np.ndarray, x0: float, y0: float, x1: float, y1: float) -> np.ndarray:
    dx, dy = x1 - x0, y1 - y0
    denom = dx * dx + dy * dy
    return np.clip(((x - x0) * dx + (y - y0) * dy) / denom, 0.0, 1.0)


def mix_color(t: np.ndarray, stops: list[tuple[float, tuple[int, int, int]]]) -> np.ndarray:
    """Piecewise-linear colour ramp returning HxWx3 float RGB in 0..255."""
    out = np.zeros(t.shape + (3,), dtype=np.float32)
    for (p0, c0), (p1, c1) in zip(stops[:-1], stops[1:]):
        seg = smoothstep(p0, p1, t)[..., None]
        mask = ((t >= p0) & (t <= p1)).astype(np.float32)[..., None]
        col = np.array(c0, dtype=np.float32) * (1 - seg) + np.array(c1, dtype=np.float32) * seg
        out = np.where(mask > 0, col, out)
    # Clamp extremes
    out = np.where((t < stops[0][0])[..., None], np.array(stops[0][1], dtype=np.float32), out)
    out = np.where((t > stops[-1][0])[..., None], np.array(stops[-1][1], dtype=np.float32), out)
    return out


def over(dst_rgb: np.ndarray, dst_a: np.ndarray, src_rgb: np.ndarray, src_a: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Straight-alpha 'source over destination' compositing."""
    out_a = src_a + dst_a * (1.0 - src_a)
    safe = np.where(out_a > 1e-6, out_a, 1.0)
    out_rgb = (src_rgb * src_a[..., None] + dst_rgb * dst_a[..., None] * (1.0 - src_a[..., None])) / safe[..., None]
    return out_rgb, out_a


def render() -> Image.Image:
    # Coordinates in 0..OUT design units (y down), supersampled.
    coord = (np.arange(S, dtype=np.float32) + 0.5) * (OUT / S)
    yy, xx = np.meshgrid(coord, coord, indexing="ij")

    cx = cy = OUT / 2
    # ---------- Tile background ----------
    # Very dark graphite with a diagonal sheen and a faint warm bloom low-right.
    t_bg = linear_ramp(xx, yy, OUT * 0.15, OUT * 0.1, OUT * 0.85, OUT * 0.95)
    bg_rgb = mix_color(t_bg, [(0.0, (26, 27, 33)), (0.55, (15, 16, 20)), (1.0, (7, 7, 10))])

    # Warm bloom near the lower right, cool hint upper-left (very subtle).
    d_warm = np.sqrt((xx - OUT * 0.80) ** 2 + (yy - OUT * 0.84) ** 2) / (OUT * 0.62)
    warm = np.clip(1.0 - d_warm, 0.0, 1.0) ** 2.2 * 0.20
    bg_rgb = bg_rgb + warm[..., None] * np.array([255, 72, 60], dtype=np.float32)
    d_cool = np.sqrt((xx - OUT * 0.18) ** 2 + (yy - OUT * 0.14) ** 2) / (OUT * 0.58)
    cool = np.clip(1.0 - d_cool, 0.0, 1.0) ** 2.4 * 0.06
    bg_rgb = bg_rgb + cool[..., None] * np.array([110, 160, 255], dtype=np.float32)

    # Clip everything to the rounded tile.
    tile_sdf = rounded_square_sdf(xx - cx, yy - cy, OUT * 0.5 - 2, OUT * 0.225)
    # antialias width in design units (1 supersampled pixel)
    aa = OUT / S
    tile_a = 1.0 - smoothstep(-aa, aa, tile_sdf)

    # Inner hairline: 1.5-unit light stroke just inside the edge.
    hair = 1.0 - smoothstep(-aa, aa, np.abs(tile_sdf + OUT * 0.012) - OUT * 0.006)
    hair_a = hair * 0.10
    rgb = bg_rgb * (1.0 - hair_a[..., None]) + np.array([255, 255, 255], dtype=np.float32) * hair_a[..., None]
    alpha = tile_a.copy()

    # ---------- The open cord ----------
    ring_r = OUT * 0.256
    stroke = OUT * 0.092
    start_deg, end_deg = 54.0, 300.0  # opening on the right side
    sdf = arc_sdf(xx, yy, cx, cy, ring_r, start_deg, end_deg)
    core_a = 1.0 - smoothstep(-aa, aa, sdf - stroke / 2.0)

    # Gradient along the stroke: ember orange at top-left -> magenta at bottom.
    t_stroke = linear_ramp(xx, yy, cx - ring_r, cy - ring_r, cx + ring_r * 0.9, cy + ring_r)
    stroke_rgb = mix_color(t_stroke, [
        (0.0, (255, 150, 72)),
        (0.36, (255, 94, 0)),
        (0.70, (255, 38, 96)),
        (1.0, (236, 0, 122)),
    ])

    # Soft glow: one restrained halo, no wide fog.
    outside = (sdf > -stroke / 2.0).astype(np.float32)
    glow_rgb = mix_color(t_stroke, [(0.0, (255, 110, 50)), (1.0, (255, 0, 110))])
    glow = np.exp(-np.maximum(sdf - stroke / 2.0, 0.0) / (OUT * 0.030)) * 0.30 * outside
    rgb, alpha = over(rgb, alpha, glow_rgb, glow * tile_a)

    # Stroke body.
    rgb, alpha = over(rgb, alpha, stroke_rgb, core_a * tile_a)

    # ---------- Mint terminal bead at the open end ----------
    end_rad = math.radians(end_deg)
    bx = cx + ring_r * math.cos(end_rad)
    by = cy - ring_r * math.sin(end_rad)
    bead_r = OUT * 0.050
    d_bead = np.sqrt((xx - bx) ** 2 + (yy - by) ** 2)
    bead_sdf = d_bead - bead_r

    # Clean dark gap that separates the bead from the arc, fully opaque so the
    # arc glow does not wash it out.
    gap_r = bead_r + OUT * 0.032
    gap_a = 1.0 - smoothstep(-aa, aa, d_bead - gap_r)
    gap_rgb = np.broadcast_to(np.array([9, 9, 12], dtype=np.float32), rgb.shape).copy()
    rgb, alpha = over(rgb, alpha, gap_rgb, gap_a * tile_a)

    # Small mint halo around the bead.
    bead_glow = np.exp(-np.maximum(bead_sdf, 0.0) / (OUT * 0.024)) * 0.42 * (bead_sdf > 0)
    mint = np.broadcast_to(np.array([124, 255, 203], dtype=np.float32), rgb.shape).copy()
    rgb, alpha = over(rgb, alpha, mint, bead_glow * tile_a)

    bead_a = 1.0 - smoothstep(-aa, aa, bead_sdf)
    bead_rgb = mix_color(linear_ramp(xx, yy, bx - bead_r, by - bead_r, bx + bead_r, by + bead_r),
                         [(0.0, (196, 255, 234)), (0.5, (124, 255, 203)), (1.0, (48, 222, 178))])
    rgb, alpha = over(rgb, alpha, bead_rgb, bead_a * tile_a)

    rgb = np.clip(rgb, 0, 255).astype(np.uint8)
    a = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
    img = Image.fromarray(np.dstack([rgb, a]), "RGBA")
    return img.resize((OUT, OUT), Image.Resampling.LANCZOS)


def main() -> None:
    ICONS.mkdir(parents=True, exist_ok=True)
    PUBLIC.mkdir(parents=True, exist_ok=True)

    master = render()
    master.save(ICONS / "icon.png")

    # ---- PNG sizes required by Tauri / Windows Store ------------------------
    png_sizes = {
        "32x32.png": 32,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "Square30x30Logo.png": 30,
        "Square44x44Logo.png": 44,
        "Square71x71Logo.png": 71,
        "Square89x89Logo.png": 89,
        "Square107x107Logo.png": 107,
        "Square142x142Logo.png": 142,
        "Square150x150Logo.png": 150,
        "Square284x284Logo.png": 284,
        "Square310x310Logo.png": 310,
        "StoreLogo.png": 50,
    }
    for name, size in png_sizes.items():
        master.resize((size, size), Image.Resampling.LANCZOS).save(ICONS / name)

    # ---- Multi-resolution Windows .ico --------------------------------------
    master.resize((256, 256), Image.Resampling.LANCZOS).save(
        ICONS / "icon.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    )

    # ---- macOS .icns (kept for Tauri's cross-platform icon list) -------------
    try:
        master.resize((512, 512), Image.Resampling.LANCZOS).save(ICONS / "icon.icns", format="ICNS")
    except Exception as exc:  # pragma: no cover - Pillow build without ICNS writer
        print(f"ICNS was not regenerated: {exc}")

    # ---- In-app / web shell favicon -----------------------------------------
    master.resize((256, 256), Image.Resampling.LANCZOS).save(PUBLIC / "opencord-icon.png")
    print("OpenCord icon set generated in", ICONS)


if __name__ == "__main__":
    main()
