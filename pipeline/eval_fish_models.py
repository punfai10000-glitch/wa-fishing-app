"""Which AI tells WA fish apart better? (Chloe, 17 Dec: a WA dhufish photo came back as yellowfin bream, queen snapper
and Robinson's seabream; the right answer was #13.)

Same photos, same classifier, two models: the one the phone uses now (CLIP ViT-B/32, a general photo model) and
BioCLIP (ViT-B/16 trained on the TreeOfLife-10M wildlife photos, imageomics/bioclip). For each species, 20 research-grade
iNaturalist photos (Australia first), one look each (padded to a square). Prints cross-validated top-1/top-3 for both,
and how each does on the dhufish and its look-alikes. Nothing is saved to the app. Runs in GitHub Actions.
"""
import io, json, sys, time
import numpy as np, requests, torch
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
sys.path.insert(0, "pipeline")
from build_fish_ref import taxon, squared, S, api, AUSTRALIA   # same iNaturalist helpers as the real build

PER = 20
WATCH = ["wa_dhufish", "queen_snapper", "robinson_s_seabream", "western_yellowfin_bream", "pink_snapper", "tarwhine", "black_bream"]

def urls_for(tid):
    urls, seen = [], set()
    for place in (AUSTRALIA, None):
        p = dict(taxon_id=tid, quality_grade="research", photos="true", per_page=60, order_by="votes")
        if place: p["place_id"] = place
        for o in api("observations", **p)["results"]:
            if o["id"] in seen or not o.get("photos"): continue
            seen.add(o["id"]); urls.append(o["photos"][0]["url"].replace("/square.", "/medium."))
            if len(urls) >= PER: return urls
    return urls

def load(u):
    try: return squared(Image.open(io.BytesIO(S.get(u, timeout=60).content)).convert("RGB"))
    except Exception: return None

def main():
    species = json.load(open("data/species.json"))["species"]
    ims, lab, ids = [], [], []
    for s in species:
        try:
            t = taxon(s.get("scientific") or "")
            got = [im for im in ThreadPoolExecutor(8).map(load, urls_for(t["id"]) if t else []) if im is not None]
        except Exception as e:
            print("skip", s["id"], e); continue
        if len(got) < 4: continue
        ids.append(s["id"]); ims += got; lab += [len(ids) - 1] * len(got)
        print(s["id"], len(got), flush=True)
    lab = np.array(lab)
    print("species", len(ids), "photos", len(ims), flush=True)

    import open_clip
    from transformers import CLIPModel, CLIPProcessor
    clip = CLIPModel.from_pretrained("openai/clip-vit-base-patch32").eval(); cp = CLIPProcessor.from_pretrained("openai/clip-vit-base-patch32")
    bio, _, bp = open_clip.create_model_and_transforms("hf-hub:imageomics/bioclip"); bio.eval()

    def embed(fn, batch=64):
        out = []
        with torch.no_grad():
            for i in range(0, len(ims), batch):
                out.append(torch.nn.functional.normalize(fn(ims[i:i + batch]), dim=-1).numpy())
        return np.concatenate(out)
    E = {
        "CLIP ViT-B/32 (now)": embed(lambda b: clip.visual_projection(clip.vision_model(pixel_values=cp(images=b, return_tensors="pt")["pixel_values"]).pooler_output)),
        "BioCLIP ViT-B/16": embed(lambda b: bio.encode_image(torch.stack([bp(x) for x in b]))),
    }
    for name, X in E.items():
        t1 = t3 = 0; per = {w: [0, 0] for w in WATCH}
        for tr, te in StratifiedKFold(4, shuffle=True, random_state=0).split(X, lab):
            m = LogisticRegression(C=50, max_iter=3000).fit(X[tr], lab[tr])
            o = m.classes_[np.argsort(-m.predict_proba(X[te]), 1)]
            t1 += (o[:, 0] == lab[te]).sum(); t3 += (o[:, :3] == lab[te][:, None]).any(1).sum()
            for w in WATCH:
                if w in ids:
                    k = ids.index(w); sel = lab[te] == k
                    per[w][0] += (o[sel, 0] == k).sum(); per[w][1] += sel.sum()
        print(f"RESULT {name}: top-1 {t1 / len(lab):.0%}, top-3 {t3 / len(lab):.0%} ({len(lab)} photos, {len(ids)} species)")
        print("   look-alikes top-1:", ", ".join(f"{w} {a}/{n}" for w, (a, n) in per.items() if n), flush=True)

main()
