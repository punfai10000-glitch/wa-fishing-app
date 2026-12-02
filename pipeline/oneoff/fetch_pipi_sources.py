"""One-off (re-runnable): gather the raw inputs for the pipi (surf clam) location list, Bunbury -> Esperance.

Runs where the internet is reachable (GitHub Actions). Writes pipi_sources.json with:
  candidates  named beaches from data/osm-spots.geojson (OpenStreetMap natural=beach + name), same name within 3 km merged
  waves       per candidate: median and 90th percentile of the DAILY MAXIMUM wave height over 2025 (Open-Meteo marine
              archive, nearest SEA cell) -> how exposed the beach is (pipis live on open / semi-exposed surf beaches)
  gbif        GBIF occurrence records of the surf-clam genera Donax / Plebidonax in the area (museum specimens and
              research-grade iNaturalist photos) with dataset, date, basis of record and coordinates

Nothing here decides a tier. pipeline/oneoff/build_pipis.py combines this with the hand-checked report log
(data/pipi-evidence.json) and writes data/pipis.json.
"""
import json, math, statistics, sys, time, urllib.parse, urllib.request

BOX = dict(s=-35.3, n=-33.25, w=114.95, e=124.5)    # Bunbury -> east of Esperance
UA = {'User-Agent': 'wa-fishing-app pipi research (github.com/punfai10000-glitch/wa-fishing-app)'}


def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
                return json.load(r)
        except Exception as e:
            if i == tries - 1: raise
            time.sleep(5 * (i + 1))


def km(a, b):
    return math.hypot((a[0] - b[0]) * 111.32 * math.cos(math.radians((a[1] + b[1]) / 2)), (a[1] - b[1]) * 111.32)


def candidates():
    d = json.load(open('data/osm-spots.geojson'))
    out = []
    for f in d['features']:
        p, (lng, lat) = f['properties'], f['geometry']['coordinates']
        name = (p.get('name') or '').strip()
        if p.get('natural') != 'beach' or len(name) < 3 or any(w in name for w in ('Track', 'Road')): continue
        if not (BOX['s'] <= lat <= BOX['n'] and BOX['w'] <= lng <= BOX['e']): continue
        same = next((c for c in out if c['name'] == name and km(c['pts'][0], (lng, lat)) < 3), None)
        if same: same['pts'].append((lng, lat)); same['osm'].append(p['osm'])
        else: out.append({'name': name, 'pts': [(lng, lat)], 'osm': [p['osm']]})
    for c in out:
        c['lng'] = round(sum(x for x, _ in c['pts']) / len(c['pts']), 5); c['lat'] = round(sum(y for _, y in c['pts']) / len(c['pts']), 5)
        del c['pts']
    return out


def waves(c):
    # daily maximum wave height over 2025 (365 values: much lighter than hourly, and the daily peak is what decides
    # whether the swash zone is workable that day)
    q = urllib.parse.urlencode({'latitude': c['lat'], 'longitude': c['lng'], 'daily': 'wave_height_max', 'start_date': '2025-01-01',
                                'end_date': '2025-12-31', 'cell_selection': 'sea', 'timezone': 'Australia/Perth'})
    j = get('https://marine-api.open-meteo.com/v1/marine?' + q)
    h = [v for v in j.get('daily', {}).get('wave_height_max', []) if v is not None]
    if len(h) < 300: return None
    h.sort()
    return {'daily_max_median_m': round(statistics.median(h), 2), 'daily_max_p90_m': round(h[int(len(h) * 0.9)], 2),
            'cell': [j.get('latitude'), j.get('longitude')], 'days': len(h)}


def gbif():
    rows = []
    for genus in ('Donax', 'Plebidonax'):
        m = get('https://api.gbif.org/v1/species/match?' + urllib.parse.urlencode({'name': genus, 'rank': 'GENUS', 'kingdom': 'Animalia'}))
        if not m.get('usageKey') or m.get('rank') != 'GENUS': continue
        off = 0
        while True:
            q = urllib.parse.urlencode({'taxonKey': m['usageKey'], 'hasCoordinate': 'true', 'hasGeospatialIssue': 'false', 'limit': 300, 'offset': off,
                                        'decimalLatitude': f"{BOX['s']},{BOX['n']}", 'decimalLongitude': f"{BOX['w']},{BOX['e']}"})
            j = get('https://api.gbif.org/v1/occurrence/search?' + q)
            for r in j.get('results', []):
                rows.append({k: r.get(k) for k in ('gbifID', 'scientificName', 'decimalLatitude', 'decimalLongitude', 'coordinateUncertaintyInMeters',
                                                   'year', 'eventDate', 'basisOfRecord', 'institutionCode', 'datasetName', 'locality', 'occurrenceRemarks',
                                                   'references', 'license')})
            off += 300
            if j.get('endOfRecords', True) or off > 3000: break
    return rows


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else 'pipi_sources.json'
    cands = candidates()
    print(len(cands), 'candidate beaches', flush=True)
    g = gbif()
    print(len(g), 'GBIF records', flush=True)
    for i, c in enumerate(cands):
        t0 = time.time()
        try: c['waves'] = waves(c)
        except Exception as e: c['waves'] = None; print('waves failed', c['name'], e, flush=True)
        if i % 10 == 0: print(i, c['name'], c['waves'], f'{time.time() - t0:.1f}s', flush=True)
        time.sleep(0.3)
    json.dump({'fetched_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'box': BOX, 'candidates': cands, 'gbif': g}, open(out, 'w'), indent=1)
