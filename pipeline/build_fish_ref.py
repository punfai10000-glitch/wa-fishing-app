"""Reference fingerprints for the on-phone fish AI (Chloe, 17 Dec: a western talma photo came back as striped catfish).

Matching a photo against species *names* fails for species the AI has never read about. This compares it with real
photos instead: for every species in data/species.json, up to 8 research-grade iNaturalist photos (Australian first)
are run through the same model the phone uses (CLIP ViT-B/32, openai/clip-vit-base-patch32), and only the resulting
512-number fingerprints are saved (int8) to data/fish-ref.json. No photos are stored or redistributed.

The phone looks at a photo twice (padded to a square = whole fish, and the centre square), so references are made the
same way. Runs in GitHub Actions (.github/workflows/fish-ref.yml), ~20 min.
"""
import base64, io, json, sys, time
import numpy as np, requests, torch
from PIL import Image
from transformers import CLIPModel, CLIPProcessor

MODEL = "openai/clip-vit-base-patch32"
PER = 8
UA = {"User-Agent": "wa-fishing-app/1.0 (https://github.com/punfai10000-glitch/wa-fishing-app; fish ID reference build)"}
AUSTRALIA = 6744
S = requests.Session(); S.headers.update(UA)

def api(path, **params):
    for attempt in range(4):
        r = S.get(f"https://api.inaturalist.org/v1/{path}", params=params, timeout=60)
        if r.status_code == 429: time.sleep(20 * (attempt + 1)); continue
        r.raise_for_status(); time.sleep(1.1)   # iNaturalist asks for about 1 request a second
        return r.json()
    raise RuntimeError("rate limited")

def taxon(sci):
    res = api("taxa", q=sci, per_page=10, is_active="true")["results"]
    low = sci.lower()
    return next((t for t in res if t["name"].lower() == low), None)

def photo_urls(tid):
    urls, seen = [], set()
    for place in (AUSTRALIA, None):
        p = dict(taxon_id=tid, quality_grade="research", photos="true", per_page=40, order_by="votes")
        if place: p["place_id"] = place
        for o in api("observations", **p)["results"]:
            if o["id"] in seen or not o.get("photos"): continue
            seen.add(o["id"]); urls.append(o["photos"][0]["url"].replace("/square.", "/medium."))
            if len(urls) >= PER: return urls
    return urls

def squared(im):
    n = max(im.size); bg = Image.new("RGB", (n, n), (127, 127, 127))
    bg.paste(im, ((n - im.width) // 2, (n - im.height) // 2)); return bg

def main():
    species = json.load(open("data/species.json"))["species"]
    model = CLIPModel.from_pretrained(MODEL).eval(); proc = CLIPProcessor.from_pretrained(MODEL)
    out, rows, missing = [], [], []
    for s in species:
        sci = (s.get("scientific") or "").strip()
        try:
            t = taxon(sci) if sci else None
            urls = photo_urls(t["id"]) if t else []
        except Exception as e:
            print("  iNat failed for", s["id"], e); urls = []
        embs = []
        for u in urls:
            try:
                im = Image.open(io.BytesIO(S.get(u, timeout=60).content)).convert("RGB")
                with torch.no_grad():
                    px = proc(images=[squared(im), im], return_tensors="pt")["pixel_values"]
                    # vision tower + projection directly (newer transformers return an output object from get_image_features)
                    f = model.visual_projection(model.vision_model(pixel_values=px).pooler_output)
                f = torch.nn.functional.normalize(f, dim=-1).mean(0)
                embs.append(torch.nn.functional.normalize(f, dim=0).numpy())
            except Exception as e:
                print("  photo failed", u, e)
        if not embs: missing.append(s["id"]); print(s["id"], "no photos"); continue
        out.append({"id": s["id"], "n": len(embs), "taxon": t["id"]}); rows.extend(embs)
        print(s["id"], len(embs))
    E = np.stack(rows).astype("f4")
    q = np.clip(np.rint(E * 127 / np.abs(E).max(1, keepdims=True)), -127, 127).astype("i1")
    scale = (np.abs(E).max(1) / 127).astype("f4")
    json.dump({"model": MODEL, "dim": int(E.shape[1]), "made": time.strftime("%Y-%m-%d"),
               "source": "Fingerprints of research-grade iNaturalist photos (Australia first), CLIP ViT-B/32. Photos are not stored.",
               "species": out, "missing": missing,
               "q": base64.b64encode(q.tobytes()).decode(), "scale": base64.b64encode(scale.tobytes()).decode()},
              open("data/fish-ref.json", "w"), separators=(",", ":"))
    print("species", len(out), "photos", len(rows), "missing", len(missing))
    if len(out) < len(species) * 0.5: sys.exit("too few species — not saving a thin file")

main()
