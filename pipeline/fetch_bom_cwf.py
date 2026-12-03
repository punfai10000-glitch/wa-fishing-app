"""Hourly: BOM Coastal Waters Forecast winds (the forecasters' own text forecast per coastal zone) turned into an
hourly wind FLOOR per zone, so the app can raise Open-Meteo's wind where BOM clearly forecasts stronger wind
(e.g. the afternoon sea breeze). Open-Meteo stays the base; this never lowers anything.

Source: BOM anonymous FTP, IDW11160 (all WA coastal zones) and IDW11400 (Perth Local Waters). Licence: BOM default
terms (personal / in-house use) — fine for Chloe's private use (decision 1 Dec 2026); revisit before any public launch.

Output: out/bom_cwf.json
  { fetched_at, issued, zones: { "Perth Coast": { days: [{start, end, text}], hours: [[unix_s, lo_kmh|null, hi_kmh|null], ...] } } }

Time-of-day words. BOM's marine forecasts define (bom.gov.au/marine/knowledge-centre/forecasts.shtml):
  early in the morning: before 7am · in the morning: 1am-11am · in the late morning: 9am-midday ·
  early afternoon: 12pm-4pm · during the afternoon: 1pm-9pm · in the evening: 6pm-midnight · later in the evening: after 9pm
BOM gives no hours for these, so these are OUR choices (wide, so a change is never missed):
  late afternoon 3pm-9pm · middle of the day 11am-2pm · during the day 6am-6pm · before dawn / overnight midnight-7am

Rule for each hour: a change takes effect from the START of its window ("in the afternoon" = from 1pm), so an
afternoon increase never touches the morning. For a decrease that simply means the app goes back to trusting Open-Meteo
sooner — this file can only ever raise Open-Meteo's wind, never lower it.
The floor is the LOWER end of BOM's range for that hour.
A speed change whose time phrase isn't in TIMES could happen at any hour: that day keeps only the lower of the two
speeds as its floor, and the phrase is logged ('unparsed' in the output, and a warning in the Actions log).
Only an explicit "A to B knots" range sets a floor ("about 10 knots", "below 10 knots" and "variable" don't).
"Reaching up to N knots offshore/inshore..." clauses are local peaks, not the zone's wind, so they're left out.
"""
import ftplib, io, json, os, re, sys, xml.etree.ElementTree as ET
from datetime import datetime, timedelta

KN = 1.852
UNPARSED = []   # speed changes whose time phrase isn't in TIMES (logged, never used to raise the wind)
PRODUCTS = ['IDW11160', 'IDW11400']

# (regex, (from_hour, to_hour)) — longest phrases first
TIMES = [
    (r'later in the evening|in the late evening|late in the evening', (21, 24)),
    (r'during the afternoon and evening|in the afternoon and evening', (13, 24)),
    (r'in the late afternoon|late in the afternoon|during the late afternoon', (15, 21)),
    (r'in the early afternoon|during early afternoon|during the early afternoon|early in the afternoon', (12, 16)),
    (r'in the afternoon|during the afternoon', (13, 21)),
    (r'in the late morning|late in the morning|during the late morning', (9, 12)),
    (r'early in the morning|in the early morning|before dawn|overnight|during the night', (0, 7)),
    (r'in the morning|during the morning', (1, 11)),
    (r'in the middle of the day|around the middle of the day|about the middle of the day', (11, 14)),
    (r'in the evening|during the evening', (18, 24)),
    (r'during the day', (6, 18)),
]


def speed(phrase):
    m = re.search(r'(\d+) to (\d+) knots', phrase)
    if m: return int(m.group(1)), int(m.group(2))
    m = re.search(r'(?:about|around|below|up to) (\d+) knots', phrase)
    if m: return None, int(m.group(1))
    if 'variable' in phrase.lower(): return None, None
    return 'same'


def when(phrase):
    p = phrase.lower()
    for rx, win in TIMES:
        if re.search(rx, p): return win
    return None


def parse(text):
    """Wind text -> [(window or None, lo_kn, hi_kn)], first entry = the wind at the start of the period."""
    t = ' '.join(text.split())
    # drop local peaks: ", reaching up to 30 knots offshore during the afternoon" and "Winds reaching up to ... ."
    t = re.sub(r',?\s*reaching up to [^.]*\.', '.', t)
    t = re.sub(r'(^|\.\s*)Winds reaching[^.]*\.', r'\1', t)
    t = re.sub(r'(^|\.\s*)Winds\s+', r'\1', t)          # "Winds decreasing to ..." -> "decreasing to ..."
    parts = [x.strip(' ,') for x in re.split(r'\.\s*|\s+then\s+', t) if x.strip(' ,')]
    # a sentence can also chain changes without "then": "... becoming X in the morning becoming Y in the evening"
    chain = []
    for part in parts:
        chain += [x for x in re.split(r'\s+(?=(?:becoming|increasing|decreasing|tending|turning|easing|freshening|strengthening|abating)\b)', part) if x]
    out, cur = [], (None, None)
    for i, ph in enumerate(chain):
        s = speed(ph)
        win = when(ph) if i else None
        if i and win is None:
            if s == 'same': continue                   # a bare direction change with no time: nothing to do
            # A speed change with a time phrase we don't recognise could happen at ANY hour of the day, so the only
            # floor we can be sure of all day is the LOWER of the two speeds (never raise a morning on a guess).
            # The phrase is logged so a matching time window can be added to TIMES.
            UNPARSED.append(ph)
            lo = None if cur[0] is None or s[0] is None else min(cur[0], s[0])
            hi = max([x for x in (cur[1], s[1]) if x is not None], default=None)
            cur = (lo, hi)
            out.append(((0, 24), lo, hi))
            continue
        if s != 'same': cur = s
        out.append((win, cur[0], cur[1]))
    return out


def floors(steps, start, end):
    """Hourly (t, lo_kmh, hi_kmh) between start and end (Perth local datetimes): each change takes effect from the
    START of its BOM time window (see module doc), so an afternoon increase never reaches the morning."""
    day0 = start.replace(hour=0, minute=0, second=0, microsecond=0)
    res, t = [], start.replace(minute=0, second=0, microsecond=0)
    while t < end:
        h = (t - day0).total_seconds() / 3600   # hours since local midnight of the period's day
        lo, hi = steps[0][1], steps[0][2]
        for win, l, u in steps[1:]:
            if h >= win[0]: lo, hi = l, u
        res.append([int(t.timestamp()), round(lo * KN) if lo is not None else None, round(hi * KN) if hi is not None else None])
        t += timedelta(hours=1)
    return res


def main(out):
    zones, issued, unparsed = {}, [], []
    with ftplib.FTP('ftp.bom.gov.au', timeout=60) as ftp:
        ftp.login()
        for pid in PRODUCTS:
            buf = io.BytesIO()
            ftp.retrbinary(f'RETR /anon/gen/fwo/{pid}.xml', buf.write)
            root = ET.fromstring(buf.getvalue())
            issued.append(root.findtext('amoc/issue-time-utc'))
            for a in root.iter('area'):
                if a.get('type') != 'coast': continue
                name = a.get('description').split(':')[0].strip()
                if name in zones: continue                                     # IDW11160 first; IDW11400 adds the local waters
                z = {'days': [], 'hours': []}
                for p in a.findall('forecast-period'):
                    text = next((x.text for x in p.findall('text') if x.get('type') == 'forecast_winds'), None)
                    if not text or not text.strip(): continue
                    s, e = datetime.fromisoformat(p.get('start-time-local')), datetime.fromisoformat(p.get('end-time-local'))
                    z['days'].append({'start': p.get('start-time-local'), 'end': p.get('end-time-local'), 'text': text})
                    n0 = len(UNPARSED)
                    z['hours'] += floors(parse(text), s, e)
                    for ph in UNPARSED[n0:]:
                        unparsed.append({'zone': name, 'day': p.get('start-time-local')[:10], 'phrase': ph})
                        print(f'::warning::BOM wind phrase with an unknown time word (not used to raise wind): {name}: "{ph}"')
                zones[name] = z
    json.dump({'fetched_at': datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%SZ'), 'issued': issued, 'source': 'BOM Coastal Waters Forecasts ' + ', '.join(PRODUCTS), 'unparsed': unparsed,
               'zones': zones}, open(os.path.join(out, 'bom_cwf.json'), 'w'), separators=(',', ':'))
    print(len(zones), 'zones:', ', '.join(zones))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'out')
