"""Switch the on-phone fish AI to BioCLIP (Chloe, 18 Dec: "improve the accuracy of the fish library").

The model comparison job (pipeline/eval_fish_models.py, 17 Dec) scored BioCLIP ViT-B/16 (imageomics/bioclip, MIT
licence, trained on the TreeOfLife-10M wildlife photos) at 57% right first / 75% in the top 3 on 6,507 iNaturalist
photos of 339 species, against 33% / 52% for the CLIP model the phone used.

This job:
  1. exports BioCLIP's image half to ONNX and shrinks it to 8-bit (models/bioclip-vision-q8.onnx, served by the app
     itself, so nothing comes from huggingface.co on the phone);
  2. checks the 8-bit copy still agrees with the full model;
  3. makes the "is this a fish at all?" reference vectors from BioCLIP's text half;
  4. runs the 8-bit model itself over up to PER research-grade iNaturalist photos of every species (the same three looks
     the phone takes), trains the classifier and saves it to data/fish-ref.json (format v3). Photos are not stored.
"""
import base64, hashlib, io, json, os, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np, torch, onnx, onnxruntime as ort
from onnxruntime.quantization import quantize_dynamic, QuantType
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
import open_clip
from build_fish_ref import taxon, photo_urls, views, S, PER, NV

MEAN = np.array([0.48145466, 0.4578275, 0.40821073], "f4"); STD = np.array([0.26862954, 0.26130258, 0.27577711], "f4")
SIZE = 224
OUT = "models/bioclip-vision-q8.onnx"

def pix(im):
    """Shortest side to 224 (bicubic), middle 224 square, scaled to 0–1 and normalised: what open_clip does, and what
    js/fishai-worker.js does with a canvas."""
    w, h = im.size; k = SIZE / min(w, h)
    im = im.convert("RGB").resize((max(SIZE, round(w * k)), max(SIZE, round(h * k))), Image.BICUBIC)
    l, t = (im.width - SIZE) // 2, (im.height - SIZE) // 2
    a = np.asarray(im.crop((l, t, l + SIZE, t + SIZE)), "f4") / 255
    return ((a - MEAN) / STD).transpose(2, 0, 1)

class Vision(torch.nn.Module):
    def __init__(self, m): super().__init__(); self.m = m
    def forward(self, pixel_values): return torch.nn.functional.normalize(self.m.encode_image(pixel_values), dim=-1)

def main():
    os.makedirs("models", exist_ok=True)
    model, _, _ = open_clip.create_model_and_transforms("hf-hub:imageomics/bioclip"); model.eval()
    tok = open_clip.get_tokenizer("hf-hub:imageomics/bioclip")
    vis = Vision(model).eval()
    torch.onnx.export(vis, torch.zeros(1, 3, SIZE, SIZE), "/tmp/bioclip-vision.onnx", input_names=["pixel_values"],
                      output_names=["image_embeds"], dynamic_axes={"pixel_values": {0: "n"}, "image_embeds": {0: "n"}},
                      opset_version=17, dynamo=False)
    quantize_dynamic("/tmp/bioclip-vision.onnx", OUT, weight_type=QuantType.QUInt8)
    mb = os.path.getsize(OUT) / 1e6
    print(f"model {mb:.1f} MB", flush=True)
    if mb > 95: sys.exit("model too big for the repo (GitHub's limit is 100 MB a file)")
    sess = ort.InferenceSession(OUT, providers=["CPUExecutionProvider"])

    def embed(ims):
        """one fingerprint per photo: the three looks, each through the 8-bit model, averaged"""
        x = np.stack([pix(v) for im in ims for v in views(im)])
        out = []
        for i in range(0, len(x), 48): out.append(sess.run(None, {"pixel_values": x[i:i + 48]})[0])
        e = np.concatenate(out).reshape(len(ims), NV, -1).mean(1)
        return e / np.linalg.norm(e, axis=1, keepdims=True)

    # 3. not-a-fish check: the phone compares the photo with these
    def text(ps):
        with torch.no_grad(): t = torch.nn.functional.normalize(model.encode_text(tok(ps)), dim=-1)
        return t.numpy().astype("f4")
    animal = text(["a photo of a fish", "a photo of a fish caught on a line", "an underwater photo of a reef fish", "a photo of a shark or a ray",
                   "a photo of a crab", "a photo of a sea urchin", "a photo of a shellfish", "a photo of an octopus or squid", "a photo of a lobster"])
    other = text(["a photo of a person", "a photo of a beach or the sea", "a photo of food on a plate", "a photo of fishing gear",
                  "a photo of a dog or a cat", "a screenshot of a phone screen with text", "a photo of a car", "a photo of a room"])

    species = json.load(open("data/species.json"))["species"]
    out, rows, missing = [], [], []
    check = None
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
        if not ims: missing.append(s["id"]); print(s["id"], "no photos", flush=True); continue
        # 2. once, on real photos: does the 8-bit copy still agree with the full model?
        if check is None:
            with torch.no_grad():
                full = vis(torch.from_numpy(np.stack([pix(im) for im in ims[:16]]))).numpy()
            q = sess.run(None, {"pixel_values": np.stack([pix(im) for im in ims[:16]])})[0]
            check = float((full * q).sum(1).mean()); print(f"8-bit vs full model agreement (cosine): {check:.3f}", flush=True)
            if check < 0.95: sys.exit("8-bit model drifts too far from the full model")
        e = embed(ims)
        out.append({"id": s["id"], "n": len(e), "taxon": t["id"]}); rows.extend(e)
        print(s["id"], len(e), flush=True)

    E = np.stack(rows).astype("f4")
    lab = np.concatenate([[i] * o["n"] for i, o in enumerate(out)])
    ok = np.isin(lab, [i for i, o in enumerate(out) if o["n"] >= 4]); t1 = t3 = 0
    for tr, te in StratifiedKFold(4, shuffle=True, random_state=0).split(E[ok], lab[ok]):
        m = LogisticRegression(C=50, max_iter=3000).fit(E[ok][tr], lab[ok][tr]); o = m.classes_[np.argsort(-m.predict_proba(E[ok][te]), 1)]
        t1 += (o[:, 0] == lab[ok][te]).sum(); t3 += (o[:, :3] == lab[ok][te][:, None]).any(1).sum()
    cv = {"top1": round(t1 / ok.sum(), 3), "top3": round(t3 / ok.sum(), 3), "photos": int(ok.sum())}
    print(f"cross-validated: top-1 {cv['top1']:.0%}, top-3 {cv['top3']:.0%}", flush=True)
    clf = LogisticRegression(C=50, max_iter=3000).fit(E, lab)
    W = np.zeros((len(out), E.shape[1]), "f4"); b = np.zeros(len(out), "f4")
    W[clf.classes_] = clf.coef_; b[clf.classes_] = clf.intercept_
    wscale = (np.abs(W).max(1) / 127 + 1e-12).astype("f4")
    Wq = np.clip(np.rint(W / wscale[:, None]), -127, 127).astype("i1")
    b64 = lambda a: base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()
    digest = hashlib.sha256(open(OUT, "rb").read()).hexdigest()[:12]
    json.dump({"v": 3, "model": "imageomics/bioclip ViT-B/16, image half, 8-bit", "modelUrl": f"{OUT}?v={digest}", "modelMB": round(mb, 1),
               "size": SIZE, "mean": MEAN.tolist(), "std": STD.tolist(), "dim": int(E.shape[1]), "views": NV, "made": time.strftime("%Y-%m-%d"),
               "agreement_8bit": round(check, 3), "cv": cv, "per_species": PER,
               "source": "Classifier trained on research-grade iNaturalist photos (Australia first) through BioCLIP. Photos are not stored.",
               "species": out, "missing": missing, "W": b64(Wq), "wscale": b64(wscale), "b": b64(b),
               "animal": b64(animal), "other": b64(other), "nAnimal": len(animal), "nOther": len(other)},
              open("data/fish-ref.json", "w"), separators=(",", ":"))
    print("species", len(out), "photos", len(rows), "missing", len(missing))

if __name__ == "__main__":
    main()
