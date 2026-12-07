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
    # coastal only (within COASTAL_KM of the shoreline): beach parks, lookouts, attractions, swimming areas
    ("Coastal park / lookout", ["nwr/leisure=park,swimming_area,beach_resort", "nwr/tourism=viewpoint,attraction"]),
]
COASTAL = {"Coastal park / lookout"}
COASTAL_KM = 1.0
# well-known coastal names OpenStreetMap has no matching tag for (checked 7 Dec 2026): name, kind, lat, lng
EXTRA = [("Peel Inlet", "Lake / estuary", -32.59, 115.71), ("Woodman Point", "Point / cape", -32.1368, 115.7432)]
# ...or placed at an OSM feature that IS there: name, kind, name of the OSM feature to put it at
EXTRA_AT = [("Yanchep Lagoon", "Beach", "Yanchep Beach Lagoon Cafe Park")]


def coast_index():
    """grid of shoreline vertices (data/coastline.json) for a quick 'is it near the coast' test"""
    grid = {}
    try:
        for line in json.load(open("data/coastline.json"))["lines"]:
            for x, y in line:
                grid.setdefault((round(x * 50), round(y * 50)), []).append((x, y))
    except Exception as ex:
        print("no coastline for the coastal filter:", ex)
    def near(lat, lng, km):
        k = math.cos(math.radians(lat)); gx, gy = round(lng * 50), round(lat * 50); r = int(km / 2.2) + 1
        return any(math.hypot((x - lng) * k, y - lat) * 111 <= km
                   for dx in range(-r, r + 1) for dy in range(-r, r + 1) for x, y in grid.get((gx + dx, gy + dy), []))
    return near
MIN_GAP_KM = {"River / creek": 25, "Lake / estuary": 25, "Bay": 5, "Park / reserve": 10}   # one entry per name within this distance (rivers are many pieces)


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
    near_coast = coast_index()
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
            if label in COASTAL and not near_coast(lat, lng, COASTAL_KM):
                continue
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
    # tidal rivers and estuaries (Peel Inlet, Leschenault Estuary, Swan River…) are in data/coastline.json, not natural=water
    try:
        wi = [k for k, _ in KINDS].index("Lake / estuary")
        for w in json.load(open("data/coastline.json")).get("water", []):
            name = (w.get("name") or "").strip()
            ring = max(w.get("rings") or [[]], key=len)
            if not name or not ring:
                continue
            lng = sum(p[0] for p in ring) / len(ring); lat = sum(p[1] for p in ring) / len(ring)
            key = (name.lower(), wi); k = math.cos(math.radians(lat))
            if any(math.hypot((lng - x) * k, lat - y) * 111 < 25 for y, x in seen.get(key, [])):
                continue
            seen.setdefault(key, []).append((lat, lng))
            rows.append([name, wi, round(lat, 5), round(lng, 5), ""])
    except Exception as ex:
        print("estuaries from coastline.json skipped:", ex)
    kinds = [k for k, _ in KINDS]
    have = {(r[0].lower(), r[1]) for r in rows}
    rows += [[n, kinds.index(k), lat, lng, ""] for n, k, lat, lng in EXTRA if (n.lower(), kinds.index(k)) not in have]
    for n, k, at in EXTRA_AT:
        hit = next((r for r in rows if r[0].lower() == at.lower()), None)
        if hit and (n.lower(), kinds.index(k)) not in have:
            rows.append([n, kinds.index(k), hit[2], hit[3], at])
        elif not hit:
            print("EXTRA_AT: no OSM feature named", at)
    if len(rows) < 500:
        print("too few places — keeping the previous file"); return
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"source": "OpenStreetMap contributors (ODbL), via Geofabrik", "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                   "kinds": [k for k, _ in KINDS], "places": rows}, f, ensure_ascii=False, separators=(",", ":"))
    print("wrote", len(rows), "places")


if __name__ == "__main__":
    main(*sys.argv[1:])
