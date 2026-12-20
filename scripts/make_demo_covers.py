#!/usr/bin/env python3
"""Генерирует 4 демо-обложки для seed:demo без внешних зависимостей (чистый Python, PNG).

Запуск: python3 scripts/make_demo_covers.py
Результат: server/seed-assets/demo-*.png (800x600, 4:3).
"""
from __future__ import annotations

import math
import pathlib
import struct
import zlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "server" / "seed-assets"

W, H = 800, 600
S = 2  # суперсэмплинг 2x2 для сглаживания

ACCENT = (168, 224, 99)
WARN = (229, 181, 103)
BG = (20, 22, 25)
FLOOR = (15, 17, 20)
SHADOW = (10, 11, 13)


def rrect(x, y, cx, cy, hw, hh, r):
    dx = abs(x - cx) - (hw - r)
    dy = abs(y - cy) - (hh - r)
    if dx <= 0 and dy <= 0:
        return True
    dx = max(dx, 0.0)
    dy = max(dy, 0.0)
    return dx * dx + dy * dy <= r * r


def circle(x, y, cx, cy, r):
    dx = x - cx
    dy = y - cy
    return dx * dx + dy * dy <= r * r


def ellipse(x, y, cx, cy, rx, ry):
    dx = (x - cx) / rx
    dy = (y - cy) / ry
    return dx * dx + dy * dy <= 1.0


def ellipse_ring(x, y, cx, cy, rx, ry, thickness):
    dx = (x - cx) / rx
    dy = (y - cy) / ry
    d = math.sqrt(dx * dx + dy * dy)
    # приблизительная толщина в пикселях
    tol = thickness / min(rx, ry) * 0.5
    return abs(d - 1.0) <= tol


def circle_ring(x, y, cx, cy, r, thickness):
    d = math.hypot(x - cx, y - cy)
    return abs(d - r) <= thickness * 0.5


def segment(x, y, x0, y0, x1, y1, width):
    dx = x1 - x0
    dy = y1 - y0
    l2 = dx * dx + dy * dy
    t = ((x - x0) * dx + (y - y0) * dy) / l2
    t = max(0.0, min(1.0, t))
    px = x0 + t * dx
    py = y0 + t * dy
    return (x - px) ** 2 + (y - py) ** 2 <= (width * 0.5) ** 2


# ---------------- Обложки ----------------


def cover_ru_new(x, y):
    if y > 432:
        c = FLOOR
    else:
        c = BG
    if ellipse(x, y, 400, 462, 175, 28):
        c = SHADOW
    # декоративное кольцо на фоне
    if circle_ring(x, y, 172, 148, 46, 5):
        c = (36, 40, 45)
    if circle(x, y, 214, 116, 9):
        c = ACCENT
    # телефон
    if rrect(x, y, 400, 285, 113, 186, 36):
        c = (52, 59, 68)
    if rrect(x, y, 400, 285, 107, 180, 31):
        c = (17, 19, 22)
    if rrect(x, y, 400, 285, 92, 160, 22):
        c = (26, 29, 33)
    # акцентная кромка
    if rrect(x, y, 510, 278, 4, 98, 4):
        c = ACCENT
    # динамик и полоска home
    if rrect(x, y, 400, 146, 26, 4, 3):
        c = (54, 61, 70)
    if rrect(x, y, 400, 429, 28, 3, 2):
        c = (60, 67, 76)
    # сообщения в чате
    if rrect(x, y, 366, 201, 47, 13, 9):
        c = (46, 52, 59)
    if rrect(x, y, 441, 237, 43, 13, 9):
        c = ACCENT
    if rrect(x, y, 378, 273, 59, 13, 9):
        c = (46, 52, 59)
    if rrect(x, y, 437, 309, 39, 13, 9):
        c = ACCENT
    if rrect(x, y, 363, 345, 44, 13, 9):
        c = (46, 52, 59)
    if rrect(x, y, 386, 381, 22, 5, 4):
        c = (52, 58, 66)
    return c


def cover_premium(x, y):
    c = FLOOR if y > 438 else (18, 20, 23)
    # большое фоновое кольцо
    if circle_ring(x, y, 400, 250, 218, 5):
        c = (33, 37, 42)
    # карта слева
    if rrect(x, y, 238, 372, 97, 60, 15):
        c = (59, 66, 75)
    if rrect(x, y, 238, 372, 93, 56, 12):
        c = (31, 35, 41)
    if rrect(x, y, 198, 354, 17, 12, 4):
        c = ACCENT
    if rrect(x, y, 248, 390, 38, 3, 2):
        c = (62, 69, 79)
    if rrect(x, y, 232, 401, 26, 3, 2):
        c = (50, 56, 65)
    # тень и пьедестал
    if ellipse(x, y, 455, 454, 155, 22):
        c = SHADOW
    if rrect(x, y, 455, 430, 178, 26, 13):
        c = (44, 50, 58)
    if rrect(x, y, 455, 438, 168, 16, 9):
        c = (28, 32, 38)
    if rrect(x, y, 455, 412, 150, 8, 4):
        c = (54, 61, 70)
    # сфера
    if circle(x, y, 455, 288, 108):
        c = (15, 17, 20)
    # акцентная дуга по нижнему правому краю
    d = math.hypot(x - 455, y - 288)
    if 101.5 <= d <= 108 and (0.55 * (x - 455) + (y - 288)) > 26:
        c = ACCENT
    if circle(x, y, 420, 250, 30):
        c = (31, 36, 42)
    if circle(x, y, 407, 238, 11):
        c = (72, 80, 90)
    # звёздочка
    dx = abs(x - 660)
    dy = abs(y - 158)
    if dx + dy <= 26:
        c = WARN
    if dx + dy <= 11:
        c = (255, 236, 196)
    if circle(x, y, 178, 178, 8):
        c = ACCENT
    return c


def cover_old(x, y):
    c = FLOOR if y > 438 else (21, 22, 24)
    if circle_ring(x, y, 166, 146, 68, 5):
        c = (37, 41, 47)
    if circle(x, y, 122, 206, 8):
        c = ACCENT
    # тень ключа
    if ellipse(x, y, 360, 368, 236, 26):
        c = SHADOW
    gold = (183, 154, 98)
    light = (208, 180, 122)
    d = math.hypot(x - 240, y - 308)
    # кольцо ключа
    if 45 <= d <= 82:
        c = gold
    if 46 <= d <= 52 and (x - 240) + (y - 308) < -24:
        c = light
    if d < 45:
        c = (21, 22, 24)
    # стержень
    if segment(x, y, 300, 308, 604, 308, 24):
        c = gold
    if segment(x, y, 300, 301, 590, 301, 5):
        c = light
    # зубцы
    if rrect(x, y, 554, 333, 13, 25, 4):
        c = gold
    if rrect(x, y, 608, 338, 15, 30, 5):
        c = gold
    if segment(x, y, 548, 308, 548, 352, 6):
        c = (21, 22, 24)
    if circle(x, y, 240, 308, 10):
        c = (21, 22, 24)
    # телефон справа
    if ellipse(x, y, 646, 472, 92, 18):
        c = SHADOW
    if rrect(x, y, 646, 386, 76, 114, 25):
        c = (54, 61, 70)
    if rrect(x, y, 646, 386, 70, 108, 21):
        c = (17, 19, 22)
    if rrect(x, y, 646, 386, 58, 92, 15):
        c = (26, 29, 33)
    if rrect(x, y, 659, 360, 29, 10, 7):
        c = ACCENT
    if rrect(x, y, 634, 389, 35, 10, 7):
        c = (48, 54, 61)
    if rrect(x, y, 663, 417, 24, 10, 7):
        c = (48, 54, 61)
    if rrect(x, y, 646, 480, 20, 3, 2):
        c = (60, 67, 76)
    return c


def cover_world(x, y):
    c = FLOOR if y > 462 else (19, 21, 24)
    cx, cy, R = 400, 296, 168
    if ellipse(x, y, 400, 506, 190, 24):
        c = SHADOW
    dx = x - cx
    dy = y - cy
    d2 = dx * dx + dy * dy
    if d2 <= R * R:
        c = (30, 34, 40)
        # широты
        for deg in (-60, -30, 0, 30, 60):
            phi = math.radians(deg)
            clat = cy + R * math.sin(phi)
            rx = R * math.cos(phi)
            ry = max(8.0, rx * 0.2)
            if rx > 6 and ellipse_ring(x, y, cx, clat, rx, ry, 3.4):
                c = (62, 70, 80)
        # долготы
        for ratio in (0.34, 0.68, 1.0):
            if ellipse_ring(x, y, cx, cy, R * ratio, R, 3.4):
                c = (55, 62, 72) if ratio < 1.0 else (86, 97, 110)
    # внешний контур
    if circle_ring(x, y, cx, cy, R, 6):
        c = (92, 103, 116)
    # акцентная орбита
    if ellipse_ring(x, y, cx, cy + 8, 214, 58, 5):
        c = ACCENT
    # спутник на орбите
    tx = cx + 214 * math.cos(math.radians(-32))
    ty = cy + 8 + 58 * math.sin(math.radians(-32))
    if circle(x, y, tx, ty, 12):
        c = (19, 21, 24)
    if circle(x, y, tx, ty, 8):
        c = ACCENT
    # звёзды
    for sx, sy, sr in ((130, 112, 3), (662, 96, 3), (690, 432, 2.5), (104, 420, 2.5), (566, 64, 2.5)):
        if circle(x, y, sx, sy, sr):
            c = (100, 110, 124)
    return c


COVERS = {
    "demo-ru-new.png": cover_ru_new,
    "demo-premium.png": cover_premium,
    "demo-old.png": cover_old,
    "demo-world.png": cover_world,
}


# ---------------- Рендер и PNG ----------------


def render(fn):
    out = bytearray(W * H * 3)
    inv = 1.0 / (S * S)
    for py in range(H):
        for px in range(W):
            r = g = b = 0
            for sy in range(S):
                yy = py + (sy + 0.5) / S
                for sx in range(S):
                    xx = px + (sx + 0.5) / S
                    cr, cg, cb = fn(xx, yy)
                    r += cr
                    g += cg
                    b += cb
            i = (py * W + px) * 3
            out[i] = int(r * inv)
            out[i + 1] = int(g * inv)
            out[i + 2] = int(b * inv)
    return bytes(out)


def write_png(path, rgb):
    stride = W * 3
    raw = bytearray()
    for y in range(H):
        raw.append(0)
        raw.extend(rgb[y * stride : (y + 1) * stride])

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    path.write_bytes(png)


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, fn in COVERS.items():
        target = OUT_DIR / name
        write_png(target, render(fn))
        print(f"created {target.relative_to(ROOT)} ({target.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
