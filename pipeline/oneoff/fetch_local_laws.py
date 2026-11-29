"""One-off: download every coastal council's beach / property local law and the Spear-guns Control Act 1955
prohibited-area proclamations, extract text, and pull out every paragraph about spearguns, fishing and beaches.
Output: out/<key>/*.txt, out/extracts.md, out/fetch_log.json. Run from GitHub Actions (the sandbox can't reach these sites)."""
import json, os, re, subprocess, sys, time, urllib.parse
import requests
from bs4 import BeautifulSoup

OUT = sys.argv[1] if len(sys.argv) > 1 else 'out'
UA = {"User-Agent": "Mozilla/5.0 (wa-fishing-intelligence one-off local law check; github actions)"}
G = "https://www.legislation.wa.gov.au/legislation/prod/gazettestore.nsf/FileURL/{0}.pdf/$FILE/{1}.pdf"
gz = lambda n: G.format(n, n[0].upper() + n[1:])
SOURCES = {
  # council: [urls]  (a page that isn't a PDF is scanned for links to property / beach local laws)
  "geraldton": ["https://www.cgg.wa.gov.au/Profiles/cgg/Assets/ClientData/Local_Laws/Public_Places_and_Local_Government_Property_Local_Law_2020.pdf"],
  "northampton": ["https://www.northampton.wa.gov.au/council/local-laws"],
  "irwin": ["https://www.irwin.wa.gov.au/council/local-laws"],
  "coorow": ["https://www.coorow.wa.gov.au/council/local-laws"],
  "dandaragan": ["https://www.dandaragan.wa.gov.au/your-shire/reports-documents/local-laws.aspx"],
  "gingin": ["https://gingin.wa.gov.au/local-laws",
             "https://www.gingin.wa.gov.au/Profiles/gingin/Assets/ClientData/Documents/05_YOUR_SHIRE_Menu_Items/Your_Council/Local_Laws/2024-10-02_Public_Places__Local_Government_Property_Local_Law_2025.pdf"],
  "wanneroo": ["https://www.wanneroo.wa.gov.au/download/downloads/id/5346/public_places_and_local_government_property_local_law_-_2015.pdf"],
  "joondalup": [gz("gg2015_012"), "https://www.joondalup.wa.gov.au/council/local-laws"],
  "stirling": ["https://www.stirling.wa.gov.au/awcontent/Web/Documents/City%20and%20Council/Governance%20and%20transparency/Policies/Local-Government-Property-Local-Law-2009-current-with-2026-amendment.pdf"],
  "cambridge": ["https://www.cambridge.wa.gov.au/Community/Rangers/Fishing", "https://www.cambridge.wa.gov.au/About/Corporate-Documents/Local-Laws"],
  "cottesloe": ["https://www.cottesloe.wa.gov.au/documents/849/beaches-and-beach-reserves-local-law-2012"],
  "mosman_park": ["https://www.mosmanpark.wa.gov.au/council/local-laws"],
  "fremantle": ["https://www.fremantle.wa.gov.au/wp-content/uploads/2025/05/City-of-Fremantle-Local-Government-Property-Local-Law-2002.pdf"],
  "cockburn": ["https://www.cockburn.wa.gov.au/DATA/DocSetID-11815063"],
  "kwinana": ["https://www.kwinana.wa.gov.au/council/documents,-publications-and-forms/publications,-forms,-and-public-notices/local-laws/2026/local-government-property-local-law-2026"],
  "rockingham": ["https://rockingham.wa.gov.au/forms-and-publications/your-city/about-us/local-laws-council-policies-and-delegations/public-places-and-local-government-property-lo-1",
                 "https://rockingham.wa.gov.au/your-city/about-us/local-laws-council-policies-and-delegations"],
  "mandurah": [gz("gg2017_101"), "https://mandurah.wa.gov.au/our-council/governance-and-transparency/local-laws"],
  "murray": ["https://murray.wa.gov.au/documents/68/consolidated-local-laws"],
  "waroona": ["https://waroona.wa.gov.au/documents/1439/local-government-property-local-law-2014"],
  "harvey": ["https://www.harvey.wa.gov.au/council/local-laws"],
  "bunbury": ["https://bunbury.wa.gov.au/live/your-council/governance-and-transparency/local-laws"],
  "capel": ["https://capel.wa.gov.au/documents/8/property-local-law"],
  "busselton": ["https://www.busselton.wa.gov.au/documents/1892/property-local-law-2010"],
  "augusta_margaret_river": ["https://www.amrshire.wa.gov.au/getmedia/70d45f88-8209-4c3c-b4a4-488f75b25b75/Consolidated-Local-Government-Property-Local-Law.pdf"],
  "manjimup": ["https://www.manjimup.wa.gov.au/council/local-laws"],
  "denmark": ["https://www.denmark.wa.gov.au/documents/11584/public-places-and-local-government-property-local-law-2026"],
  "albany": ["https://albany.wa.gov.au/documents/220/local-government-property-local-law-2011-(as-amended)",
             "https://www.albany.wa.gov.au/documents/630/jetties-bridges-boat-pens-and-swimming-structures-local-law-2020-(as-amended)"],
  "jerramungup": ["https://www.jerramungup.wa.gov.au/Profiles/jerramungup/Assets/ClientData/Public_Places_and_Local_Government_Property_Local_Law_2026.pdf"],
  "ravensthorpe": ["https://www.ravensthorpe.wa.gov.au/council/local-laws"],
  "esperance": ["https://esperance.wa.gov.au/documents/80/local-government-property-local-law", "https://www.esperance.wa.gov.au/local-laws"],
  # State law: Spear-guns Control Act 1955 and the gazettes that proclaimed prohibited areas
  "speargun_act": ["https://www.legislation.wa.gov.au/legislation/prod/filestore.nsf/FileURL/mrdoc_29368.htm/$FILE/Spear-guns%20Control%20Act%201955%20-%20%5B04-c0-00%5D.html"],
  "speargun_gazettes": [gz(n) for n in ["gg1957_040", "gg1958_085", "gg1959_085", "gg1961_059", "gg1961_084", "gg1965_063", "gg1966_042", "gg1969_117"]],
}
LINK_RE = re.compile(r"propert|beach|public.?place|local.?law|bathing|foreshore|jett", re.I)
KEEP_RE = re.compile(r"spear|gidg|hand spear|fishing|\bfish\b|bathing area|swimming area|beach means|beach\b.*means|foreshore|groyne|jetty|prohibited area", re.I)

def get(url):
    for i in range(3):
        try:
            r = requests.get(url, headers=UA, timeout=90, allow_redirects=True)
            return r
        except Exception as e:
            err = e; time.sleep(3)
    raise err

def save_text(key, name, r, log):
    d = os.path.join(OUT, key); os.makedirs(d, exist_ok=True)
    ct = r.headers.get('content-type', '')
    is_pdf = r.content[:4] == b'%PDF' or 'pdf' in ct
    base = re.sub(r'[^A-Za-z0-9._-]+', '_', name)[-90:]
    if is_pdf:
        p = os.path.join(d, base + ('' if base.endswith('.pdf') else '.pdf'))
        open(p, 'wb').write(r.content)
        t = subprocess.run(['pdftotext', '-layout', p, '-'], capture_output=True, text=True).stdout
    else:
        t = BeautifulSoup(r.text, 'html.parser').get_text('\n')
    open(os.path.join(d, base + '.txt'), 'w').write(t)
    log.append({"key": key, "url": r.url, "status": r.status_code, "pdf": is_pdf, "chars": len(t)})
    return t, is_pdf

def main():
    os.makedirs(OUT, exist_ok=True)
    log, extracts = [], []
    for key, urls in SOURCES.items():
        texts = []
        for u in urls:
            try:
                r = get(u)
            except Exception as e:
                log.append({"key": key, "url": u, "error": str(e)[:200]}); continue
            if r.status_code >= 400:
                log.append({"key": key, "url": u, "status": r.status_code}); continue
            t, is_pdf = save_text(key, urllib.parse.urlparse(r.url).path.split('/')[-1] or 'index', r, log)
            texts.append((r.url, t))
            if not is_pdf:   # a listing page: follow links that look like the property / beach local law
                soup = BeautifulSoup(r.text, 'html.parser'); seen = set()
                for a in soup.find_all('a', href=True):
                    h = urllib.parse.urljoin(r.url, a['href']); label = (a.get_text(' ') or '') + ' ' + h
                    if h in seen or not LINK_RE.search(label) or not re.search(r'\.pdf|/documents?/|download|getmedia|DocSetID|ClientData', h, re.I): continue
                    if re.search(r'dog|cat|waste|fenc|parking|cemeter|health|meeting|standing|fire|pest|extract|sign|trading|thoroughfare', label, re.I) and not re.search(r'propert|beach|bathing', label, re.I): continue
                    seen.add(h)
                    if len(seen) > 6: break
                    try:
                        rr = get(h)
                        if rr.status_code < 400:
                            tt, _ = save_text(key, (a.get_text(' ').strip() or h.split('/')[-1])[:60], rr, log); texts.append((rr.url, tt))
                    except Exception as e:
                        log.append({"key": key, "url": h, "error": str(e)[:200]})
                    time.sleep(1)
            time.sleep(1)
        for url, t in texts:
            paras = re.split(r'\n\s*\n', t)
            hits = [re.sub(r'[ \t]+', ' ', p).strip() for p in paras if KEEP_RE.search(p)]
            if hits:
                extracts.append(f"\n\n## {key} — {url}\n\n" + "\n\n---\n".join(h[:1500] for h in hits[:60]))
    # Government Gazette annual indexes: every Spear-guns Control Act entry, so no proclamation is missed
    idx = []
    for y in range(1955, 2011):
        u = gz(f"gi{y}")
        try:
            r = get(u)
            if r.status_code >= 400 or r.content[:4] != b'%PDF': idx.append(f"{y}: not available ({r.status_code})"); continue
            p = f"/tmp/gi{y}.pdf"; open(p, 'wb').write(r.content)
            t = subprocess.run(['pdftotext', '-layout', p, '-'], capture_output=True, text=True).stdout
            lines = t.splitlines()
            for i, l in enumerate(lines):
                if re.search(r'spear', l, re.I):
                    idx.append(f"{y}: " + ' | '.join(x.strip() for x in lines[max(0, i - 1): i + 4]))
        except Exception as e:
            idx.append(f"{y}: error {str(e)[:100]}")
        time.sleep(1)
    open(os.path.join(OUT, 'gazette_index_spear.txt'), 'w').write('\n'.join(idx))
    open(os.path.join(OUT, 'extracts.md'), 'w').write('# Spear / fishing / beach clauses\n' + ''.join(extracts))
    json.dump(log, open(os.path.join(OUT, 'fetch_log.json'), 'w'), indent=1)
    print('done', len(log), 'docs;', len(extracts), 'with hits;', len(idx), 'index lines')

main()
