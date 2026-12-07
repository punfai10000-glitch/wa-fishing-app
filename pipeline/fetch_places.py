"""Weekly: an offline list of named places for the map search (OpenStreetMap, ODbL), so the search finds suburbs,
beaches, bays, points, islands, reefs, boat ramps, jetties and campsites without the online search, and can
suggest the right name when the user mistypes it (the online search can't).

Reads the local Geofabrik extract (OSM_PBF, set by the weekly workflow). Covers the extract's box
(Geraldton to Esperance, inland to 124.5 E).
Output: data/places.json
  {source, generated_at, kinds: [...], places: [[name, kind_index, lat, lng, other_names_or_""], ...]}
"""
import json, math, os, sys
from datetime import datetime, timezone
sys.path.insert(0, os.path.dirname(__file__))
import osm_local

# label shown in the search list, and which OSM tags give it. Order = ranking priority in the app.
KINDS = [
    ("Town", ["n/place=city,town"]),
    ("Suburb", ["n/place=suburb,village,neighbourhood,quarter"]),
    ("Beach", ["nwr/natural=beach"]),
    ("Bay", ["nwr/natural=bay"]),
    ("Point / cape", ["nwr/natural=cape,headland,peninsula,spit"]),
    ("Island", ["nwr/place=island,islet"]),
    ("Reef", ["nwr/natural=reef,shoal"]),
    ("Boat ramp", ["nwr/leisure=slipway"]),
    ("Jetty / groyne", ["nwr/man_made=pier,breakwater,groyne,jetty"]),
    ("Marina / harbour", ["nwr/leisure=marina", "nwr/harbour=yes", "nwr/landuse=harbour"]),
    ("Campsite", ["nwr/tourism=camp_site,caravan_site"]),
    ("Lake / estuary", ["nwr/natural=water"]),
    ("River / creek", ["w/waterway=river,stream"]),
    ("Locality", ["n/place=hamlet,locality,isolated_dwelling"]),
    ("Park / reserve", ["nwr/boundary=national_park,protected_area", "nwr/leisure=nature_reserve"]),
]
MIN_GAP_KM = {"River / creek": 15, "Lake / estuary": 3}   # one entry per name within this distance (rivers are many pieces)


def where(el):
    if "lat" in el:
        return el["lat"], el["lon"]
    g = el.get("geometry") or []
    if g and (g[0]["lat"], g[0]["lon"]) != (g[-1]["lat"], g[-1]["lon"]):   # a line (beach, river): its middle point
        m = g[len(g) // 2]
        return m["lat"], m["lon"]
    return el["center"]["lat"], el["center"]["lon"]


def main(out="data/places.json"):
    if not osm_local.available():
        print("no local OSM extract (OSM_PBF) — skipping places"); return
    rows, seen = [], {}
    for ki, (label, filters) in enumerate(KINDS):
        n0 = len(rows)
        for el in osm_local.elements(filters):
            t = el.get("tags", {})
            name = (t.get("name:en") or t.get("name") or "").strip()
            if not name or len(name) > 60:
                continue
            if label == "Lake / estuary" and t.get("water") in ("pond", "basin", "wastewater", "reflecting_pool", "fountain"):
                continue
            lat, lng = where(el)
            gap = MIN_GAP_KM.get(label, 1.5)
            key = (name.lower(), ki)
            k = math.cos(math.radians(lat))
            if any(math.hypot((lng - x) * k, lat - y) * 111 < gap for y, x in seen.get(key, [])):
                continue
            seen.setdefault(key, []).append((lat, lng))
            alt = sorted({v.strip() for kk in ("alt_name", "old_name", "official_name", "short_name", "loc_name")
                          for v in str(t.get(kk, "")).split(";") if v.strip() and v.strip().lower() != name.lower()})
            rows.append([name, ki, round(lat, 5), round(lng, 5), "; ".join(alt)[:80]])
        print(f"{label}: {len(rows) - n0}")
    if len(rows) < 500:
        print("too few places — keeping the previous file"); return
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"source": "OpenStreetMap contributors (ODbL), via Geofabrik", "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                   "kinds": [k for k, _ in KINDS], "places": rows}, f, ensure_ascii=False, separators=(",", ":"))
    print("wrote", len(rows), "places")


if __name__ == "__main__":
    main(*sys.argv[1:])
