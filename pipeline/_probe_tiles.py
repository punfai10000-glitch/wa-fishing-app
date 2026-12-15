import math, io, os, urllib.request, json, sys
from PIL import Image, ImageFilter, ImageStat
KEY = os.environ['K']
SPOTS = {'Cottesloe groyne': (-31.9963, 115.7508), 'Penguin Is west': (-32.3060, 115.6880), 'Mettams Pool': (-31.8616, 115.7535),
         'Lancelin': (-31.0216, 115.3285), 'Gracetown': (-33.8650, 114.9877), 'Esperance Twilight': (-33.8790, 121.8270)}
def tile(lat, lng, z):
    n = 2 ** z; x = (lng + 180) / 360 * n; y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return int(x), int(y)
def bbox(x, y, z):
    n = 2 ** z; R = 6378137; o = math.pi * R
    s = 2 * o / n
    return (-o + x * s, o - (y + 1) * s, -o + (x + 1) * s, o - y * s)
def get(u):
    try:
        r = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0', 'Referer': 'https://punfai10000-glitch.github.io/'}), timeout=30); return r.read()
    except Exception as e: return None
def sharp(b, size=256):
    try: im = Image.open(io.BytesIO(b)).convert('L').resize((size, size))
    except Exception: return None
    e = im.filter(ImageFilter.FIND_EDGES); return round(ImageStat.Stat(e).mean[0], 1)
for name, (lat, lng) in SPOTS.items():
    print('##', name)
    for z in range(15, 22):
        x, y = tile(lat, lng, z)
        eb = get(f'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token={KEY}&blankTile=false')
        a, bb, c, d = bbox(x, y, z)
        lb = get(f'https://public-services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Locate/MapServer/export?bbox={a:.1f},{bb:.1f},{c:.1f},{d:.1f}&bboxSR=3857&imageSR=3857&size=256,256&format=jpg&transparent=false&f=image')
        print(f'z{z}: esri {len(eb) if eb else "-":>6} B edge {sharp(eb) if eb else "-":>5} | landgate {len(lb) if lb else "-":>6} B edge {sharp(lb) if lb else "-":>5}')
