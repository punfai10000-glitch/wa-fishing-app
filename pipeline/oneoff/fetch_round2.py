"""One-off round 2: council boundaries (ABS), street ends for the Spear-guns Act areas (Nominatim), and a scan of whole
Government Gazette years for Spear-guns Control Act proclamations and two council property local laws."""
import json, os, re, subprocess, sys, time, concurrent.futures as cf
import requests
OUT = sys.argv[1] if len(sys.argv) > 1 else 'out'; os.makedirs(OUT, exist_ok=True)
UA = {"User-Agent": "wa-fishing-intelligence/0.7 (one-off legal boundary check via GitHub Actions)"}

# 1. every local government area touching the app's coast box
lga = None
for base in ["https://geo.abs.gov.au/arcgis/rest/services/ASGS2021/LGA/MapServer/0/query",
             "https://geo.abs.gov.au/arcgis/rest/services/ASGS2024/LGA/MapServer/0/query"]:
    feats = []
    for bb in ["113.4,-29.5,116.0,-28.3", "114.5,-31.5,116.0,-29.5", "115.3,-32.6,116.0,-31.5", "114.9,-34.5,116.0,-32.6",
               "114.9,-35.2,118.0,-34.0", "117.5,-35.2,121.0,-33.4", "121.0,-34.3,124.5,-33.4"]:
        try:
            r = requests.get(base, params={"where": "STATE_NAME_2021='Western Australia'" if "2021" in base else "1=1", "geometry": bb,
                "geometryType": "esriGeometryEnvelope", "inSR": 4326, "spatialRel": "esriSpatialRelIntersects", "outFields": "LGA_NAME_2021,LGA_CODE_2021,LGA_NAME_2024",
                "returnGeometry": "true", "outSR": 4326, "maxAllowableOffset": 0.0003, "f": "geojson"}, headers=UA, timeout=180)
            feats += r.json().get("features", [])
        except Exception as e: print("abs fail", base, bb, e)
    if feats:
        seen, uniq = set(), []
        for f in feats:
            k = json.dumps(f["properties"], sort_keys=True)
            if k not in seen: seen.add(k); uniq.append(f)
        lga = {"type": "FeatureCollection", "src": base, "features": uniq}; break
json.dump(lga or {}, open(f"{OUT}/lga_coast.geojson", "w")); print("lga", len((lga or {}).get("features", [])))

# 2. streets and places named in the Spear-guns Act proclamations
PLACES = ["Reserve Street, Scarborough", "Brighton Road, Scarborough", "Kathleen Street, Trigg", "Sholl Avenue, North Beach",
          "Lynne Street, Trigg", "Beachton Street, Watermans Bay", "Hamersley Street, North Beach", "Castle Street, North Beach",
          "North Beach Road, North Beach", "Beach Road, Watermans Bay", "Ada Street, Watermans Bay", "Ford Road, Busselton",
          "Lennox Drain, Busselton", "Spence Street, Hopetoun", "Meelup Brook", "Yallingup Brook", "Eagle Bay Road, Eagle Bay",
          "Hamersley Pool", "Mettams Pool", "Trigg Island", "Scarborough Beach", "Watermans Bay", "Mary Ann Haven, Hopetoun",
          "City Beach Groyne", "Floreat Beach Groyne", "Hopetoun Jetty", "Busselton Jetty"]
geo = {}
for q in PLACES:
    try:
        r = requests.get("https://nominatim.openstreetmap.org/search", params={"q": q + ", Western Australia", "format": "geojson", "polygon_geojson": 1, "limit": 6}, headers=UA, timeout=60)
        geo[q] = r.json()
    except Exception as e: geo[q] = {"error": str(e)}
    time.sleep(1.5)
json.dump(geo, open(f"{OUT}/places.json", "w")); print("places", sum(1 for v in geo.values() if v.get("features")))

# 3. whole gazette years
G = "https://www.legislation.wa.gov.au/legislation/prod/gazettestore.nsf/FileURL/gg{y}_{n:03d}.pdf/$FILE/Gg{y}_{n:03d}.pdf"
JOBS = {1955: r"Spear.?guns", 1956: r"Spear.?guns", 1970: r"Spear.?guns", 1973: r"Spear.?guns", 1976: r"Spear.?guns|hand spears",
        1978: r"Spear.?guns", 1979: r"Spear.?guns", 1992: r"Spear.?Guns", 2019: r"CITY OF ROCKINGHAM[\s\S]{0,400}PUBLIC PLACES AND LOCAL GOVERNMENT",
        2016: r"City of Wanneroo[\s\S]{0,600}Public Places and Local Government Property", 2017: r"TOWN OF CAMBRIDGE[\s\S]{0,600}PUBLIC PROPERTY"}
def one(y, n, pat):
    try:
        r = requests.get(G.format(y=y, n=n), headers=UA, timeout=120)
        if r.status_code != 200 or r.content[:4] != b'%PDF': return y, n, None, r.status_code
        p = f"/tmp/g{y}_{n}.pdf"; open(p, "wb").write(r.content)
        t = subprocess.run(["pdftotext", "-layout", p, "-"], capture_output=True, text=True).stdout; os.remove(p)
        hits = [m.start() for m in re.finditer(pat, t, re.I)]
        return y, n, (t if hits else ""), 200
    except Exception as e:
        return y, n, None, str(e)[:60]
found = []
with cf.ThreadPoolExecutor(10) as ex:
    futs = [ex.submit(one, y, n, pat) for y, pat in JOBS.items() for n in range(1, 330)]
    for f in cf.as_completed(futs):
        y, n, t, st = f.result()
        if t:
            open(f"{OUT}/gg{y}_{n:03d}.txt", "w").write(t); found.append(f"gg{y}_{n:03d}")
print("gazette hits", sorted(found))
json.dump(sorted(found), open(f"{OUT}/gazette_hits.json", "w"))
