"""Official DPIRD fishing prohibition areas (Fish Resources Management Act orders) for Geraldton/Abrolhos -> Esperance.

Source: Landgate SLIP public ArcGIS service 'DPIRD_Fisheries_Guide' (Fisheries Guide - CEO Notices &
Consolidated Notices and Orders). Each feature links to the legal order PDF on wa.gov.au.
Writes data/zones/closures.geojson. Never overwrites a good file with an empty/partial result.
"""
import json, os, re, sys, time, urllib.parse, urllib.request
BASE = "https://public-services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/DPIRD_Fisheries_Guide/MapServer"
BBOX = "113.4,-35.6,124.5,-28.3"
OUT = "data/zones/closures.geojson"
LAYERS = {130: "burswood", 133: "esperance_jetty", 134: "greens_pool", 140: "ngari", 141: "rottnest", 144: "marmion",
          148: "shoalwater", 149: "walpole", 152: "wreck", 153: "wreck", 155: "wreck", 156: "wreck", 157: "wreck", 158: "wreck",
          244: "fhpa", 213: "lobster", 249: "wire", 150: "heirisson", 204: "bsc", 131: "snapper", 206: "crab_geo", 207: "crab_peel",
          143: "jurien", 112: "abrolhos_roa", 243: "abrolhos_fhpa", 246: "lancelin", 159: "wreck", 209: "samson_abrolhos", 214: "lobster_7mile"}
BOTH = ["shore", "spear"]

def get(url, **p):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url + "?" + urllib.parse.urlencode(p), headers={"User-Agent": "wa-fishing-app (github.com/punfai10000-glitch/wa-fishing-app)"}), timeout=90) as r:
                return json.load(r)
        except Exception as e:
            print("  retry", attempt + 1, e); time.sleep(5 * (attempt + 1))
    raise RuntimeError("failed " + url)

# Plain rules per zone, read from each order (Nov 2026). "details" lines start with ✓ (allowed) or ✗ (not allowed).
# prohibits: activities the app rates that are banned here ('shore' = line fishing from the shore, 'spear').
# permits:   activities explicitly allowed here that a wider zone of the same park bans (Marmion spearfishing area).
NGARI = "Prohibition on Fishing (Ngari Capes Marine Park) Order 2018, cl. 3"
def classify(kind, a):
    legal, desc, name = a.get("legal") or "", a.get("descript") or "", a.get("name") or ""
    order = f"{name}" + (f" ({a['ord_notice']})" if a.get("ord_notice") else "")
    base = {"order": order, "link": a.get("link"), "verified": True, "authority": "DPIRD", "source": "DPIRD fishing order (SLIP)"}
    def z(zone_type, title, prohibits, note, details=None, **extra):
        return {**base, "name": title, "zone_type": zone_type, "prohibits": prohibits, "note": note, "details": details or [], **extra}
    NO_ALL = ["✗ No fishing or collecting of any kind — line, spear, crabs, lobster, shells, bait"]
    if kind == "ngari":
        # Zone types and permitted uses cross-checked against DBCA's Ngari Capes Marine Park visitor guide (Nov 2021):
        # 15 sanctuary, 12 special purpose (2 shore-based + 10 surfing), 2 recreation zones and one general use zone.
        park = "Ngari Capes Marine Park"
        title = re.sub(r"^Schedule \d+ - ", "", desc) or legal
        t = title + " " + legal
        GUIDE = "https://exploreparks.dbca.wa.gov.au/park/ngari-capes-marine-park"
        BUOYS = "⚑ Marked by yellow buoys about 1 m above the water — line them up to see the boundary (tying up to them is an offence)"
        SIGNS = "⚑ On land, signs show where the zone starts and finishes"
        ROCKS = ("⚠ Rock fishing here has washed people off the rocks. Wear a lifejacket (free loan from Augusta X-Treme Outdoor Sports, Down South Camping "
                 "Margaret River, Dunsborough Outdoor Sportz or Access Fishing Dunsborough), fish with a friend, watch a full set of waves first, use angel rings and rock anchors")
        if re.search(r"General Use", t, re.I) or title.strip() == park:
            return z("general_use", f"General use area ({park})", [], "General use — normal fishing rules apply.",
                     ["✓ Line fishing, spearfishing, crabbing and lobster diving under normal rules", ROCKS], guide=GUIDE)
        if re.search(r"sanctuary", legal + desc, re.I):
            marked = [BUOYS] if re.search(r"Geographe|Busselton|Eagle Bay|East Flinders", title, re.I) else []
            return z("sanctuary", f"{title} ({park})", BOTH, "Sanctuary zone — no fishing or collecting of any kind.", NO_ALL + marked + [SIGNS], guide=GUIDE)
        if re.search(r"Cowaramup", t, re.I):
            return z("restricted", f"{title} ({park})", [], "Recreation zone: line fishing and spearfishing OK, some species banned.",
                     ["✓ Line fishing and spearfishing", "✗ Crabs other than blue manna crabs", "✗ Octopus", "✗ Shells (specimen shells)", "✗ Fishing from a charter boat"], guide=GUIDE)
        if re.search(r"Hamelin", t, re.I):
            return z("restricted", f"{title} ({park})", [], "Recreation zone: line fishing and spearfishing OK.",
                     ["✓ Line fishing, spearfishing, crabbing, lobster", "✗ Live shells (specimen shells)", "✗ Fishing from a charter boat"], guide=GUIDE)
        if re.search(r"Surfing", t, re.I):
            mr = re.search(r"Margaret River", t, re.I)
            return z("restricted", f"{title} ({park})", [], "Surfing zone: line fishing and spearfishing OK; no lobster or octopus pots.",
                     ["✓ Line fishing and spearfishing", "✓ Diving for rock lobster by hand (with a licence)" if not mr else "✓ Rock lobster (pots or diving, with a licence)",
                      *([] if mr else ["✗ Rock lobster pots (for surfers' safety)"]), "✗ Octopus pots or traps", "✗ Live shells (specimen shells)", ROCKS], guide=GUIDE)
        if re.search(r"Shore", t, re.I):
            return z("restricted", f"{title} ({park})", ["spear"], "Shore-based activities zone: line fishing from the shore only — no spearfishing.",
                     ["✓ Line fishing from the shore", "✗ Spearfishing (spearguns, gidgies, Hawaiian slings)", "✗ Fishing from a boat (line, net, crabs, lobster, abalone)",
                      "✗ Octopus pots or traps", "✗ Live shells (specimen shells)", SIGNS], guide=GUIDE)
        return z("restricted", f"{title} ({park})", [], "Special rules apply — read the order.", ["⚠ Special rules — read the order"])
    if kind == "marmion":
        # Zones and permitted uses checked against DBCA's Marmion Marine Park zoning map (Oct 2015): printed corners within 9 m.
        park = "Marmion Marine Park"
        title = re.sub(r"^Schedule \d+ - ", "", desc) or legal
        t = title + " " + legal
        GUIDE = "https://exploreparks.dbca.wa.gov.au/park/marmion-marine-park"
        SEALS = ("🦭 Australian sea lions live on and around Little Island and Burns Rocks most of the year: keep at least 10 m away at all times (DBCA advises 50 m in the water, 100 m by boat). "
                 "If one comes up to you in the water, move away or get out. They can bite. Don't feed any wildlife")
        if re.search(r"pointed instrument", t, re.I):
            # the polygon is the water 1.8 km+ from the mainland shore, where spearfishing IS allowed
            return z("permit", f"Spearfishing area 1.8 km+ offshore ({park})", [], "Spearfishing allowed here (1.8 km or more from the mainland shore) — breath-hold only, no scuba.",
                     ["✓ Spearfishing — breath-hold only, no scuba or hookah", SEALS], permits=["spear"], guide=GUIDE)
        if re.search(r"Waterman", t, re.I):
            return z("restricted", f"Waterman Recreation Area ({park})", ["spear"], "Only line fishing from the shore is allowed here.",
                     ["✓ Line fishing from the shore", "✗ Spearfishing", "✗ Fishing from a boat", "✗ Crabs, lobster, abalone, octopus or any collecting"], guide=GUIDE)
        if re.search(r"sanctuary", legal + desc, re.I):
            extra = [SEALS] if re.search(r"Little Island", t, re.I) else []
            if re.search(r"Boyinaboat", t, re.I):
                extra = ["⚠ Part of Boyinaboat Reef is 'Closed waters — all vessels': no boats there (Department of Transport). It's a dive trail — dive flag up, watch for divers"]
            return z("sanctuary", f"{title} ({park})", BOTH, "Sanctuary zone — no fishing or collecting of any kind.", NO_ALL + extra, guide=GUIDE)
        return z("general_use", f"General use area ({park})", ["spear"], "Line fishing OK. Spearfishing only 1.8 km or more from the mainland shore — not from the beach.",
                 ["✓ Line fishing", "✗ Spearfishing within 1.8 km of the mainland shore (allowed further out, breath-hold only)",
                  "✓ Rock lobster and Roe's abalone (licence, abalone in season), blue manna and sand crabs, octopus pots", "✗ Nets and any other collecting (aquarium fish, shells, urchins, bait)", SEALS], guide=GUIDE)
    if kind == "shoalwater":
        # Rules cross-checked against DBCA's Shoalwater Islands Marine Park visitor guide (Nov 2023) permitted-uses table and map.
        park = "Shoalwater Islands Marine Park"
        title = re.sub(r"^Schedule \d+ - ", "", desc) or legal
        t = title + " " + legal
        GUIDE = "https://exploreparks.dbca.wa.gov.au/park/shoalwater-islands-marine-park"
        BUOYS = "⚑ The sanctuary corners are marked by yellow buoys standing over 1 m out of the water — line them up to see where the boundary runs (don't tie up to them, it's an offence)"
        NO_LAND = "⚠ Every island and rock in the park except Penguin Island is a nature reserve — don't land on them"
        SEALS = "🦭 Australian sea lions rest and hunt here: keep 50 m away in the water and 100 m in a boat. They can bite, and seal areas draw white sharks"
        SLOW = "⚠ 8-knot speed limit for motor boats (little penguins, sea lions and dolphins near the surface)"
        if re.search(r"sanctuary", t, re.I):
            extra = [BUOYS] + ([SEALS, NO_LAND, SLOW] if re.search(r"Seal Island", t, re.I) else [NO_LAND])
            return z("sanctuary", f"{title} ({park})", BOTH, "Sanctuary zone — no fishing or collecting of any kind.", NO_ALL + extra, guide=GUIDE)
        if re.search(r"Murray Reef", t, re.I):
            return z("restricted", f"{title} ({park})", BOTH, "Scientific reference area — no line fishing or spearfishing. Only rock lobster.",
                     ["✗ Line fishing", "✗ Spearfishing", "✓ Rock lobster only (with a licence)", "✗ Crabs, abalone, octopus, collecting", BUOYS.replace("sanctuary corners", "corners")], guide=GUIDE)
        if re.search(r"Saxon", t, re.I):
            return z("sanctuary", f"{title} ({park})", BOTH, "Wreck site — no fishing of any kind.",
                     NO_ALL + ["⚠ Diving the wreck needs a permit (Rockingham Visitor Centre, 08 9592 3464), shown on your boat",
                               "✗ No anchoring, and don't drive over the wreck · 8-knot limit for all boats"], guide=GUIDE)
        if re.search(r"Wildlife|Shoalwater Bay", t, re.I):
            return z("restricted", f"{title} ({park})", ["spear"], "Wildlife area: line fishing OK, no spearfishing.",
                     ["✓ Line fishing", "✗ Spearfishing", "✓ Abalone (in season, with a licence), crabs, mussels, rock lobster, octopus pots", "✗ Nets and other collecting",
                      SEALS, NO_LAND, SLOW], guide=GUIDE)
        return z("general_use", f"General use area ({park})", [], "General use — line fishing and spearfishing (breath-hold only) allowed.",
                 ["✓ Line fishing", "✓ Spearfishing — breath-hold only, no scuba or hookah anywhere in the park",
                  "✓ Abalone (in season, with a licence), crabs, mussels, rock lobster, octopus pots, haul/throw nets (licence)",
                  "✗ Sea urchins and all shellfish (turban shells, whelks, periwinkles, baler shells) — only mussels, abalone, squid, cuttlefish and octopus may be taken",
                  "✗ Set nets", NO_LAND], guide=GUIDE)
    if kind == "rottnest":
        t = re.sub(r"^Schedule \d+ - ", "", desc or legal)
        common = ["✗ Spearfishing anywhere at Rottnest", "✗ Nets within 800 m of the island", "✗ Taking live shells, urchins, starfish, sea cucumbers, corals or seahorses within 800 m"]
        if re.search(r"Green Island", t, re.I):
            return z("sanctuary", f"{t} (Rottnest Island)", BOTH, "Protected area — no fishing, except line fishing from the Green Island jetty.",
                     ["✗ All fishing and collecting", "✓ Exception: rod or handline from the Green Island jetty only"])
        if re.search(r"Parker Point|Kingston", t, re.I):
            return z("sanctuary", f"{t} (Rottnest Island)", BOTH, "Rottnest sanctuary — no fishing or collecting of any kind.", NO_ALL)
        if re.search(r"Armstrong", t, re.I):
            return z("restricted", f"{t} (Rottnest Island)", ["spear"], "Only rod or handline from the shore or reef top. No spearfishing.",
                     ["✓ Rod or handline from the shore or reef top", "✗ Fishing from a boat", "✗ Spearfishing", "✗ Crabs, lobster, collecting"])
        if re.search(r"West End", t, re.I):
            return z("restricted", f"{t} (Rottnest Island)", ["spear"], "No bottom fishing from boats. Shore line fishing and trolling for pelagics only.",
                     ["✓ Rod or handline from the shore", "✓ Trolling from a boat for pelagic fish", "✗ Bottom (demersal) fishing from a boat", "✗ Spearfishing"])
        return z("restricted", "Rottnest Island Reserve", ["spear"], "No spearfishing anywhere at Rottnest. Line fishing allowed outside the protected areas.",
                 ["✓ Line fishing (outside sanctuary and protected areas)", *common])
    if kind == "jurien":
        # Zone lines checked against DBCA's Jurien Bay Marine Park visitor guide (Dec 2023) map: printed corners match within 2 m.
        park = "Jurien Bay Marine Park"
        t = (desc or legal).strip()
        GUIDE = "https://exploreparks.dbca.wa.gov.au/park/jurien-bay-marine-park"
        BUOYS = "⚑ Zone lines are marked by yellow buoys standing about 1 m out of the water, and yellow reflective markers on land you can see from the sea — use GPS to be sure"
        ISLANDS = ("⚠ All 25 islands and rocks are nature reserves. Day visits to the beach only (no walking into the vegetation) are allowed on Favorite, Boullanger, "
                   "Whitlock, Escape, North Cervantes, North and South Green, and Wedge islands — landing anywhere else is prohibited. No pets on any island")
        SEALS = ("🦭 Australian sea lions breed at North Fisherman and Buller islands: keep 100 m in a boat, 50 m in the water and 10 m on land. They can bite. "
                 "Sick or injured sea lion: Jurien Parks and Wildlife 08 9688 6000 or Wildcare 08 9474 9055")
        seals = [SEALS] if re.search(r"Fisherman|Green Islands|Grey|Cavanagh", t, re.I) else []
        if re.search(r"Schedule 4|Sanctuary", legal + desc, re.I):
            t = re.sub(r"Sanctuary (Area|Zone)", "Sanctuary Zone", t)
            return z("sanctuary", f"{t} ({park})", BOTH, "Sanctuary zone — no fishing or collecting of any kind.", NO_ALL + [BUOYS] + seals + [ISLANDS], guide=GUIDE)
        if re.search(r"Schedule 1|Shore", legal, re.I):
            return z("restricted", f"{t} ({park})", ["spear"], "Shore-based activities area: line fishing from the shore only — no spearfishing, no fishing from a boat.",
                     ["✓ Line or net fishing from the shore (not from or with a boat)", "✓ Abalone and rock lobster from the shore without diving (licence)",
                      "✗ Spearfishing and any diving", "✗ Fishing from a boat", BUOYS], guide=GUIDE)
        if re.search(r"Schedule 2|Puerulus", legal, re.I):
            return z("restricted", f"Puerulus monitoring area — Boullanger, Tern, Whitlock & Osprey islands ({park})", ["spear"], "Only line fishing allowed here.",
                     ["✓ Line fishing (shore or boat)", "✗ Spearfishing", "✗ Rock lobster, abalone, crabs, nets and any other fishing", ISLANDS], guide=GUIDE)
        return z("restricted", f"{t} ({park})", ["spear"], "Scientific reference area: rock lobster OK; from the shore only line, net or abalone. No spearfishing.",
                 ["✓ Rock lobster (licence)", "✓ From the shore (no boat): line fishing, nets, abalone", "✗ Spearfishing", "✗ Line fishing from a boat", BUOYS] + seals + [ISLANDS], guide=GUIDE)
    if kind == "abrolhos_roa":
        if re.search(r"Schedule 2", legal, re.I):
            return None   # traditional island fishers' areas inside the reef observation areas — no change for visitors
        g = re.sub(r"^Schedule 1 - Reef Observation Areas \(\d\.\s*|\)\s*$", "", desc).strip()
        return z("restricted", f"Reef Observation Area — {g} (Houtman Abrolhos)", BOTH, "No fishing except rock lobster (pots or diving, licence) and rod or handline from a jetty.",
                 ["✗ Line fishing from boats or the shore", "✗ Spearfishing", "✓ Rock lobster by pot or diving (licence)", "✓ Attended rod or handline from a jetty"])
    if kind == "abrolhos_fhpa":
        return z("general_use", "Abrolhos Islands Fish Habitat Protection Area", [], "Fish habitat protection area: fishing allowed outside the reef observation areas, with extra Abrolhos rules.",
                 ["✓ Line fishing and spearfishing outside the reef observation areas", "✗ No samsonfish or yellowtail kingfish near the island jetties and anchorages (marked areas)",
                  "⚠ Extra Abrolhos rules (landing, anchoring, demersal limits) — check DPIRD before you go"])
    if kind == "lancelin":
        return z("restricted", "Lancelin Island Lagoon Fish Habitat Protection Area", BOTH, "No fishing of any kind in the lagoon (Fish Resources Management Regulations 1995, Part 9A Div 2, reg 113B; Lancelin visitor guide: \"NO FISHING is allowed\").",
                 ["✓ Snorkelling and diving to look", "✗ Treat as no fishing or collecting (fish habitat protection area for fish observation)"])
    if kind == "samson_abrolhos":
        return {**z("species", f"No samsonfish or kingfish — {desc.split(' –')[0].strip()} (Abrolhos)", [], "Samsonfish and yellowtail kingfish can't be taken here.",
                    ["✗ Samsonfish", "✗ Yellowtail kingfish"]), "species_id": "samsonfish"}
    if kind == "lobster_7mile":
        return z("gear", "No rock lobster fishing — Seven Mile Beach (Dongara)", [], "Rock lobster fishing is banned here (research area).", ["✗ Rock lobster by any method"])
    if kind == "wreck":
        return z("sanctuary", desc or name, BOTH, "Protected wreck — no fishing.", NO_ALL)
    if kind in ("burswood", "greens_pool", "heirisson"):
        return z("sanctuary", {"burswood": "Burswood Lake", "greens_pool": "Greens Pool (Denmark)", "heirisson": "Heirisson Island (Swan River)"}[kind], BOTH, "Fishing prohibited by order.", NO_ALL)
    if kind == "walpole":
        return z("restricted", "Walpole / Nornalup estuary", ["spear"], "Only rod and line or handline, plus crabs, prawns and marron.",
                 ["✓ Rod and line or handline", "✓ Crabs, prawns and marron", "✗ Spearfishing", "✗ Nets, traps and any other method"])
    if kind == "esperance_jetty":
        return z("sanctuary", "Former Esperance Tanker Jetty end", BOTH, "No fishing at any time in this small area at the old seaward end of the Tanker Jetty.", ["✗ No fishing at any time"])
    if kind == "fhpa":
        # DPIRD Cottesloe Reef FHPA brochure: "Spearfishing is prohibited throughout the FHPA. This includes spear guns,
        # gidgees, Hawaiian slings or other similar devices." (fixed 29 Nov 2026 - was wrongly "spearfishing OK")
        return z("restricted", "Cottesloe Reef Fish Habitat Protection Area", ["spear"], "Protected reef: line fishing OK, but no spearfishing of any kind (spear guns, gidgees, Hawaiian slings).",
                 ["✓ Line fishing under normal rules", "✗ Spearfishing — spear guns, gidgees, Hawaiian slings or similar", "✗ Abalone, sea urchins and other shellfish", "✗ Netting", "✗ Fishing for sharks"],
                 link="https://www.dpird.wa.gov.au/siteassets/documents/fisheries/recreational/marine-parks/fhpa_cottesloe-reef.pdf")
    if kind == "lobster":
        num = int(re.match(r"\s*(\d+)", desc).group(1)) if re.match(r"\s*\d+", desc) else 0
        if num in (9, 13, 15):
            return None   # recreational fishers are exempt here (order cl. 3(2)) — commercial-only rule
        place = re.sub(r"^\s*\d+\s*\.\s*", "", desc)
        return z("gear", f"No rock lobster pots — {place}", [], "Rock lobster pots are banned here (diving for lobster by hand is OK).",
                 ["✗ Rock lobster pots", "✓ Diving for rock lobster by hand (with a licence)"])
    if kind == "bsc":
        return {**z("species", "Blue swimmer crab season closed 1 Sep – 30 Nov (Swan River to Minninup)", [], "No blue swimmer crabs 1 September – 30 November.",
                    ["✗ Blue swimmer crabs 1 September – 30 November"]), "species_id": "blue_swimmer_crab", "months": [9, 10, 11]}
    if kind == "snapper":
        return {**z("species", "Pink snapper closed 1 Aug – 31 Jan (Cockburn & Warnbro Sounds)", [], "No fishing for pink snapper 1 August – 31 January.",
                    ["✗ Pink snapper 1 August – 31 January", "✗ Line fishing from a boat with a pink snapper on board (same dates)"]),
                "species_id": "pink_snapper", "months": [8, 9, 10, 11, 12, 1]}
    if kind == "crab_geo":
        return None   # commercial-only order — no effect on recreational fishers
    if kind == "crab_peel":
        return {**z("species", "Crabbing closed 1 Sep – 31 Oct (Peel Inlet & Harvey Estuary)", [], "No crabbing 1 September – 31 October in the Peel-Harvey estuary, Dawesville Cut and its canals.",
                    ["✗ All crabs 1 September – 31 October"]), "species_id": "blue_swimmer_crab", "months": [9, 10]}
    if kind == "wire":
        return z("gear", f"Wire trace ban — {desc}", [], "Wire trace is prohibited here.", ["✗ Wire trace (shark fishing gear)"])  # renamed by location below
    return None

feats = []
for lid, kind in LAYERS.items():
    gj = get(f"{BASE}/{lid}/query", where="1=1", geometry=BBOX, geometryType="esriGeometryEnvelope", inSR=4326,
             spatialRel="esriSpatialRelIntersects", outFields="*", outSR=4326, f="geojson", maxAllowableOffset="0.00003")
    n = 0
    for f in gj.get("features", []):
        if not f.get("geometry"): continue
        props = classify(kind, f.get("properties") or {})
        if not props: continue
        g = f["geometry"]
        def rnd(c): return [round(c[0], 5), round(c[1], 5)] if isinstance(c[0], (int, float)) else [rnd(x) for x in c]
        # Douglas-Peucker: ~2 m for no-fishing lines, ~15 m for seasonal/gear/species areas that follow river banks
        tol = 0.00002 if props["zone_type"] in ("sanctuary", "restricted", "permit") else 0.00015
        def ring_simplify(r):
            if len(r) < 5: return r
            keep = [False] * len(r); keep[0] = keep[-1] = True; stack = [(0, len(r) - 1)]
            while stack:
                a, b = stack.pop(); ax, ay = r[a]; bx, by = r[b]; dx, dy = bx - ax, by - ay; L = (dx * dx + dy * dy) ** 0.5 or 1e-12
                i, dm = -1, 0
                for k in range(a + 1, b):
                    d = abs(dy * (r[k][0] - ax) - dx * (r[k][1] - ay)) / L
                    if d > dm: i, dm = k, d
                if dm > tol: keep[i] = True; stack += [(a, i), (i, b)]
            out = [p for p, k in zip(r, keep) if k]
            return out if len(out) >= 4 else r
        def simp(c): return ring_simplify(c) if isinstance(c[0][0], (int, float)) else [simp(x) for x in c]
        g["coordinates"] = simp(rnd(g["coordinates"]))
        if kind == "wire":  # the source labels Busselton/Esperance the wrong way round — name by where the polygon is
            x0 = (g["coordinates"][0][0][0] if g["type"] == "Polygon" else g["coordinates"][0][0][0][0])
            props["name"] = "Wire trace ban — " + ("Esperance Jetty" if x0 > 120 else "Busselton Jetty" if x0 < 115.5 and props["name"].endswith("Jetty") else "Perth metropolitan waters")
        feats.append({"type": "Feature", "properties": props, "geometry": g}); n += 1
    print(f"layer {lid:>3} {kind:<15} {n} features")

sanct = sum(1 for f in feats if f["properties"]["zone_type"] == "sanctuary")
if sanct < 10:
    print("Too few sanctuary areas returned — keeping the existing file."); sys.exit(0)
os.makedirs("data/zones", exist_ok=True)
json.dump({"type": "FeatureCollection", "loaded": True, "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "source": "DPIRD fishing prohibition orders via Landgate SLIP (DPIRD_Fisheries_Guide). Each area links to its order.",
           "covers_parks": ["Marmion", "Shoalwater Islands", "Ngari Capes", "Rottnest", "Jurien Bay"], "features": feats},
          open(OUT, "w"), separators=(",", ":"))
print("wrote", OUT, len(feats), "features,", sanct, "no-fishing areas")
