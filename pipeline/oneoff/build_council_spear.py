"""Council beach speargun rules + DoT prohibited swimming areas -> data/zones/councils.geojson

Sources (all read in full text, Nov 2026 — see docs in the changelog):
- Council property local laws, clause 'A person must not use on, or take on to, any local government property, a spear gun,
  hand spear, gidgie or similar device' (some add 'unless permitted by a determination or permit/licence'):
  Greater Geraldton (Public Places and LG Property Local Law 2020), Wanneroo (2015, GG 2016/33), Stirling (LGP Local Law 2009 as
  amended 2026), Rockingham (2018, GG 2019/63), Busselton (LGP Local Law 2010). Cottesloe Beaches and Beach Reserves Local Law 2012
  cl 7.1(d) + 1.5: no speargun possession on its beaches/reserves and 200 m seaward; cl 2.1: no taking marine life except line fishing.
- Wanneroo re-read Dec 2026: cl 1.3(b) applies the law 200 m seaward, but cl 2.5(4) only bans spearguns on 'local government property'
  (land the City owns, leases or manages), so the ban is on the beach/foreshore, not the sea. Amendment 2017 (GG 2017/60) only adds
  beach/dune definitions and a vehicle ban; the proposed 2026 law (advertised May 2026) keeps cl 2.5(4).
- Gingin read Dec 2026: Local Government Property Local Law 2004 (as amended 2018) and Activities in Thoroughfares and Public Places
  and Trading Local Law 2004 have no speargun clause; determinations (cl 2.8, 'projectiles') aren't published online.
- The Spear-guns Control Act 1955 prohibited areas are no longer used: the Act was repealed from 29 Nov 2016 (Statutes (Repeals) Act 2016 s 20).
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
  "Waroona": ("Local Government Property Local Law 2014, cl 2.9(1)(m)", "https://waroona.wa.gov.au/documents/1439/local-government-property-local-law-2014", False),
}
TITLE = {"Waroona": "Shire of Waroona"}
BAN_NOTE = {   # councils whose clause isn't the usual 'spear gun, hand spear, gidgee' wording
  "Waroona": "Shire local law: on any property owned or controlled by the Shire you must not carry or discharge a 'firearm, air-gun, or other missile discharging device', or discharge a 'spear or missile' (cl 2.9(1)(m)). A speargun is a device that fires a spear, so the app treats this as no spearguns on Shire beaches and reserves — no spearfishing from the shore. The clause doesn't name spearguns; ask the Shire if you need it confirmed. Line fishing is fine (except the Preston Beach recreation strip, 1 Nov – 30 Apr).",
}
CHECKED_NO_BAN = {   # read in full: no speargun clause (other rules noted)
  "Joondalup": "Its property local law only bans *using* a speargun on council property (not carrying one across the beach).",
  "Fremantle": "Its property local law bans shark fishing (including with a speargun) on council property; no general speargun ban.",
  "Mandurah": "Its property local law has no speargun clause; the waterways local law bans using a gidgee or speargun so as to cause a nuisance.",
  "Capel": "Its property local law has no speargun clause.", "Augusta Margaret River": "Its property local law has no speargun clause.",
  "Denmark": "Its Public Places and Local Government Property Local Law 2026 (gazetted 6 Jan 2026) has no speargun clause.",
  "Kwinana": "Its Local Government Property Local Law 2026 (in force 30 Jun 2026) has no speargun clause (read Dec 2026).",
  "Albany": "Its Local Government Property Local Law 2011 (consolidated Feb 2025) has no speargun clause (read Dec 2026).",
  "Harvey": "Its Local Government Property Local Law 2017 has no speargun clause (read Dec 2026).",
  "Northampton": "Its Local Government Property Local Law 2017 and Activities in Thoroughfares and Public Places and Trading Local Law 2017 have no speargun clause (read Dec 2026).",
  "Esperance": "Its property local law has no speargun clause.", "Cockburn": None, "Cottesloe": None,
  "Nannup": "The Shire has no property or beach local law in force (its Dec 2026 list: Standing Orders, Parking, Bush Fire Brigades, Dogs, Health).",
}
# Councils whose local laws were read and have no speargun clause, but which can still ban 'projectiles' at particular places by
# a determination (shown by signs) and whose register of determinations isn't published online: a quiet caution, not a plain OK.
CHECKED_SIGNS = {
  "Gingin": {"law": "Local Government Property Local Law 2004 (as amended 2018) and Activities in Thoroughfares and Public Places and Trading Local Law 2004",
             "link": "https://gingin.wa.gov.au/local-laws",
             "details": ["✓ No speargun ban in the Shire's local laws (Local Government Property Local Law 2004 as amended 2018; Activities in Thoroughfares and Public Places and Trading Local Law 2004 — read Dec 2026)",
                         "⚠ The Shire can ban 'projectiles' at particular places by a determination (cl 2.8), shown by signs — its register isn't online, so read the signs at the beach access",
                         "ⓘ A new Public Places and Local Government Property Local Law 2025 was drafted but isn't on the Shire's list of local laws in force (Dec 2026)",
                         "ⓘ Moore River at Guilderton is a river mouth — WA closes rivers to spearfishing"]},
  "Ravensthorpe": {"law": "Local Government Property Local Law 2010 (Government Gazette 8 Jun 2010)",
             "link": "https://www.legislation.wa.gov.au/legislation/prod/gazettestore.nsf/FileURL/gg2010_102.pdf/$FILE/Gg2010_102.pdf",
             "details": ["✓ No speargun ban in the Shire's Local Government Property Local Law 2010 (read Dec 2026)",
                         "⚠ The Shire can ban 'projectiles' at particular places by a determination (cl 2.7–2.8), shown by signs — none is listed in the law's Schedule 2, but read the signs at the beach access",
                         "ⓘ The law covers the beach and the water next to it, out to 200 m (cl 1.4, 1.6). Its fauna clause (cl 4.3) allows taking animals where another written law authorises it — normal DPIRD recreational fishing rules"]},
}
EXTRA = {   # other council rules that aren't drawn, shown on the council's card
  "Jerramungup": "Laws in force: Local Government Property Local Law 2005, Beach Access Local Law 1997 and By-laws Relating to Reserves and Foreshores 1986 — not read yet. The draft Public Places and Local Government Property Local Law 2026 (read Dec 2026) has no speargun ban; it lets the Shire ban 'projectiles' at signed places.",
  "Dandaragan": "Its Property Local Law lets the Shire put up signs that regulate, restrict or ban activities on the beach or in the water (Shire beach-closure policy). The law itself couldn't be read online yet — check signs at Cervantes, Jurien Bay and other accesses.",
  "Irwin": "Its Local Government Property Local Law 2000 couldn't be read online yet.",
  "Chapman Valley": "Its Activities in Thoroughfares and Public Places and Trading Local Law 2016 has no speargun clause (read Dec 2026); no Shire property local law found online.",
  "Bunbury": "Its Public Places and Local Government Property Local Law (consolidated 2025) blocks automatic reading — not checked yet.",
  "Nedlands": "Its Local Law Relating to Reserves, Foreshores and Beaches couldn't be read online yet.",
  "Mosman Park": "Its Local Government Property, Activities and Trading in Thoroughfares and Public Places Local Law 2025 (gazetted June 2025) couldn't be found online yet.",
  "Wanneroo": "Yanchep Lagoon: Tourism WA's page also says spearfishing is prohibited at all times there and there's no fishing between the red and yellow flags. The City's new Public Places and Local Government Property Local Law 2026 (advertised May 2026; not in the Government Gazette as of Dec 2026) keeps the same speargun clause, so the rule carries on.",
  "Cambridge": "Town of Cambridge: no fishing between the City Beach and Floreat groynes (designated swimming area); no fishing on or within 50 m of the groynes 5-7 am to 7 pm; the Town can sign areas as no fishing or no spearfishing (Local Government and Public Property Local Law 2017 cl 5.7).",
}
feats = []
for name, segs in sorted(pieces.items()):
    lat0 = unary_union(segs).centroid.y
    if name in BAN:
        law, link, permit = BAN[name]
        g = strip(name, 200, lat0)
        p = {"local_law_id": f"spear-{name.lower().replace(' ', '-')}", "name": f"{TITLE.get(name, 'City of ' + name)} beaches (no spearguns on council land)",
             "zone_type": "restricted", "prohibits": ["spear"], "ok_for": ["shore"], "approx": False,
             "note": BAN_NOTE.get(name) or f"Council local law: you must not use, or take onto, council land a speargun, hand spear or gidgee{' unless the council has allowed it (a determination, permit or licence)' if permit else ''}. The beach accesses, dunes and foreshore reserves are council land, so no spearfishing from the shore. Line fishing is fine.",
             "details": ["✗ Spearguns, hand spears and gidgees on council beaches and reserves (" + law + ")",
                         "✓ Line fishing (normal rules)", "⚠ Not covered by this rule: entering over land the council doesn't manage (e.g. a State/Crown access track) or diving from a boat beyond the council foreshore — those depend on that land's manager and DPIRD state rules",
                         "✗ DPIRD state rules still apply: boat and kayak spearfishing for demersal fish is closed on the West Coast until spring 2027, and WA dhufish can't be speared from the shore",
                         *(["⚠ " + EXTRA[name]] if name in EXTRA else []),
                         "⚑ Drawn 200 m either side of the shoreline inside the council boundary — the rule is about the beach you'd enter from",
                         "ⓘ The rule covers land the council owns or manages. The app treats every beach access in the council area as council land; it hasn't been checked parcel by parcel, so signs at the access are the final word",
                         "ⓘ Shores managed by DBCA (national parks, conservation parks such as Point Peron, nature reserves) aren't council land, so this rule isn't drawn there; on DBCA land spearguns are only banned in sanctuary zones"],
             "link": link, "source": f"{law} (read in full, {'Dec' if name in BAN_NOTE else 'Nov'} 2026). Council boundary ABS ASGS 2021; coastline OpenStreetMap."}
    elif name == "Cottesloe":
        continue   # built below with the local law's own 200 m
    elif name in CHECKED_NO_BAN:
        continue
    elif name in CHECKED_SIGNS:
        cs = CHECKED_SIGNS[name]
        g = strip(name, 200, lat0)
        p = {"local_law_id": f"council-signs-{name.lower().replace(' ', '-')}", "name": f"{name} council beaches — no speargun ban in local laws (check signs)",
             "zone_type": "council_unchecked", "prohibits": [], "caution_for": ["spear"], "quiet": True,
             "note": "The Shire's local laws (read in full, Dec 2026) don't ban spearguns on its beaches. It can still ban them at particular places by a determination, which must be signposted, and its register isn't online — read the signs where you walk onto the beach.",
             "details": cs["details"], "link": cs["link"], "source": cs["law"] + " (read in full, Dec 2026)."}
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

# Marinas and boat harbours (OpenStreetMap, built by build_marinas.py): their own rules (port authority, Department of
# Transport boat harbour, council or marina operator) often ban swimming, diving or spearfishing, and the app hasn't read them,
# so spearfishing there is a quiet "not checked" caution, never a plain OK. Line fishing isn't affected.
GENERIC = {'Marina / boat harbour', 'Inner Harbour', 'Fishing Boat Harbour'}
# Harbours whose own rules have been read: osm id -> rule
MARINA_NOTES = {   # temporary notices shown on an otherwise unread marina's card
  "node/3020493266": "DoT Temporary Notice 6938: two works zones in Ocean Reef Boat Harbour are closed to boating and swimming is prohibited there until 31 March 2027 (yellow buoys with flashing lights). Spearfishing here is already banned by the Marmion Marine Park rules.",
}
READ_RULES = {
  "way/758262613": {   # Two Rocks Marina
    "name": "Two Rocks Marina — no swimming or diving in the harbour and entrance",
    "note": "Department of Transport's Two Rocks and Moore River boating guide (July 2025): unless Two Rocks Marina management gives special permission, swimming or diving within the harbour and harbour entrance is prohibited — so no spearfishing or snorkelling inside. Outside the breakwaters the normal beach rules apply (City of Wanneroo beaches: no spearguns on council land).",
    "details": ["✗ Swimming, diving, snorkelling and spearfishing in the harbour and harbour entrance (unless marina management gives special permission)",
                "⚠ The same list also prohibits placing fishing nets, pots, lines or floats in the harbour or entrance channel, cleaning fish or dumping offal, and anchoring — check the signs before line fishing inside",
                "ⓘ Outside the breakwaters: City of Wanneroo beach rules (no spearguns on council land) and DPIRD state rules",
                "⚠ Boat traffic in the channel and around the ramps; 5 knot limit",
                "ⓘ Drawn from OpenStreetMap's harbour outline — the entrance channel just outside it is covered by the same rule"],
    "link": "https://www.transport.wa.gov.au/getmedia/dc78e63e-b065-4604-aba4-f4b4a78e909a/MAC_G_Boating_TwoRocks_MooreRiver.pdf",
    "source": "Department of Transport, Boating Guide Two Rocks and Moore River (July 2025), 'Two Rocks Marina' section (read Dec 2026). Outline: OpenStreetMap way/758262613."},
}
for f in json.load(open('pipeline/oneoff/src/marinas.geojson'))['features']:
    g, pr = shape(f['geometry']), f['properties']
    c = g.centroid
    near = min(lga, key=lambda x: x[1].distance(c))[0]
    name = pr['name'] if pr['name'] not in GENERIC else f"{pr['name']} ({near})"
    rr = next((READ_RULES[o] for o in pr['osm'] if o in READ_RULES), None)
    if rr:
        feats.append({"type": "Feature", "geometry": mapping(g), "properties": {
          "local_law_id": "marina-" + pr['osm'][0].replace('/', '-'), "name": rr["name"], "zone_type": "restricted", "marina": True,
          "prohibits": ["spear"], "ok_for": ["shore"], "approx": bool(pr['approx']), "note": rr["note"], "details": rr["details"],
          "link": rr["link"], "source": rr["source"]}})
        continue
    feats.append({"type": "Feature", "geometry": mapping(g), "properties": {
      "local_law_id": "marina-" + pr['osm'][0].replace('/', '-'), "name": f"{name} — marina rules not checked",
      "zone_type": "council_unchecked", "marina": True, "prohibits": [], "caution_for": ["spear"], "quiet": True, "approx": bool(pr['approx']),
      "note": "Marinas and boat harbours often ban swimming, diving and spearfishing (port, Department of Transport, council or marina rules). This one's rules haven't been checked — read the signs at the entrance before you go in the water.",
      "details": ["⚠ Spearfishing: the harbour's own rules not checked yet", "⚠ Boat traffic in the channel and around the ramps",
                  *(["⚠ " + MARINA_NOTES[o] for o in pr['osm'] if o in MARINA_NOTES]),
                  *(["ⓘ Outline is a 150 m circle around the OpenStreetMap point — the real harbour may be bigger"] if pr['approx'] else [])],
      "link": "https://www.transport.wa.gov.au/imarine/restricted-areas-of-navigable-waters.asp",
      "source": "Outline: OpenStreetMap (" + ", ".join(pr['osm'][:3]) + "), Dec 2026. Rules: not read yet."}})

# Spear-guns Control Act 1955 prohibited areas (Geographe Bay, Busselton Jetty, Scarborough, Hopetoun, Guilderton...) are NOT drawn:
# the Act was repealed by the Statutes (Repeals) Act 2016 s 20 from 29 Nov 2016, with no savings provision, so the areas
# proclaimed under its s 5 lapsed with it (EM: the Weapons Act 1999 now covers spear guns). Removed 30 Nov 2026.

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
