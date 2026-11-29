"""Render the 180x180 storefront tile for dsh-session-delete.

Dark rounded square, a document with three text rows, and a red delete cross.
Raster only: the marketplace rejects vector icons.
"""

from PIL import Image, ImageDraw

SIZE = 180
SCALE = 4  # supersample, then downscale for clean edges
S = SIZE * SCALE

BG = (28, 31, 39, 255)
BLUE = (143, 182, 255, 255)
RED = (229, 72, 77, 255)
PAPER = (232, 236, 244, 255)

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# rounded背景
d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=BG)

# 文档轮廓（左侧页角折起）
left, top, right, bottom = int(S * 0.20), int(S * 0.16), int(S * 0.68), int(S * 0.84)
fold = int(S * 0.12)
d.polygon(
    [
        (left, top + fold),
        (left + fold, top),
        (right, top),
        (right, bottom),
        (left, bottom),
    ],
    fill=PAPER,
)
d.polygon([(left, top + fold), (left + fold, top), (left + fold, top + fold)], fill=(160, 176, 205, 255))

# 文本行
row_h = int(S * 0.045)
for i, w in enumerate((0.80, 0.62, 0.44)):
    y = int(top + fold + S * (0.10 + i * 0.13))
    d.rounded_rectangle(
        [int(left + S * 0.05), y, int(left + S * 0.05 + (right - left) * w), y + row_h],
        radius=row_h // 2,
        fill=BLUE,
    )

# 红色删除叉
cx, cy, arm, thick = int(S * 0.72), int(S * 0.70), int(S * 0.15), int(S * 0.055)
for dx in (1, -1):
    d.line([(cx - arm, cy - arm), (cx + arm, cy + arm)], fill=RED, width=thick)
    d.line([(cx - arm, cy + arm), (cx + arm, cy - arm)], fill=RED, width=thick)

out = img.resize((SIZE, SIZE), Image.LANCZOS)
out.save(r"C:\破甲区\dsh-session-delete\assets\icon-180.png")
print("written", out.size)
