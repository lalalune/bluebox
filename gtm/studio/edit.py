import sys, json, subprocess, difflib, re, math, wave, os
import numpy as np
import cv2
from PIL import Image, ImageDraw, ImageFont

cfg = json.load(open(sys.argv[1]))
SRC, OUT, ASSETS = cfg["video"], cfg["out"], cfg.get("assets", ".")
pr = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "json", SRC]))["streams"][0]
W, H = pr["width"], pr["height"]
FPS = eval(pr["r_frame_rate"])
SR = 48000
ACCENT, YELLOW, INK, RED = (47, 91, 255), (255, 214, 10), (12, 12, 16), (235, 45, 45)
AV, IMPACT, EMOJI = "/System/Library/Fonts/Avenir Next.ttc", "/System/Library/Fonts/Supplemental/Impact.ttf", "/System/Library/Fonts/Apple Color Emoji.ttc"
CONTENT_BOTTOM, CAP_Y_GFX, CIRCLE_CY, CIRCLE_D = 1090, 1128, 1505, 300


def face_index(style):
    for i in range(12):
        try:
            if ImageFont.truetype(AV, 20, index=i).getname()[1] == style:
                return i
        except OSError:
            break
    return 0


HEAVY, BOLD = face_index("Heavy"), face_index("Bold")
_fonts = {}


def font(size, kind="heavy"):
    key = (size, kind)
    if key not in _fonts:
        _fonts[key] = ImageFont.truetype(IMPACT, size) if kind == "impact" else ImageFont.truetype(AV, size, index=HEAVY if kind == "heavy" else BOLD)
    return _fonts[key]


def rgb(c):
    if isinstance(c, str):
        named = {"yellow": YELLOW, "white": (255, 255, 255), "accent": ACCENT, "red": RED, "ink": INK}
        if c in named:
            return named[c]
        c = c.lstrip("#")
        return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))
    return tuple(c)


raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", SRC, "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"])
audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
SRC_DUR = len(audio) / SR
win = SR // 100
nwin = len(audio) // win
rms = np.sqrt((audio[:nwin * win].reshape(nwin, win) ** 2).mean(axis=1))
thr = max(float(np.percentile(rms, 95)) * cfg.get("silence_ratio", 0.085), 1e-4)
loud = rms > thr
MIN_GAP, LEAD, TAIL = cfg.get("min_gap", 0.26), 0.07, 0.14
keep, i = [], 0
speech = []
while i < nwin:
    if loud[i]:
        j = i
        while j < nwin and loud[j]:
            j += 1
        speech.append([i / 100, j / 100])
        i = j
    else:
        i += 1
merged = []
for s, e in speech:
    if merged and s - merged[-1][1] < MIN_GAP:
        merged[-1][1] = e
    else:
        merged.append([s, e])
merged = [m for m in merged if m[1] - m[0] > 0.08]
for s, e in merged:
    keep.append([max(0.0, s - LEAD), min(SRC_DUR, e + TAIL)])
keep[-1][1] = min(SRC_DUR, keep[-1][1] + 0.35)
frames_keep = []
for s, e in keep:
    fs, fe = int(round(s * FPS)), int(round(e * FPS))
    if frames_keep and fs <= frames_keep[-1][1]:
        frames_keep[-1][1] = max(frames_keep[-1][1], fe)
    elif fe > fs:
        frames_keep.append([fs, fe])
offsets, acc = [], 0
for fs, fe in frames_keep:
    offsets.append(acc)
    acc += fe - fs
NOUT = acc
DUR = NOUT / FPS


def o2e(t):
    f = t * FPS
    for (fs, fe), off in zip(frames_keep, offsets):
        if f < fs:
            return off / FPS
        if f < fe:
            return (off + f - fs) / FPS
    return DUR


def norm(w):
    return re.sub(r"[^a-z0-9']", "", w.lower())


heard = [w for s in json.load(open(cfg["words"]))["segments"] for w in s.get("words", [])]
script_words = cfg["script"].split()
a, b = [norm(w) for w in script_words], [norm(w["word"]) for w in heard]
times = [None] * len(script_words)
for blk in difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks():
    for k in range(blk.size):
        times[blk.a + k] = (heard[blk.b + k]["start"], heard[blk.b + k]["end"])
known = [i for i, t in enumerate(times) if t]
for i in range(len(times)):
    if times[i]:
        continue
    prev = max([k for k in known if k < i], default=None)
    nxt = min([k for k in known if k > i], default=None)
    t0 = times[prev][1] if prev is not None else 0.0
    t1 = times[nxt][0] if nxt is not None else SRC_DUR
    lo, hi = (prev if prev is not None else -1), (nxt if nxt is not None else len(times))
    step = (t1 - t0) / (hi - lo)
    times[i] = (t0 + step * (i - lo - 1), t0 + step * (i - lo))
words = [{"w": w, "s": o2e(t[0]), "e": max(o2e(t[1]), o2e(t[0]) + 0.04)} for w, t in zip(script_words, times)]


def cue(phrase, after=0.0):
    toks = [norm(x) for x in phrase.split()]
    for i in range(len(words) - len(toks) + 1):
        if words[i]["s"] >= after - 1e-6 and [norm(words[i + k]["w"]) for k in range(len(toks))] == toks:
            return words[i]["s"]
    raise SystemExit("cue not found after %.2f: %s" % (after, phrase))


groups, cur = [], []
for i, w in enumerate(words):
    cur.append(w)
    gap = words[i + 1]["s"] - w["e"] if i + 1 < len(words) else 9
    if len(cur) == 3 or re.search(r"[.?!:,]$", w["w"]) or gap > 0.3:
        groups.append(cur)
        cur = []
for gi, g in enumerate(groups):
    nxt = groups[gi + 1][0]["s"] if gi + 1 < len(groups) else DUR
    g[-1]["hold"] = min(nxt, g[-1]["e"] + 0.45)

scenes = cfg["scenes"]
pops, t_prev = [], 0.0
for n, sc in enumerate(scenes):
    sc["t"] = 0.0 if n == 0 else cue(sc["at"], t_prev)
    t_prev = sc["t"] + 0.05
for n, sc in enumerate(scenes):
    sc["end"] = scenes[n + 1]["t"] if n + 1 < len(scenes) else DUR
    sc["dur"] = sc["end"] - sc["t"]

    def when(item, default):
        if isinstance(item, dict) and item.get("at"):
            t = cue(item["at"], sc["t"]) - sc["t"]
            pops.append(sc["t"] + t)
            return t
        return default

    for key in ("items", "bubbles", "lines", "emojis", "shots", "tags"):
        for k, it in enumerate(sc.get(key, [])):
            it["tl"] = when(it, 0.12 + 0.16 * k if key in ("lines", "emojis") else (0.0 if key == "shots" and k == 0 else 0.15 + 0.4 * k))
    for key in ("bottom", "stamp", "sub"):
        if key in sc:
            if isinstance(sc[key], str):
                sc[key] = {"text": sc[key]}
            sc[key]["tl"] = when(sc[key], 0.3)


def ease(x):
    x = max(0.0, min(1.0, x))
    return 1 - (1 - x) ** 3


def back(x):
    x = max(0.0, min(1.0, x))
    c = 1.9
    return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2


_cache = {}


def emoji(ch, size):
    key = ("e", ch, size)
    if key not in _cache:
        im = Image.new("RGBA", (176, 176), (0, 0, 0, 0))
        ImageDraw.Draw(im).text((8, 8), ch, font=ImageFont.truetype(EMOJI, 160), embedded_color=True)
        _cache[key] = im.resize((size, size), Image.LANCZOS)
    return _cache[key]


def text(s, size, kind="heavy", fill=(255, 255, 255), stroke=0, shadow=0, maxw=None):
    key = ("t", s, size, kind, fill, stroke, shadow, maxw)
    if key in _cache:
        return _cache[key]
    while maxw and font(size, kind).getlength(s) + 2 * stroke > maxw and size > 28:
        size -= 4
    f = font(size, kind)
    asc, desc = f.getmetrics()
    pad = stroke + shadow + 4
    im = Image.new("RGBA", (int(f.getlength(s)) + pad * 2, asc + desc + pad * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if shadow:
        d.text((pad + shadow, pad + shadow), s, font=f, fill=(0, 0, 0, 170))
    d.text((pad, pad), s, font=f, fill=fill, stroke_width=stroke, stroke_fill=(0, 0, 0, 255))
    _cache[key] = im
    return im


def wrap(s, size, kind, maxw):
    f = font(size, kind)
    out, line = [], ""
    for w in s.split():
        trial = (line + " " + w).strip()
        if f.getlength(trial) > maxw and line:
            out.append(line)
            line = w
        else:
            line = trial
    return out + [line]


def put(canvas, sprite, x, y, scale=1.0, alpha=1.0):
    if scale <= 0.01 or alpha <= 0.01:
        return
    if scale != 1.0:
        sprite = sprite.resize((max(1, int(sprite.width * scale)), max(1, int(sprite.height * scale))), Image.BILINEAR)
    if alpha < 1.0:
        sprite = sprite.copy()
        sprite.putalpha(sprite.getchannel("A").point(lambda v: int(v * alpha)))
    x, y = int(x), int(y)
    sx, sy = max(0, -x), max(0, -y)
    if sx >= sprite.width or sy >= sprite.height or x >= W or y >= H:
        return
    canvas.alpha_composite(sprite, (max(0, x), max(0, y)), (sx, sy, min(sprite.width, W - x), min(sprite.height, H - y)))


def putc(canvas, sprite, cx, cy, scale=1.0, alpha=1.0):
    put(canvas, sprite, cx - sprite.width * scale / 2, cy - sprite.height * scale / 2, scale, alpha)


def gradient(c1, c2):
    key = ("g", c1, c2)
    if key not in _cache:
        c1v, c2v = np.array(rgb(c1), dtype=np.float32), np.array(rgb(c2), dtype=np.float32)
        ramp = np.linspace(0, 1, H, dtype=np.float32)[:, None]
        col = (c1v * (1 - ramp) + c2v * ramp).astype(np.uint8)
        _cache[key] = Image.fromarray(np.repeat(col[:, None, :], W, axis=1), "RGB").convert("RGBA")
    return _cache[key].copy()


def shade():
    if "shade" not in _cache:
        al = np.zeros(H, dtype=np.float32)
        al[:520] = np.linspace(0.72, 0.0, 520)
        al[760:1300] = np.maximum(al[760:1300], np.concatenate([np.linspace(0, 0.75, 240), np.full(300, 0.75)]))
        al[1300:] = 0.75
        arr = np.zeros((H, W, 4), dtype=np.uint8)
        arr[:, :, 3] = (al * 255).astype(np.uint8)[:, None]
        _cache["shade"] = Image.fromarray(arr, "RGBA")
    return _cache["shade"]


def rounded(w, h, r, fill):
    key = ("r", w, h, r, fill)
    if key not in _cache:
        im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        ImageDraw.Draw(im).rounded_rectangle((0, 0, w - 1, h - 1), radius=r, fill=fill)
        _cache[key] = im
    return _cache[key]


def media(name):
    key = ("m", name)
    if key in _cache:
        return _cache[key]
    path = os.path.join(ASSETS, name)
    if name.endswith(".mp4"):
        p = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", path]))["streams"][0]
        buf = subprocess.check_output(["ffmpeg", "-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        n = len(buf) // (p["width"] * p["height"] * 3)
        fr = [Image.frombytes("RGB", (p["width"], p["height"]), buf[k * p["width"] * p["height"] * 3:(k + 1) * p["width"] * p["height"] * 3]) for k in range(n)]
        _cache[key] = fr + fr[-2:0:-1]
    else:
        _cache[key] = [Image.open(path).convert("RGB")]
    return _cache[key]


def cover(img, zoom=1.0, ox=0.0, oy=0.0):
    iw, ih = img.size
    s = max(W / iw, H / ih) * zoom
    cw, ch = W / s, H / s
    x0, y0 = (iw - cw) / 2 + ox, (ih - ch) / 2 + oy
    return img.resize((W, H), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch)).convert("RGBA")


def floaters(c, t, chars):
    for k in range(9):
        sp = emoji(chars[k % len(chars)], 96)
        x = (k * 263 + 90) % (W - 100)
        y = H * 0.62 - ((t * (70 + 13 * k) + k * 310) % (H * 0.7)) + 60
        put(c, sp, x + 24 * math.sin(t * 1.3 + k), y, 1.0, 0.28)


def lines_block(c, rows, y, tl, stagger=0.0):
    for k, sp in enumerate(rows):
        s = back((tl - stagger * k) / 0.26)
        putc(c, sp, W / 2, y + sp.height / 2, s)
        y += sp.height - 8
    return y


def scene_meme(sc, tl, t):
    fr = media(sc["bg"])
    if len(fr) > 1:
        c = cover(fr[int(tl * 24) % len(fr)], sc.get("zoom", 1.0), oy=sc.get("oy", 0))
    else:
        jolt = max(0.0, 1 - tl / 0.3)
        c = cover(fr[0], sc.get("zoom", 1.02) + 0.09 * tl / max(sc["dur"], 0.1) + 0.05 * jolt, ox=14 * jolt * math.sin(tl * 60), oy=sc.get("oy", 0))
    c.alpha_composite(shade())
    y = 175
    if sc.get("top"):
        rows = [text(x, 124, "impact", stroke=10) for x in wrap(sc["top"].upper(), 124, "impact", W - 110)]
        y = lines_block(c, rows, y, tl)
    if sc.get("timer"):
        v = int(min(1.0, tl / max(sc["dur"] - 0.2, 0.1)) * sc["timer"]["to"])
        box = rounded(430, 150, 40, (0, 0, 0, 215)).copy()
        d = ImageDraw.Draw(box)
        d.ellipse((34, 57, 70, 93), fill=RED if int(t * 3) % 2 else (90, 20, 20))
        d.text((96, 14), "%02d:%02d" % (v // 60, v % 60), font=font(100), fill=(255, 255, 255))
        putc(c, box, W / 2, y + 110, back(tl / 0.3))
    if sc.get("bottom"):
        b = sc["bottom"]
        rows = [text(x, 112, "impact", fill=YELLOW if b.get("yellow", True) else (255, 255, 255), stroke=10) for x in wrap(b["text"].upper(), 112, "impact", W - 110)]
        total = sum(r.height - 8 for r in rows)
        lines_block(c, rows, CONTENT_BOTTOM - total, tl - b["tl"])
    return c


def scene_kinetic(sc, tl, t):
    bg = sc.get("bg", ["#2F5BFF", "#0d1440"])
    c = gradient(bg[0], bg[1])
    floaters(c, t, sc.get("floaters", ["✨"]))
    y = 200
    ems = [e for e in sc.get("emojis", []) if tl >= e["tl"]]
    if ems:
        e = ems[-1]
        k = back((tl - e["tl"]) / 0.3)
        putc(c, emoji(e["e"], 250), W / 2, y + 125 + 10 * math.sin(t * 5), k)
        y += 270
    for ln in sc.get("lines", []):
        sp = text(ln["text"], ln.get("size", 150), fill=rgb(ln.get("color", "white")), shadow=8, maxw=W - 120)
        k = back((tl - ln["tl"]) / 0.26)
        if tl >= ln["tl"]:
            putc(c, sp, W / 2, y + sp.height / 2, k)
        y += sp.height - 6
    return c


def scene_list(sc, tl, t):
    bg = sc.get("bg", ["#2F5BFF", "#0d1440"])
    c = gradient(bg[0], bg[1])
    floaters(c, t, [it["emoji"] for it in sc["items"]])
    d = 150
    title = text(sc["title"], 96, shadow=6, maxw=W - 120 - d - 30)
    tw = d + 30 + title.width
    x0 = (W - tw) / 2
    k = back(tl / 0.28)
    badge = Image.new("RGBA", (d, d), (0, 0, 0, 0))
    bd = ImageDraw.Draw(badge)
    bd.ellipse((0, 0, d - 1, d - 1), fill=(255, 255, 255))
    nf = font(104)
    bd.text(((d - nf.getlength(sc["n"])) / 2, 6), sc["n"], font=nf, fill=ACCENT)
    putc(c, badge, x0 + d / 2, 300, k)
    put(c, title, x0 + d + 30, 300 - title.height / 2, 1.0, ease(tl / 0.2))
    n = len(sc["items"])
    ch = 190 if n <= 3 else 150
    y = 440
    for it in sc["items"]:
        if tl >= it["tl"]:
            k = back((tl - it["tl"]) / 0.28)
            card = rounded(W - 120, ch - 24, 44, (255, 255, 255, 250)).copy()
            card.alpha_composite(emoji(it["emoji"], ch - 70), (34, 23))
            lab = text(it["text"], 80, fill=INK, maxw=W - 120 - ch - 40)
            card.alpha_composite(lab, (ch + 4, (ch - 24 - lab.height) // 2))
            putc(c, card, W / 2, y + (ch - 24) / 2, k)
        y += ch
    if sc.get("note"):
        putc(c, text(sc["note"], 40, "bold", fill=(225, 230, 255), maxw=W - 120), W / 2, 1062)
    return c


def scene_chat(sc, tl, t):
    c = gradient("#171a24", "#07080c")
    head = rounded(620, 96, 48, (255, 255, 255, 28)).copy()
    hd = ImageDraw.Draw(head)
    hd.ellipse((34, 32, 66, 64), fill=RED if int(t * 2) % 2 else (110, 30, 30))
    hd.text((88, 18), sc.get("title", "CALL TRANSCRIPT").upper(), font=font(46), fill=(255, 255, 255))
    put(c, head, 60, 202)
    y = 340
    for bub in sc["bubbles"]:
        rows = wrap(bub["text"], 54, "bold", 640)
        bw = int(max(font(54, "bold").getlength(r) for r in rows)) + 76
        bh = len(rows) * 68 + 52
        left = bub["side"] == "L"
        if tl >= bub["tl"]:
            sp = rounded(bw, bh, 44, (236, 236, 242, 255) if left else ACCENT + (255,)).copy()
            sd = ImageDraw.Draw(sp)
            for r, row in enumerate(rows):
                sd.text((38, 24 + r * 68), row, font=font(54, "bold"), fill=INK if left else (255, 255, 255))
            k = back((tl - bub["tl"]) / 0.24)
            lab = text(bub.get("who", "THEM" if left else "YOUR AI"), 34, "bold", fill=(150, 156, 172))
            x = 60 if left else W - 60 - bw
            put(c, lab, x + (8 if left else bw - lab.width - 8), y, 1.0, k)
            put(c, sp, x + (0 if left else bw * (1 - k)), y + 48 + bh * (1 - k) / 2, k)
        y += bh + 66
    if sc.get("stamp") and tl >= sc["stamp"]["tl"]:
        key = ("stamp", sc["stamp"]["text"])
        if key not in _cache:
            tx = text(sc["stamp"]["text"].upper(), 170, fill=RED)
            sp = Image.new("RGBA", (tx.width + 90, tx.height + 50), (0, 0, 0, 0))
            ImageDraw.Draw(sp).rounded_rectangle((8, 8, sp.width - 9, sp.height - 9), radius=30, outline=RED, width=16)
            sp.alpha_composite(tx, (45, 25))
            _cache[key] = sp.rotate(13, expand=True, resample=Image.BICUBIC)
        x = (tl - sc["stamp"]["tl"]) / 0.16
        putc(c, _cache[key], 872, 258, 1.3 - 0.82 * ease(x), min(1.0, x * 1.5))
    return c


def scene_call(sc, tl, t):
    c = gradient(sc.get("bg", ["#3b1d60", "#0b0614"])[0], sc.get("bg", ["#3b1d60", "#0b0614"])[1])
    sx = 10 * math.sin(t * 46) * (1 if int(t * 1.6) % 2 == 0 else 0)
    d = ImageDraw.Draw(c)
    cx, cy = W / 2 + sx, 500
    for k in range(3):
        ph = (t * 0.9 + k / 3) % 1
        r = 170 + 190 * ph
        d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(255, 255, 255, int(120 * (1 - ph))), width=6)
    d.ellipse((cx - 165, cy - 165, cx + 165, cy + 165), fill=(255, 255, 255))
    putc(c, emoji(sc.get("emoji", "😭"), 230), cx, cy)
    putc(c, text(sc["name"], 170, shadow=8, maxw=W - 120), cx, 790, back(tl / 0.25))
    putc(c, text(sc.get("subtitle", "incoming call…"), 58, "bold", fill=(200, 200, 215)), cx, 905)
    for bx, col in ((300, (235, 60, 60)), (780, (60, 200, 100))):
        d.ellipse((bx - 75 + sx, 960, bx + 75 + sx, 1110 - 40 + 40), fill=col)
        putc(c, emoji("📞", 84), bx + sx, 1035)
    return c


def scene_wave(sc, tl, t):
    c = gradient("#12141c", "#050609")
    putc(c, text(sc["title"], 120, shadow=6, maxw=W - 120), W / 2, 270, back(tl / 0.26))
    d = ImageDraw.Draw(c)
    for r, (label, col) in enumerate(sc["rows"]):
        cy = 560 + r * 290
        putc(c, text(label, 60, fill=rgb(col)), W / 2, cy - 130)
        n, bw, gap = 34, 18, 10
        x0 = (W - n * (bw + gap)) / 2
        for k in range(n):
            h = (0.18 + 0.82 * abs(math.sin(k * 0.71 + t * 7)) * abs(math.sin(k * 0.23 + t * 2.3))) * 92
            d.rounded_rectangle((x0 + k * (bw + gap), cy - h, x0 + k * (bw + gap) + bw, cy + h), radius=9, fill=rgb(col))
    if sc.get("sub") and tl >= sc["sub"]["tl"]:
        putc(c, text(sc["sub"]["text"], 92, fill=YELLOW, shadow=6, maxw=W - 120), W / 2, 1040, back((tl - sc["sub"]["tl"]) / 0.26))
    return c


def scene_shot(sc, tl, t):
    bg = sc.get("bg", ["#1b2250", "#070914"])
    c = gradient(bg[0], bg[1])
    putc(c, text(sc["header"].upper(), 104, shadow=6, maxw=W - 120), W / 2, 250, back(tl / 0.26))
    live = [x for x in sc["shots"] if tl >= x["tl"]] or sc["shots"][:1]
    cur = live[-1]
    age = tl - cur["tl"] if tl >= cur["tl"] else tl
    img = media(cur["img"])[0]
    cw, chh = 800, 640
    scale = cw / img.width
    span = max(0, img.height * scale - chh)
    off = min(span, cur.get("from", 0) * scale + age * cur.get("speed", 55))
    view = img.resize((cw, chh), Image.BILINEAR, box=(0, off / scale, img.width, (off + chh) / scale)).convert("RGBA")
    view.putalpha(rounded(cw, chh, 40, (255, 255, 255, 255)).getchannel("A"))
    frame = rounded(cw + 24, chh + 24, 50, (255, 255, 255, 255)).copy()
    frame.alpha_composite(view, (12, 12))
    k = back(age / 0.26)
    putc(c, frame, W / 2 + (1 - k) * 140, 670, 0.9 + 0.1 * k)
    name = text(cur["name"], 76, maxw=520)
    pill = rounded(name.width + 64, name.height + 22, 30, ACCENT + (255,)).copy()
    pill.alpha_composite(name, (32, 11))
    put(c, pill, 60, 318 - 34, k)
    tags = [x for x in sc.get("tags", []) if tl >= x["tl"]]
    if tags:
        tg = tags[-1]
        tx = text(tg["text"], 64, fill=INK, maxw=W - 200)
        tp = rounded(tx.width + 64, tx.height + 24, (tx.height + 24) // 2, YELLOW + (255,)).copy()
        tp.alpha_composite(tx, (32, 12))
        putc(c, tp, W / 2, 1045, back((tl - tg["tl"]) / 0.26))
    return c


def circle_mask(d):
    key = ("mask", d)
    if key not in _cache:
        m = Image.new("L", (d * 3, d * 3), 0)
        ImageDraw.Draw(m).ellipse((0, 0, d * 3 - 1, d * 3 - 1), fill=255)
        _cache[key] = m.resize((d, d), Image.LANCZOS)
    return _cache[key]


def track_faces():
    sw, sh, every = 360, 640, 3
    buf = subprocess.check_output(["ffmpeg", "-v", "error", "-i", SRC, "-vf", f"select='not(mod(n\\,{every}))',scale={sw}:{sh}", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-"])
    det = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    pts = []
    for k in range(len(buf) // (sw * sh)):
        g = np.frombuffer(buf, dtype=np.uint8, count=sw * sh, offset=k * sw * sh).reshape(sh, sw)
        found = det.detectMultiScale(g, 1.1, 6, minSize=(80, 80))
        if len(found):
            x, y, w, h = max(found, key=lambda f: f[2] * f[3])
            pts.append((k * every, (x + w / 2) / sw, (y + h / 2) / sh, w / sw))
    total = int(SRC_DUR * FPS) + 8
    if len(pts) < 5:
        fx, fy, fs = cfg.get("face", [0.5, 0.37, 0.58])
        return np.full(total, fx), np.full(total, fy), fs, 0
    arr = np.array(pts)
    med = np.median(arr[:, 3])
    arr = arr[np.abs(arr[:, 3] - med) < med * 0.35]
    idx = np.arange(total)
    kern = np.ones(15) / 15
    smooth = lambda v: np.convolve(np.pad(np.interp(idx, arr[:, 0], v), 7, mode="edge"), kern, mode="valid")
    return smooth(arr[:, 1]), smooth(arr[:, 2] + 0.04 * arr[:, 3] * sw / sh), float(np.median(arr[:, 3])) * 2.05, len(arr)


FACE_X, FACE_Y, FACE_SIDE, FACE_HITS = track_faces()


def emma_circle(c, frame, seg, tl, src):
    side = FACE_SIDE * W * (0.94 if seg % 2 else 1.0)
    cx = min(max(FACE_X[src] * W, side / 2), W - side / 2)
    cy = min(max(FACE_Y[src] * H, side / 2), H - side / 2)
    box = (cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2)
    face = frame.resize((CIRCLE_D, CIRCLE_D), Image.BILINEAR, box=box).convert("RGBA")
    face.putalpha(circle_mask(CIRCLE_D))
    ring = CIRCLE_D + 28
    base = Image.new("RGBA", (ring, ring), (0, 0, 0, 0))
    bd = ImageDraw.Draw(base)
    bd.ellipse((0, 0, ring - 1, ring - 1), fill=ACCENT + (255,))
    bd.ellipse((6, 6, ring - 7, ring - 7), fill=(255, 255, 255, 255))
    base.alpha_composite(face, (14, 14))
    putc(c, base, W / 2, CIRCLE_CY, back(tl / 0.25) if tl < 0.25 else 1.0)


def scene_emma(sc, tl, t, frame, seg):
    z = 1.1 if seg % 2 else 1.0
    if z != 1.0:
        cw, ch = W / z, H / z
        x0 = min(max(W / 2 - cw / 2, 0), W - cw)
        y0 = min(max(H * 0.36 - ch / 2, 0), H - ch)
        frame = frame.resize((W, H), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch))
    c = frame.convert("RGBA")
    if sc.get("lower"):
        a, b = sc["lower"]
        ta = text(a, 92, maxw=W - 200)
        box = rounded(ta.width + 56, ta.height + 20, 26, ACCENT + (255,)).copy()
        box.alpha_composite(ta, (28, 10))
        putc(c, box, W / 2, 1240, back(tl / 0.3))
        tb = text(b, 52, "bold", fill=INK, maxw=W - 220)
        pill = rounded(tb.width + 60, tb.height + 18, (tb.height + 18) // 2, (255, 255, 255, 248)).copy()
        pill.alpha_composite(tb, (30, 9))
        putc(c, pill, W / 2, 1350, back((tl - 0.14) / 0.3))
    return c


def captions(c, t, y, size):
    d = ImageDraw.Draw(c)
    f = font(size)
    for g in groups:
        if g[0]["s"] - 0.03 <= t < g[-1]["hold"]:
            txt = [re.sub(r"[.,:]+$", "", w["w"]).upper() for w in g]
            widths = [f.getlength(x) for x in txt]
            sp = f.getlength(" ")
            rows = [list(range(len(txt)))]
            if sum(widths) + sp * (len(txt) - 1) > W - 110 and len(txt) > 1:
                rows = [list(range(0, len(txt) - 1)), [len(txt) - 1]]
            yy = y + (1 - ease((t - g[0]["s"]) / 0.1)) * 16
            for ln in rows:
                lw = sum(widths[i] for i in ln) + sp * (len(ln) - 1)
                x = (W - lw) / 2
                for i in ln:
                    live = g[i]["s"] <= t
                    now = g[i]["s"] <= t < (g[i + 1]["s"] if i + 1 < len(g) else g[-1]["hold"])
                    d.text((x, yy), txt[i], font=f, fill=YELLOW if now else ((255, 255, 255) if live else (255, 255, 255, 150)), stroke_width=10, stroke_fill=(0, 0, 0, 255))
                    x += widths[i] + sp
                yy += size + 18
            return


HANDLE = None


def handle():
    global HANDLE
    if HANDLE is None:
        tx = text("@emmasaitechtips", 38, "bold")
        HANDLE = rounded(tx.width + 48, tx.height + 16, (tx.height + 16) // 2, (0, 0, 0, 150)).copy()
        HANDLE.alpha_composite(tx, (24, 8))
    return HANDLE


RENDER = {"meme": scene_meme, "kinetic": scene_kinetic, "list": scene_list, "chat": scene_chat, "call": scene_call, "wave": scene_wave, "shot": scene_shot}
seg_of, flat = [], []
for n, (fs, fe) in enumerate(frames_keep):
    for f in range(fs, fe):
        flat.append(f)
        seg_of.append(n)
wanted = {f: k for k, f in enumerate(flat)}

out_audio = []
for fs, fe in frames_keep:
    sl = audio[int(fs / FPS * SR):int(fe / FPS * SR)].copy()
    fade = min(len(sl) // 2, int(SR * 0.004))
    if fade:
        sl[:fade] *= np.linspace(0, 1, fade)
        sl[-fade:] *= np.linspace(1, 0, fade)
    out_audio.append(sl)
mix = np.concatenate(out_audio)
mix = np.pad(mix, (0, max(0, int(DUR * SR) + SR - len(mix))))
rng = np.random.default_rng(7)


def add(sound, at, gain):
    i = int(at * SR)
    if 0 <= i < len(mix) - len(sound):
        mix[i:i + len(sound)] += sound * gain


n_w = int(SR * 0.24)
noise = np.convolve(rng.standard_normal(n_w + 60), np.ones(60) / 60, mode="valid")[:n_w]
whoosh = noise / np.abs(noise).max() * np.hanning(n_w)
n_p = int(SR * 0.07)
tt = np.arange(n_p) / SR
pop = np.sin(2 * np.pi * (900 - 5200 * tt) * tt) * np.exp(-tt * 55)
if cfg.get("sfx", True):
    for sc in scenes[1:]:
        add(whoosh, sc["t"] - 0.06, 0.16)
    for p in pops:
        add(pop, p, 0.14)
mix = mix[:int(DUR * SR)]
peak = float(np.abs(mix).max())
if peak > 0.98:
    mix = mix / peak * 0.98
wav_path = OUT + ".wav"
with wave.open(wav_path, "wb") as wf:
    wf.setnchannels(1)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes((mix * 32767).astype(np.int16).tobytes())

dec = subprocess.Popen(["ffmpeg", "-v", "error", "-i", SRC, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
enc = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", pr["r_frame_rate"], "-i", "-", "-i", wav_path, "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-crf", "18", "-preset", "fast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", OUT], stdin=subprocess.PIPE)
size, idx = W * H * 3, 0
while True:
    buf = dec.stdout.read(size)
    if len(buf) < size:
        break
    k = wanted.get(idx)
    idx += 1
    if k is None:
        continue
    t = k / FPS
    frame = Image.frombytes("RGB", (W, H), buf)
    sc = next(s for s in reversed(scenes) if s["t"] <= t + 1e-6)
    tl = t - sc["t"]
    if sc["type"] == "emma":
        c = scene_emma(sc, tl, t, frame, seg_of[k])
        captions(c, t, 1455 if sc.get("lower") else int(H * 0.75), 90)
    else:
        c = RENDER[sc["type"]](sc, tl, t)
        emma_circle(c, frame, seg_of[k], tl if scenes.index(sc) == 0 or scenes[scenes.index(sc) - 1]["type"] == "emma" else 9, idx - 1)
        captions(c, t, CAP_Y_GFX, 84)
    if tl < 0.1 and sc is not scenes[0]:
        c.alpha_composite(Image.new("RGBA", (W, H), (255, 255, 255, int(150 * (1 - tl / 0.1)))))
    put(c, handle(), 48, 96)
    ImageDraw.Draw(c).rectangle((0, H - 12, int(W * t / DUR), H), fill=ACCENT)
    enc.stdin.write(c.convert("RGB").tobytes())
enc.stdin.close()
enc.wait()
os.remove(wav_path)
print(json.dumps({"out": OUT, "source_s": round(SRC_DUR, 2), "edited_s": round(DUR, 2), "cuts": len(frames_keep) - 1, "face_hits": FACE_HITS, "face_side": round(FACE_SIDE, 3), "scenes": [[s["type"], round(s["t"], 2)] for s in scenes]}))
