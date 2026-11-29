"""Hourly: current BOM marine wind warnings for WA (Strong Wind / Gale / Storm Force / Hurricane Force),
from the Bureau's anonymous FTP product IDW20100 (Marine Wind Warning Summary for Western Australia).
Only the facts are kept (warning type, day, coastal zone names); the app links to BOM for the full text.
© Commonwealth of Australia, Bureau of Meteorology.
When no warning is current, BOM removes IDW20100 from the FTP altogether (550). Then the warnings are read
from the Coastal Waters Forecasts instead (IDW11130 Western zones, IDW11140 Southern zones, IDW11400 Perth Local
Waters), which are always issued and name any Strong Wind / Gale / Storm Force warning per zone.
Usage: python pipeline/fetch_bom_warnings.py OUTPUT_DIR   (never fails the workflow)
"""
import ftplib, io, json, os, re, sys
from datetime import datetime, timezone

MONTHS = {m: i for i, m in enumerate(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
                                      'September', 'October', 'November', 'December'], 1)}


def split_areas(txt):
    txt = re.sub(r'\s+', ' ', txt).strip().rstrip('.')
    parts = re.split(r',\s*|\s+and\s+', txt)
    return [p.strip() for p in parts if p.strip()]


def parse(text):
    issued = re.search(r'Issued at (.+?)\n', text)
    year = datetime.now(timezone.utc).year
    days = []
    # Each "Wind Warnings for <Weekday> <d> <Month>" block holds one or more "<Type> Warning for the following areas:" lists
    blocks = re.split(r'\n(?=Wind Warnings for )', text)
    for b in blocks:
        h = re.match(r'Wind Warnings for \w+ (\d{1,2}) (\w+)', b)
        if not h:
            continue
        day, mon = int(h.group(1)), MONTHS.get(h.group(2))
        if not mon:
            continue
        y = year + 1 if (mon == 1 and datetime.now(timezone.utc).month == 12) else year
        warns = []
        for m in re.finditer(r'([A-Z][A-Za-z ]+?) Warning for the following areas:\s*\n(.+?)(?:\n\s*\n|\n(?=[A-Z][A-Za-z ]+ Warning for)|\Z)', b, re.S):
            warns.append({'type': m.group(1).strip(), 'areas': split_areas(m.group(2))})
        days.append({'date': f'{y:04d}-{mon:02d}-{day:02d}', 'warnings': warns})
    return {'issued': issued.group(1).strip() if issued else None, 'days': days}


WARN_RE = re.compile(r'\b(Strong Wind|Gale|Storm Force|Hurricane Force) Warning', re.I)
DAY_RE = re.compile(r'\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) (\d{1,2}) (\w+)')
CWF = {'IDW11130': None, 'IDW11140': None, 'IDW11400': 'Perth Local Waters'}   # None = zones named by headings


def iso_day(day, mon_name):
    mon = MONTHS.get(mon_name)
    if not mon:
        return None
    now = datetime.now(timezone.utc)
    y = now.year + 1 if (mon == 1 and now.month == 12) else now.year
    return f'{y:04d}-{mon:02d}-{int(day):02d}'


def parse_cwf(text, single_zone=None):
    """{zone: {date: [warning types]}} from one Coastal Waters Forecast, plus every forecast date seen."""
    body = text.split('\nWeather Situation', 1)[-1]
    if single_zone:
        blocks = [(single_zone, body)]
    else:
        parts = re.split(r'\n(?=[A-Z][A-Za-z ]+ Coast: )', body)
        blocks = [(b.split(':', 1)[0].strip(), b) for b in parts if re.match(r'[A-Z][A-Za-z ]+ Coast: ', b)]
    zones, dates = {}, []
    for zone, b in blocks:
        cur, w = None, {}
        for line in b.split('\n'):
            f = re.match(r'Forecast for \w+ (\d{1,2}) (\w+)', line)
            if f:
                cur = iso_day(*f.groups())
                if cur and cur not in dates:
                    dates.append(cur)
                continue
            m = WARN_RE.search(line)
            if m:
                d = DAY_RE.search(line[m.end():])
                day = iso_day(*d.groups()) if d else cur
                typ = ' '.join(x.capitalize() for x in m.group(1).split())
                w.setdefault(day or 'first', []).append(typ)
        zones[zone] = w
    return zones, dates


def from_cwf(ftp):
    issued, allz, dates = [], {}, []
    for pid, single in CWF.items():
        buf = io.BytesIO()
        ftp.retrbinary(f'RETR /anon/gen/fwo/{pid}.txt', buf.write)
        text = buf.getvalue().decode('latin-1').replace('\r', '')
        if 'Forecast for' not in text or 'Issued at' not in text:
            raise ValueError(f'unexpected {pid} content')
        issued.append(re.search(r'Issued at (.+?)\n', text).group(1).strip())
        z, d = parse_cwf(text, single)
        allz.update(z); dates += [x for x in d if x not in dates]
    dates.sort()
    by_day = {d: {} for d in dates}
    for zone, w in allz.items():
        for day, types in w.items():
            day = dates[0] if day == 'first' else day
            for t in dict.fromkeys(types):
                by_day.setdefault(day, {}).setdefault(t, []).append(zone)
    days = [{'date': d, 'warnings': [{'type': t, 'areas': a} for t, a in by_day[d].items()]} for d in sorted(by_day)]
    return {'issued': min(issued), 'days': days}


def main(outdir):
    os.makedirs(outdir, exist_ok=True)
    buf = io.BytesIO()
    try:
        with ftplib.FTP('ftp.bom.gov.au', timeout=60) as ftp:
            ftp.login()
            try:
                ftp.retrbinary('RETR /anon/gen/fwo/IDW20100.txt', buf.write)
                text = buf.getvalue().decode('latin-1').replace('\r', '')
                if 'Marine Wind Warning Summary' not in text:
                    print('Unexpected IDW20100 content; keeping previous file'); return
                out, product = parse(text), 'IDW20100'
            except ftplib.error_perm as ex:
                # 550 = no summary on the FTP, which is what BOM does when no warning is current
                print('IDW20100 not available (%s); reading the Coastal Waters Forecasts' % ex)
                out, product = from_cwf(ftp), '+'.join(CWF)
    except Exception as ex:
        print('BOM FTP failed:', ex); return
    out.update(fetched_at=datetime.now(timezone.utc).isoformat(timespec='seconds'), product=product,
               source='Bureau of Meteorology, Marine Wind Warning Summary / Coastal Waters Forecasts for Western Australia',
               link='https://www.bom.gov.au/wa/warnings/')
    with open(os.path.join(outdir, 'bom_warnings.json'), 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print('warnings:', json.dumps(out['days'])[:600])


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'out')
