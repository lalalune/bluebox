"""YouTube-style article thumbnails: the host reacting in front of an over-the-top scene, with bold text.

  FAL_KEY=... python3 yt_thumbs.py <scenes.json> <likeness.png> <out_dir>

scenes.json: {"slug": {"scene": "what is behind her", "face": "her expression and pose", "lines": ["TOP", "BOTTOM"]}}
Writes <out_dir>/<slug>.jpg (1200x630) and <slug>.webp (600x315); keeps the untitled art in <out_dir>/art/.
"""
import concurrent.futures as cf, json, os, sys, urllib.request
from PIL import Image, ImageDraw, ImageFont
import record

AV = "/System/Library/Fonts/Avenir Next.ttc"
EDIT = "https://fal.run/fal-ai/nano-banana-pro/edit"
HEAVY = next((i for i in range(12) if ImageFont.truetype(AV, 20, index=i).getname()[1] == "Heavy"), 0)

WHO = sys.argv[4] if len(sys.argv) > 4 else ("woman from the reference image (same face, chestnut hair with curtain bangs, "
                                              "round tortoiseshell glasses)")


def art(out, slug, sc, ref):
    path = os.path.join(out, "art", slug + ".png")
    if not os.path.exists(path):
        prompt = ("A loud, high-contrast YouTube thumbnail photo, 16:9. The same " + WHO + " is large in the foreground on the RIGHT third, "
                  f"shoulders up, {sc['face']}, lit with a bright rim light, razor sharp. Behind them, filling the frame: {sc['scene']} "
                  "Saturated colour, dramatic lighting, exaggerated and funny, cinematic depth. Leave the LEFT half clear of faces. "
                  "No text, no letters, no logos, no watermarks, no borders.")
        url = record.call(EDIT, {"prompt": prompt, "image_urls": [ref], "aspect_ratio": "16:9", "num_images": 1})["images"][0]["url"]
        urllib.request.urlretrieve(url, path)
        print("art", slug, flush=True)
    return path


def title(path, out, slug, lines):
    im = Image.open(path).convert("RGB")
    w = 1200
    im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    top = max(0, (im.height - 630) // 2)
    im = im.crop((0, top, w, top + 630)).convert("RGBA")
    shade = Image.new("RGBA", im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(shade)
    for x in range(0, 760):
        d.line((x, 0, x, 630), fill=(0, 0, 0, int(150 * (1 - x / 760))))
    im.alpha_composite(shade)
    layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    size = 150
    while size > 70 and max(ImageFont.truetype(AV, size, index=HEAVY).getlength(s) for s in lines) > 640:
        size -= 6
    f = ImageFont.truetype(AV, size, index=HEAVY)
    y = 315 - len(lines) * size * 1.02 / 2
    for i, s in enumerate(lines):
        fill = (255, 226, 0) if i == len(lines) - 1 else (255, 255, 255)
        d.text((52 + 8, y + 10), s, font=f, fill=(0, 0, 0, 255), stroke_width=12, stroke_fill=(0, 0, 0, 255))
        d.text((52, y), s, font=f, fill=fill, stroke_width=12, stroke_fill=(0, 0, 0, 255))
        y += size * 1.02
    im.alpha_composite(layer.rotate(3, resample=Image.BICUBIC, center=(350, 315)))
    im = im.convert("RGB")
    im.save(os.path.join(out, slug + ".jpg"), quality=86, optimize=True)
    im.resize((600, 315), Image.LANCZOS).save(os.path.join(out, slug + ".webp"), quality=82)


def main():
    scenes, likeness, out = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3]
    os.makedirs(os.path.join(out, "art"), exist_ok=True)
    ref = record.hosted(likeness)
    with cf.ThreadPoolExecutor(5) as ex:
        paths = list(ex.map(lambda kv: art(out, kv[0], kv[1], ref), scenes.items()))
    for (slug, sc), path in zip(scenes.items(), paths):
        title(path, out, slug, sc["lines"])
    print(len(paths), "thumbnails")


if __name__ == "__main__":
    main()
