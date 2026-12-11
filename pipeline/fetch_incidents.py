"""Shark incidents, Geraldton -> Esperance, from the Australian Shark-Incident Database (ASID).

Source: the public ASID spreadsheet that Taronga Conservation Society Australia, Flinders University and NSW DPI
publish on Zenodo ("Australian Shark-Incident Database Public Version.xlsx"). Zenodo keeps every version of the
record; this script asks Zenodo for the newest version of the record below, downloads its spreadsheet, keeps the
WA incidents inside the app's box, drops anything personal (names, ages, sex) and writes data/incidents.json.

The weekly workflow runs it. If anything goes wrong (Zenodo down, columns renamed, too few rows), it keeps the
existing data/incidents.json and exits without changing it.

Licence: ASID public data, non-commercial use with attribution (as on the Zenodo record).
"""
import io, json, os, re, sys, urllib.request
from datetime import datetime, timezone

RECORD = '18752301'            # any version of the ASID record; Zenodo redirects to the latest
BOX = (113.4, -35.6, 124.5, -28.3)   # app coverage (lon/lat), Geraldton -> Esperance
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'incidents.json')
UA = {'User-Agent': 'wa-fishing-app/1.0 (github.com/punfai10000-glitch/wa-fishing-app)'}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()


def latest_record():
    rec = json.loads(get(f'https://zenodo.org/api/records/{RECORD}'))
    url = rec.get('links', {}).get('latest')
    if url:
        rec = json.loads(get(url))
    return rec


def norm(h):
    return re.sub(r'[^a-z]', '', str(h or '').lower())


def find(headers, *names):
    """index of the first header matching one of the names (letters only, case-insensitive)"""
    hs = [norm(h) for h in headers]
    for n in names:
        for i, h in enumerate(hs):
            if h == n:
                return i
    for n in names:
        for i, h in enumerate(hs):
            if n in h:
                return i
    return None


def num(v):
    try:
        return float(str(v).strip())
    except (TypeError, ValueError):
        return None


MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']


def month(v):
    """1-12 from a number, '03', 'March', 'Mar' or a date; else None"""
    if v is None or v == '':
        return None
    if hasattr(v, 'month'):
        return v.month
    n = num(v)
    if n is not None:
        return int(n) if 1 <= n <= 12 else None
    s = str(v).strip().lower()[:3]
    return MONTHS.index(s) + 1 if s in MONTHS else None


def place_name(s):
    """'perth, swan river' -> 'Perth, Swan River' (the spreadsheet mixes cases)"""
    if not s:
        return s
    return ', '.join(' '.join(w[:1].upper() + w[1:] for w in part.strip().split(' ')) for part in s.split(','))


def outcome(inj):
    s = str(inj or '').lower()
    if 'fatal' in s: return 'fatal'
    if 'uninjured' in s or 'no injur' in s: return 'uninjured'
    if s.strip(): return 'injured'
    return None


def main():
    import openpyxl
    rec = latest_record()
    files = [f for f in rec.get('files', []) if str(f.get('key', '')).lower().endswith('.xlsx')]
    if not files:
        raise SystemExit('no .xlsx in the Zenodo record')
    f = files[0]
    link = f.get('links', {}).get('self') or f.get('links', {}).get('content')
    wb = openpyxl.load_workbook(io.BytesIO(get(link)), read_only=True, data_only=True)
    ws = wb.worksheets[0]
    rows = ws.iter_rows(values_only=True)
    # the header is the first row that names a latitude column
    head = None
    for r in rows:
        if r and any('latitude' in norm(c) for c in r):
            head = list(r); break
    if not head:
        raise SystemExit('no header row with Latitude')
    print('columns:', head)
    c = dict(
        uin=find(head, 'uin'),
        year=find(head, 'incidentyear', 'year'),
        month=find(head, 'incidentmonth', 'month'),
        day=find(head, 'incidentday', 'day'),
        state=find(head, 'state'),
        place=find(head, 'location', 'area'),
        lat=find(head, 'latitude'),
        lon=find(head, 'longitude'),
        injury=find(head, 'victiminjury', 'injury'),
        shark=find(head, 'sharkcommonname', 'sharkspecies', 'shark'),
        activity=find(head, 'victimactivity', 'activity'),
        provoked=find(head, 'provokedunprovoked', 'provoked'),
        site=find(head, 'sitecategory'),
    )
    print('mapped:', c)
    sample = []
    for k in ('year', 'lat', 'lon', 'state'):
        if c[k] is None:
            raise SystemExit(f'column for {k} not found')
    out, last_year = [], 0
    for r in rows:
        if not r or r[c['lat']] in (None, ''):
            continue
        st = str(r[c['state']] or '').strip().upper()
        if st not in ('WA', 'WESTERN AUSTRALIA'):
            continue
        lat, lon, yr = num(r[c['lat']]), num(r[c['lon']]), num(r[c['year']])
        if lat is None or lon is None or yr is None:
            continue
        if lat > 0: lat = -lat           # a few rows store the latitude without its sign
        if not (BOX[0] <= lon <= BOX[2] and BOX[1] <= lat <= BOX[3]):
            continue
        if len(sample) < 3 and c['month'] is not None: sample.append(repr(r[c['month']]))
        g = lambda k: (str(r[c[k]]).strip() if c[k] is not None and r[c[k]] not in (None, '') else None)
        m = month(r[c['month']]) if c['month'] is not None else None
        d = num(r[c['day']]) if c['day'] is not None else None
        prov = (g('provoked') or '').lower()
        item = {
            'year': int(yr), 'month': int(m) if m else None, 'day': int(d) if d else None,
            'place': place_name(g('place')), 'lat': round(lat, 4), 'lon': round(lon, 4),
            'outcome': outcome(g('injury')),
            'shark': (g('shark') or '').lower() or None,
            'activity': (g('activity') or '').lower() or None,
            'provoked': 'provoked' if prov.startswith('prov') else 'unprovoked' if prov.startswith('unprov') else None,
            'site': g('site'), 'uin': g('uin'),
        }
        out.append({k: v for k, v in item.items() if v is not None})
        last_year = max(last_year, int(yr))
    print('month values look like:', sample)
    old = json.load(open(OUT)) if os.path.exists(OUT) else {}
    if len(out) < 0.9 * len(old.get('incidents', [])):
        raise SystemExit(f'only {len(out)} incidents (had {len(old.get("incidents", []))}) - keeping the old file')
    out.sort(key=lambda x: (x['year'], x.get('month') or 0, x.get('day') or 0))
    meta = rec.get('metadata', {})
    doc = {
        '_note': 'Shark incidents Geraldton to Esperance from the Australian Shark-Incident Database (ASID), Taronga '
                 'Conservation Society Australia, Flinders University & NSW DPI. Public version on Zenodo, '
                 'fetched weekly. Non-commercial use with attribution. Personal details removed. Locations are '
                 'often geocoded to a place, so they are approximate.',
        'source': 'Australian Shark-Incident Database (Taronga Conservation Society Australia)',
        'source_url': rec.get('links', {}).get('html') or f'https://zenodo.org/records/{RECORD}',
        'version': meta.get('version') or rec.get('revision'), 'published': meta.get('publication_date'),
        'records_to': last_year,
        'fetched_at': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'incidents': out,
    }
    json.dump(doc, open(OUT, 'w'), separators=(',', ':'))
    print(f'{len(out)} WA incidents in the app area, to {last_year} (ASID {meta.get("version")}, {meta.get("publication_date")})')


if __name__ == '__main__':
    try:
        main()
    except SystemExit as e:
        print('incidents not updated:', e); sys.exit(0)
    except Exception as e:  # network or format trouble: keep the old file
        print('incidents not updated:', repr(e)); sys.exit(0)
