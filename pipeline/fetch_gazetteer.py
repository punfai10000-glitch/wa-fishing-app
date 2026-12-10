"""Add official WA coastal place names (points, rocks, reefs, caves, coves, bays…) from the Composite Gazetteer of
Australia (Geoscience Australia; names from Landgate's WA Geographic Names) to data/places.json, so the search box
finds named spots OpenStreetMap doesn't have. Runs after fetch_places.py in the weekly job.

Only coastal features (shore features within 3 km of the shoreline, sea features within 30 km) between Geraldton and
Esperance; names OSM already has at about the same place are skipped. Names come in capitals ("CAVE POINT") and are
turned into normal case ("Cave Point")."""
import json, math, re, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone
sys.path.insert(0, "pipeline")
from fetch_places import coast_index  # noqa: E402

URL = "https://services.ga.gov.au/gis/rest/services/Composite_Gazetteer_of_Australia/MapServer/0/query"
# gazetteer feature → (kind shown in the app, how far from the shoreline it may be, km)
SHORE, SEA = 3, 30
FEATURES = {
    "CAPE": ("Point / cape", SHORE), "POINT": ("Point / cape", SHORE), "HEADLAND": ("Point / cape", SHORE), "BLUFF": ("Point / cape", SHORE),
    "PENINSULA": ("Point / cape", SHORE), "SPIT": ("Point / cape", SHORE),
    "BAY": ("Bay", SHORE), "COVE": ("Bay", SHORE), "BIGHT": ("Bay", SHORE), "INLET": ("Lake / estuary", SHORE), "ESTUARY": ("Lake / estuary", SHORE),
    "LAGOON": ("Lake / estuary", SHORE), "ENTRANCE": ("Lake / estuary", SHORE),
    "BEACH": ("Beach", SHORE),
    "CAVE": ("Cave", SHORE), "BLOWHOLE": ("Cave", SHORE), "GORGE": ("Cave", SHORE),
    "CLIFF": ("Cliff / rock", SHORE), "ROCK": ("Cliff / rock", SEA), "ROCKS": ("Cliff / rock", SEA), "LEDGE": ("Cliff / rock", SEA),
    "REEF": ("Reef", SEA), "SHOAL": ("Reef", SEA), "BANK": ("Reef", SEA),
    "ISLAND": ("Island", SEA), "ISLET": ("Island", SEA), "ISLAND GROUP": ("Island", SEA),
    "BREAKWATER": ("Jetty / groyne", SHORE), "JETTY": ("Jetty / groyne", SHORE), "GROYNE": ("Jetty / groyne", SHORE), "WHARF": ("Jetty / groyne", SHORE),
    "HARBOUR": ("Marina / harbour", SHORE), "ANCHORAGE": ("Marina / harbour", SEA), "LANDING PLACE": ("Boat ramp", SHORE), "BOAT RAMP": ("Boat ramp", SHORE),
    "CAMP GROUND": ("Campsite", SHORE), "LOOKOUT": ("Coastal park / lookout", SHORE), "SOUND": ("Bay", SEA), "PASSAGE": ("Reef", SEA), "CHANNEL": ("Reef", SEA),
}
BBOX = (-35.6, -27.5, 112.9, 124.5)   # lat min, lat max, lng min, lng max


def title(name):
    small = {"of", "and", "the", "de", "la", "le"}
    out = []
    for i, w in enumerate(name.lower().split()):
        if i and w in small:
            out.append(w); continue
        w = "-".join(p[:1].upper() + p[1:] for p in w.split("-"))
        w = re.sub(r"^Mc(\w)", lambda m: "Mc" + m.group(1).upper(), w)
        w = re.sub(r"^O'(\w)", lambda m: "O'" + m.group(1).upper(), w)
        out.append(w)
    return " ".join(out)


def query(feats, offset):
    where = (f"authority='WA' AND latitude>{BBOX[0]} AND latitude<{BBOX[1]} AND longitude>{BBOX[2]} AND longitude<{BBOX[3]} "
             f"AND feature IN ({','.join(repr(f) for f in feats)})")
    qs = urllib.parse.urlencode({"f": "json", "where": where, "outFields": "name,feature,latitude,longitude", "returnGeometry": "false",
                                 "orderByFields": "objectid", "resultOffset": offset, "resultRecordCount": 2000})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(URL + "?" + qs, timeout=90) as r:
                j = json.load(r)
            if "error" in j:
                raise RuntimeError(j["error"])
            return j
        except Exception as ex:
            print("retry", attempt, ex); time.sleep(10 * (attempt + 1))
    raise RuntimeError("gazetteer not reachable")


def main(path="data/places.json"):
    d = json.load(open(path, encoding="utf-8"))
    kinds, rows = d["kinds"], d["places"]
    near = coast_index()
    names = list(FEATURES)
    got, offset = [], 0
    while True:
        j = query(names, offset)
        f = [x["attributes"] for x in j.get("features", [])]
        got += f
        if not j.get("exceededTransferLimit") or not f:
            break
        offset += len(f)
    print("gazetteer features in the area:", len(got))
    # existing names (any kind) by grid, to skip what OSM already has nearby
    have = {}
    for r in rows:
        have.setdefault(r[0].lower(), []).append((r[2], r[3]))
    added, skipped_far, skipped_dup = 0, 0, 0
    for a in got:
        kind, maxkm = FEATURES.get(a["feature"], (None, 0))
        lat, lng = a.get("latitude"), a.get("longitude")
        if not kind or lat is None or not a.get("name"):
            continue
        if not near(lat, lng, maxkm):
            skipped_far += 1; continue
        name = title(a["name"].strip())
        k = math.cos(math.radians(lat))
        if any(math.hypot((lng - x) * k, lat - y) * 111 < 2.0 for y, x in have.get(name.lower(), [])):
            skipped_dup += 1; continue
        if kind not in kinds:
            kinds.append(kind)
        rows.append([name, kinds.index(kind), round(lat, 5), round(lng, 5), ""])
        have.setdefault(name.lower(), []).append((lat, lng))
        added += 1
    print(f"added {added} names (skipped {skipped_dup} already there, {skipped_far} away from the coast)")
    if added == 0:
        return
    d["kinds"], d["places"] = kinds, rows
    src = "Composite Gazetteer of Australia (Geoscience Australia / Landgate WA Geographic Names)"
    if src not in d.get("source", ""):
        d["source"] = d.get("source", "") + "; " + src
    d["generated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    json.dump(d, open(path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main(*sys.argv[1:])
