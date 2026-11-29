"""One-off round 5: land managed by DBCA (DBCA-011 Legislated Lands and Waters, DBCA-012 Lands of Interest incl. regional
parks) along the coast, and DoT Navigable Water Regulation Areas (DOT-005: swimming prohibited, closed waters)."""
import json, os, sys, time, requests
OUT = sys.argv[1] if len(sys.argv) > 1 else 'out'; os.makedirs(OUT, exist_ok=True)
UA = {"User-Agent": "wa-fishing-intelligence/0.7 (one-off via GitHub Actions)"}
ROOT = "https://public-services.slip.wa.gov.au/public/rest/services"
def get(u, **p):
    for i in range(3):
        try:
            r = requests.get(u, params=p, headers=UA, timeout=180); return r.json()
        except Exception as e: err = e; time.sleep(4)
    return {"error": str(err)}
found = []
top = get(ROOT, f="json")
for folder in top.get("folders", []):
    d = get(f"{ROOT}/{folder}", f="json")
    for s in d.get("services", []):
        if s["type"] not in ("MapServer", "FeatureServer"): continue
        m = get(f"{ROOT}/{s['name']}/{s['type']}", f="json")
        for l in m.get("layers", []):
            n = l.get("name", "")
            if any(k in n.lower() for k in ["legislated", "lands of interest", "navigable", "swimming", "regional park", "dbca-011", "dbca-012", "dot-005"]):
                found.append({"url": f"{ROOT}/{s['name']}/{s['type']}/{l['id']}", "name": n})
json.dump(found, open(f"{OUT}/layers.json", "w"), indent=1); print(json.dumps(found, indent=1))
BOXES = ["113.4,-29.5,116.0,-28.3", "114.5,-31.5,116.0,-29.5", "115.3,-32.6,116.0,-31.5", "114.9,-34.5,116.0,-32.6",
         "114.9,-35.2,118.0,-34.0", "117.5,-35.2,121.0,-33.4", "121.0,-34.3,124.5,-33.4"]
for lay in found:
    feats = []
    for bb in BOXES:
        off = 0
        while True:
            g = get(f"{lay['url']}/query", where="1=1", geometry=bb, geometryType="esriGeometryEnvelope", inSR=4326, spatialRel="esriSpatialRelIntersects",
                    outFields="*", returnGeometry="true", outSR=4326, maxAllowableOffset=0.00005, resultOffset=off, resultRecordCount=1000, f="geojson")
            fs = g.get("features", []); feats += fs
            if len(fs) < 1000 or not g.get("exceededTransferLimit", len(fs) == 1000): break
            off += 1000
        time.sleep(1)
    key = lay["url"].split("/services/")[1].replace("/", "_")
    json.dump({"type": "FeatureCollection", "layer": lay, "features": feats}, open(f"{OUT}/{key}.geojson", "w"))
    print(lay["name"], len(feats))
