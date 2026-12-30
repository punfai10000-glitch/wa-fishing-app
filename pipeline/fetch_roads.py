"""Road surface layer for 2WD drivers (Chloe, 30 Dec: "a new layer for 2WD — sealed and unsealed/gravel roads").

Reads the weekly OpenStreetMap extract (OSM_PBF, cut to Geraldton -> Esperance by the workflow), keeps roads within
~20 km of the coast, and sorts each one by surface:
  s  sealed            surface = asphalt, concrete, chipseal, paved ...
  a  probably sealed   main roads (motorway .. tertiary) with no surface tag — almost all are sealed in WA
  g  gravel / dirt     surface = unpaved, gravel, compacted, dirt, ground, limestone ... (2WD usually OK when dry)
  x  4WD only          surface = sand, 4wd_only = yes, tracktype grade4/5, or very bad smoothness
  t  track, unknown    highway = track with no surface tag — treat as 4WD until you know
  u  unknown           minor road (unclassified) with no surface tag
Town streets (residential, service) are left out unless they're tagged unsealed — they're sealed almost everywhere.

Output: data/roads/index.json + data/roads/<tile>.json, tiles of 0.5 deg so the app only downloads what's on screen.
Each tile: {"lines": [[class, name, [[lng, lat], ...]], ...]}. Data (c) OpenStreetMap contributors, ODbL.
Run from the repo root (needs osmium-tool and OSM_PBF).
"""
import json, math, os, subprocess, sys, tempfile, shutil

PBF = os.environ.get("OSM_PBF", "")
OUT = "data/roads"
TILE = 0.5
NEAR_KM = 20

PAVED = {"asphalt", "paved", "concrete", "concrete:plates", "concrete:lanes", "chipseal", "sealed", "bitumen",
         "paving_stones", "sett", "cobblestone", "metal", "wood"}
UNPAVED = {"unpaved", "gravel", "fine_gravel", "compacted", "dirt", "earth", "ground", "pebblestone", "limestone",
           "rock", "mud", "grass", "shells", "clay", "laterite", "soil", "dust"}
MAIN = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link",
        "tertiary", "tertiary_link"}
MINOR = {"unclassified", "road"}
TOWN = {"residential", "living_street", "service"}
BAD = {"very_bad", "horrible", "very_horrible", "impassable"}


def classify(t):
    hw, sf = t.get("highway", ""), (t.get("surface") or "").split(";")[0].strip().lower()
    if hw not in MAIN | MINOR | TOWN | {"track"}:
        return None
    if t.get("access") in ("private", "no") and hw in TOWN:
        return None
    if t.get("service") in ("driveway", "parking_aisle", "drive-through", "emergency_access"):
        return None
    four = t.get("4wd_only") == "yes" or sf == "sand" or t.get("tracktype") in ("grade4", "grade5") or t.get("smoothness") in BAD
    if four:
        return "x"
    if sf in PAVED:
        return "s" if hw not in TOWN else None   # sealed town streets: not drawn (the default)
    if sf in UNPAVED:
        return "g"
    if hw == "track":
        return "g" if t.get("tracktype") in ("grade1", "grade2") else "t"
    if hw in MAIN:
        return "a"
    if hw in MINOR:
        return "u"
    return None   # town street with no surface tag: sealed almost everywhere, not drawn


def coast_cells():
    """0.02-degree cells within ~NEAR_KM of the coastline (from data/coastline.json)."""
    c = json.load(open("data/coastline.json"))
    base = set()
    for L in c["lines"]:
        for x, y in L[::3]:
            base.add((math.floor(x / 0.02), math.floor(y / 0.02)))
    r = int(NEAR_KM / 2.0) + 1
    near = set()
    for cx, cy in base:
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                if dx * dx + dy * dy <= r * r:
                    near.add((cx + dx, cy + dy))
    return near


def simplify(pts, tol=0.00004):
    """Douglas-Peucker in degrees (~4 m)."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1; n = math.hypot(dx, dy) or 1e-12
        best, bi = 0, None
        for i in range(a + 1, b):
            d = abs(dy * (pts[i][0] - x1) - dx * (pts[i][1] - y1)) / n
            if d > best:
                best, bi = d, i
        if bi is not None and best > tol:
            keep[bi] = True; stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]


def main():
    if not PBF or not os.path.exists(PBF):
        print("OSM_PBF not set — skipping roads"); return 1
    near = coast_cells()
    tiles = {}
    counts = {}
    with tempfile.TemporaryDirectory() as tmp:
        sub, out = os.path.join(tmp, "r.osm.pbf"), os.path.join(tmp, "r.geojsonseq")
        subprocess.run(["osmium", "tags-filter", PBF, "w/highway", "-o", sub, "--overwrite"], check=True)
        subprocess.run(["osmium", "export", sub, "--geometry-types=linestring", "-f", "geojsonseq", "-o", out, "--overwrite"], check=True)
        for line in open(out, encoding="utf-8"):
            line = line.strip().lstrip("\x1e")
            if not line:
                continue
            f = json.loads(line)
            t = f.get("properties") or {}
            k = classify(t)
            if not k:
                continue
            pts = f["geometry"]["coordinates"]
            if not any((math.floor(x / 0.02), math.floor(y / 0.02)) in near for x, y in pts[::4] + [pts[-1]]):
                continue
            pts = [[round(x, 5), round(y, 5)] for x, y in simplify(pts)]
            mx, my = pts[len(pts) // 2]
            key = f"{math.floor(my / TILE) * TILE:.1f}_{math.floor(mx / TILE) * TILE:.1f}"
            tiles.setdefault(key, []).append([k, (t.get("name") or t.get("ref") or "")[:40], pts])
            counts[k] = counts.get(k, 0) + 1
    if sum(counts.values()) < 1000:
        print("too few roads, keeping the old files", counts); return 1
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    index = []
    for key, lines in sorted(tiles.items()):
        json.dump({"lines": lines}, open(f"{OUT}/{key}.json", "w"), separators=(",", ":"), ensure_ascii=False)
        s, w = map(float, key.split("_"))
        index.append([key, s, w])
    json.dump({"tile": TILE, "tiles": index, "counts": counts, "source": "OpenStreetMap contributors (ODbL)",
               "classes": {"s": "sealed", "a": "main road, probably sealed", "g": "gravel / dirt", "x": "4WD only (sand)",
                           "t": "track, surface unknown", "u": "minor road, surface unknown"}},
              open(f"{OUT}/index.json", "w"), separators=(",", ":"))
    print("roads", counts, "tiles", len(index))
    return 0


if __name__ == "__main__":
    sys.exit(main())
