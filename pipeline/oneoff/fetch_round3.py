"""One-off round 3: council boundaries (ABS ASGS LGA) and the remaining places named in Spear-guns Act proclamations."""
import json, os, sys, time, requests
OUT = sys.argv[1] if len(sys.argv) > 1 else 'out'; os.makedirs(OUT, exist_ok=True)
UA = {"User-Agent": "wa-fishing-intelligence/0.7 (one-off legal boundary check via GitHub Actions)"}
feats, log = [], []
for base, where in [("https://geo.abs.gov.au/arcgis/rest/services/ASGS2021/LGA/MapServer/0/query", "STATE_NAME_2021='Western Australia'"),
                    ("https://geo.abs.gov.au/arcgis/rest/services/ASGS2024/LGA/MapServer/0/query", "1=1")]:
    for bb in ["113.4,-29.5,116.0,-28.3", "114.5,-31.5,116.0,-29.5", "115.3,-32.0,116.0,-31.5", "115.3,-32.6,116.0,-32.0", "114.9,-33.5,116.0,-32.6",
               "114.9,-34.5,116.0,-33.5", "114.9,-35.2,118.0,-34.0", "117.5,-35.2,121.0,-33.4", "121.0,-34.3,124.5,-33.4"]:
        try:
            r = requests.get(base, params={"where": where, "geometry": bb, "geometryType": "esriGeometryEnvelope", "inSR": 4326,
                "spatialRel": "esriSpatialRelIntersects", "outFields": "*", "returnGeometry": "true", "outSR": 4326, "f": "geojson"}, headers=UA, timeout=240)
            g = r.json(); n = len(g.get("features", [])); log.append([base[-40:], bb, r.status_code, n, str(g.get("error", ""))[:200]])
            feats += g.get("features", [])
        except Exception as e: log.append([base[-40:], bb, "fail", str(e)[:200]])
        time.sleep(1)
    if feats: break
seen, uniq = set(), []
for f in feats:
    k = json.dumps({k: v for k, v in f["properties"].items() if "NAME" in k or "CODE" in k}, sort_keys=True)
    if k not in seen: seen.add(k); uniq.append(f)
json.dump({"type": "FeatureCollection", "features": uniq}, open(f"{OUT}/lga_coast.geojson", "w")); print("lga", len(uniq)); print(json.dumps(log, indent=0))
Q = ["Meelup Brook, Dunsborough", "Meelup Beach", "Spence Street, Hopetoun, Western Australia", "Hopetoun, Western Australia", "Hopetoun Jetty",
     "Hamersley Pool, North Beach", "Lynne Street, Trigg", "Beachton Street, North Beach", "Busselton Jetty", "Guilderton", "Moore River mouth, Guilderton",
     "Eagle Bay, Western Australia", "Point Picquet", "Castle Rock, Dunsborough"]
geo = {}
for q in Q:
    try:
        r = requests.get("https://nominatim.openstreetmap.org/search", params={"q": q, "format": "geojson", "polygon_geojson": 1, "limit": 6, "countrycodes": "au"}, headers=UA, timeout=60)
        geo[q] = r.json()
    except Exception as e: geo[q] = {"error": str(e)}
    time.sleep(1.5)
json.dump(geo, open(f"{OUT}/places3.json", "w")); print({k: len(v.get("features", [])) for k, v in geo.items()})
