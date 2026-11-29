"""Council beach speargun rules + Spear-guns Control Act 1955 prohibited areas -> data/zones/councils.geojson

Sources (all read in full text, Nov 2026 — see docs in the changelog):
- Council property local laws, clause 'A person must not use on, or take on to, any local government property, a spear gun,
  hand spear, gidgie or similar device' (some add 'unless permitted by a determination or permit/licence'):
  Greater Geraldton (Public Places and LG Property Local Law 2020), Wanneroo (2015, GG 2016/33), Stirling (LGP Local Law 2009 as
  amended 2026), Rockingham (2018, GG 2019/63), Busselton (LGP Local Law 2010). Cottesloe Beaches and Beach Reserves Local Law 2012
  cl 7.1(d) + 1.5: no speargun possession on its beaches/reserves and 200 m seaward; cl 2.1: no taking marine life except line fishing.
- Spear-guns Control Act 1955 s5 proclamations: GG 26 May 1978 p1597 (Geographe Bay, Shire of Busselton, 400 m from HWM between the
  Shire's eastern boundary and Meelup Brook; Busselton Jetty and 400 m seaward of any point of it); GG 2 Jul 1965 (Scarborough Beach
  etc., 200 yards). Others are named in the zone details where their exact lines can't be drawn yet.
Coastline: OpenStreetMap (data/coastline.json). Council boundaries: ABS ASGS 2021 LGA (pipeline/oneoff/src/lga_coast.geojson)."""
import json, math, warnings; warnings.filterwarnings("ignore")
from shapely.geometry import shape, mapping, LineString, Point, box, Polygon
from shapely.ops import transform, unary_union
from shapely.strtree import STRtree

coast = json.load(open('data/coastline.json'))
lga = [(f['properties']['lga_name_2021'].strip(), shape(f['geometry'])) for f in json.load(open('pipeline/oneoff/src/lga_coast.geojson'))['features']]
tree = STRtree([g for _, g in lga])

def proj(lat):
    kx, ky = 111320 * math.cos(math.radians(lat)), 110574
    return (lambda x, y, z=None: ((x - 115) * kx, (y - lat) * ky)), (lambda x, y, z=None: (x / kx + 115, y / ky + lat))

# Land managed by DBCA (national parks, conservation parks such as Point Peron, nature reserves, State forest...) is not
# council land, so a council's speargun clause doesn't reach it. On CALM land the CALM Regulations 2002 r 12(2) only ban
# spearguns in sanctuary areas and r 9 restricted areas (both already in the zone data). Source: DBCA-011 via SLIP.
DBCA_LAND = {"National Park", "Nature Reserve", "Conservation Park", "Section 5(1)(h) Reserve", "Section 5(1)(g) Reserve", "State Forest",
             "Timber Reserve", "Crown Freehold - Dept Managed", "Section 34A Freehold", "Section 131 Freehold", "RIA - Reserve"}
dbca = [shape(f['geometry']) for f in json.load(open('pipeline/oneoff/src/dbca011_coast.geojson'))['features']
        if f.get('geometry') and f['properties'].get('leg_category') in DBCA_LAND]
dtree = STRtree(dbca)
def on_dbca(pt):   # within ~40 m of DBCA-managed land
    return any(dbca[i].distance(pt) < 0.0004 for i in dtree.query(pt.buffer(0.0004)))
dbca_skipped = {}
# split the mainland coastline (islands = closed rings are left out) into ~60 m pieces, each given to the council it's in / nearest
pieces = {}
for line in coast['lines']:
    if len(line) < 2 or (line[0] == line[-1] and len(line) > 3): continue
    for a, b in zip(line, line[1:]):
        mid = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        best, bd = None, 1e9
        for i in tree.query(mid.buffer(0.03)):
            d = lga[i][1].distance(mid)
            if d < bd: best, bd = lga[i][0], d
        if best and bd < 0.02:
            if on_dbca(mid): dbca_skipped[best] = dbca_skipped.get(best, 0) + 1; continue
            pieces.setdefault(best, []).append(LineString([a, b]))

def strip(name, metres, lat0):
    to_m, to_ll = proj(lat0)
    g = unary_union(pieces.get(name, []))
    if g.is_empty: return None
    return transform(to_ll, transform(to_m, g).buffer(metres, cap_style=2, join_style=1)).simplify(0.0001)

BAN = {   # council: (local law, gazette/doc link, 'unless permitted' wording)
  "Greater Geraldton": ("Public Places and Local Government Property Local Law 2020, cl 2.5(4)", "https://www.cgg.wa.gov.au/Profiles/cgg/Assets/ClientData/Local_Laws/Public_Places_and_Local_Government_Property_Local_Law_2020.pdf", True),
  "Wanneroo": ("Public Places and Local Government Property Local Law 2015, cl 2.5(4)", "https://www.legislation.wa.gov.au/legislation/prod/gazettestore.nsf/FileURL/gg2016_033.pdf/$FILE/Gg2016_033.pdf", True),
  "Stirling": ("Local Government Property Local Law 2009 (as amended 2026), cl 2.6(4)", "https://www.stirling.wa.gov.au/awcontent/Web/Documents/City%20and%20Council/Governance%20and%20transparency/Policies/Local-Government-Property-Local-Law-2009-current-with-2026-amendment.pdf", False),
  "Rockingham": ("Public Places and Local Government Property Local Law 2018, cl 2.5(4)", "https://www.legislation.wa.gov.au/legislation/prod/gazettestore.nsf/FileURL/gg2019_063.pdf/$FILE/Gg2019_063.pdf", True),
  "Busselton": ("Local Government Property Local Law 2010, cl 2.5(4)", "https://www.busselton.wa.gov.au/documents/1892/property-local-law-2010", False),
}
CHECKED_NO_BAN = {   # read in full: no speargun clause (other rules noted)
  "Joondalup": "Its property local law only bans *using* a speargun on council property (not carrying one across the beach).",
  "Fremantle": "Its property local law bans shark fishing (including with a speargun) on council property; no general speargun ban.",
  "Mandurah": "Its property local law has no speargun clause; the waterways local law bans using a gidgee or speargun so as to cause a nuisance.",
  "Capel": "Its property local law has no speargun clause.", "Augusta Margaret River": "Its property local law has no speargun clause.",
  "Denmark": "Its Public Places and Local Government Property Local Law 2026 has no speargun clause.",
  "Jerramungup": "Its Public Places and Local Government Property Local Law 2026 has no speargun clause.",
  "Esperance": "Its property local law has no speargun clause.", "Cockburn": None, "Cottesloe": None,
}
EXTRA = {   # Spear-guns Control Act areas that can't be drawn exactly yet, shown on the council's 'not checked' card
  "Ravensthorpe": "Spear-guns Control Act prohibited area (GG 14 Jul 1961): part of Mary Ann Haven at Hopetoun, between Spence Street and Hopetoun Town Lot 93, out about 230 m from high water — no spearguns there.",
  "Gingin": "Spear-guns Control Act prohibited areas (GG 13 Jul 1956): the Moore River mouth and part of the Guilderton townsite — no spearguns there. The Shire is replacing its property local law (2025); not yet checked.",
  "Cambridge": "Town of Cambridge: no fishing between the City Beach and Floreat groynes (designated swimming area); no fishing on or within 50 m of the groynes 5-7 am to 7 pm; the Town can sign areas as no fishing or no spearfishing (Local Government and Public Property Local Law 2017 cl 5.7).",
  "Wanneroo": "1992 Spear-guns Control Act proclamation: an area shown on DOLA Miscellaneous Plan 1741 (not yet located).",
}
feats = []
for name, segs in sorted(pieces.items()):
    lat0 = unary_union(segs).centroid.y
    if name in BAN:
        law, link, permit = BAN[name]
        g = strip(name, 200, lat0)
        p = {"local_law_id": f"spear-{name.lower().replace(' ', '-')}", "name": f"{'City' if name != 'Busselton' else 'City'} of {name} beaches (no spearguns on council land)",
             "zone_type": "restricted", "prohibits": ["spear"], "ok_for": ["shore"], "approx": False,
             "note": f"Council local law: you must not take a speargun, hand spear or gidgee onto council land{' unless the council allows it by a determination or permit' if permit else ''}. Beaches and foreshore reserves here are council-managed, so no spearfishing from the shore. Line fishing is fine.",
             "details": ["✗ Spearguns, hand spears and gidgees on council beaches and reserves (" + law + ")",
                         "✓ Line fishing (normal rules)", "⚠ Spearfishing from a boat further out isn't covered by this rule — other zones may still apply",
                         *(["⚠ " + EXTRA[name]] if name in EXTRA else []),
                         "⚑ Drawn 200 m either side of the shoreline inside the council boundary — the rule is about the beach you'd enter from",
                         "ⓘ Shores managed by DBCA (national parks, conservation parks such as Point Peron, nature reserves) aren't council land, so this rule isn't drawn there; on DBCA land spearguns are only banned in sanctuary zones"],
             "link": link, "source": f"{law} (read in full, Nov 2026). Council boundary ABS ASGS 2021; coastline OpenStreetMap."}
    elif name == "Cottesloe":
        continue   # built below with the local law's own 200 m
    elif name in CHECKED_NO_BAN:
        continue
    else:
        g = strip(name, 200, lat0)
        p = {"local_law_id": f"council-unchecked-{name.lower().replace(' ', '-')}", "name": f"{name} council beaches — spearfishing rules not checked yet",
             "zone_type": "council_unchecked", "prohibits": [], "caution_for": ["spear"], "quiet": True,
             "note": "Many WA councils ban taking a speargun onto their beaches and reserves. This council's local law hasn't been checked yet — look for signs and check with the council before spearfishing from the shore.",
             "details": ["⚠ Council beach rules for spearguns not checked yet", *(["⚠ " + EXTRA[name]] if name in EXTRA else [])],
             "link": "https://www.legislation.wa.gov.au/", "source": "Placeholder until the council's local law is read."}
    if g is not None and not g.is_empty:
        feats.append({"type": "Feature", "properties": p, "geometry": mapping(g)})

# Cottesloe: its own defined area is the beaches/reserves and the sea 200 m out from low water
cg = strip("Cottesloe", 200, -31.99)
feats.append({"type": "Feature", "geometry": mapping(cg), "properties": {
  "local_law_id": "cottesloe-beaches", "name": "Town of Cottesloe beaches and 200 m out (local law)", "zone_type": "restricted", "prohibits": ["spear"], "approx": False,
  "note": "Town of Cottesloe local law: no speargun, gidgee or Hawaiian sling on its beaches and reserves or in the sea 200 m out, and no taking any marine life there except by line fishing.",
  "details": ["✗ Possessing or using a speargun, gidgee, Hawaiian sling or similar (cl 7.1(d))", "✓ Recreational line fishing (cl 2.1(2))",
              "✗ Taking any other marine life — shellfish, crabs, octopus, etc. (cl 2.1(1))", "✗ Fishing for sharks; blood lures (cl 7.1)"],
  "link": "https://www.cottesloe.wa.gov.au/documents/849/beaches-and-beach-reserves-local-law-2012",
  "source": "Town of Cottesloe Beaches and Beach Reserves Local Law 2012 cl 1.5, 2.1, 7.1 (read in full, Nov 2026)."}})

# Spear-guns Control Act 1955 — Geographe Bay (GG 26 May 1978): Shire of Busselton shore from its eastern boundary to Meelup Brook, 400 m
to_m, to_ll = proj(-33.62)
bus = unary_union(pieces["Busselton"])
geo_bay = bus.intersection(box(115.0867, -33.70, 115.70, -33.52))   # west end: Meelup Brook at Meelup Beach (115.0867 E)
gb = transform(to_ll, transform(to_m, geo_bay).buffer(400, cap_style=2, join_style=1)).simplify(0.0001)
jetty = shape(next(f for f in json.load(open('pipeline/oneoff/src/places_r2.json'))['Busselton Jetty']['features'] if f['properties'].get('type') == 'pier')['geometry'])
jb = transform(to_ll, transform(to_m, jetty).buffer(400, 16)).simplify(0.0001)
SG = "https://www.legislation.wa.gov.au/legislation/prod/gazettestore.nsf/FileURL/gg1978_036.pdf/$FILE/Gg1978_036.pdf"
for title, geom, d in [("Geographe Bay 400 m from shore — Spear-guns Control Act prohibited area", gb,
                        "That portion of Geographe Bay next to the Shire of Busselton, 400 m wide from high water mark, from the Shire's eastern boundary to Meelup Brook (western end drawn at Meelup Beach)."),
                       ("Busselton Jetty and 400 m around it — Spear-guns Control Act prohibited area", jb, "The Busselton Jetty and 400 m seaward of any point of the jetty.")]:
    feats.append({"type": "Feature", "geometry": mapping(geom), "properties": {
      "local_law_id": "spearguns-act-" + ("geographe" if "Geographe" in title else "busselton-jetty"), "name": title, "zone_type": "restricted", "prohibits": ["spear"], "ok_for": ["shore"], "approx": False,
      "note": "State law (Spear-guns Control Act 1955): using a speargun to spearfish is an offence here. " + d,
      "details": ["✗ Spearfishing with a speargun (Spear-guns Control Act 1955 s4, proclamation 10 May 1978)", "✓ Line fishing (normal rules)", "ⓘ " + d],
      "link": SG, "source": "Government Gazette 26 May 1978 p1597-8 (read in full, Nov 2026). Jetty outline and coastline OpenStreetMap."}})

# Spear-guns Control Act — Scarborough Beach (GG 2 Jul 1965): 200 yards from HWM, Reserve Street to Brighton Road
to_m, to_ll = proj(-31.894)
sc = unary_union(pieces["Stirling"]).intersection(box(115.70, -31.8981, 115.80, -31.8904))
scg = transform(to_ll, transform(to_m, sc).buffer(183, cap_style=2, join_style=1)).simplify(0.0001)
feats.append({"type": "Feature", "geometry": mapping(scg), "properties": {
  "local_law_id": "spearguns-act-scarborough", "name": "Scarborough Beach — Spear-guns Control Act prohibited area", "zone_type": "restricted", "prohibits": ["spear"], "ok_for": ["shore"], "approx": False,
  "note": "State law (Spear-guns Control Act 1955): no spearfishing within 200 yards (183 m) of high water between Reserve Street and Brighton Road.",
  "details": ["✗ Spearfishing with a speargun (proclamation 23 Jun 1965)", "ⓘ Also proclaimed in 1965 (all inside Marmion Marine Park, where shore spearfishing is already banned): Trigg Island, Mettams Pool, Hamersley Pool, North Beach and Watermans Bay"],
  "link": "https://www.legislation.wa.gov.au/legislation/prod/gazettestore.nsf/FileURL/gg1966_042.pdf/$FILE/Gg1966_042.pdf",
  "source": "Government Gazette 2 Jul 1965 (reprinted GG 9 May 1966 p1176-7). Street ends OpenStreetMap."}})

# Department of Transport: Prohibited Swimming Areas (DOT-005) — you can't spearfish where you can't swim
seen = set()
for f in json.load(open('pipeline/oneoff/src/dot_swim_prohibited.geojson'))['features']:
    g = shape(f['geometry'])
    if g.is_empty or not (113.4 <= g.centroid.x <= 124.5 and -35.6 <= g.centroid.y <= -28.3): continue
    k = (round(g.centroid.x, 5), round(g.centroid.y, 5), round(g.area, 10))
    if k in seen: continue
    seen.add(k)
    feats.append({"type": "Feature", "geometry": mapping(g.simplify(0.00002)), "properties": {
      "local_law_id": f"dot-swim-{f['properties'].get('navwat_id')}", "name": "Swimming prohibited (Department of Transport)", "zone_type": "restricted",
      "prohibits": ["spear"], "ok_for": ["shore"], "approx": False,
      "note": "A gazetted Prohibited Swimming Area under the Navigable Waters Regulations (usually a boat ramp, harbour or channel) — no swimming, so no spearfishing.",
      "details": ["✗ Swimming, snorkelling and spearfishing (Department of Transport Prohibited Swimming Area)", "⚠ Boat traffic — stay clear of launching lanes and channels"],
      "link": "https://www.transport.wa.gov.au/imarine/restricted-areas-of-navigable-waters.asp",
      "source": "Department of Transport, Navigable Water Regulation Areas (DOT-005) via SLIP, layer 'Prohibited Swimming Area' (Nov 2026)."}})
print('DBCA-managed coast pieces left out per council:', dbca_skipped)
out = {"type": "FeatureCollection", "generated_at": "2026-11-29", "source": __doc__.split('\n')[0], "features": feats}
def rnd(c): return [rnd(x) for x in c] if isinstance(c[0], (list, tuple)) else [round(c[0], 5), round(c[1], 5)]
for f in feats: f['geometry']['coordinates'] = rnd(f['geometry']['coordinates'])
json.dump(out, open('data/zones/councils.geojson', 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(feats), 'features;', 'councils with coast:', sorted(pieces))
for f in feats: print(' ', f['properties']['zone_type'], f['properties']['name'][:70])
