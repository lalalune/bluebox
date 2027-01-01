"""Find real media for a video and record where each file came from.

  research.py <assets_dir> shot    <name> <url> [--desktop] [--tall N]
  research.py <assets_dir> commons <name> <query> [--pick N]
  research.py <assets_dir> meme    <name> <query> [--pick N]
  research.py <assets_dir> gif     <name> <query> [--pick N]     GIPHY_API_KEY
  research.py <assets_dir> stock   <name> <query> [--pick N]     PEXELS_API_KEY
  research.py <assets_dir> search  commons|meme|gif|stock <query>

Every download adds an entry to <assets_dir>/sources.json with the page it came
from, the author and the licence, so a person can check the rights before posting.
"""
import json, os, subprocess, sys, urllib.parse, urllib.request

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
UA = {"User-Agent": "studio-research/1.0"}


def get(url, headers=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    return urllib.request.urlopen(req, timeout=60).read()


def api(url, headers=None):
    return json.loads(get(url, headers))


def note(assets, name, file, **meta):
    path = os.path.join(assets, "sources.json")
    data = json.load(open(path)) if os.path.exists(path) else {}
    data[name] = {"file": file, **meta}
    json.dump(data, open(path, "w"), ensure_ascii=False, indent=1)
    print(json.dumps(data[name], ensure_ascii=False))


def save(assets, name, url, ext):
    file = name + ext
    open(os.path.join(assets, file), "wb").write(get(url))
    return file


def to_mp4(assets, file, name):
    out = name + ".mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", os.path.join(assets, file), "-an", "-vf",
                    "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "yuv420p", os.path.join(assets, out)], check=True)
    if file != out:
        os.remove(os.path.join(assets, file))
    return out


def find_commons(query):
    q = urllib.parse.urlencode({"action": "query", "format": "json", "generator": "search", "gsrnamespace": 6,
                                "gsrsearch": query + " filetype:bitmap|drawing", "gsrlimit": 12, "prop": "imageinfo",
                                "iiprop": "url|extmetadata|size", "iiurlwidth": 1600})
    pages = api("https://commons.wikimedia.org/w/api.php?" + q).get("query", {}).get("pages", {})
    out = []
    for p in sorted(pages.values(), key=lambda p: p.get("index", 0)):
        ii = p["imageinfo"][0]
        md = ii.get("extmetadata", {})
        text = lambda k: __import__("re").sub("<[^>]+>", "", md.get(k, {}).get("value", "")).strip()
        out.append({"title": p["title"], "url": ii.get("thumburl") or ii["url"], "page": ii["descriptionurl"],
                    "licence": text("LicenseShortName"), "author": text("Artist")[:120], "size": [ii["width"], ii["height"]]})
    return out


def find_meme(query):
    words = query.lower().split()
    memes = api("https://api.imgflip.com/get_memes")["data"]["memes"]
    hits = [m for m in memes if all(w in m["name"].lower() for w in words)] or \
           [m for m in memes if any(w in m["name"].lower() for w in words)]
    return [{"title": m["name"], "url": m["url"], "page": "https://imgflip.com/memetemplate/" + str(m["id"]),
             "licence": "meme template: rights belong to the original owner, check before commercial use",
             "author": "", "size": [m["width"], m["height"]]} for m in hits[:12]]


def find_gif(query):
    key = os.environ.get("GIPHY_API_KEY")
    if not key:
        sys.exit("set GIPHY_API_KEY to search reaction GIFs")
    q = urllib.parse.urlencode({"api_key": key, "q": query, "limit": 12, "rating": "pg-13"})
    return [{"title": g["title"], "url": g["images"]["original"]["mp4"], "page": g["url"],
             "licence": "GIPHY: rights belong to the original owner, check before commercial use",
             "author": g.get("username", ""), "size": [int(g["images"]["original"]["width"]), int(g["images"]["original"]["height"])]}
            for g in api("https://api.giphy.com/v1/gifs/search?" + q)["data"]]


def find_stock(query):
    key = os.environ.get("PEXELS_API_KEY")
    if not key:
        sys.exit("set PEXELS_API_KEY to search stock video")
    q = urllib.parse.urlencode({"query": query, "per_page": 12, "orientation": "portrait"})
    out = []
    for v in api("https://api.pexels.com/videos/search?" + q, {"Authorization": key})["videos"]:
        f = sorted(v["video_files"], key=lambda f: abs((f.get("height") or 0) - 1280))[0]
        out.append({"title": v["url"].rstrip("/").split("/")[-1], "url": f["link"], "page": v["url"],
                    "licence": "Pexels licence", "author": v["user"]["name"], "size": [f.get("width"), f.get("height")]})
    return out


FIND = {"commons": find_commons, "meme": find_meme, "gif": find_gif, "stock": find_stock}


def shot(assets, name, url, desktop=False, tall=None):
    w, h = (1440, 900) if desktop else (540, 1170)
    file = name + ".png"
    subprocess.run([CHROME, "--headless=new", "--hide-scrollbars", f"--window-size={w},{int(tall or h)}",
                    "--virtual-time-budget=9000", f"--screenshot={os.path.join(assets, file)}", url],
                   check=True, capture_output=True, timeout=120)
    note(assets, name, file, provider="screenshot", page=url, licence="screenshot of a public page", author="")


def main():
    a = sys.argv[1:]
    opt = lambda k, d=None: a[a.index(k) + 1] if k in a else d
    assets, cmd = a[0], a[1]
    os.makedirs(assets, exist_ok=True)
    if cmd == "search":
        for i, r in enumerate(FIND[a[2]](a[3])):
            print(i, r["title"], r["size"], r["licence"], r["page"])
    elif cmd == "shot":
        shot(assets, a[2], a[3], "--desktop" in a, opt("--tall"))
    else:
        name, r = a[2], FIND[cmd](a[3])[int(opt("--pick", 0))]
        ext = os.path.splitext(urllib.parse.urlparse(r["url"]).path)[1].lower() or ".jpg"
        file = save(assets, name, r["url"], ext)
        if ext in (".gif", ".mp4", ".webm", ".mov"):
            file = to_mp4(assets, file, name)
        note(assets, name, file, provider=cmd, query=a[3], **{k: r[k] for k in ("title", "page", "licence", "author")})


if __name__ == "__main__":
    main()
