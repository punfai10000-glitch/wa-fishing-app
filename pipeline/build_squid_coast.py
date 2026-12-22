"""Squid habitat along the shore (Chloe, 22 Dec: "add a squid map ... best spot based on their habitat").
For every vertex of data/coastline.json, look at the seabed 30-250 m out to sea in the app's own habitat tiles
(data/habitat = Seamap Australia z13; data/habitat-est = the nearshore estimate z14 where Seamap has no data) and
grade it for squid (southern calamari hunt and lay eggs on seagrass and weed, best along weed/sand edges):
  B = best   weed or seagrass next to sand or reef (an edge)
  G = good   weed, seagrass or reef
  P = poor   bare sand only
  . = no habitat data
Output: data/squid-coast.json {"lines": ["BBGG..PP", ...]} — one string per coastline line, one letter per vertex.
Run from the repo root: python3 pipeline/build_squid_coast.py
"""
import json, math, os
from PIL import Image

COAST = json.load(open("data/coastline.json"))
_cache = {}

def tile_px(lon, lat, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    return int(x), int(y), int((x % 1) * 256), int((y % 1) * 256)

def pixel(root, z, lon, lat):
    tx, ty, px, py = tile_px(lon, lat, z)
    key = (root, z, tx, ty)
    if key not in _cache:
        f = f"{root}/{z}/{tx}/{ty}.png"
        _cache[key] = Image.open(f).convert("RGBA") if os.path.exists(f) else None
        if len(_cache) > 4000: _cache.clear()
    im = _cache.get(key)
    if im is None: return None
    r, g, b, a = im.getpixel((min(px, 255), min(py, 255)))
    return None if a < 40 else (r, g, b)

# Seamap legend family (and habitat-est uses the same colours): yellow/beige = sand, greens = seagrass / macroalgae,
# dark red = reef. Other colours (deep blue, purple, pink: deep or unknown classes) don't count.
def classify(c):
    if c is None: return None
    r, g, b = c
    if g > 120 and r < 120 and b < 80: return "weed"                       # (2,219,0) seagrass, (45,150,36) macroalgae
    if r > 190 and g > 220 and b < 130 and r < 230: return "weed"          # (216,242,99) seagrass/sand mix
    if r < 160 and g < 60 and b < 60: return "reef"                        # (100,0,0) reef
    if r > 200 and g > 190 and b > 90: return "sand"                       # (254,248,164), (219,206,162)
    if r > 180 and g > 180 and b < 130: return "sand"                      # (248,240,116), (204,204,0)
    return None

def habitat_at(lon, lat):
    c = classify(pixel("data/habitat-est", 14, lon, lat))
    return c if c else classify(pixel("data/habitat", 13, lon, lat))

def seaward(L, i, m):
    a, b = L[max(0, i - 1)], L[min(len(L) - 1, i + 1)]
    kx = math.cos(math.radians(L[i][1]))
    dx, dy = (b[0] - a[0]) * kx, b[1] - a[1]
    n = math.hypot(dx, dy) or 1
    dx, dy = dx / n, dy / n
    d = m / 111320
    return L[i][0] + dy * d / kx, L[i][1] - dx * d

out, counts = [], {}
for L in COAST["lines"]:
    s = []
    for i in range(len(L)):
        found = set(filter(None, (habitat_at(*seaward(L, i, m)) for m in (30, 80, 150, 250))))
        ch = "." if not found else "B" if "weed" in found and len(found) > 1 else "G" if found & {"weed", "reef"} else "P"
        counts[ch] = counts.get(ch, 0) + 1
        s.append(ch)
    out.append("".join(s))
json.dump({"generated_from": "data/habitat (Seamap Australia, CC BY 4.0) + data/habitat-est", "coastline_generated_at": COAST.get("generated_at"),
           "key": {"B": "best: weed/seagrass edge", "G": "good: weed, seagrass or reef", "P": "poor: bare sand", ".": "no data"},
           "lines": out}, open("data/squid-coast.json", "w"), separators=(",", ":"))
print(counts)
