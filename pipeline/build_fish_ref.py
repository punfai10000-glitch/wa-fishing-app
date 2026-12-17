"""Reference fingerprints for the on-phone fish AI (Chloe, 17 Dec: a western talma photo came back as striped catfish).

Matching a photo against species *names* fails for species the AI has never read about. This compares it with real
photos instead: for every species in data/species.json, up to 8 research-grade iNaturalist photos (Australian first)
are run through the same model the phone uses (CLIP ViT-B/32, openai/clip-vit-base-patch32), and only the resulting
512-number fingerprints are saved (int8) to data/fish-ref.json. No photos are stored or redistributed.

The phone looks at a photo twice (padded to a square = whole fish, and the centre square), so references are made the
same way. A small classifier (logistic regression) is trained on the fingerprints and its weights are saved too:
it beat nearest-photo matching in cross-validation (17 Dec: 31% vs 22% top-1 with 8 photos a species).
Runs in GitHub Actions (.github/workflows/fish-ref.yml), ~1 h.
"""
import base64, io, json, sys, time
import numpy as np, requests, torch
from concurrent.futures import ThreadPoolExecutor
from sklearn.linear_model import LogisticRegression
from PIL import Image
from transformers import CLIPModel, CLIPProcessor

MODEL = "openai/clip-vit-base-patch32"
PER = 60   # Chloe, 17 Dec: "right about half the time" — more real photos per species (was 30)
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
    # exact name, else a taxon whose old name (synonym) matched, e.g. a species moved to a new genus
    return next((t for t in res if t["name"].lower() == low), None) or next((t for t in res if (t.get("matched_term") or "").lower() == low), None)

def photo_urls(tid):
    urls, seen = [], set()
    for place in (AUSTRALIA, None):
        p = dict(taxon_id=tid, quality_grade="research", photos="true", per_page=80, order_by="votes")
        if place: p["place_id"] = place
        for o in api("observations", **p)["results"]:
            if o["id"] in seen or not o.get("photos"): continue
            seen.add(o["id"]); urls.append(o["photos"][0]["url"].replace("/square.", "/medium."))
            if len(urls) >= PER: return urls
    return urls

def squared(im):
    n = max(im.size); bg = Image.new("RGB", (n, n), (127, 127, 127))
    bg.paste(im, ((n - im.width) // 2, (n - im.height) // 2)); return bg

# the same three looks the phone takes (js/fishai-worker.js): whole fish padded to a square, the middle square, and the
# padded square mirrored (fish face either way)
NV = 3
def views(im):
    sq = squared(im)
    return (sq, im, sq.transpose(Image.FLIP_LEFT_RIGHT))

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
        def load(u):
            try: return Image.open(io.BytesIO(S.get(u, timeout=60).content)).convert("RGB")
            except Exception as e: print("  photo failed", u, e); return None
        with ThreadPoolExecutor(8) as ex: ims = [im for im in ex.map(load, urls) if im is not None]
        embs = []
        if ims:
            with torch.no_grad():
                px = proc(images=[x for im in ims for x in views(im)], return_tensors="pt")["pixel_values"]
                # vision tower + projection directly (newer transformers return an output object from get_image_features)
                f = torch.nn.functional.normalize(model.visual_projection(model.vision_model(pixel_values=px).pooler_output), dim=-1)
                f = torch.nn.functional.normalize(f.view(len(ims), NV, -1).mean(1), dim=-1)
            embs = list(f.numpy())
        if not embs: missing.append(s["id"]); print(s["id"], "no photos"); continue
        out.append({"id": s["id"], "n": len(embs), "taxon": t["id"]}); rows.extend(embs)
        print(s["id"], len(embs))
    E = np.stack(rows).astype("f4")
    lab = np.concatenate([[i] * o["n"] for i, o in enumerate(out)])
    # how well it does on photos it didn't learn from (printed in the job log)
    from sklearn.model_selection import StratifiedKFold
    ok = np.isin(lab, [i for i, o in enumerate(out) if o["n"] >= 4]); t1 = t3 = 0
    for tr, te in StratifiedKFold(4, shuffle=True, random_state=0).split(E[ok], lab[ok]):
        m = LogisticRegression(C=50, max_iter=3000).fit(E[ok][tr], lab[ok][tr]); o = m.classes_[np.argsort(-m.predict_proba(E[ok][te]), 1)]
        t1 += (o[:, 0] == lab[ok][te]).sum(); t3 += (o[:, :3] == lab[ok][te][:, None]).any(1).sum()
    print(f"cross-validated: top-1 {t1 / ok.sum():.0%}, top-3 {t3 / ok.sum():.0%}")
    cv = {"top1": round(float(t1 / ok.sum()), 3), "top3": round(float(t3 / ok.sum()), 3), "photos": int(ok.sum())}
    clf = LogisticRegression(C=50, max_iter=3000).fit(E, lab)
    W = np.zeros((len(out), E.shape[1]), "f4"); b = np.zeros(len(out), "f4")
    W[clf.classes_] = clf.coef_; b[clf.classes_] = clf.intercept_
    wscale = (np.abs(W).max(1) / 127 + 1e-12).astype("f4")
    Wq = np.clip(np.rint(W / wscale[:, None]), -127, 127).astype("i1")
    b64 = lambda a: base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()
    json.dump({"v": 2, "model": MODEL, "dim": int(E.shape[1]), "made": time.strftime("%Y-%m-%d"),
               "source": "Classifier trained on research-grade iNaturalist photos (Australia first), CLIP ViT-B/32 fingerprints. Photos are not stored.",
               "cv": cv, "per_species": PER, "views": NV, "species": out, "missing": missing, "W": b64(Wq), "wscale": b64(wscale), "b": b64(b.astype("f4"))},
              open("data/fish-ref.json", "w"), separators=(",", ":"))
    print("species", len(out), "photos", len(rows), "missing", len(missing))
    if len(out) < len(species) * 0.5: sys.exit("too few species — not saving a thin file")

if __name__ == "__main__":
    main()
