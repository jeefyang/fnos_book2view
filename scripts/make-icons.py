#!/usr/bin/env python3
"""Generate the Book2View icon set (no external font dependencies)."""
from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SS = 4  # supersampling factor
SIZE = 1024

INK_TOP = (16, 27, 36)
INK_BOTTOM = (30, 45, 57)
PAPER = (246, 240, 228)
PAPER_EDGE = (224, 213, 194)
SPINE = (11, 19, 26)
VERMILION = (214, 74, 48)
TEAL = (47, 122, 111)
GOLD = (222, 166, 69)
BLUE = (66, 112, 158)


def lerp(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def make_master() -> Image.Image:
    s = SIZE * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Rounded dark background with a soft vertical gradient.
    bg = Image.new("RGB", (s, s), INK_TOP)
    bd = ImageDraw.Draw(bg)
    for y in range(s):
        bd.line([(0, y), (s, y)], fill=lerp(INK_TOP, INK_BOTTOM, y / s))
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=255)
    img.paste(bg, (0, 0), mask)

    # Faint pixel grid on the right, suggesting page images.
    grid = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid)
    step = s // 18
    for x in range(0, s, step):
        gd.line([(x, 0), (x, s)], fill=(255, 255, 255, 10), width=max(1, SS))
    for y in range(0, s, step):
        gd.line([(0, y), (s, y)], fill=(255, 255, 255, 10), width=max(1, SS))
    img.alpha_composite(grid)

    # Soft glow behind the book.
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse(
        [int(s * 0.12), int(s * 0.18), int(s * 0.88), int(s * 0.92)],
        fill=(255, 214, 170, 34),
    )
    glow = glow.filter(ImageFilter.GaussianBlur(int(s * 0.05)))
    img.alpha_composite(glow)

    # Book shadow.
    shadow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [int(s * 0.20), int(s * 0.66), int(s * 0.82), int(s * 0.88)],
        radius=int(s * 0.06),
        fill=(0, 0, 0, 110),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(int(s * 0.035)))
    img.alpha_composite(shadow)

    # Open book geometry.
    left_top = (int(s * 0.18), int(s * 0.29))
    center_top = (int(s * 0.50), int(s * 0.35))
    right_top = (int(s * 0.82), int(s * 0.27))
    left_bottom = (int(s * 0.17), int(s * 0.78))
    center_bottom = (int(s * 0.50), int(s * 0.84))
    right_bottom = (int(s * 0.83), int(s * 0.77))

    # Curved cover edges (slightly larger, darker paper).
    d.polygon(
        [left_top, center_top, center_bottom, left_bottom],
        fill=PAPER_EDGE,
    )
    d.polygon(
        [center_top, right_top, right_bottom, center_bottom],
        fill=PAPER_EDGE,
    )
    inset = int(s * 0.012)
    d.polygon(
        [
            (left_top[0] + inset, left_top[1] + inset),
            (center_top[0], center_top[1] + inset // 2),
            (center_bottom[0], center_bottom[1] - inset),
            (left_bottom[0] + inset, left_bottom[1] - inset),
        ],
        fill=PAPER,
    )
    d.polygon(
        [
            (center_top[0], center_top[1] + inset // 2),
            (right_top[0] - inset, right_top[1] + inset),
            (right_bottom[0] - inset, right_bottom[1] - inset),
            (center_bottom[0], center_bottom[1] - inset),
        ],
        fill=PAPER,
    )

    # Spine gutter.
    gutter_w = int(s * 0.018)
    d.line([center_top, center_bottom], fill=SPINE, width=gutter_w)

    # Text lines on the left page.
    line_color = (150, 139, 120)
    for i in range(6):
        y = int(s * 0.43) + i * int(s * 0.055)
        x0 = int(s * 0.225)
        x1 = int(s * 0.43) - (int(s * 0.03) if i == 5 else 0)
        d.rounded_rectangle([x0, y, x1, y + int(s * 0.014)], radius=int(s * 0.007), fill=line_color)

    # Image tiles on the right page.
    tile_colors = [VERMILION, TEAL, GOLD, BLUE]
    tile_size = int(s * 0.105)
    gap = int(s * 0.022)
    grid_x = int(s * 0.575)
    grid_y = int(s * 0.42)
    for idx, color in enumerate(tile_colors):
        cx = grid_x + (idx % 2) * (tile_size + gap)
        cy = grid_y + (idx // 2) * (tile_size + gap)
        d.rounded_rectangle([cx, cy, cx + tile_size, cy + tile_size], radius=int(s * 0.016), fill=color)
        # Tiny mountain + sun inside each tile.
        pad = int(tile_size * 0.16)
        d.ellipse(
            [cx + pad, cy + pad, cx + pad + tile_size * 0.18, cy + pad + tile_size * 0.18],
            fill=(255, 255, 255, 210),
        )
        d.polygon(
            [
                (cx + pad, cy + tile_size - pad),
                (cx + tile_size * 0.46, cy + tile_size * 0.45),
                (cx + tile_size * 0.72, cy + tile_size * 0.68),
                (cx + tile_size * 0.86, cy + tile_size * 0.56),
                (cx + tile_size - pad, cy + tile_size - pad),
            ],
            fill=(255, 255, 255, 170),
        )

    # Bookmark ribbon.
    ribbon_w = int(s * 0.075)
    rx = int(s * 0.455)
    d.polygon(
        [
            (rx, int(s * 0.245)),
            (rx + ribbon_w, int(s * 0.235)),
            (rx + ribbon_w, int(s * 0.52)),
            (rx + ribbon_w // 2, int(s * 0.475)),
            (rx, int(s * 0.52)),
        ],
        fill=VERMILION,
    )

    # Page highlight along the top edges.
    d.line([left_top, center_top], fill=(255, 255, 255, 190), width=max(2, SS * 2))
    d.line([center_top, right_top], fill=(255, 255, 255, 190), width=max(2, SS * 2))

    return img.resize((SIZE, SIZE), Image.LANCZOS)


def main() -> None:
    master = make_master()

    targets = {
        ROOT / "ICON.PNG": 64,
        ROOT / "ICON_256.PNG": 256,
        ROOT / "frontend" / "public" / "images" / "icon_64.png": 64,
        ROOT / "frontend" / "public" / "images" / "icon_128.png": 128,
        ROOT / "frontend" / "public" / "images" / "icon_256.png": 256,
        ROOT / "frontend" / "public" / "images" / "icon_512.png": 512,
    }
    for path, size in targets.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        master.resize((size, size), Image.LANCZOS).save(path, "PNG", optimize=True)
        print(f"wrote {path.relative_to(ROOT)} ({size}px)")


if __name__ == "__main__":
    main()
