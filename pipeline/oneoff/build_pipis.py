"""Build data/pipis.json — the pipi (surf clam) beach list, Bunbury -> Esperance, with a habitat score and a
verification tier per beach. Re-run whenever pipi_sources.json (fetch_pipi_sources.py) or data/pipi-evidence.json changes.

  python3 pipeline/oneoff/build_pipis.py path/to/pipi_sources.json

Habitat score (0-100) — only what the data can show, nothing guessed:
  * wave exposure (median of 2025's DAILY MAXIMUM wave height at the nearest sea cell): pipis live on open to
    semi-exposed surf beaches. Bands are this app's own choice (no published WA calibration exists):
      < 0.35 m sheltered 10 · 0.35-0.7 m 45 · 0.7-2.0 m 100 · 2.0-2.8 m 80 · > 2.8 m very high energy 55
  * a name that says sheltered water (Inlet, Harbour, Lagoon, River, Pool, Sandbar, Estuary): capped at 15 — cockles and
    mussels live there, not surf pipis
  * rocky ground (OSM bare rock / reef / headland) within 300 m: -15
  Not scored (no data): sand grain size, beach slope, how wide the swash zone is.

Tiers — from public REPORTS only (forum posts, videos, comments; Tier 4 — your own diary check — is added in the app):
  3  two or more independent reports, at least one clearly about a surf beach
  2  one report that is about a surf beach or unclear (reports from inlets, harbours and rivers don't count)
  1  habitat match only (score >= 40)
  beaches scoring < 40 with no reports are left out of the list (kept in 'excluded' with the reason)
Museum / iNaturalist (GBIF) Donax records within 2 km (position stated to within 1 km) do NOT change the tier (decision
3 Dec 2026): most are 1940s-1980s museum shells that may have washed up dead. They are kept per beach as a separate note.

Verification fields per beach: tier, sources (every report and museum record with its link and date), species_confirmed
(true only when a report clearly describes live surf pipis at that beach — none do yet), last_verified_date (the date the
evidence for this beach was last checked, NOT a date anyone confirmed pipis there) and notes (one-line summary).
"""
import json, math, re, sys, unicodedata

SRC = sys.argv[1] if len(sys.argv) > 1 else 'pipi_sources.json'
src = json.load(open(SRC))
ev = json.load(open('data/pipi-evidence.json'))
spots = json.load(open('data/osm-spots.geojson'))['features']
coast = json.load(open('data/coast.json'))
cpts = coast['points'] if isinstance(coast, dict) else coast

SHELTERED = re.compile(r'\b(Inlet|Harbou?r|Lagoon|River|Pool|Sandbar|Estuary)\b', re.I)


def km(a, b):
    return math.hypot((a[0] - b[0]) * 111.32 * math.cos(math.radians((a[1] + b[1]) / 2)), (a[1] - b[1]) * 111.32)


def slug(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')


def exposure(w):
    if not w: return None, 'no wave data'
    m = w['daily_max_median_m']
    if m < 0.35: return 10, f'sheltered water (typical daily top wave {m} m)'
    if m < 0.7: return 45, f'semi-sheltered (typical daily top wave {m} m)'
    if m <= 2.0: return 100, f'open to semi-exposed surf (typical daily top wave {m} m)'
    if m <= 2.8: return 80, f'exposed surf (typical daily top wave {m} m)'
    return 55, f'very high-energy surf (typical daily top wave {m} m) — often steep, coarse-sand beaches'


def area_of(lng, lat):
    best = min(cpts, key=lambda p: km((lng, lat), (p['lng'], p['lat'])))
    return best.get('near')


# one long beach is often two or three OSM points with the same name (e.g. 12 Mile Beach): merge within 8 km
merged = []
for c in src['candidates']:
    m = next((x for x in merged if x['name'] == c['name'] and km((x['lng'], x['lat']), (c['lng'], c['lat'])) < 8), None)
    if m:
        n = m.setdefault('_n', 1); m['lng'] = round((m['lng'] * n + c['lng']) / (n + 1), 5); m['lat'] = round((m['lat'] * n + c['lat']) / (n + 1), 5); m['_n'] = n + 1
        m['osm'] += c['osm']; m['waves'] = m.get('waves') or c.get('waves')
    else: merged.append(dict(c))
src['candidates'] = merged

rock = [f['geometry']['coordinates'] for f in spots if f['properties'].get('natural') in ('bare_rock', 'reef', 'cape')]
reports = ev['reports']
# a record counts for one beach only if its position is stated to within 1 km (many museum records are rounded to
# 1-10 km or give no uncertainty); every record is still listed on the page as a regional record
gbif = [g for g in src['gbif'] if g.get('decimalLatitude') is not None and g.get('coordinateUncertaintyInMeters') is not None and g['coordinateUncertaintyInMeters'] <= 1000]

beaches, excluded = [], []
seen_ids = set()
for c in src['candidates']:
    p = (c['lng'], c['lat'])
    notes = []
    sc, exp_note = exposure(c.get('waves'))
    score = sc if sc is not None else 50
    notes.append(exp_note if sc is not None else 'no wave history for this spot — exposure scored 50 (unknown)')
    if c.get('waves'): notes.append('wave value is for the nearest ~8 km sea cell, so it reflects the stretch of coast — a cove or bay inside it is calmer')
    if SHELTERED.search(c['name']):
        score = min(score, 15); notes.append('name says sheltered water — cockles/mussels, not surf pipis')
    near_rock = min((km(p, r) for r in rock), default=99)
    if near_rock <= 0.3:
        score -= 15; notes.append(f'rocky ground about {round(near_rock * 1000, -1):.0f} m away (OpenStreetMap)')
    score = max(0, min(100, score))
    reps = [r for r in reports if r.get('beach') == c['name'] and r['surf'] is not False]
    recs = [g for g in gbif if km(p, (g['decimalLongitude'], g['decimalLatitude'])) <= 2.0]
    surf_reps = [r for r in reps if r['surf'] is True]
    if surf_reps and len(reps) >= 2: tier = 3
    elif reps: tier = 2
    elif score >= 40: tier = 1
    else:
        excluded.append({'name': c['name'], 'lat': c['lat'], 'lng': c['lng'], 'score': score, 'why': '; '.join(notes)}); continue
    bid = 'pipi-' + slug(c['name'])
    while bid in seen_ids: bid += '-2'
    seen_ids.add(bid)
    records = [{'id': g['gbifID'], 'name': g['scientificName'], 'year': g.get('year'), 'basis': g.get('basisOfRecord'),
                'by': g.get('institutionCode') or g.get('datasetName'), 'km': round(km(p, (g['decimalLongitude'], g['decimalLatitude'])), 1)} for g in recs]
    sources = [{'type': 'report', 'title': r['source'], 'url': r['url'], 'date': r['posted'], 'surf': r['surf']} for r in reps] + \
              [{'type': 'museum record', 'title': f"{g['name']} ({'museum specimen' if g['basis'] == 'PRESERVED_SPECIMEN' else 'observation'}, {g['by'] or 'GBIF'})",
                'url': f"https://www.gbif.org/occurrence/{g['id']}", 'date': str(g['year'] or ''), 'km': g['km']} for g in records]
    years = sorted({str(g['year']) for g in records if g['year']})
    note = ('One public report' + (' (surf beach)' if surf_reps else ' (unclear whether it was the surf beach or sheltered water)') if len(reps) == 1 else f'{len(reps)} public reports' if reps else 'Habitat match only — no public pipi report found')
    if records: note += f"; Donax recorded within 2 km ({', '.join(years) or 'year unknown'} — museum shells may have washed up dead, so this doesn't show a bed today)"
    beaches.append({
        'id': bid, 'name': c['name'], 'area': area_of(*p), 'lat': c['lat'], 'lng': c['lng'], 'osm': c['osm'],
        'habitat': {'score': score, 'notes': notes, 'waves': c.get('waves')},
        'tier': tier,
        'sources': sources,
        'species_confirmed': any(r['surf'] is True and r.get('species_confirmed') for r in reps),
        'last_verified_date': max([r['read'] for r in reps] + [src['fetched_at'][:10]]),
        'notes': note,
        'reports': [r['id'] for r in reps],
        'records': records
    })

beaches.sort(key=lambda b: (-b['tier'], -b['habitat']['score'], b['name']))
out = {
    'built': src['fetched_at'][:10], 'region': 'Bunbury to Esperance',
    'method': {'window': 'falling tide to just after low: 2 h before to 1 h after each low', 'swell': 'prime <= 1.5 m, workable <= 2.0 m, too rough > 2.0 m',
               'habitat': 'wave exposure (Open-Meteo marine archive, 2025), sheltered-water names, rocky ground within 300 m; sand grain and slope not scored'},
    'beaches': beaches, 'excluded': excluded,
    'reports': reports, 'searched': ev['searched'], 'species_notes': ev['species_notes'],
    'gbif_total': len(src['gbif']),
    'gbif_regional': [{'id': g['gbifID'], 'name': g['scientificName'], 'year': g.get('year'), 'basis': g.get('basisOfRecord'), 'by': g.get('institutionCode'),
                       'where': g.get('locality') or None, 'lat': round(g['decimalLatitude'], 3), 'lng': round(g['decimalLongitude'], 3),
                       'within_m': g.get('coordinateUncertaintyInMeters')} for g in sorted(src['gbif'], key=lambda g: g['decimalLongitude'])]
}
json.dump(out, open('data/pipis.json', 'w'), separators=(',', ':'))
from collections import Counter
print(len(beaches), 'beaches', dict(Counter(b['tier'] for b in beaches)), '| excluded', len(excluded), '| GBIF records', len(src['gbif']), 'usable', len(gbif))
