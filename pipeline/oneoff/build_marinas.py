"""One-off: marinas and boat harbours from OpenStreetMap -> pipeline/oneoff/src/marinas.geojson

Inputs: Overpass dumps (`out geom tags`) saved by a temporary Actions job, given as arguments.
Marinas often ban swimming, diving or spearfishing (port, Department of Transport or council rules), and the app
hasn't read those rules, so build_council_spear.py turns each area into a quiet "rules not checked" caution for spearfishing.

Kept: leisure=marina, harbour=yes, seamark:type=harbour, or a water/bay area named "... Marina/Harbour".
Dropped: suburbs and hamlets (Secret Harbour, Windy Harbour), beaches, breakwaters, bus routes, proposals (Westport).
A point with no outline becomes a 150 m circle (marked approx) unless an outline with the same name is within 1 km.
"""
import json, math, sys, warnings; warnings.filterwarnings("ignore")
from shapely.geometry import Polygon, LineString, Point, mapping
from shapely.ops import polygonize, unary_union, transform

els, seen = [], set()
for path in sys.argv[1:]:
    for e in json.load(open(path)):
        if (e['type'], e['id']) not in seen:
            seen.add((e['type'], e['id'])); els.append(e)

def keep(t):
    if t.get('place') or t.get('natural') == 'beach' or t.get('man_made') == 'breakwater' or t.get('type') == 'route' or t.get('route'): return False
    if 'proposal' in (t.get('name') or '').lower(): return False
    if t.get('leisure') == 'marina' or t.get('harbour') == 'yes' or t.get('seamark:type') == 'harbour': return True
    # a named water area such as "Mandurah Marina" or Bunbury's "Inner Harbour" (natural=bay points are bays, e.g. Windy Harbour)
    n = t.get('name') or ''
    if t.get('natural') == 'bay': return 'Marina' in n or 'Boat Harbour' in n   # Ocean Reef Marina, Jurien Boat Harbour
    return bool(n) and (t.get('natural') == 'water' or set(t) == {'name'}) and any(w in n for w in ('Marina', 'Harbour'))

def m2deg(m, lat): return m / 111320.0, m / (111320.0 * math.cos(math.radians(lat)))

def geom(e):
    if e['type'] == 'node':
        return Point(e['lon'], e['lat'])
    if e['type'] == 'way' and e.get('geometry'):
        pts = [(p['lon'], p['lat']) for p in e['geometry']]
        if len(pts) >= 4 and pts[0] == pts[-1]: return Polygon(pts)
        return None
    if e['type'] == 'relation':
        lines = [LineString([(p['lon'], p['lat']) for p in m['geometry']]) for m in e.get('members', []) if m.get('role') in ('outer', '') and m.get('geometry') and len(m['geometry']) > 1]
        polys = list(polygonize(unary_union(lines))) if lines else []
        return unary_union(polys) if polys else None
    return None

areas, points = [], []
for e in els:
    t = e.get('tags', {})
    if not keep(t): continue
    g = geom(e)
    if g is None or g.is_empty: continue
    name = t.get('name') or 'Marina / boat harbour'
    (points if g.geom_type == 'Point' else areas).append((name, g, f"{e['type']}/{e['id']}"))

feats = []
# merge outlines that overlap (e.g. Hillarys way + relation) and keep the best name
groups = []
for name, g, ref in areas:
    g = g.buffer(0)
    for grp in groups:
        if grp['g'].intersects(g):
            grp['g'] = unary_union([grp['g'], g]); grp['refs'].append(ref)
            if grp['name'] == 'Marina / boat harbour': grp['name'] = name
            break
    else:
        groups.append({'name': name, 'g': g, 'refs': [ref], 'approx': False})
for name, p, ref in points:
    near = [grp for grp in groups if grp['g'].distance(p) < 0.01 and (grp['name'] == name or name == 'Marina / boat harbour' or grp['g'].distance(p) < 0.002)]
    if near:
        for grp in near:   # an unnamed outline takes the name of a point inside or beside it
            if grp['name'] == 'Marina / boat harbour' and name != 'Marina / boat harbour': grp['name'] = name
        continue
    dy, dx = m2deg(150, p.y)
    circle = transform(lambda x, y, z=None: (p.x + (x - p.x) * dx / dy, y), p.buffer(dy, 24))
    groups.append({'name': name, 'g': circle, 'refs': [ref], 'approx': True})

for grp in groups:
    c = grp['g'].centroid
    if not (113.4 <= c.x <= 124.5 and -35.6 <= c.y <= -28.3): continue
    feats.append({"type": "Feature", "geometry": mapping(grp['g'].simplify(0.00002)),
                  "properties": {"name": grp['name'], "osm": grp['refs'], "approx": grp['approx']}})
json.dump({"type": "FeatureCollection", "features": feats}, open('pipeline/oneoff/src/marinas.geojson', 'w'), separators=(',', ':'))
print(len(feats), 'marinas / harbours')
for f in feats: print(' ', f['properties']['name'], '(approx)' if f['properties']['approx'] else '', f['properties']['osm'][:3])
