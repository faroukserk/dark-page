"""Generate Dark Page PNG icons (16, 32, 48, 128 px) with zero external deps.

Supersampled 4x pure-Python rasterizer -> zlib PNG writer.
Design: rounded charcoal tile, luminous violet crescent moon, teal accent dot.
"""
import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")
os.makedirs(OUT_DIR, exist_ok=True)


def clamp01(v):
    return 0.0 if v < 0 else 1.0 if v > 1 else v


def smoothstep(edge0, edge1, x):
    if edge0 == edge1:
        return 1.0 if x >= edge1 else 0.0
    t = clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3 - 2 * t)


def rounded_rect_sdf(nx, ny, half, radius):
    # Signed distance to a rounded square centered at (0.5, 0.5) in normalized coords.
    qx = abs(nx - 0.5) - (half - radius)
    qy = abs(ny - 0.5) - (half - radius)
    outside = math.hypot(max(qx, 0.0), max(qy, 0.0))
    inside = min(max(qx, qy), 0.0)
    return outside + inside - radius


def render(size, ss=4):
    w = size * ss
    h = size * ss
    pixels = bytearray(w * h * 4)

    for py in range(h):
        ny = (py + 0.5) / h
        for px in range(w):
            nx = (px + 0.5) / w
            idx = (py * w + px) * 4

            # Rounded-square tile
            d = rounded_rect_sdf(nx, ny, 0.465, 0.21)
            tile_alpha = 1.0 - smoothstep(-0.012, 0.012, d)
            if tile_alpha <= 0:
                continue

            # Subtle vertical gradient on tile (#1e2233 -> #12141d)
            t = clamp01(ny)
            r = (30 * (1 - t) + 18 * t)
            g = (34 * (1 - t) + 20 * t)
            b = (51 * (1 - t) + 29 * t)

            # Soft halo around moon
            moon_cx, moon_cy, moon_r = 0.46, 0.51, 0.275
            dm = math.hypot(nx - moon_cx, ny - moon_cy)
            halo = max(0.0, 1.0 - dm / 0.46) ** 2 * 0.28

            # Crescent: big circle minus offset circle
            cut_cx, cut_cy, cut_r = 0.60, 0.39, 0.245
            dc = math.hypot(nx - cut_cx, ny - cut_cy)
            in_outer = 1.0 - smoothstep(moon_r - 0.01, moon_r + 0.01, dm)
            in_cut = 1.0 - smoothstep(cut_r - 0.01, cut_r + 0.01, dc)
            crescent = clamp01(in_outer - in_cut)

            # Crescent gradient (lavender top -> indigo bottom)
            mt = clamp01((ny - (moon_cy - moon_r)) / (2 * moon_r))
            mr = 178 * (1 - mt) + 124 * mt
            mg = 160 * (1 - mt) + 104 * mt
            mb = 255 * (1 - mt) + 248 * mt

            # Teal spark dot
            dot_cx, dot_cy, dot_r = 0.70, 0.71, 0.068
            dd = math.hypot(nx - dot_cx, ny - dot_cy)
            dot = 1.0 - smoothstep(dot_r - 0.01, dot_r + 0.01, dd)

            r += halo * 120
            g += halo * 100
            b += halo * 160

            r = r * (1 - crescent) + mr * crescent
            g = g * (1 - crescent) + mg * crescent
            b = b * (1 - crescent) + mb * crescent

            r = r * (1 - dot) + 94 * dot
            g = g * (1 - dot) + 234 * dot
            b = b * (1 - dot) + 212 * dot

            pixels[idx] = int(clamp01(r / 255) * 255 + 0.5)
            pixels[idx + 1] = int(clamp01(g / 255) * 255 + 0.5)
            pixels[idx + 2] = int(clamp01(b / 255) * 255 + 0.5)
            pixels[idx + 3] = int(clamp01(tile_alpha) * 255 + 0.5)

    # Downsample by averaging ss x ss blocks
    out = bytearray(size * size * 4)
    for y in range(size):
        for x in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    si = ((y * ss + sy) * w + (x * ss + sx)) * 4
                    # Weight RGB by alpha so transparent edges stay clean
                    a = pixels[si + 3] / 255.0
                    acc[0] += pixels[si] * a
                    acc[1] += pixels[si + 1] * a
                    acc[2] += pixels[si + 2] * a
                    acc[3] += pixels[si + 3]
            di = (y * size + x) * 4
            a_sum = acc[3] / 255.0
            if a_sum > 0.0001:
                out[di] = min(255, int(acc[0] / a_sum + 0.5))
                out[di + 1] = min(255, int(acc[1] / a_sum + 0.5))
                out[di + 2] = min(255, int(acc[2] / a_sum + 0.5))
            out[di + 3] = min(255, int(acc[3] / (ss * ss) + 0.5))

    raw = bytearray()
    stride = size * 4
    for y in range(size):
        raw.append(0)  # filter type 0
        raw.extend(out[y * stride : (y + 1) * stride])

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    path = os.path.join(OUT_DIR, "icon%d.png" % size)
    with open(path, "wb") as f:
        f.write(png)
    print("Wrote", path)


if __name__ == "__main__":
    for s in (16, 32, 48, 128):
        render(s)
