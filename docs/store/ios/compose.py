"""Compose App Store screenshots: plum gradient bg, cream headline, dark phone bezel.

Usage: python3 compose.py  (renders iOS screenshots/, screenshots-6.3/, and ../play/ assets)
"""
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(HERE, "../../../apps/mobile/assets/fonts/Figtree.ttf")
W, H = 1320, 2868  # overridden per target in render()
TOP_C, BOT_C = (98, 64, 100), (38, 22, 40)  # plum gradient
CREAM, CORAL, SAGE = (250, 243, 236), (240, 150, 140), (150, 190, 160)

# (raw capture, headline, word to highlight)
SHOTS = [
    ("01-parent-today.png", "Your nanny week, in one calm place", "calm", "01-your-nanny-week.png"),
    ("02-schedule-agenda.png", "Shifts and changes, all settled", "settled", "02-schedule.png"),
    ("03-hours-approve.png", "Approve hours in a tap", "tap", "03-approve-hours.png"),
    ("04-pay-balance.png", "Pay that adds up, overtime included", "adds up,", "04-pay.png"),
    ("05-pay-terms.png", "Clear terms you both agree to", "both", "05-terms.png"),
    ("06-nanny-today.png", "Built for nannies, too", "nannies,", "06-for-nannies.png"),
]


def font(size, weight):
    f = ImageFont.truetype(FONT, size)
    f.set_variation_by_axes([weight])
    return f


def background():
    grad = Image.new("RGB", (1, H))
    for y in range(H):
        t = y / (H - 1)
        grad.putpixel((0, y), tuple(int(a + (b - a) * t) for a, b in zip(TOP_C, BOT_C)))
    bg = grad.resize((W, H)).convert("RGBA")
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    sx, sy = W / 1320, H / 2868
    g.ellipse((-300 * sx, 900 * sy, 700 * sx, 1900 * sy), fill=CORAL + (70,))
    g.ellipse((800 * sx, 1700 * sy, 1700 * sx, 2600 * sy), fill=SAGE + (60,))
    return Image.alpha_composite(bg, glow.filter(ImageFilter.GaussianBlur(int(160 * sx))))


def headline(img, caption, accent):
    s = W / 1320
    d = ImageDraw.Draw(img)
    f = font(int(112 * s), 800)
    lines, cur = [], ""
    for w in caption.split():
        t = (cur + " " + w).strip()
        if d.textlength(t, font=f) <= W - 180 * s:
            cur = t
        else:
            lines.append(cur)
            cur = w
    lines.append(cur)
    if len(lines) == 2:  # balance two lines so no word is left alone
        ws = caption.split()
        k = min(range(1, len(ws)), key=lambda i: max(d.textlength(" ".join(ws[:i]), font=f), d.textlength(" ".join(ws[i:]), font=f)))
        lines = [" ".join(ws[:k]), " ".join(ws[k:])]
    y = int(190 * s * (H / W) / (2868 / 1320)) if H / W < 2 else int(190 * s)
    for line in lines:
        words = line.split()
        x = (W - d.textlength(line, font=f)) / 2
        for i, w in enumerate(words):
            piece = w + (" " if i < len(words) - 1 else "")
            d.text((x, y), piece, font=f, fill=CORAL if w in accent.split() else CREAM)
            x += d.textlength(piece, font=f)
        y += int(134 * s)
    return y


def phone(img, raw, top, island=True):
    s = W / 1320
    shot = Image.open(raw).convert("RGB")
    bez, r = int(26 * s), int(96 * s)
    # fit width to 78% of canvas, or to the height left under the headline
    sw = min(int(W * 0.78), int((H - top - bez - 60 * s) * shot.width / shot.height))
    sh = int(shot.height * sw / shot.width)
    shot = shot.resize((sw, sh), Image.LANCZOS)
    r = int(r * sw / (W * 0.78))
    x = (W - sw) // 2
    sl = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(sl).rounded_rectangle((x - bez, top - bez + 40 * s, x + sw + bez, top + sh + bez + 40 * s), r + bez, fill=(10, 0, 12, 160))
    img.alpha_composite(sl.filter(ImageFilter.GaussianBlur(int(50 * s))))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((x - bez, top - bez, x + sw + bez, top + sh + bez), r + bez, fill=(22, 18, 24))
    d.rounded_rectangle((x - bez, top - bez, x + sw + bez, top + sh + bez), r + bez, outline=(90, 80, 95), width=max(2, int(4 * s)))
    mask = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, sw - 1, sh - 1), r, fill=255)
    img.paste(shot, (x, top), mask)
    if not island:
        return
    k = sw / 1030  # dynamic island scales with the phone
    iw, ih = int(190 * k), int(56 * k)
    d.rounded_rectangle(((W - iw) // 2, top + int(30 * k), (W + iw) // 2, top + int(30 * k) + ih), ih // 2, fill=(0, 0, 0))


def compose(raw, caption, accent, island=True):
    img = background()
    y = headline(img, caption, accent)
    phone(img, raw, y + int(90 * W / 1320), island)
    return img.convert("RGB")


def render(size, outdir, island=True):
    global W, H
    W, H = size
    os.makedirs(os.path.join(HERE, outdir), exist_ok=True)
    for raw, cap, acc, out in SHOTS:
        compose(os.path.join(HERE, "raw", raw), cap, acc, island).save(os.path.join(HERE, outdir, out))


def feature_graphic(path):
    global W, H
    W, H = 1024, 500
    img = background()
    icon = Image.open(os.path.join(HERE, "../../../apps/mobile/assets/icon.png")).convert("RGBA").resize((220, 220), Image.LANCZOS)
    m = Image.new("L", icon.size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, 219, 219), 50, fill=255)
    img.paste(icon, (80, 140), m)
    d = ImageDraw.Draw(img)
    d.text((345, 150), "Steadily Nanny", font=font(76, 800), fill=CREAM)
    d.text((345, 250), "Schedule, hours and pay,", font=font(40, 600), fill=CORAL)
    d.text((345, 300), "shared by family and nanny", font=font(40, 600), fill=CREAM)
    img.convert("RGB").save(path)


if __name__ == "__main__":
    render((1320, 2868), "screenshots")
    render((1206, 2622), "screenshots-6.3")
    render((1080, 1920), "../play/screenshots", island=False)
    feature_graphic(os.path.join(HERE, "../play/feature-graphic.png"))
    print("done")
