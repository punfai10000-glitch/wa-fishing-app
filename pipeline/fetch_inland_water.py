"""Weekly: inland lakes, reservoirs and dams (OpenStreetMap, ODbL) near the coast, so tapping a lake gives a lake report
instead of "on dry land".

Reads the local Geofabrik extract (OSM_PBF, set by the weekly workflow); no Overpass fallback (too much data for it).
Keeps natural=water / landuse=reservoir areas that are NOT tidal rivers or estuaries (those are in coastline.json),
at least 2 ha, with their centre within 80 km of a coast sample point (data/coast.json).
Output: data/inland-water.json
  {source, generated_at, water: [{name, kind, salt, ha, bbox:[w,s,e,n], rings:[[[lon,lat],...]]}]}
"""
import json, math, os, sys
from datetime import datetime, timezone
sys.path.insert(0, os.path.dirname(__file__))
import osm_local
from fetch_coastline import stitch, simplify, ring_area_km2

TIDAL = ("river", "estuary", "lagoon", "tidal", "canal")
TOL = 0.00012   # ~12 m


def main(out="data/inland-water.json"):
    if not osm_local.available():
        print("no local OSM extract (OSM_PBF) — skipping inland water"); return
    coast = [(p["lng"], p["lat"]) for p in json.load(open("data/coast.json"))["points"]]
    def near_coast(lng, lat, km=80):
        k = math.cos(math.radians(lat))
        return any(math.hypot((x - lng) * k, y - lat) * 111 <= km for x, y in coast)
    els = osm_local.elements(["nwr/natural=water", "nwr/landuse=reservoir", "nwr/water=reservoir"], geometry_types="polygon", split_parts=True)
    res = []
    for el in els:
        t = el.get("tags", {})
        if t.get("water") in TIDAL or t.get("tidal") == "yes" or t.get("waterway") == "riverbank": continue
        if t.get("water") in ("wastewater", "sewage", "basin", "reflecting_pool", "fountain", "swimming_pool") or t.get("leisure") == "swimming_pool": continue
        g = el.get("geometry") or []
        for r in stitch([[(round(p["lon"], 5), round(p["lat"], 5)) for p in g]]):
            a = ring_area_km2(r)
            if a < 0.02: continue
            xs, ys = [p[0] for p in r], [p[1] for p in r]
            cx, cy = sum(xs) / len(xs), sum(ys) / len(ys)
            if not near_coast(cx, cy): continue
            r = simplify(r, TOL)
            if len(r) < 4: continue
            kind = t.get("water") or ("reservoir" if t.get("landuse") == "reservoir" else "lake")
            alt = next((t[k] for k in ("alt_name", "old_name", "name:en", "official_name") if t.get(k) and t.get(k) != t.get("name")), "")
            res.append({"name": t.get("name") or "", "alt": alt.split(";")[0], "kind": kind, "salt": t.get("salt") == "yes" or "salt" in (t.get("name") or "").lower(),
                        "ha": round(a * 100, 1), "bbox": [min(xs), min(ys), max(xs), max(ys)], "rings": [[list(p) for p in r]]})
    res.sort(key=lambda w: -w["ha"])
    json.dump({"source": "© OpenStreetMap contributors, ODbL (natural=water, landuse=reservoir; not tidal)",
               "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "water": res},
              open(out, "w"), separators=(",", ":"))
    print("inland water areas:", len(res), "named:", sum(1 for w in res if w["name"]), "KB:", os.path.getsize(out) // 1024)
    print(sorted({w["name"] for w in res if w["name"]})[:60])


if __name__ == "__main__":
    main(*sys.argv[1:])
