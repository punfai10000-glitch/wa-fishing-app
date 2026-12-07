"""Council local-law areas added to data/zones/access.geojson (re-run after editing).

1. City of Cockburn - no spearguns on a beach or foreshore, which the local law defines to include the water
   200 m seaward of low water mark next to the district (Local Laws 2000 cl 3.3(w); the City's fishing page:
   "Spearfishing ... is prohibited in Cockburn waterways and beaches. Fines will apply").
   Built as the OSM coastline inside the City's mainland boundary (ABS ASGS 2021 LGA), widened 200 m each side
   with flat ends so it doesn't spill into Fremantle or Kwinana. Rottnest, Carnac and Garden Island excluded.
3. DPIRD year-round area closures not in the order layers (West Coast bioregion page, checked 29 Nov 2026):
   Lake Clifton (no fishing), Yallingup Reef observation area (400 m radius of the Yallingup Brook mouth: only squid,
   cuttlefish, rock lobster and blue swimmer crab may be taken), Heirisson Island lakes (no fishing), Hamelin Bay
   (rays and skates protected). Shapes from OpenStreetMap via Nominatim (pipeline/oneoff/osm_places.geojson).
4. Penguin Island (Shoalwater Islands Marine Park) - day visits only; closed from after the WA Day long weekend
   (early June) to mid-October for penguin breeding, and on days of 35 C+ (DBCA visitor guide Nov 2023, Explore
   Parks page checked 29 Nov 2026). Island outline = OSM coastline, grown 100 m. Plus the sandbar to Mersey Point
   (people have drowned crossing it; infringements during sandbar closures) as a 120 m corridor.
2. Woodman Point Ammo Jetty - closed to the public while it is rebuilt (approximate corridor; jetty geometry
   was not available, ~250 m west from the shore, 40 m wide).
"""
import json, math
from shapely.geometry import shape, mapping, LineString, MultiLineString, box
import warnings; warnings.filterwarnings("ignore")
from shapely.ops import transform, unary_union

LAT0, LON0 = -32.12, 115.76
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574
to_m = lambda x, y, z=None: ((x - LON0) * KX, (y - LAT0) * KY)
to_ll = lambda x, y, z=None: (x / KX + LON0, y / KY + LAT0)

lga = shape(json.load(open('pipeline/oneoff/lga_cockburn.geojson'))['features'][0]['geometry'])
coast = json.load(open('data/coastline.json'))
lines = [LineString(l) for l in coast['lines'] if len(l) > 1]
near = unary_union([l for l in lines if l.intersects(lga.buffer(0.01))])
# The ABS outline is generalised (the OSM coastline can sit 100 m+ outside it at groynes and points), so take the
# coastline within ~300 m of the City, then cut it at the latitudes where the City's boundary meets the coast so
# the strip doesn't spill into Fremantle (north) or Kwinana (south).
tight = near.intersection(lga.buffer(0.0003))
ys = [y for g in getattr(tight, 'geoms', [tight]) for _, y in g.coords]
inside = near.intersection(lga.buffer(0.003)).intersection(box(115.70, min(ys), 115.80, max(ys)))
print('coast cut at', round(min(ys), 5), round(max(ys), 5))
strip_m = transform(to_m, inside).buffer(200, cap_style=2, join_style=1)
strip = transform(to_ll, strip_m).simplify(0.00003)
print('strip bounds', [round(v, 4) for v in strip.bounds], 'area km2', round(strip_m.area / 1e6, 2))

COCKBURN = {
  "local_law_id": "cockburn-spear",
  "name": "City of Cockburn beaches and foreshore (no spearguns, local law)",
  "zone_type": "restricted",
  "prohibits": ["spear"],
  "note": "City of Cockburn local law: no carrying or firing a speargun on a beach or foreshore, which includes the water up to 200 m out from low tide. The City says spearfishing is prohibited at Cockburn beaches and waterways and fines apply.",
  "details": [
    "✗ No spearfishing (no carrying or firing a speargun) on Cockburn beaches or within 200 m of the shore",
    "✓ Line fishing is allowed under the normal rules, except where signposted",
    "✗ No fishing at all in the Coogee Maritime Trail / Omeo Wreck area, the Port Coogee waterways or the Coogee Beach shark barrier",
    "✗ No fishing for sharks",
    "⚠ Beyond 200 m from shore, state rules apply (spearfishing allowed, e.g. from a boat)"
  ],
  "link": "https://www.cockburn.wa.gov.au/Recreation-and-Attractions/Marina,-Beaches-and-Fishing/Fishing-General",
  "source": "City of Cockburn Local Laws 2000 cl 3.3(w) and 'beach'/'foreshore' definitions; City of Cockburn Fishing General page (checked 28 Nov 2026). Boundary: ABS ASGS 2021 LGA; coastline: OpenStreetMap.",
  "approx": False
}
jx0 = 115.75922
JETTY = {
  "local_law_id": "ammo-jetty-closed",
  "name": "Woodman Point Ammo Jetty (closed for rebuilding)",
  "zone_type": "restricted",
  "prohibits": ["shore", "spear"],
  "note": "The jetty is closed to the public after storm damage (June 2026) while a new one is built, expected to reopen around summer 2027. Parts of John Graham Reserve are closed until late 2027.",
  "details": [
    "✗ No access to the jetty until the new jetty opens",
    "✓ Transport WA suggests Woodman Point Groyne or Sue’s Groyne instead (spearfishing is still not allowed within 200 m of Cockburn beaches)"
  ],
  "link": "https://www.transport.wa.gov.au/marine/projects-coastal-management/maritime-coastal-infrastructure-projects/new-woodman-point-ammo-jetty",
  "source": "Department of Transport WA (checked 28 Nov 2026). Jetty outline approximate.",
  "approx": False,
  "until": "2027-12-31"
}
jetty = box(jx0 - 250 / KX, -32.12425 - 20 / KY, jx0 + 10 / KX, -32.12425 + 20 / KY)

osm = {f['properties']['name']: shape(f['geometry']) for f in json.load(open('pipeline/oneoff/osm_places.geojson'))['features']}
DP = "https://www.dpird.wa.gov.au/individuals/recreational-fishing/recreational-fishing-rules/west-coast-bioregion/"
mouth = osm['Yallingup Brook'].coords[-1] if osm['Yallingup Brook'].coords[-1][0] < osm['Yallingup Brook'].coords[0][0] else osm['Yallingup Brook'].coords[0]
yal = transform(to_ll, transform(to_m, __import__('shapely.geometry', fromlist=['Point']).Point(mouth)).buffer(400, 32))
closed = closures = json.load(open('data/zones/closures.geojson'))['features']
hamelin = [shape(f['geometry']) for f in closures if f['properties'].get('name', '').startswith('Hamelin Bay Recreation Zone')]
from shapely.geometry import Polygon, Point
pen_ring = next(l for l in coast['lines'] if len(l) > 10 and l[0] == l[-1] and 115.688 < min(p[0] for p in l) and max(p[0] for p in l) < 115.695 and -32.31 < min(p[1] for p in l) and max(p[1] for p in l) < -32.30)
pen = Polygon(pen_ring)
pen_zone = transform(to_ll, transform(to_m, pen).buffer(100, 16)).simplify(0.00003)
mersey = (115.7007, -32.3044)   # Mersey Point shore (OSM coastline)
from shapely.ops import nearest_points
p_end = nearest_points(pen.exterior, Point(mersey))[0]
bar = transform(to_ll, transform(to_m, LineString([p_end.coords[0], mersey])).buffer(120, 8)).simplify(0.00003)
PG = "https://exploreparks.dbca.wa.gov.au/park/penguin-island-conservation-park"
# Old Kwinana Bulk Terminal (KBT) jetty at Naval Base beach ("Bulk Jetty Dive Site"): Fremantle Ports has banned all
# diving there because the structure is unsafe (Westport engagement notice, 2026). The jetty line here runs from the
# shore (OSM coastline, 115.76719 E -32.20977) to Berth 2 as OpenStreetMap places it; the signed no-diving zone itself isn't published, so approx.
kbt = transform(to_ll, transform(to_m, LineString([(115.76719, -32.20977), (115.76297, -32.21196)])).buffer(100, 8)).simplify(0.00003)
KBT = [({"local_law_id": "kbt-jetty-no-diving", "name": "Old Kwinana Bulk Terminal jetty — no diving (Fremantle Ports)", "zone_type": "restricted",
         "prohibits": ["spear"], "ok_for": ["shore"], "approx": True,
         "note": "Fremantle Ports has banned all diving at the old Kwinana Bulk Terminal jetty (the 'Bulk Jetty Dive Site' at Naval Base beach, off Riseley Road) because the structure is unsafe. Penalties apply for entering the no-diving zone. The exact zone isn't published — follow the signs.",
         "details": ["\u2717 Diving, snorkelling and spearfishing at or near the jetty", "\u26a0 Unsafe structure in Port waters — don't climb or swim under it",
                     "\u26a0 Area to become the Westport container terminal; access will change", "\u2691 Drawn 100 m around the jetty line (approximate)"],
         "link": "https://www.surveymonkey.com/r/WestportEngagement",
         "source": "Westport / Fremantle Ports notice on the Bulk Jetty Dive Site (2026). Jetty line from OpenStreetMap berth points, approximate."}, kbt)]
PENGUIN = [
  ({"local_law_id": "penguin-island", "name": "Penguin Island (day visits; closed June – mid-October)", "zone_type": "restricted", "prohibits": ["spear"],
    "daylight_only": True, "no_halo": True, "closed_md": [["06-08", "09-30"]], "maybe_closed_md": [["06-01", "06-07"], ["10-01", "10-20"]],
    "closed_why": "Penguin Island is closed to all visitors from after the WA Day long weekend in June to mid-October, while the little penguins breed.",
    "note": "Day visits only, mid-October to early June (ferry from Mersey Point). Line fishing OK from the beaches; no spearfishing \u2014 the water around the island is the Shoalwater Bay wildlife zone.",
    "details": ["\u2717 Closed to everyone from after the WA Day long weekend (early June) to mid-October \u2014 little penguin breeding",
                "\u2717 Also closed on days forecast 35 \u00b0C or hotter (1 Dec \u2013 28 Feb) and when weather makes the crossing unsafe \u2014 check DBCA Park Alerts (alerts.dbca.wa.gov.au)",
                "\u26a0 Daylight only \u2014 keep to beaches, boardwalks and paths (penguin burrows and nesting birds)",
                "\u2713 Line fishing from the beaches (Shoalwater Bay wildlife zone rules)", "\u2717 Spearfishing \u2014 the water around the island is the Shoalwater Bay wildlife zone",
                "\u26a0 Don't walk the sandbar from Mersey Point \u2014 take the ferry"],
    "link": PG, "source": "DBCA Shoalwater Islands Marine Park visitor guide (Nov 2023); DBCA Explore Parks, Penguin Island (checked 29 Nov 2026). Island outline OpenStreetMap."}, pen_zone),
  ({"local_law_id": "penguin-sandbar", "name": "Penguin Island sandbar \u2014 don't walk across", "zone_type": "restricted", "prohibits": [], "danger": True,
    "note": "People have drowned trying to cross the sandbar between Mersey Point and Penguin Island. Strong rips and currents can occur and the depth changes quickly. Take the ferry.",
    "details": ["\u26a0 People have drowned crossing here \u2014 strong rips and currents, depth changes fast", "\u2717 Infringements may be issued for ignoring sandbar closures",
                "\u2713 Take the ferry from Mersey Point (mid-October to early June)"],
    "link": PG, "source": "DBCA Shoalwater Islands Marine Park visitor guide (Nov 2023). Corridor drawn 120 m each side of a straight line, approximate.", "approx": True}, bar),
]
print('penguin', [round(v, 4) for v in pen_zone.bounds], 'bar', [round(v, 4) for v in bar.bounds])
EXTRA = [
  ({"local_law_id": "lake-clifton", "name": "Lake Clifton (closed to all fishing)", "zone_type": "sanctuary", "prohibits": ["shore", "spear"],
    "note": "Lake Clifton is closed to all fishing (DPIRD year-round closure). It protects the living thrombolites.",
    "details": ["\u2717 No fishing of any kind"], "link": DP, "source": "DPIRD West Coast bioregion rules; lake outline OpenStreetMap"}, osm['Lake Clifton']),
  ({"local_law_id": "yallingup-reef-oa", "name": "Yallingup Reef observation area (400 m around Yallingup Brook mouth)", "zone_type": "restricted", "prohibits": ["shore", "spear"],
    "note": "Within 400 m of the Yallingup Brook mouth you may only take squid, cuttlefish, rock lobster and blue swimmer crabs. No finfish by line or spear; all shellfish, reef-top animals, seahorses and sea plants are protected.",
    "details": ["\u2713 Squid, cuttlefish, rock lobster and blue swimmer crabs only", "\u2717 No finfish (line or spear)", "\u2717 Shellfish, reef-top animals, crustaceans, seahorses and sea plants are protected"],
    "link": DP, "source": "DPIRD West Coast bioregion rules (Yallingup Reef observation area); brook mouth from OpenStreetMap", "approx": True}, yal),
  ({"local_law_id": "heirisson-lakes", "name": "Heirisson Island (lakes closed to fishing)", "zone_type": "restricted", "prohibits": [],
    "note": "The lakes on Heirisson Island downstream of the Causeway are closed to all fishing. Fishing in the Swan River around the island follows the normal river rules (no spearfishing in rivers).",
    "details": ["\u2717 No fishing in the lakes on the island", "\u2713 Line fishing in the river around the island (normal rules)", "\u2717 Spearfishing (all rivers and estuaries)"],
    "link": DP, "source": "DPIRD West Coast bioregion rules; island outline OpenStreetMap"}, osm['Heirisson Island']),
] + PENGUIN + KBT + [({"local_law_id": "hamelin-rays", "name": "Hamelin Bay — rays and skates protected", "zone_type": "species", "prohibits": [],
      "note": "All ray and skate species are protected in Hamelin Bay.", "details": ["\u2717 Rays and skates (all species)"], "link": DP,
      "source": "DPIRD West Coast bioregion rules"}, g) for g in hamelin]

# Shire of Waroona Local Government Property Local Law 2014 cl 5.3 + Schedule 2 (read Dec 2026): the Designated Recreation Area at
# Preston Beach is the foreshore between low and high water, 150 m north and 150 m south of the prolonged northern boundary of the
# pedestrian access way onto the beach via Reserve 32010. Fishing activities are banned there 1 Nov - 30 Apr. Reserve 32010's access
# way isn't in our data, so the strip is centred on the shoreline point nearest the main beach car park and toilets (OSM) - approximate.
from shapely.geometry import LineString as _LS
from shapely.ops import nearest_points as _np
_coast = json.load(open('data/coastline.json'))
_pc = Point(115.6500, -32.8825)
_best = None
for _line in _coast['lines']:
    if len(_line) < 2: continue
    _ls = _LS(_line)
    if _ls.distance(_pc) < 0.01 and (_best is None or _ls.distance(_pc) < _best.distance(_pc)): _best = _ls
_q = _np(_best, _pc)[0]
_d = _best.project(_q)
from shapely.ops import substring as _sub
_seg = _sub(_best, max(0, _d - 150 / KY), _d + 150 / KY)
_pres = _seg.buffer(45 / KY, cap_style=2)
PRESTON = [({"local_law_id": "preston-beach-rec-area", "name": "Preston Beach designated recreation area — no fishing 1 Nov – 30 Apr",
    "zone_type": "restricted", "prohibits": [], "ok_for": ["shore", "spear"], "approx": True,
    "closed_md": [["11-01", "12-31"], ["01-01", "04-30"]],
    "closed_why": "Preston Beach designated recreation area — between 1 November and 30 April no fishing activities are allowed in this 300 m strip of beach (Shire of Waroona Local Government Property Local Law 2014, cl 5.3(2)). Fish outside the signposted area.",
    "note": "A 300 m strip of beach by the main Preston Beach access (150 m each way). From 1 November to 30 April you must not carry out any activities associated with fishing there; from May to October normal rules apply.",
    "details": ["\u2717 Any fishing activity, 1 November \u2013 30 April (cl 5.3(2))", "\u2717 Fishing for sharks with set or buoyed lines, or using blood or lures to attract sharks \u2014 all year (cl 5.3(4))",
                "\u2717 Vehicles and sand boarding without Shire permission, 1 November \u2013 30 April (cl 5.3(3))",
                "\u2691 Approximate: the law measures from the access way through Reserve 32010; the app centres it on the main beach car park \u2014 the signs mark it"],
    "link": "https://waroona.wa.gov.au/documents/1439/local-government-property-local-law-2014",
    "source": "Shire of Waroona Local Government Property Local Law 2014 cl 5.3 and Schedule 2 (read Dec 2026). Position approximate (main beach car park, OpenStreetMap)."}, _pres)]
# DoT Temporary Notice to Mariners 6876 (read Dec 2026): Thomson Bay Marine Logistics Hub, Rottnest - exclusion zone around the works
# at the Army Groyne (-32 0.01', 115 33.02'), 50 m during piling Oct 2026 - Nov 2027; entering the exclusion zone is prohibited.
_ax, _ay = 115 + 33.02 / 60, -(32 + 0.01 / 60)
ARMY = [({"local_law_id": "rottnest-army-groyne-works", "name": "Army Groyne, Thomson Bay (Rottnest) — works exclusion zone",
    "zone_type": "restricted", "prohibits": ["shore", "spear"], "approx": True, "until": "2027-11-30",
    "note": "Marine works at the Army Groyne (Thomson Bay Marine Logistics Hub). Entering the exclusion zone, marked by yellow special marks, is prohibited until the works finish (planned 30 November 2027).",
    "details": ["\u2717 No entry to the 50 m exclusion zone during piling (Oct 2026 \u2013 Nov 2027)", "\u2691 Circle drawn from the notice's point; the yellow marks on the water show the real zone"],
    "link": "https://www.transport.wa.gov.au/imarine/perth-tntm.asp",
    "source": "Department of Transport Temporary Notice to Mariners 6876 (read Dec 2026)."}, Point(_ax, _ay).buffer(50 / KY))]
EXTRA += PRESTON + ARMY

path = 'data/zones/access.geojson'
d = json.load(open(path))
d['features'] = [f for f in d['features'] if not f['properties'].get('local_law_id')]
d['features'] += [{"type": "Feature", "properties": COCKBURN, "geometry": mapping(strip)},
                  {"type": "Feature", "properties": JETTY, "geometry": mapping(jetty)}]
d['features'] += [{"type": "Feature", "properties": p, "geometry": mapping(g)} for p, g in EXTRA]
json.dump(d, open(path, 'w'), separators=(',', ':'))
print('features', len(d['features']))
