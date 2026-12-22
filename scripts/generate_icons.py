"""Generate the OpenCord application icon set from a single vector-like design.

Requires Pillow. Run from the repository root:
    python scripts/generate_icons.py
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "src-tauri" / "icons"
PUBLIC = ROOT / "public"
S = 2048  # supersampled working canvas (output master is 1024)
OUT = 1024


def linear_gradient(size: int, start: tuple[int, int, int], end: tuple[int, int, int], angle_deg: float = 45.0) -> np.ndarray:
    y, x = np.mgrid[0:size, 0:size].astype(np.float32) / (size - 1)
    theta = math.radians(angle_deg)
    t = x * math.cos(theta) + y * math.sin(theta)
    t = (t - t.min()) / (t.max() - t.min() + 1e-6)
    col = np.zeros((size, size, 3), dtype=np.float32)
    for c in range(3):
        col[..., c] = start[c] + (end[c] - start[c]) * t
    return np.clip(col, 0, 255).astype(np.uint8)


def rounded_mask(size: int, margin: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((margin, margin, size - margin, size - margin), radius=radius, fill=255)
    return mask


def main() -> None:
    ICONS.mkdir(parents=True, exist_ok=True)
    PUBLIC.mkdir(parents=True, exist_ok=True)

    # ---- Graphite rounded-square background with subtle ambient glows -------
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / (S - 1)
    bg = np.zeros((S, S, 3), dtype=np.float32)
    base = linear_gradient(S, (30, 32, 40), (8, 8, 12), 55.0).astype(np.float32)
    bg[:] = base
    # warm glow bottom-right, cyan glow top-left
    d_orange = np.sqrt((xx - 0.80) ** 2 + (yy - 0.80) ** 2)
    d_cyan = np.sqrt((xx - 0.16) ** 2 + (yy - 0.14) ** 2)
    glow_o = np.clip(1 - d_orange / 0.55, 0, 1) ** 2 * 0.30
    glow_c = np.clip(1 - d_cyan / 0.52, 0, 1) ** 2 * 0.22
    bg += glow_o[..., None] * np.array([255, 94, 0], dtype=np.float32)
    bg += glow_c[..., None] * np.array([0, 210, 255], dtype=np.float32)
    bg = np.clip(bg, 0, 255).astype(np.uint8)
    canvas = Image.fromarray(bg, "RGB").convert("RGBA")

    # thin inner border
    border = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(border)
    m = 42
    bd.rounded_rectangle((m, m, S - m, S - m), radius=430, outline=(255, 255, 255, 34), width=14)
    canvas = Image.alpha_composite(canvas, border)

    # ---- Perfectly centered ring (orange -> magenta gradient) --------------
    # The ring is concentric with the orb and the rounded tile. No off-center
    # tail or asymmetric notch: the mark stays balanced at every icon size.
    cx, cy = 1024, 1024
    outer_r, inner_r = 585, 395
    ring_mask = Image.new("L", (S, S), 0)
    rd = ImageDraw.Draw(ring_mask)
    rd.ellipse((cx - outer_r, cy - outer_r, cx + outer_r, cy + outer_r), fill=255)
    rd.ellipse((cx - inner_r, cy - inner_r, cx + inner_r, cy + inner_r), fill=0)
    ring_mask = ring_mask.filter(ImageFilter.GaussianBlur(1.2))

    ring_grad = linear_gradient(S, (255, 94, 0), (255, 0, 122), 35.0)
    ring = Image.fromarray(ring_grad, "RGB").convert("RGBA")
    ring.putalpha(ring_mask)

    # Soft neon glow behind the ring.
    glow_mask = ring_mask.filter(ImageFilter.GaussianBlur(90))
    glow = Image.new("RGBA", (S, S), (255, 42, 90, 0))
    glow.putalpha(glow_mask.point(lambda v: int(v * 0.42)))
    canvas = Image.alpha_composite(canvas, glow)
    canvas = Image.alpha_composite(canvas, ring)

    # ---- Cyan orb in the exact center of the ring ---------------------------
    orb_mask = Image.new("L", (S, S), 0)
    orb_radius = 150
    ImageDraw.Draw(orb_mask).ellipse((cx - orb_radius, cy - orb_radius, cx + orb_radius, cy + orb_radius), fill=255)
    orb_mask = orb_mask.filter(ImageFilter.GaussianBlur(1.0))
    orb_grad = linear_gradient(S, (87, 238, 255), (0, 178, 255), 35.0)
    orb = Image.fromarray(orb_grad, "RGB").convert("RGBA")
    orb.putalpha(orb_mask)
    orb_glow_mask = orb_mask.filter(ImageFilter.GaussianBlur(55))
    orb_glow = Image.new("RGBA", (S, S), (0, 210, 255, 0))
    orb_glow.putalpha(orb_glow_mask.point(lambda v: int(v * 0.36)))
    canvas = Image.alpha_composite(canvas, orb_glow)
    canvas = Image.alpha_composite(canvas, orb)
    # small specular highlight on the orb
    hi = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(hi).ellipse((cx - 76, cy - 96, cx - 12, cy - 32), fill=(255, 255, 255, 80))
    hi = hi.filter(ImageFilter.GaussianBlur(9))
    canvas = Image.alpha_composite(canvas, hi)

    # Rounded-square alpha mask (transparent corners).
    alpha = rounded_mask(S, 40, 440)
    canvas.putalpha(Image.composite(canvas.getchannel("A"), Image.new("L", (S, S), 0), alpha))
    master = canvas.resize((OUT, OUT), Image.Resampling.LANCZOS)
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
