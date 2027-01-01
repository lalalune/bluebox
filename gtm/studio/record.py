"""Record talking takes, still images and short loops with fal.ai.

  FAL_KEY=... python3 record.py <jobs.json> <out_dir>

jobs.json:
  {"base":   "text put in front of every take's prompt: who the host is and how the shot looks",
   "takes":  {"name": {"image": "path or URL of the start frame", "seconds": 42,
                       "direction": "how she plays it", "script": "the exact words she says"}},
   "images": {"name": "prompt for a still image"},
   "loops":  {"name": {"image": "prompt for its first frame", "motion": "prompt for 4 silent seconds"}}}

Writes <out_dir>/<name>.mp4 or .png and skips whatever is already there, so a run can be repeated.
"""
import concurrent.futures as cf, json, mimetypes, os, sys, time, urllib.error, urllib.request

KEY = os.environ.get("FAL_KEY") or sys.exit("set FAL_KEY")
HEAD = {"Authorization": "Key " + KEY, "Content-Type": "application/json"}
VIDEO = "https://queue.fal.run/alibaba/happy-wan/prime/image-to-video"
IMAGE = "https://fal.run/fal-ai/nano-banana-pro"
FRAME = " Upright vertical 9:16 photo, full-bleed, no text, no captions, no borders, no watermarks."


def call(url, body=None, tries=6):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=json.dumps(body).encode() if body else None, headers=HEAD)
            return json.load(urllib.request.urlopen(req, timeout=300))
        except urllib.error.HTTPError as e:
            msg = e.read()[:200]
            if e.code in (403, 429, 500, 502, 503) and i < tries - 1:
                print("retry", e.code, msg, flush=True)
                time.sleep(8)
                continue
            raise RuntimeError(f"{e.code} {msg}")


def hosted(image):
    if image.startswith("http"):
        return image
    kind = mimetypes.guess_type(image)[0] or "image/png"
    slot = call("https://rest.alpha.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3",
                {"file_name": os.path.basename(image), "content_type": kind})
    req = urllib.request.Request(slot["upload_url"], data=open(image, "rb").read(), method="PUT", headers={"Content-Type": kind})
    urllib.request.urlopen(req, timeout=300)
    return slot["file_url"]


def still(out, name, prompt):
    path = os.path.join(out, name + ".png")
    if not os.path.exists(path):
        url = call(IMAGE, {"prompt": prompt + FRAME, "aspect_ratio": "9:16", "num_images": 1})["images"][0]["url"]
        urllib.request.urlretrieve(url, path)
        print("image", name, flush=True)
    return path


def main():
    jobs, out = json.load(open(sys.argv[1])), sys.argv[2]
    os.makedirs(out, exist_ok=True)
    loops = jobs.get("loops", {})
    stills = {**jobs.get("images", {}), **{n: l["image"] for n, l in loops.items()}}
    with cf.ThreadPoolExecutor(5) as ex:
        list(ex.map(lambda kv: still(out, *kv), stills.items()))
    videos = {}
    for n, t in jobs.get("takes", {}).items():
        prompt = f'{jobs.get("base", "")} {t.get("direction", "")} She says: "{t["script"]}"'.strip()
        videos[n] = (t["image"], {"prompt": prompt, "resolution": t.get("resolution", "1080p"), "aspect_ratio": "9:16",
                                  "duration": t["seconds"], "audio": True})
    for n, l in loops.items():
        videos["loop_" + n] = (os.path.join(out, n + ".png"), {"prompt": l["motion"], "resolution": "720p",
                                                              "aspect_ratio": "9:16", "duration": 4, "audio": False})
    waiting = {}
    for n, (image, body) in videos.items():
        ticket = os.path.join(out, n + ".req.json")
        if os.path.exists(os.path.join(out, n + ".mp4")):
            continue
        if not os.path.exists(ticket):
            json.dump(call(VIDEO, {**body, "start_image_url": hosted(image)}), open(ticket, "w"))
            print("queued", n, flush=True)
        waiting[n] = json.load(open(ticket))
    start = time.time()
    while waiting and time.time() - start < 3000:
        time.sleep(12)
        for n, d in list(waiting.items()):
            try:
                state = call(d["status_url"])
            except Exception as e:
                print(n, "status", e, flush=True)
                continue
            if state["status"] == "COMPLETED":
                try:
                    urllib.request.urlretrieve(call(d["response_url"], tries=1)["video"]["url"], os.path.join(out, n + ".mp4"))
                    print("done", n, flush=True)
                except Exception as e:
                    print("FAILED", n, e, flush=True)
                    os.remove(os.path.join(out, n + ".req.json"))
                del waiting[n]
    print("pending", list(waiting))


if __name__ == "__main__":
    main()
