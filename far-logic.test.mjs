// node site/far-logic.test.mjs — the page's pure logic against GeographicLib's answers
// (test/facts.json, made by test/facts.py), known geodesic constants, and time zones whose
// offsets are fixed by law. Exit 1 on any failure.
//   test/plant.sh   # mutates a copy of the logic; each mutant must FAIL this suite
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
const L = await import(process.env.LOGIC ? pathToFileURL(process.env.LOGIC).href : './far-logic.js');
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log(`FAIL ${name} ${extra}`); } };
// Output glues numbers to units with U+00A0 (unit-wrap); the expectations below are written
// with plain spaces for legibility, and the glue itself is pinned in its own section.
const plain = (v) => JSON.parse(JSON.stringify(v).replace(/\u00a0/g, ' ').replace(/\u2060/g, ''));
const eq = (name, a, b) => ok(name, JSON.stringify(plain(a)) === JSON.stringify(b), `got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
const near = (name, a, b, tol) => ok(name, Math.abs(a - b) <= tol, `got ${a} want ${b} ±${tol}`);
const pt = (lat, lon) => ({ lat, lon });
const bearingGap = (x, y) => Math.abs(((x - y + 540) % 360) - 180);

// --- geodesic constants (WGS84) --------------------------------------------------------
near('a quarter of the equator', L.measure(pt(0, 0), pt(0, 90)).km, 10018.754171, 0.000001);
near('equator to the pole', L.measure(pt(0, 0), pt(90, 0)).km, 10001.965729, 0.000001);
eq('the same point is 0 km, due north, and exact', L.measure(pt(37.44, -122.14), pt(37.44, -122.14)), { km: 0, bearing: 0, exact: true });
near('due east along the equator', L.measure(pt(0, 10), pt(0, 20)).bearing, 90, 1e-9);
// The aim rescues a Vincenty that went NaN with the right answer, so say which one answered.
ok('along the equator Vincenty answers, not the aim', [[0, 10, 0, 20], [0, 0, 0, 90]].every(([a, b, c, d]) => L.measure(pt(a, b), pt(c, d)).aimed !== true));
near('due south down a meridian', L.measure(pt(40, 5), pt(-10, 5)).bearing, 180, 1e-9);
near('sphere: a quarter circumference', L.sphere(pt(0, 0), pt(0, 90)).km, (Math.PI / 2) * L.R_KM, 1e-9);

// --- every pair against GeographicLib ---------------------------------------------------
// The repo keeps facts in ../test/; the published copy has them in ./test/ beside this file.
// ./test/ is tried FIRST: a worktree's .publish is a symlink into the main checkout, so
// ../test/ there is the MAIN tree's copy and the staged suite would grade a shipped file
// against facts it is not shipping (shaken, 2026-12-01: 329/329 on a gutted staged fixture).
const facts = JSON.parse(readFileSync(here(existsSync(here('test/facts.json')) ? 'test/facts.json' : '../test/facts.json'), 'utf8'));
const shipped = existsSync(here('data/places.json')) ? JSON.parse(readFileSync(here('data/places.json'), 'utf8')) : null;
ok('shipped places exist', !!shipped);
const find = (label) => { const p = L.placeByLabel(shipped.places, label); return p && L.toPlace(p, shipped.zones); };
let fellBack = 0;
for (const f of facts.pairs) {
  const a = find(f.from), b = find(f.to);
  ok(`places: ${f.from} / ${f.to}`, a && b);
  if (!a || !b) continue;
  const m = L.measure(a, b), s = L.sphere(a, b), tag = `${L.short(f.from)}-${L.short(f.to)}`;
  if (m.aimed) fellBack++;
  if (m.exact) {
    // Vincenty is good to 0.5 mm (his 1975 paper) and measured 0.07 mm from GeographicLib on these
    // pairs; at a metre's tolerance every one of its series constants could change unseen.
    near(`${tag}: km to half a millimetre`, m.km, f.km, 5e-7);
    ok(`${tag}: bearing to 1e-7°`, bearingGap(m.bearing, f.bearing) < 1e-7, `${m.bearing} vs ${f.bearing}`);
  } else {
    fellBack++;
    ok(`${tag}: sphere fallback within 0.5%`, Math.abs(m.km - f.km) / f.km < 0.005, `${m.km} vs ${f.km}`);
  }
  ok(`${tag}: the sphere is within 0.5%`, Math.abs(s.km - f.km) / f.km < 0.005, `${s.km} vs ${f.km}`);
  ok(`${tag}: bearing in [0, 360)`, m.bearing >= 0 && m.bearing < 360 && s.bearing >= 0 && s.bearing < 360, `${m.bearing} ${s.bearing}`);
  const mid = L.midpoint(a, b);
  near(`${tag}: halfway lat`, mid.lat, f.mid[0], 1e-4);
  ok(`${tag}: halfway lon`, bearingGap(mid.lon, f.mid[1]) < 1e-4, `${mid.lon} vs ${f.mid[1]}`);
  const r = L.route(a, b, 64);
  ok(`${tag}: the route starts and ends at the towns`, Math.abs(r[0][1] - a.lat) < 1e-9 && Math.abs(r[64][1] - b.lat) < 1e-9
    && bearingGap(r[0][0], a.lon) < 1e-9 && bearingGap(r[64][0], b.lon) < 1e-9);
}
eq('Vincenty converged for every real pair', fellBack, 0);
for (const f of facts.antipodes) {
  const m = L.measure(pt(...f.a), pt(...f.b));
  ok(`near-antipodes ${f.a}/${f.b}: aimed, on the ellipsoid`, m.exact === true && m.aimed === true, JSON.stringify(m));
  near(`near-antipodes ${f.a}/${f.b}: km to a tenth of a millimetre`, m.km, f.km, 1e-4);
  ok(`near-antipodes ${f.a}/${f.b}: bearing in [0, 360)`, m.bearing >= 0 && m.bearing < 360, `${m.bearing}`);
}
// Where Vincenty gives up, antipodal() aims the direct formula. The sphere it replaced was
// within 0.5% on distance and tens of degrees out on the heading the page prints.
for (const f of facts.aimed) {
  const m = L.measure(pt(...f.a), pt(...f.b)), tag = `aimed ${f.a}/${f.b}`;
  ok(`${tag}: Vincenty gave up here, so this is the aim`, m.aimed === true, JSON.stringify(m));
  near(`${tag}: km to a tenth of a millimetre`, m.km, f.km, 1e-7);
  ok(`${tag}: bearing to 1e-6°`, bearingGap(m.bearing, f.bearing) < 1e-6, `${m.bearing} vs ${f.bearing}`);
  // bearingGap is modular and compass() re-normalises, so neither notices a bearing left
  // negative by antipodal()'s own wrap. app.js prints `Math.round(m.bearing) % 360`, which
  // keeps the sign: that would read "-165° as you leave Da Nang" (2026-12-02).
  ok(`${tag}: bearing in [0, 360)`, m.bearing >= 0 && m.bearing < 360, `${m.bearing}`);
  eq(`${tag}: the compass word`, L.compass(m.bearing), L.compass(f.bearing));
}
ok('aimed pairs to check', facts.aimed.length >= 4);
// Mutants in the aim that survive, and why. The reason recorded here until 2026-12-04 was that
// direct()'s longitude-series signs and constants (L65) and its u2^3 constant (L67) "move an
// answer by at most 0.06 mm while the page already sits up to 0.07 mm from GeographicLib, which
// is Vincenty's own series error". THAT ARGUMENT DOES NOT SUPPORT THE ACCEPTANCE, on two counts.
// It cited a GeographicLib comparison nothing in this repository reproduces; and, fatally, it is
// an argument about the DISTANCE being used to license the BEARING. test/aim-witness.mjs
// measures both over 800 antipodal and near-antipodal pairs and shows the two are unrelated:
// the control mutants move the distance by 4.6e-4 mm -- eighty times LESS than the largest
// accepted survivor, at 3.6e-2 mm -- and still swing the arrow 180 degrees on 60 and 135 pairs.
// A small millimetre figure is therefore no evidence at all that the compass word holds.
//
// They are accepted on the measurement that does bear on it: over those same 800 pairs not one
// of the eight moves a compass word, the largest bearing change among them being 3.8e-8 degrees.
// Run `node projects/how-far/test/aim-witness.mjs` to re-measure; it carries the two known
// flippers as live controls and fails if an accepted survivor ever starts flipping, or if a
// control stops.
//
// The search loop (L85-L89) was recorded on 2026-12-04 as the same kind of thing -- "moves it by
// at most 0.0008 mm" -- AND THAT WAS WRONG, caught the same day by a sweep that hashes only what
// the page shows (test/render-sweep.mjs). Four of them change the COMPASS WORD the page prints.
// Dropping the loop's first start index (k = 0 -> 1) prints "south" where the page prints "north"
// on 24 of 252 antipodal pairs, with the distance identical to the last float digit (0.0000 mm):
// the error bound was about the DISTANCE, and the aim loop also decides the BEARING.
//
// They are still accepted, for a different and stronger reason: every one of those 24 pairs is an
// EXACT antipode, where the geodesic is not unique -- every azimuth is a shortest path of the same
// length -- so no azimuth is more right than another and which one Newton reaches first is
// arbitrary. No near-antipode, where the geodesic IS unique, flips a word. The check below pins
// the arbitrary choice rather than endorsing it, so the arrow on the map cannot silently turn
// round under a refactor; if the loop is ever reordered deliberately, re-measure and move it.
// Low and high latitude both: the start-index and spacing mutants flip the word near the equator,
// while the 1e-6 -> 1e-7 tie margin flips it only from about 50 degrees out, so one pair does not
// cover the loop.
eq('an exact antipode aims north, by the first solution the loop reaches (arbitrary but pinned)',
  [L.compass(L.measure(pt(-7.5, -180), pt(7.5, 0)).bearing), L.compass(L.measure(pt(-7.5, 45.5), pt(7.5, -134.5)).bearing),
    L.compass(L.measure(pt(-60, 180), pt(60, 0)).bearing), L.compass(L.measure(pt(-52.5, 45.5), pt(52.5, -134.5)).bearing)],
  ['north', 'north', 'north', 'north']);

for (const f of facts.long) {
  const m = L.measure(pt(...f.a), pt(...f.b));
  ok(`long ${f.a}/${f.b}: exact`, m.exact === true);
  // To one grain of the fixture (km to 7 places = 0.1 mm), not Vincenty's general 0.5 mm:
  // here it sits 0.016 mm from GeographicLib, and at 0.5 mm its u2^3 constant (320 -> 321,
  // 0.37 mm on this pair) changed unseen (2026-11-19).
  near(`long ${f.a}/${f.b}: km to a tenth of a millimetre`, m.km, f.km, 1e-7);
  ok(`long ${f.a}/${f.b}: bearing to 1e-7°`, bearingGap(m.bearing, f.bearing) < 1e-7, `${m.bearing} vs ${f.bearing}`);
}
ok('a long pair to check', facts.long.length > 0);

// --- the date line ----------------------------------------------------------------------
const anc = pt(61.218, -149.9), tyo = pt(35.69, 139.69), lon = pt(51.509, -0.126), nyc = pt(40.714, -74.006);
const across = L.splitAtDateLine(L.route(anc, tyo));
eq('Anchorage to Tokyo crosses the date line once', across.length, 2);
ok('both pieces meet at the same latitude on opposite edges',
  across[0].at(-1)[0] === -180 && across[1][0][0] === 180 && across[0].at(-1)[1] === across[1][0][1], JSON.stringify([across[0].at(-1), across[1][0]]));
// Where the great circle meets 180°, in closed form: tan(lat) = (sin f1 cos f2 sin(l-l2) - sin f2 cos f1 sin(l-l1)) / (cos f1 cos f2 sin(l1-l2)).
const crossLat = (a, b, l = Math.PI) => { const R = Math.PI / 180, f1 = a.lat * R, f2 = b.lat * R, l1 = a.lon * R, l2 = b.lon * R;
  return Math.atan((Math.sin(f1) * Math.cos(f2) * Math.sin(l - l2) - Math.sin(f2) * Math.cos(f1) * Math.sin(l - l1))
    / (Math.cos(f1) * Math.cos(f2) * Math.sin(l1 - l2))) / R; };
near('the crossing is at the great circle\'s own latitude', across[0].at(-1)[1], crossLat(anc, tyo), 0.01);
eq('London to New York does not', L.splitAtDateLine(L.route(lon, nyc)).length, 1);
const eastward = L.splitAtDateLine(L.route(tyo, anc));
ok('eastward crossing closes at +180 first', eastward[0].at(-1)[0] === 180 && eastward[1][0][0] === -180);

// --- the map's window: a route across the 180th meridian is drawn whole --------------------
// Before 2026-11-22 the map was always centred on Greenwich, so Palo Alto to Tokyo was two
// stubs at its edges. mapFrame() centres such a route on its own middle longitude.
const syd = pt(-33.87, 151.21), scl = pt(-33.45, -70.67), pao = pt(37.44, -122.14);
const jump = (ps) => Math.max(0, ...ps.slice(1).map(([x], i) => Math.abs(x - ps[i][0])));
const fNY = L.mapFrame(L.route(nyc, tyo));
ok('New York to Tokyo: the map centres over the North Pacific', fNY.c > -160 && fNY.c < -130, fNY.c);
ok('New York to Tokyo: drawn as one unbroken line', jump(fNY.pts) < 10, jump(fNY.pts));
eq('London to New York keeps the Greenwich map', L.mapFrame(L.route(lon, nyc)).c, 0);
eq('London to New York: its points are untouched', L.mapFrame(L.route(lon, nyc)).pts, L.route(lon, nyc));
const fSS = L.mapFrame(L.route(syd, scl));
ok('Sydney to Santiago: centred in the South Pacific and unbroken', fSS.c === -140 && jump(fSS.pts) < 10, [fSS.c, jump(fSS.pts)]);
ok('either direction gives the same centre', L.mapFrame(L.route(tyo, pao)).c === L.mapFrame(L.route(pao, tyo)).c);
// A route whose accumulated middle lands on 180 exactly: wrapLon takes that to -180 around 0,
// and would leave it at +180 around any other centre, mirroring the map (2026-12-02).
eq('a route centred on the date line maps to -180, not +180', L.mapFrame(L.route(pt(0, 170), pt(0, -170))).c, -180);
eq('wrapLon: into [c-180, c+180)', [L.wrapLon(139.69, -150), L.wrapLon(-122, 160), L.wrapLon(10, 0), L.wrapLon(180, 0), L.wrapLon(-200, 0)], [-220.31, 238, 10, -180, 160]);
// Every shipped town against every 97th: the frame holds the whole route, unbroken, with
// both towns at its ends, and moves off Greenwich exactly when the old map split the line.
if (shipped) {
  const P = shipped.places, step = 97;
  let n = 0, moved = 0, bad = [];
  for (let i = 0; i < P.length; i += 211) for (let j = i % step; j < P.length; j += step) {
    const a = pt(P[i][3], P[i][4]), b = pt(P[j][3], P[j][4]), r = L.route(a, b, 32), f = L.mapFrame(r);
    const split = L.splitAtDateLine(r).length > 1;
    n++; if (f.c) moved++;
    const inside = f.pts.every(([x]) => x >= f.c - 180 && x < f.c + 180);
    if (!inside || jump(f.pts) >= 180 || (f.c !== 0) !== split
      || Math.abs(f.pts[0][0] - L.wrapLon(a.lon, f.c)) > 1e-9 || Math.abs(f.pts.at(-1)[0] - L.wrapLon(b.lon, f.c)) > 1e-9) bad.push([P[i][0], P[j][0], f.c]);
  }
  ok(`map frame: ${n} pairs, ${moved} re-centred, every route whole and inside`, !bad.length && moved > 0.05 * n, JSON.stringify(bad.slice(0, 3)));
}

// --- the map's zoom: a short route fills the map ----------------------------------------
// Before 2026-11-23 every route was drawn on the whole world, so on a phone Paris to Berlin
// was one dot. mapView() is the route's box, a quarter spare each side, 2:1, at least 16° wide.
const view = (a, b) => { const f = L.mapFrame(L.route(a, b)); return { ...L.mapView(f.pts, f.c), pts: f.pts, c: f.c }; };
const par = pt(48.85, 2.35), ber = pt(52.52, 13.40), hnl = pt(21.31, -157.86), ogg = pt(20.89, -156.47);
// The route must sit inside the box with room to spare: at least a sixth of the box's width
// (and height) from each edge, which the quarter-each-side padding gives exactly on the long axis.
const roomy = (v) => v.pts.every(([x, y]) => x - v.x >= v.w / 6 - 1e-9 && v.x + v.w - x >= v.w / 6 - 1e-9
  && -y - v.y >= 0 && v.y + v.h + y >= 0);
const vPB = view(par, ber);
eq('Paris to Berlin: 16.6° x 8.3° around the route (lon span x 1.5, 2:1)', [vPB.w, vPB.h].map((n) => +n.toFixed(2)), [16.58, 8.29]);
ok('Paris to Berlin: zoomed about 22x, centred on the route', vPB.zoom > 20 && Math.abs(vPB.x + vPB.w / 2 - (2.35 + 13.40) / 2) < 1e-9, vPB);
ok('Paris to Berlin: the route has a sixth of the map spare each side', roomy(vPB));
const vHO = view(hnl, ogg);
eq('Honolulu to Kahului (151 km): the 16° x 8° floor', [vHO.w, vHO.h], [16, 8]);
ok('Honolulu to Kahului: centred on the hop', Math.abs(vHO.x + 8 - (-157.86 - 156.47) / 2) < 1e-9 && Math.abs(vHO.y + 4 + (21.31 + 20.89) / 2) < 1e-9, vHO);
const vNS = view(pt(59.33, 18.07), pt(37.98, 23.73));
ok('Stockholm to Athens (north-south): the height sets the box, width is twice it', Math.abs(vNS.h - 21.35 * 1.5) < 1e-6 && vNS.w === 2 * vNS.h, vNS);
eq('London to Sydney: the whole world', [view(lon, syd).x, view(lon, syd).w, view(lon, syd).zoom], [-180, 360, 1]);
// Exactly at MAX_VIEW the cut is strict, so a 180°-wide box is still drawn zoomed: 120° of
// longitude x 1.5 is 180 exactly. At `>=` this would fall back to the whole world, and the zoom
// pins 360/w (2026-12-02: both survived mutation, the sweep never having run mapView).
eq('a box exactly 180° wide is still zoomed, not the whole world',
  L.mapView([[-60, 0], [60, 0]], 0), { x: -90, y: -45, w: 180, h: 90, zoom: 2 });
eq('one degree wider than MAX_VIEW is the whole world',
  L.mapView([[-60.5, 0], [60.5, 0]], 0), { x: -180, y: -90, w: 360, h: 180, zoom: 1 });
const vPT = view(pao, tyo);
ok('Palo Alto to Tokyo: zoomed on the Pacific-centred frame', vPT.zoom > 1 && vPT.c !== 0 && vPT.x < -180 && roomy(vPT), vPT);
const vSv = view(pt(82.50, -62.35), pt(78.22, 15.65));
ok('Alert to Longyearbyen: the box is pushed down to stop at the North Pole', vSv.zoom > 1 && vSv.y === -90 && vSv.y + vSv.h > -78.22, JSON.stringify(vSv));
const vAnt = view(pt(-77.85, 166.67), pt(-64.77, -64.05));
ok('McMurdo to Palmer: a box that would pass the South Pole shows the world, or stays above it', vAnt.y + vAnt.h <= 90 && vAnt.y >= -90, vAnt);
// Town names on the map: the northern one above its dot, the other below, both inside the view.
const fit = (s, v, chars) => s.x - 0.31 * s.fs * chars >= v.x - 1e-9 && s.x + 0.31 * s.fs * chars <= v.x + v.w + 1e-9 && s.y - s.fs >= v.y - 1e-9 && s.y <= v.y + v.h + 1e-9;
{
  const u = vPB.w / 312, P0 = [2.35, 48.85], B0 = [13.40, 52.52];
  const sP = L.nameSpot(P0, B0, vPB, u, 5), sB = L.nameSpot(B0, P0, vPB, u, 6);
  ok('Paris to Berlin: Berlin (north) is named above its dot, Paris below', sB.y < -52.52 && sP.y > -48.85 + 0.8 * sP.fs, [sB.y, sP.y]);
  ok('Paris to Berlin: each name centred on its dot, 12 px tall', sP.x === 2.35 && sB.x === 13.40 && Math.abs(sP.fs / u - 12) < 1e-9, [sP.x, sB.x]);
  const sL = L.nameSpot([vPB.x + 0.1, 50], [13.40, 52.52], vPB, u, 18);
  ok('a long name at the edge is pushed in until it fits', sL.x > vPB.x + 0.1 && fit(sL, vPB, 18), sL);
  const e1 = L.nameSpot([4, 50], [9, 50], vPB, u, 4), e2 = L.nameSpot([9, 50], [4, 50], vPB, u, 4);
  ok('two towns on one latitude: one name above, one below', (e1.y < -50) !== (e2.y < -50), [e1.y, e2.y]);
  const top = L.nameSpot([0, 89.9], [0, 80], { x: -180, y: -90, w: 360, h: 180 }, 360 / 312, 4);
  ok('a name above a town by the pole stays on the map', top.y - top.fs >= -90 - 1e-9, top);
  const bot = L.nameSpot([0, -89.9], [0, 80], { x: -180, y: -90, w: 360, h: 180 }, 360 / 312, 4);
  ok('a name below a town by the South Pole stays on the map', bot.y <= 90 - 0.3 * bot.fs + 1e-9, bot);
  // Two towns at the same point: `above` breaks the tie on longitude, and neither is east of
  // the other, so the name goes below. At `<=` both would go above and overlap. The two
  // offsets are pinned here because nothing else measures them: the gap above the dot is 6
  // view units per 12 px of font, and a clamped name keeps 3 of padding (2026-12-02).
  const W = { x: -180, y: -90, w: 360, h: 180 }, uu = 0.25;  // fs = 3, gap = 1.5
  const same = L.nameSpot([0, 10], [0, 10], W, uu, 4);
  near('a town paired with itself is named below its dot', same.y, -10 + 1.5 + 0.8 * 3, 1e-9);
  const hi2 = L.nameSpot([0, 10], [0, 0], W, uu, 4);
  near('the northern name sits exactly 6 view units above its dot', hi2.y, -11.5, 1e-9);
  near('a name clamped to the left edge keeps 3 units of padding past its half-width',
    L.nameSpot([W.x, 10], [0, 0], W, uu, 10).x, -180 + 0.31 * 3 * 10 + 3 * uu, 1e-9);
}
if (shipped) {
  const P = shipped.places;
  let n = 0, zoomed = 0, bad = [];
  for (let i = 0; i < P.length; i += 211) for (let j = i % 89; j < P.length; j += 89) {
    const a = pt(P[i][3], P[i][4]), b = pt(P[j][3], P[j][4]), f = L.mapFrame(L.route(a, b, 32)), v = L.mapView(f.pts, f.c);
    n++; if (v.zoom > 1) zoomed++;
    const pa = [f.pts[0][0], a.lat], pb = [f.pts.at(-1)[0], b.lat], u = v.w / 312;
    const na = L.nameSpot(pa, pb, v, u, 12), nb = L.nameSpot(pb, pa, v, u, 12);
    if (!fit(na, v, 12) || !fit(nb, v, 12) || (a.lat !== b.lat && (na.y < nb.y) !== (a.lat > b.lat))) bad.push(['name', P[i][0], P[j][0]]);
    const box = v.pts = f.pts, inside = box.every(([x, y]) => x >= v.x && x <= v.x + v.w && -y >= v.y && -y <= v.y + v.h);
    if (!inside || Math.abs(v.w - 2 * v.h) > 1e-9 || v.y < -90 || v.y + v.h > 90 || v.w < 16 || (v.zoom > 1 && v.w > 180)
      || (v.zoom > 1 && !roomy(v)) || (v.zoom === 1 && (v.x !== f.c - 180 || v.w !== 360))) bad.push([P[i][0], P[j][0], v]);
  }
  ok(`map zoom: ${n} pairs, ${zoomed} zoomed, every route inside a 2:1 box between the poles, both names on it`, !bad.length && zoomed > 0.1 * n && zoomed < 0.9 * n, JSON.stringify(bad.slice(0, 2)));
}

// --- nearest ----------------------------------------------------------------------------
const tiny = [['A', '', 'X', 10, 10, 5, 0], ['B', '', 'X', 10.5, 10, 5, 0], ['C', '', 'X', -40, 0, 5, 0]];
eq('nearest picks the closest, not the first', L.nearest(tiny, pt(10.4, 10)).p[0], 'B');
near('nearest says how far', L.nearest(tiny, pt(10.5, 10)).km, 0, 1e-9);

// --- words ------------------------------------------------------------------------------
eq('compass points', [0, 11.2, 11.3, 90, 303.58, 359, -10, 180].map(L.compass),
  ['north', 'north', 'north-northeast', 'east', 'west-northwest', 'north', 'north', 'south']);
eq('flight times', [L.flightMin(50), L.flightMin(99.9), L.flightMin(100), L.flightMin(150), L.flightMin(199.9), L.flightMin(200), L.flightMin(4000), L.flightMin(8330.2)],
  [null, null, 50, 55, 60, 60, 340, 625]);
eq('the wind: east is quicker in the belt, either hemisphere, and not in the tropics',
  [L.flightMin(4000, 90, 40, 40), L.flightMin(4000, 270, 40, 40), L.flightMin(4000, 90, -40, -40), L.flightMin(4000, 90, 10, 10), L.flightMin(4000, 90, 10, 40)],
  [325, 350, 325, 340, 330]);
eq('no wind flying due north', L.flightMin(4000, 0, 40, 40), 340);

// --- against the timetable: every US route BTS scheduled in August 2025 -----------------
// test/flights.json is the median scheduled gate-to-gate time of each route (see its source).
const fl = JSON.parse(readFileSync(here(existsSync(here('test/flights.json')) ? 'test/flights.json' : '../test/flights.json'), 'utf8'));
const legs = fl.routes.map(([o, d, sched]) => {
  const a = pt(...fl.airports[o]), b = pt(...fl.airports[d]), m = L.measure(a, b);
  return { o, d, km: m.km, east: Math.sin(m.bearing * Math.PI / 180), err: L.flightMin(m.km, m.bearing, a.lat, b.lat) - sched };
});
const median = (xs) => { const v = [...xs].sort((x, y) => x - y), h = v.length >> 1; return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2; };
const share = (xs, f) => xs.filter(f).length / xs.length;
ok('5,955 routes to check', legs.length === 5955, String(legs.length));
near('no bias: median error', median(legs.map((l) => l.err)), 0, 3);
near('typical miss: median |error|', median(legs.map((l) => Math.abs(l.err))), 5, 2);
ok('off by 30+ minutes on under 2% of routes', share(legs, (l) => Math.abs(l.err) >= 30) < 0.02, String(share(legs, (l) => Math.abs(l.err) >= 30)));
for (const [name, f] of [['long hauls, 4,000 km+', (l) => l.km >= 4000], ['eastbound, 2,500 km+', (l) => l.km >= 2500 && l.east > 0.7],
  ['westbound, 2,500 km+', (l) => l.km >= 2500 && l.east < -0.7], ['short hops, under 500 km', (l) => l.km < 500]]) {
  near(`no bias: ${name}`, median(legs.filter(f).map((l) => l.err)), 0, 5);
}
const leg = (o, d) => legs.find((l) => l.o === o && l.d === d);
near('SFO to New York JFK', leg('SFO', 'JFK').err, 0, 15);
near('New York JFK to SFO, the long way round the wind', leg('JFK', 'SFO').err, 0, 30);
eq('distances', [L.dist(8330.2213), L.dist(3.14), L.dist(0)], [{ km: '8,330 km', mi: '5,176 mi' }, { km: '3.1 km', mi: '2.0 mi' }, { km: '0.0 km', mi: '0.0 mi' }]);
eq('hours and minutes', [L.hm(960), L.hm(345), L.hm(30), L.hm(-420), L.hm(1440)], ['16 h', '5 h 45 min', '30 min', '7 h', '24 h']);
eq('coordinates', L.coord(pt(48.5526, -171.97517)), '48.6° N, 172.0° W');
eq('coordinates south and east', L.coord(pt(-27.1671, 59.19293)), '27.2° S, 59.2° E');
// Every fixture above sat more than a degree from both hemisphere lines, so `v >= 0` -> `v > 0`
// and `0` -> `1` both survived (2026-12-04): exactly zero is N and E, and inside the first degree
// the sign still decides.
eq('coordinates on the equator and the prime meridian', L.coord(pt(0, 0)), '0.0° N, 0.0° E');
eq('coordinates inside the first degree', L.coord(pt(0.5, -0.5)), '0.5° N, 0.5° W');
eq('coordinates inside the first degree, south and east', L.coord(pt(-0.5, 0.5)), '0.5° S, 0.5° E');
eq('share of half the world', [L.ofHalf(Math.PI * L.R_KM), L.ofHalf(8330.2), L.ofHalf(0)], [100, 42, 0]);

// --- time zones (offsets fixed by law on these dates) ------------------------------------
const oct27 = Date.UTC(2026, 9, 27, 12), nov2 = Date.UTC(2026, 10, 2, 12), jul1 = Date.UTC(2026, 6, 1, 12);
eq('offsets', ['Asia/Kathmandu', 'Europe/London', 'America/Los_Angeles', 'Pacific/Apia', 'Pacific/Pago_Pago', 'Asia/Kolkata', 'UTC']
  .map((z) => L.offsetMin(z, oct27)), [345, 0, -420, 780, -660, 330, 0]);
eq('London in July is UTC+1', L.offsetMin('Europe/London', jul1), 60);
const pa = { label: 'Palo Alto, California, United States', tz: 'America/Los_Angeles' };
const ldn = { label: 'London, England, United Kingdom', tz: 'Europe/London' };
const sf = { label: 'San Francisco, California, United States', tz: 'America/Los_Angeles' };
// Britain left summer time on 25 October 2026, the US not until 1 November: a week of 7 h.
eq('Palo Alto is 7 h behind London in the gap week', L.diffWords(ldn, pa, oct27), { min: -420, text: 'Palo Alto is 7 h behind London.' });
eq('and 8 h after it', L.diffWords(ldn, pa, nov2).text, 'Palo Alto is 8 h behind London.');
eq('ahead the other way', L.diffWords(pa, ldn, nov2).text, 'London is 8 h ahead of Palo Alto.');
eq('Nepal keeps 45 minutes', L.diffWords(find('New Delhi, Delhi, India'), find('Kathmandu, Bagmati Province, Nepal'), oct27).text,
  'Kathmandu is 15 min ahead of New Delhi.');
eq('Apia is a day ahead of Pago Pago, 125 km away', L.diffWords(find('Pago Pago, Eastern District, American Samoa'), find('Apia, Tuamasaga, Samoa'), oct27).min, 1440);
eq('same zone, same time', L.diffWords(pa, sf, oct27), { min: 0, text: 'San Francisco and Palo Alto keep the same time.' });
// --- jet lag (CDC Yellow Book 2026: 1 h/day east, 1.5 h/day west; from two time zones) --
const tk = { label: 'Tokyo, Japan', tz: 'Asia/Tokyo' }, ny = { label: 'New York City, New York, United States', tz: 'America/New_York' };
eq('body shift: a full turn is none', [0, 60, -60, 960, -960, 1440, 720, -720, 1439, 810].map(L.bodyShift), [0, 60, -60, -480, 480, 0, -720, -720, -1, -630]);
const pl = L.jetLag(pa, ldn, nov2), lp = L.jetLag(ldn, pa, nov2);
eq('east to London: 8 h earlier, 8 days, 5 home', [pl.shift, pl.days, pl.back], [480, 8, 5]);
eq('west from London: 5 days, 8 home', [lp.shift, lp.days, lp.back], [-480, 5, 8]);
eq('the London text', pl.text, "Jet lag: your body clock has to run 8 h earlier. At the CDC's average of 1 h a day that takes about 8 days in London, and about 5 coming home. Moving your sleep 1 h earlier a day for 2–3 days before you fly shortens it; for a trip under 2 days, the CDC suggests keeping Palo Alto hours.");
const pt2 = L.jetLag(pa, tk, nov2);
eq('Tokyo, 17 h ahead, is 7 h later to a body', [pt2.shift, pt2.days, pt2.back], [-420, 5, 7]);
ok('and says so', plain(pt2.text).startsWith('Jet lag: 17 h ahead is the same body clock as 7 h behind, so your body clock has to run 7 h later. At the CDC\'s average of 1.5 h a day'), pt2.text);
eq('Apia: 24 h is no jet lag', L.jetLag(find('Pago Pago, Eastern District, American Samoa'), find('Apia, Tuamasaga, Samoa'), oct27).text, 'Jet lag: none. 24 h on the clock is the same time of day to a body.');
eq('one zone is below the threshold', L.jetLag(ny, { label: 'Chicago', tz: 'America/Chicago' }, nov2).days, 0);
ok('three zones is above it', L.jetLag(pa, ny, nov2).days === 3 && /about 3 days in New York City, and about 2 coming home/.test(plain(L.jetLag(pa, ny, nov2).text)), L.jetLag(pa, ny, nov2).text);
// days is `Math.max(1, round(|x| / 60 / rate))`, and days === 1 is reachable only going WEST:
// east would need under 1.5 h, which the 2 h floor two lines up already returns on. New York to
// Denver is exactly 2 h west, so round(120 / 90) = 1. Nothing exercised days === 1, so the
// singular was never printed and `days === 1 ? '' : 's'` could become `days === 2` unseen,
// giving "1 days" here and "2 day" at three zones (2026-12-02).
const nyDen = L.jetLag(ny, { label: 'Denver', tz: 'America/Denver' }, nov2);
eq('two hours west is one day', [nyDen.shift, nyDen.days], [-120, 1]);
ok('one day is printed in the singular', / about 1 day in Denver,/.test(plain(nyDen.text)), nyDen.text);
eq('two zones west is one day', [L.jetLag(ny, { label: 'Denver', tz: 'America/Denver' }, nov2).shift, L.jetLag(ny, { label: 'Denver', tz: 'America/Denver' }, nov2).days], [-120, 1]);
const mw = L.jetLag(find('Madrid, Spain'), find('Wellington, Wellington Region, New Zealand'), oct27);
eq('Madrid -> Wellington, 12 h: both legs go later, 8 days each way', [mw.shift, mw.days, mw.back], [-720, 8, 8]);
eq('same zone says nothing', L.jetLag(pa, sf, oct27).text, '');
// Shapes and edges mutwatch found unpinned (2026-11-03).
eq('body shift past a day: Kiritimati (+14) to Pago Pago (-11) is 25 h', [1500, -1500].map(L.bodyShift), [60, -60]);
eq('same zone: every number is zero', L.jetLag(pa, sf, oct27), { shift: 0, days: 0, back: 0, text: '' });
const apiaLag = L.jetLag(find('Pago Pago, Eastern District, American Samoa'), find('Apia, Tuamasaga, Samoa'), oct27);
eq('a full turn: every number is zero', [apiaLag.shift, apiaLag.days, apiaLag.back], [0, 0, 0]);

// --- hours to call: 8 AM to 10 PM on both clocks (2026-12-10) ---------------------------
// Worked by hand, not by the module: London (GMT) to Sydney in summer (GMT+11) is 8-11 AM in
// London against 7-10 PM in Sydney, and 9-10 PM in London against 8-9 AM next day there.
const win = (d) => L.callWindows(d).map((c) => [c.a, c.b]);
eq('call: 11 h ahead comes in two pieces, the evening one exactly an hour', win(660), [[[480, 660], [1140, 1320]], [[1260, 1320], [1920, 1980]]]);
eq('call: 11 h behind is the mirror', win(-660), [[[480, 540], [-180, -120]], [[1140, 1320], [480, 660]]]);
// Kolkata to New York, 10 h 30 min behind: the morning piece is 30 min and not offered.
eq('call: a half-hour piece is dropped', win(-630), [[[1110, 1320], [480, 690]]]);
eq('call: the same clock is the whole day', win(0), [[[480, 1320], [480, 1320]]]);
eq('call: 3 h ahead', win(180), [[[480, 1140], [660, 1320]]]);
// Past a day both ways (Kiritimati +14 to Pago Pago -11): only a turn of the day reaches them.
eq('call: 25 h ahead is 1 h ahead', win(1500), [[[480, 1260], [1980, 2760]]]);
eq('call: 25 h behind is 1 h behind', win(-1500), [[[540, 1320], [-960, -180]]]);
eq('call: the worst gap, 12 h, still leaves two 2-hour pieces', win(720), [[[480, 600], [1200, 1320]], [[1200, 1320], [1920, 2040]]]);
eq('clock: midnight, noon, a minute before noon, wrapped both ways, a padded minute',
  [0, 720, 719, 1500, -60, 545, 1320].map(L.clockAt), ['12 AM', '12 PM', '11:59 AM', '1 AM', '11 PM', '9:05 AM', '10 PM']);
ok('clock: the AM/PM is glued to its time', L.clockAt(480) === '8 AM', JSON.stringify(L.clockAt(480)));
ok('span: the dash is glued to both ends', L.clockSpan([1260, 1320]) === '9\u2060–\u206010\u00a0PM' && L.clockSpan([1260, 1500]) === '9\u00a0PM\u2060–\u20601\u00a0AM', JSON.stringify([L.clockSpan([1260, 1320]), L.clockSpan([1260, 1500])]));
eq('span: one AM/PM when both ends share it, both when they do not',
  [[480, 660], [1140, 1320], [1260, 1500], [690, 780], [0, 720]].map(L.clockSpan), ['8–11 AM', '7–10 PM', '9 PM–1 AM', '11:30 AM–1 PM', '12 AM–12 PM']);
const kol = { label: 'Kolkata, West Bengal, India', tz: 'Asia/Kolkata' }, tok = { label: 'Tokyo, Japan', tz: 'Asia/Tokyo' };
eq('call words: Kolkata -> Tokyo', L.callWords(kol, tok, oct27), 'To call at a decent hour (8 AM to 10 PM in both): 8 AM–6:30 PM in Kolkata is 11:30 AM–10 PM in Tokyo.');
eq('call words: two pieces, joined by "or"', L.callWords({ label: 'London', tz: 'Etc/GMT' }, { label: 'Sydney', tz: 'Etc/GMT-11' }, oct27),
  'To call at a decent hour (8 AM to 10 PM in both): 8–11 AM in London is 7–10 PM in Sydney; or 9–10 PM in London is 8–9 AM in Sydney.');
eq('call words: the same zone says nothing', L.callWords(pa, sf, oct27), '');
eq('call words: a full turn (Pago Pago -> Apia) says nothing', L.callWords(find('Pago Pago, Eastern District, American Samoa'), find('Apia, Tuamasaga, Samoa'), oct27), '');
// --- working hours: 9 to 5 on both clocks (2026-12-12) -------------------------------------
// Worked by hand. On 12 Dec 2026 Palo Alto is UTC-8 and Tokyo UTC+9: Tokyo's 9 AM is Palo Alto's
// 4 PM the day before, so a Friday 4 PM call reaches Tokyo on Saturday. On 1 Jul Palo Alto is
// UTC-7 and the two days only touch at Palo Alto's 5 PM, which is no overlap at all.
const dec12 = Date.UTC(2026, 11, 12, 18), jul1w = Date.UTC(2026, 6, 1, 18);
const W = (a, b, ms) => L.workWords(a, b, ms).replace(/ /g, ' ').replace(/⁠/g, '');
const pa2 = { label: 'Palo Alto', tz: 'America/Los_Angeles' }, tok2 = { label: 'Tokyo', tz: 'Asia/Tokyo' };
eq('work: Palo Alto -> Tokyo in winter, the next day', W(pa2, tok2, dec12),
  'Working hours (9 to 5 in both) overlap 4–5 PM in Palo Alto, which is 9–10 AM the next day in Tokyo, so only Monday to Thursday in Palo Alto.');
eq('work: Tokyo -> Palo Alto, the day before', W(tok2, pa2, dec12),
  'Working hours (9 to 5 in both) overlap 9–10 AM in Tokyo, which is 4–5 PM the day before in Palo Alto, so only Tuesday to Friday in Tokyo.');
eq('work: Palo Alto -> Tokyo in summer only touch', W(pa2, tok2, jul1w),
  'Working hours (9 to 5 in both) never overlap: 9 AM in Tokyo is 5 PM in Palo Alto, and 9 AM in Palo Alto is 1 AM in Tokyo.');
eq('work: London -> New York, the same day', W({ label: 'London', tz: 'Europe/London' }, { label: 'New York', tz: 'America/New_York' }, dec12),
  'Working hours (9 to 5 in both) overlap 2–5 PM in London, which is 9 AM–12 PM in New York.');
// Half an hour is still an overlap: Kolkata (UTC+5:30) is 7 h 30 min ahead of Fernando de Noronha (UTC-2).
eq('work: half an hour is said', W({ label: 'Kolkata', tz: 'Asia/Kolkata' }, { label: 'Noronha', tz: 'America/Noronha' }, dec12),
  'Working hours (9 to 5 in both) overlap 4:30–5 PM in Kolkata, which is 9–9:30 AM in Noronha.');
eq('work: Kolkata -> New York never meet', W({ label: 'Kolkata', tz: 'Asia/Kolkata' }, { label: 'New York', tz: 'America/New_York' }, dec12),
  'Working hours (9 to 5 in both) never overlap: 9 AM in New York is 7:30 PM in Kolkata, and 9 AM in Kolkata is 10:30 PM in New York.');
// Auckland (UTC+13) to Honolulu (UTC-10) is 23 h behind: an hour ahead, a day back.
eq('work: past a day, Auckland -> Honolulu', W({ label: 'Auckland', tz: 'Pacific/Auckland' }, { label: 'Honolulu', tz: 'Pacific/Honolulu' }, dec12),
  'Working hours (9 to 5 in both) overlap 9 AM–4 PM in Auckland, which is 10 AM–5 PM the day before in Honolulu, so only Tuesday to Friday in Auckland.');
eq('work: the same zone says nothing', L.workWords(pa, sf, oct27), '');
// A full turn is NOT nothing (land-review of e07dbae93, reversing this line's old ''): the
// clocks match, but Pago Pago's Friday is Apia's Saturday, the purest date-line weekday cut.
eq('work: a full turn (Pago Pago -> Apia) still loses a weekday', W(find('Pago Pago, Eastern District, American Samoa'), find('Apia, Tuamasaga, Samoa'), oct27),
  'Working hours (9 to 5 in both) overlap 9 AM–5 PM in Pago Pago, which is 9 AM–5 PM the next day in Apia, so only Monday to Thursday in Pago Pago.');
eq('work: a 7 h 59 min gap leaves one minute', L.callWindows(479, L.WORK_START, L.WORK_END, 1).map((c) => c.a), [[540, 541]]);
eq('work: an 8 h gap leaves none', L.callWindows(480, L.WORK_START, L.WORK_END, 1), []);
// Three facts about the shipped zone table are what make callWindows' choices safe, and on
// 2026-12-14 nothing asserted any of them: the mutants `least: 1 -> 2` and `k = -1 -> -2`
// / `k <= 1 -> 2` all survived, with the equivalence sweep blind to the whole function.
// They are equivalent, but only because of the data -- so the data is what gets asserted.
{
  const ms = [Date.UTC(2026, 0, 15), Date.UTC(2026, 6, 15), Date.UTC(2027, 2, 14, 10)];
  const offs = ms.map((t) => shipped.zones.map((z) => L.offsetMin(z, t)));
  // (a) Every offset is a whole quarter of an hour, so a work overlap is a multiple of 15
  // minutes and never the 1 minute workWords asks callWindows to keep. `least` may be any
  // of 1..15 without changing an answer; the test above pins the raw function at 479.
  // The count is asserted with it: an empty zone table would pass the filter vacuously.
  eq('zones: every shipped offset is a multiple of 15 min', [offs.flat().filter((o) => o % 15 !== 0), offs.flat().length === shipped.zones.length * 3, shipped.zones.length > 300], [[], true, true]);
  const widths = new Set();
  for (const row of offs.slice(0, 2)) { const u = [...new Set(row)];
    for (const a of u) for (const b of u) { const w = L.callWindows(b - a, L.WORK_START, L.WORK_END, 1)[0]; if (w) widths.add(w.a[1] - w.a[0]); } }
  eq('work: the smallest overlap two real zones can have is 15 min, not 1', Math.min(...widths), 15);
  // (b) No two shipped zones are further apart than one turn of the day, so the k loop
  // never needs a second turn. A second turn first adds a window at 2,100 min (35 h).
  const gaps = offs.map((row) => Math.max(...row) - Math.min(...row));
  ok(`call: no two shipped zones are more than 24 h apart (worst ${Math.max(...gaps)} min)`, Math.max(...gaps) <= 1440, Math.max(...gaps));
  const twoTurns = (d) => { const lo = Math.max(L.WAKE, L.WAKE - d + 2880), hi = Math.min(L.SLEEP, L.SLEEP - d + 2880); return hi - lo >= L.MIN_CALL; };
  eq('call: a second turn of the day first matters at 35 h, far past any real gap', [twoTurns(2099), twoTurns(2100)], [false, true]);
  // ...and the loop must not take that second turn. Asserted THROUGH callWindows, not by the
  // arithmetic above: with the sweep taught these lines (2026-12-14) `k = -1 -> -2` and
  // `k <= 1 -> 2` both read DIFFERS, so they are killable rather than merely acceptable.
  // At 35 h each mutant invents a second window; the real function offers exactly one.
  eq('call: 35 h ahead gets one window, not a second turn', L.callWindows(2100).map((c) => [c.a, c.b]), [[[480, 660], [2580, 2760]]]);
  eq('call: 35 h behind likewise', L.callWindows(-2100).map((c) => [c.a, c.b]), [[[1140, 1320], [-960, -780]]]);
  // (c) A work window is always inside ONE day on the far clock, so workWords may read its
  // turn from either end of w.b. If callWindows ever let one straddle midnight there, the
  // "next day" / "day before" wording would depend on which end it read, and this reds.
  let straddle = 0, seen = 0;
  for (let d = -1600; d <= 1600; d += 5) for (const w of L.callWindows(d, L.WORK_START, L.WORK_END, 1)) {
    seen++; if (Math.floor(w.b[0] / 1440) !== Math.floor(w.b[1] / 1440)) straddle++; }
  // `seen` is asserted exactly: a zero straddle count over a loop that ran zero windows is
  // vacuous, and 447 is what this sweep produces (measured 2026-12-14).
  eq('work: no overlap straddles midnight on the far clock, so either end gives the turn', [straddle, seen], [0, 447]);
}
const chi = L.jetLag(ny, { label: 'Chicago', tz: 'America/Chicago' }, nov2);
eq('one zone: shifts, but no days either way', [chi.shift, chi.days, chi.back], [-60, 0, 0]);
// Tehran is UTC+3:30 all year: 3.5 h east at 1 h a day rounds to 4 days, not 3.
eq('a half-hour zone rounds on hours', L.jetLag({ label: 'UTC', tz: 'UTC' }, { label: 'Tehran, Iran', tz: 'Asia/Tehran' }, nov2).days, 4);
const apia = L.clock(oct27, 'Pacific/Apia'), pago = L.clock(oct27, 'Pacific/Pago_Pago');
eq('the same clock on different days', [apia.time === pago.time, apia.day, pago.day], [true, 'Wed', 'Tue']);
eq('a clock reading', L.clock(Date.UTC(2026, 9, 27, 16, 41), 'America/Los_Angeles'), { time: '9:41 AM', day: 'Tue' });

// --- the next change in the gap (the dates are law: US 2nd Sunday of March and 1st of November
// at 2:00 local, EU last Sundays of March and October at 01:00 UTC, NSW 1st Sundays of April and
// October, NZ last Sunday of September and 1st of April, Iran none since 2022) ---------------
{
  const dec5 = Date.UTC(2026, 11, 5, 23, 47), syd = { label: 'Sydney, New South Wales, Australia', tz: 'Australia/Sydney' };
  const akl = { label: 'Auckland, Auckland, New Zealand', tz: 'Pacific/Auckland' }, phx = { label: 'Phoenix, Arizona, United States', tz: 'America/Phoenix' };
  const at = (g) => g.changes.map((c) => [new Date(c.at).toISOString().slice(0, 16), c.gap]);
  eq('London -> Sydney: two changes, each pinned to its minute', at(L.gapChanges(ldn, syd, dec5)), [['2027-03-28T01:00', 600], ['2027-04-03T16:00', 540], ['2027-10-02T16:00', 600], ['2027-10-31T01:00', 660]]);
  eq('London -> Sydney: the words', L.gapWords(ldn, syd, dec5),
    "From Sun, Mar 28, 2027, when London's clocks go forward, Sydney will be 10 h ahead; from Sun, Apr 4, 2027, when Sydney's go back, 9 h ahead.");
  eq('Palo Alto -> Tokyo: US spring and autumn, 2 a.m. Pacific', at(L.gapChanges(pa, tk, dec5)), [['2027-03-14T10:00', 960], ['2027-11-07T09:00', 1020]]);
  eq('the year is said only when it is not this one', L.gapWords(pa, tk, jul1),
    "From Sun, Nov 1, when Palo Alto's clocks go back, Tokyo will be 17 h ahead; from Sun, Mar 14, 2027, when Palo Alto's go forward, 16 h ahead.");
  eq('the other way round it is behind', L.gapWords(tk, pa, dec5).split(';')[0], "From Sun, Mar 14, 2027, when Palo Alto's clocks go forward, Palo Alto will be 16 h behind");
  eq('Phoenix keeps no summer time, so Palo Alto catches it up', L.gapWords(phx, pa, dec5),
    "From Sun, Mar 14, 2027, when Palo Alto's clocks go forward, the two will keep the same time; from Sun, Nov 7, 2027, when Palo Alto's go back, 1 h behind.");
  // New York and Los Angeles step three hours apart on one night: four steps, no change.
  const nyPa = L.gapChanges(ny, pa, dec5);
  eq('New York and Palo Alto: four steps, no change to the gap', [nyPa.steps, nyPa.changes.length], [4, 0]);
  eq('  and the words say why it holds', L.gapWords(ny, pa, dec5), 'New York City and Palo Alto change their clocks on the same nights, so this holds all year.');
  eq('London and Paris step in the same minute', L.gapWords(ldn, { label: 'Paris, France', tz: 'Europe/Paris' }, dec5), 'London and Paris change their clocks on the same nights, so this holds all year.');
  // Sydney and Auckland both end summer time on Sun 4 Apr 2027, two hours apart; only the
  // September and October steps move the gap.
  eq('Sydney -> Auckland: the April night is not a change', at(L.gapChanges(syd, akl, dec5)), [['2027-09-25T14:00', 180], ['2027-10-02T16:00', 120]]);
  eq('Tokyo and Singapore keep no summer time', [L.gapChanges(tk, { label: 'Singapore', tz: 'Asia/Singapore' }, dec5).steps, L.gapWords(tk, { label: 'Singapore', tz: 'Asia/Singapore' }, dec5)],
    [0, 'Neither Tokyo nor Singapore changes its clocks, so this holds all year.']);
  eq('Iran dropped summer time in 2022', L.gapChanges({ label: 'UTC', tz: 'UTC' }, { label: 'Tehran', tz: 'Asia/Tehran' }, dec5).steps, 0);
  eq('one zone says nothing', L.gapWords(pa, sf, dec5), '');
  // Lord Howe moves 30 min on Sydney's nights, so one night moves both and the gap.
  const lh = L.gapWords(syd, { label: 'Lord Howe Island', tz: 'Australia/Lord_Howe' }, dec5);
  eq('two towns stepping on one night are both named', lh, "From Sun, Apr 4, 2027, when Sydney's and Lord Howe Island's clocks change, Lord Howe Island will be 30 min ahead; from Sun, Oct 3, 2027, when Sydney's and Lord Howe Island's clocks change, the same time.");
  eq('only the coming year is read', at(L.gapChanges(pa, tk, dec5, 100)), [['2027-03-14T10:00', 960]]);
  // Steps EXACTLY two days (GAP_GROUP_MS) apart are two events: Cairo goes back on Thu 28 Oct
  // 2027 at 21:00Z and Beirut 48 h later, so for those two days Beirut is an hour ahead. The
  // only such pair in the zone list (probed 2026-12-07); a `<=` grouping merged them and said
  // nothing at all.
  const cai = { label: 'Cairo, Cairo Governorate, Egypt', tz: 'Africa/Cairo' }, bey = { label: 'Beirut, Beyrouth, Lebanon', tz: 'Asia/Beirut' };
  eq('Cairo -> Beirut: steps exactly two days apart are two changes', at(L.gapChanges(cai, bey, Date.UTC(2027, 9, 28, 20), 10)),
    [['2027-10-28T21:00', 60], ['2027-10-30T21:00', 0]]);
  // The year is read one sample a day, ms + 1 day .. ms + days: a step inside the first day
  // and one inside the last are both found, and one half a day past the year is not.
  const fwd = Date.UTC(2027, 2, 14, 10), D = 86400000;
  eq('a step inside the first sampled day is found', at(L.gapChanges(pa, tk, fwd - 12 * 3600000, 1)), [['2027-03-14T10:00', 960]]);
  eq('a step inside the last sampled day is found', at(L.gapChanges(pa, tk, fwd - 10 * D + 1800000, 10)), [['2027-03-14T10:00', 960]]);
  eq('366 days: a step 365.98 days ahead is read', at(L.gapChanges(pa, tk, fwd - 366 * D + 1800000)), [['2026-11-01T09:00', 1020], ['2027-03-14T10:00', 960]]);
  eq('  and one 366.5 days ahead is not', at(L.gapChanges(pa, tk, fwd - 366 * D - 12 * 3600000)), [['2026-11-01T09:00', 1020]]);
  eq('the day and the grouping window are what they say', [L.DAY_MS, L.GAP_DAYS, L.GAP_GROUP_MS], [86400000, 366, 172800000]);
}

// --- edges -----------------------------------------------------------------------------
eq('the westerly belt is 25 to 60 degrees, both ends in', [24.9, 25, 60, 60.1, -25, -60].map(L.beltShare), [0, 0.5, 0.5, 0, 0.5, 0.5]);
eq('flight time: 4,000 km is the last at 820 km/h', [L.flightMin(4000), L.flightMin(4100), L.flightMin(13000)], [340, 345, 940]);
eq('defaults: no bearing, no belt', L.flightMin(4000, undefined, undefined, undefined), L.flightMin(4000, 0, 0, 0));
eq('dist: 10 is the first whole number', [L.dist(9.99).km, L.dist(10).km], ['10.0 km', '10 km']);
const two = [['A', '', 'X', 10, 10, 5, 0], ['B', '', 'X', 10, 10, 5, 0], ['C', '', 'X', 10, 10, 5, 0]];
eq('nearest: a tie goes to the first listed (the most populous)', L.nearest(two, pt(10, 10)).p[0], 'A');
eq('biggest in the first zone of the list', L.placeLabel(L.biggestIn(shipped.places, shipped.zones, shipped.zones[0]) || ['none', '', '']),
  L.placeLabel(shipped.places.find((p) => p[L.P.TZ] === 0)));
eq('biggest in no zone', L.biggestIn(shipped.places, shipped.zones, 'Mars/Olympus'), null);
const named = [['Parisville', '', 'X', 0, 0, 9, 0], ['Paris', 'Île-de-France', 'France', 0, 0, 8, 0], ['Paris Hill', '', 'X', 0, 0, 7, 0], ['Paris', 'Texas', 'United States', 0, 0, 6, 0]];
eq('whole-name matches before the more populous prefixes', L.matchPlaces(named, 'paris').map(L.placeLabel),
  ['Paris, Île-de-France, France', 'Paris, Texas, United States', 'Parisville, X', 'Paris Hill, X']);
eq('"victoria" is eight Victorias: nine places have the whole name, so no prefix gets in', L.matchPlaces(shipped.places, 'victoria').map((p) => p[0]), Array(8).fill('Victoria'));
eq('no bearing is due north, even in the belt (307.5 km is at a rounding edge; found by search)', L.flightMin(307.5, undefined, 40, 40), 70);
eq('eight by default', L.matchPlaces(Array.from({ length: 12 }, (_, i) => [`Town${i}`, '', 'X', 0, 0, 1, 0]), 'town').length, 8);
eq('offsets read the minutes and both signs', [L.offsetMin('Asia/Kathmandu', oct27), L.offsetMin('America/St_Johns', jul1), L.offsetMin('Pacific/Marquesas', oct27)], [345, -150, -570]);
eq('compass: a full turn and more', [360, 371.3, 720, -348.7].map(L.compass), ['north', 'north-northeast', 'north', 'north-northeast']);
eq('sphere: bearing west is under 360', L.sphere(pt(0, 10), pt(0, 0)).bearing, 270);
eq('sphere: due north and due south', [L.sphere(pt(0, 0), pt(10, 0)).bearing, L.sphere(pt(10, 0), pt(0, 0)).bearing], [0, 180]);
eq('the halfway point of a pair 90° apart on the equator', L.midpoint(pt(0, 0), pt(0, 90)), { lat: 0, lon: 45 });
eq('the halfway point of one place is itself', L.midpoint(pt(12, 34), pt(12, 34)), { lat: 12, lon: 34 });
eq('a route of one point', L.route(pt(12, 34), pt(12, 34)), [[34, 12]]);
eq('a route is n+1 points by default', L.route(pt(0, 0), pt(0, 90)).length, 129);
eq('a crossing at 179 -> -179 closes at 180, halfway in latitude', L.splitAtDateLine([[170, 0], [179, 1], [-179, 2], [-170, 3]]),
  [[[170, 0], [179, 1], [180, 1.5]], [[-180, 1.5], [-179, 2], [-170, 3]]]);
eq('a step of exactly 180° is not a crossing', L.splitAtDateLine([[0, 0], [180, 1], [0, 2]]).length, 1);
eq('the first point is kept', L.splitAtDateLine([[1, 2], [3, 4]]), [[[1, 2], [3, 4]]]);

// Found by search: antipodes where rounding takes the haversine past 1 and the dot product
// below -1, which is what the two clamps are for (without them: NaN km, a NaN route).
eq('antipodes past the clamps stay finite', [L.sphere(pt(83.42, 122.56), pt(-83.42, -57.44)).km === Math.PI * L.R_KM,
  L.route(pt(50.24, 107.78), pt(-50.24, -72.22), 2).flat().every(Number.isFinite)], [true, true]);
eq('flight time: each 4,000 km bound on its own (found by search, both at a rounding edge)', [L.flightMin(4071.2), L.flightMin(4072.3)], [340, 345]);
eq('a crossing just east of 0 still closes at +180, at the right latitude', L.splitAtDateLine([[0.5, 0], [-179.6, 1]]).map((p) => p.map(([x, y]) => [x, +y.toFixed(4)])),
  [[[0.5, 0], [180, 0.9978]], [[-180, 0.9978], [-179.6, 1]]]);
eq('a step of 180.5° is a crossing', L.splitAtDateLine([[90, 0], [-90.5, 1]]).length, 2);

// --- places and the URL -----------------------------------------------------------------
// Found, not guessed: one slip from "tromsø" is also a guess, which would hide a fold that kept the ø.
{ const m = L.matchPlaces(shipped.places, 'tromso'); eq('"tromso" finds Tromsø, not as a guess', [L.placeLabel(m[0]), m.near === true], ['Tromsø, Troms, Norway', false]); }
eq('"wellington, new" finds the capital', L.placeLabel(L.matchPlaces(shipped.places, 'wellington, new')[0]), 'Wellington, Wellington Region, New Zealand');

// The comma is optional because a query that found nothing is retried with its last words as
// the region, walking the split down to i = 1 (matchPlaces). A TWO-word query is the only shape
// that reaches i = 1, and no test used one: on 2026-12-09 both 'i >= 1' -> 'i > 1' and '1' -> '2'
// survived at a full 549/549. Losing that last turn is not cosmetic. A short name loses its town
// outright -- nearMiss allows a head under NEAR_MIN no slips at all, so "oslo norway" found
// NOTHING -- and a longer one is demoted from a find to a guess, so the page captions Paris
// "did you mean". Both halves are asserted: the label AND the .near flag.
{
  const two = (q) => { const r = L.matchPlaces(shipped.places, q); return [r.length ? L.placeLabel(r[0]) : 'none', r.near === true]; };
  eq('"oslo norway": a four-letter name keeps its town without the comma', two('oslo norway'), ['Oslo, Norway', false]);
  eq('"lima peru": the same, where nearMiss cannot rescue it either', two('lima peru'), ['Lima, Lima Province, Peru', false]);
  eq('"paris france": the i = 1 split is a find, not a near miss', two('paris france'), ['Paris, \u00cele-de-France, France', false]);
  eq('"austin tx": one city word and a state code, found not guessed', two('austin tx'), ['Austin, Texas, United States', false]);
}

// --- St./Saint, Mt./Mount, Ft./Fort: GeoNames writes both, people type both -------------
{
  const top1 = (q) => { const m = L.matchPlaces(shipped.places, q); return m.length ? L.placeLabel(m[0]) : 'none'; };
  for (const [q, want] of [['saint louis', 'St. Louis, Missouri, United States'], ['st louis', 'St. Louis, Missouri, United States'],
    ['saint petersburg fl', 'St. Petersburg, Florida, United States'], ['st paul', 'Saint Paul, Minnesota, United States'],
    ['ft lauderdale', 'Fort Lauderdale, Florida, United States'], ['ft myers', 'Fort Myers, Florida, United States'],
    ['mt pleasant', 'Mount Pleasant, South Carolina, United States'], ['ste foy', 'Sainte-Foy-lès-Lyon, Auvergne-Rhône-Alpes, France']]) {
    eq(`"${q}" finds ${want.split(',')[0]}`, top1(q), want);
  }
  // Written out only when another word follows: a lone "st" or "mt" is still a prefix search.
  eq('"st" alone still starts Stockholm', top1('st'), 'Stockholm, Sweden');
  eq('"mt" alone still starts Mthatha', top1('mt'), 'Mthatha, Eastern Cape, South Africa');
  eq('leadOut: only a whole first word, only before another', ['st louis', 'st', 'mtx', 'stu art', 'pt elizabeth', 'a st b'].map(L.leadOut),
    ['saint louis', 'st', 'mtx', 'stu art', 'pt elizabeth', 'a st b']);
  // The written-out form is an exact match too: "saint louis" puts the 280k St. Louis ahead of
  // Saint-Louis, Senegal (254k), by size, not behind it as a prefix.
  eq('an abbreviated name matches whole, so size decides', L.matchPlaces(shipped.places, 'saint louis', 2).map((p) => p[2]), ['United States', 'Senegal']);
  eq('"st john": the exact Saint John before the prefix St. John\'s', L.matchPlaces(shipped.places, 'st john', 2).map((p) => p[0]), ['Saint John', "St. John's"]);
}

// --- a typo finds the town it meant (2026-12-08: each of these found nothing) -------------
{
  const top = (q) => { const m = L.matchPlaces(shipped.places, q); return [m.near === true, m.length ? L.placeLabel(m[0]) : 'none']; };
  for (const [q, want] of [['pairs', 'Paris, Île-de-France, France'], ['chicgo', 'Chicago, Illinois, United States'],
    ['seatle', 'Seattle, Washington, United States'], ['los angles', 'Los Angeles, California, United States'],
    ['new yrok', 'New York City, New York, United States'], ['sanfrancisco', 'San Francisco, California, United States'],
    ['tokoy', 'Tokyo, Japan'], ['amsterdm', 'Amsterdam, North Holland, The Netherlands'],
    ['philadlpia', 'Philadelphia, Pennsylvania, United States'], ['chicgo, il', 'Chicago, Illinois, United States'],
    ['seatle wa', 'Seattle, Washington, United States']]) {
    eq(`typo "${q}" offers ${want.split(',')[0]}, marked a guess`, top(q), [true, want]);
  }
  eq('a real name is not a guess', top('paris'), [false, 'Paris, Île-de-France, France']);
  eq('nonsense still finds nothing', L.matchPlaces(shipped.places, 'xqzvw').length, 0);
  eq('the region still has to fit a guess', L.matchPlaces(shipped.places, 'seatle, tx').map(L.placeLabel), []);
  eq('four letters get no guess', L.matchPlaces(shipped.places, 'rmoe').length, 0);
  eq('eight letters get one slip, not two', L.matchPlaces(shipped.places, 'brcelonx').length, 0);
  eq('nine letters get two', L.placeLabel(L.matchPlaces(shipped.places, 'brcelonax')[0]), 'Barcelona, Catalonia, Spain');
  eq('the guess thresholds', [L.NEAR_MIN, L.NEAR_TWO], [5, 9]);
  // Fewest slips first; equal slips keep the list's order (most populous first), both ends.
  const rows = [['Qwertz', '', 'X', 0, 0, 3, 0], ['Qwerta', '', 'X', 0, 0, 2, 0], ['Qwe Rty', '', 'X', 0, 0, 1, 0]];
  eq('fewest slips first, then size', L.matchPlaces(rows, 'qwerty').map((p) => p[0]), ['Qwe Rty', 'Qwertz', 'Qwerta']);
  eq('fewest slips first, other input order', L.matchPlaces([rows[1], rows[2], rows[0]], 'qwerty').map((p) => p[0]), ['Qwe Rty', 'Qwerta', 'Qwertz']);
  eq('the limit holds for guesses', L.matchPlaces(rows, 'qwerty', 2).length, 2);
  // Two boundaries of nearMiss, neither reachable from the shipped list without luck:
  //   (a) the slip budget itself. Nine letters and up get TWO slips, not three: 'qwertyuxyz' is
  //       three from 'Qwertyuiop' and must stay unoffered, while 'qwertyuixz' is two and is.
  //   (b) the length cut-off `n.length < head.length - k`, which drops a name too short to be
  //       within k of the query. 'Qwert' is exactly head.length - k (6 - 1) long and is one
  //       deletion from 'qwertz', so it is the shortest name still worth offering: at `<=` it
  //       would be dropped, and a five-letter town would silently stop being guessable.
  const budget = [['Qwertyuiop', '', 'X', 0, 0, 9, 0], ['Qwert', '', 'X', 0, 0, 8, 0]];
  eq('ten letters still get two slips, not three', [L.matchPlaces(budget, 'qwertyuixz').map((p) => p[0]),
    L.matchPlaces(budget, 'qwertyuxyz').map((p) => p[0])], [['Qwertyuiop'], []]);
  eq('a name exactly head.length - k long is still offered', L.matchPlaces(budget, 'qwertz').map((p) => p[0]),
    ['Qwertyuiop', 'Qwert']);
  // slips: to the closest START of the name, a swap is one slip, and past k it stops at k + 1.
  eq('slips', [L.slips('tokoy', 'tokyo', 2), L.slips('chicgo', 'chicago', 2), L.slips('amst', 'amsterdam', 2),
    L.slips('abc', 'xyz', 1), L.slips('abcd', 'xbcd', 2), L.slips('ab', 'ba', 0), L.slips('', 'abc', 1)], [1, 1, 0, 2, 1, 1, 0]);
  // A swap of the FIRST two letters, where nothing shorter is closer. 'ab'/'ba' above looks like
  // this case but is not: slips returns the edits to the closest START of the name, and 'ab' is
  // one deletion from the prefix 'b', so it answers 1 whether the transposition clause runs or
  // not. Here every prefix of 'bacdef' shorter than the whole is further away, so only the swap
  // gives 1 -- which is what makes the clause's own i > 1 and j > 1 observable.
  eq('slips: a swap of the first two letters is one slip', L.slips('abcdef', 'bacdef', 2), 1);
}

// --- the region without a comma, US state codes, short country names ---------------------
const first = (q) => { const m = L.matchPlaces(shipped.places, q); return m.length ? L.placeLabel(m[0]) : 'none'; };
for (const [q, want] of [['paris france', 'Paris, Île-de-France, France'], ['austin tx', 'Austin, Texas, United States'],
  ['austin texas', 'Austin, Texas, United States'], ['austin, tx', 'Austin, Texas, United States'],
  ['springfield il', 'Springfield, Illinois, United States'], ['portland, me', 'Portland, Maine, United States'],
  ['portland or', 'Portland, Oregon, United States'], ['san jose costa rica', 'San José, Costa Rica'],
  ['london, uk', 'London, England, United Kingdom'], ['london uk', 'London, England, United Kingdom'],
  ['dubai uae', 'Dubai, United Arab Emirates'], ['washington dc', 'Washington, District of Columbia, United States'],
  ['atlanta, ga', 'Atlanta, Georgia, United States'], ['new york', 'New York City, New York, United States'],
  ['frankfurt am main', 'Frankfurt am Main, Hesse, Germany']]) eq(`"${q}" finds ${want}`, first(q), want);
eq('a state code is a US state only: "tbilisi, ga" is not the Georgia that is a country', first('tbilisi, ga'), 'none');
eq('nonsense still finds nothing', first('zzzq qqqz'), 'none');

// --- Canadian and Australian region codes ------------------------------------------------
// The pairs are written out again here rather than imported: a test that read the module's
// own table could not catch a typo in it. Most of these codes are not a prefix of the name
// GeoNames carries, so before 2026-11-14 only "on" and "vic" worked, and by accident.
const CA_CODES = { ab: 'Alberta', bc: 'British Columbia', mb: 'Manitoba', nb: 'New Brunswick',
  nl: 'Newfoundland and Labrador', ns: 'Nova Scotia', nt: 'Northwest Territories', nu: 'Nunavut',
  on: 'Ontario', pe: 'Prince Edward Island', qc: 'Quebec', sk: 'Saskatchewan', yt: 'Yukon' };
const AU_CODES = { act: 'Australian Capital Territory', nsw: 'New South Wales', nt: 'Northern Territory',
  qld: 'Queensland', sa: 'South Australia', tas: 'Tasmania', vic: 'Victoria', wa: 'Western Australia' };
for (const [q, want] of [['vancouver bc', 'Vancouver, British Columbia, Canada'],
  ['vancouver, bc', 'Vancouver, British Columbia, Canada'], ['calgary ab', 'Calgary, Alberta, Canada'],
  ['montreal qc', 'Montréal, Quebec, Canada'], ['toronto on', 'Toronto, Ontario, Canada'],
  ['sydney ns', 'Sydney, Nova Scotia, Canada'], ['saskatoon sk', 'Saskatoon, Saskatchewan, Canada'],
  ['sydney nsw', 'Sydney, New South Wales, Australia'], ['perth wa', 'Perth, Western Australia, Australia'],
  ['brisbane qld', 'Brisbane, Queensland, Australia'], ['adelaide sa', 'Adelaide, South Australia, Australia'],
  ['hobart tas', 'Hobart, Tasmania, Australia'], ['canberra act', 'Canberra, Australian Capital Territory, Australia'],
  ['melbourne vic', 'Melbourne, Victoria, Australia'], ['darwin nt', 'Darwin, Northern Territory, Australia'],
  ['seattle wa', 'Seattle, Washington, United States']]) eq(`"${q}" finds ${want}`, first(q), want);
// A code is read only against its own country, so the three tables cannot bleed into each
// other: "wa" is Washington on a US town and Western Australia on an Australian one.
eq('a Canadian code is Canada only: "houston ab" is not the Texan one', first('houston ab'), 'none');
eq('an Australian code is Australia only: "austin nsw" finds nothing', first('austin nsw'), 'none');
eq('a US code is the US only: "hamilton oh" is Ohio, not the bigger Ontario one', first('hamilton oh'), 'Hamilton, Ohio, United States');
eq('and the Canadian code picks the other: "hamilton on"', first('hamilton on'), 'Hamilton, Ontario, Canada');
eq('"victoria bc" is the island one, "victoria tx" the Texan', `${first('victoria bc')} / ${first('victoria tx')}`,
  'Victoria, British Columbia, Canada / Victoria, Texas, United States');
eq('"vancouver wa" is the Washington one, not British Columbia', first('vancouver wa'), 'Vancouver, Washington, United States');
// Every province and state the shipped list actually carries must have a code, or a
// GeoNames rename would drop one silently.
for (const [cc, codes] of [['Canada', CA_CODES], ['Australia', AU_CODES]]) {
  const have = new Set(Object.values(codes));
  const missing = [...new Set(shipped.places.filter((p) => p[2] === cc).map((p) => p[1]))].filter((a) => !have.has(a));
  eq(`every ${cc} region in the shipped list has a code`, missing, []);
}
// "wa" is the one code two of the tables share. No town name collides today — asserted, so
// that a future one cannot slip in unseen — and if one ever does, the list's own order
// decides, most populous first, as it does everywhere else on the page.
{ const nm = (cc, a1) => new Set(shipped.places.filter((p) => p[2] === cc && p[1] === a1).map((p) => p[0]));
  const both = [...nm('United States', 'Washington')].filter((n) => nm('Australia', 'Western Australia').has(n));
  eq('no town name is in both Washington and Western Australia', both, []);
  const toy = [['Perth', 'Western Australia', 'Australia', 0, 0, 9, 0], ['Perth', 'Washington', 'United States', 0, 0, 1, 0]];
  eq('if one ever is, both are offered, most populous first',
    L.matchPlaces(toy, 'perth, wa').map((p) => `${p[0]}, ${p[1]}`), ['Perth, Western Australia', 'Perth, Washington']); }

// --- other names and airport codes (data/aliases.json, built by build.py) ----------------
const aliases = existsSync(here('data/aliases.json')) ? JSON.parse(readFileSync(here('data/aliases.json'), 'utf8')) : null;
ok('shipped aliases exist and index the shipped list', aliases && aliases.n === shipped.places.length
  && Object.values(aliases.aliases).every((i) => Number.isInteger(i) && i >= 0 && i < shipped.places.length));
const top = (q) => L.placeLabel(L.matchPlaces(shipped.places, q, 8, aliases)[0] || ['none', '', '']);
for (const [q, want] of [['lhr', 'London, England, United Kingdom'], ['JFK', 'New York City, New York, United States'],
  ['cdg', 'Paris, Île-de-France, France'], ['hnd', 'Tokyo, Japan'], ['sfo', 'San Francisco, California, United States'],
  ['nyc', 'New York City, New York, United States'], ['kiev', 'Kyiv, Kyiv City, Ukraine'], ['bombay', 'Mumbai, Maharashtra, India'],
  ['cologne', 'Köln, North Rhine-Westphalia, Germany'], ['lisboa', 'Lisbon, Portugal'], ['saigon', 'Ho Chi Minh City, Ho Chi Minh City (HCMC), Vietnam'],
  ['kiev, ukr', 'Kyiv, Kyiv City, Ukraine']]) eq(`"${q}" finds ${q.length > 3 ? 'the town by its other name' : 'the town it serves'}`, top(q), want);
eq('without the alias file "lhr" finds nothing', L.matchPlaces(shipped.places, 'lhr').length, 0);
// Hand aliases (build.py HAND_ALIASES): names GeoNames has no usable alternate for. "D.C."
// is in GeoNames but folds to "d c", so the spaced form worked and the typed one did not.
for (const [q, want] of [['dc', 'Washington, District of Columbia, United States'],
  ['DC', 'Washington, District of Columbia, United States'],
  ['d c', 'Washington, District of Columbia, United States'],
  ['bay area', 'San Francisco, California, United States'],
  ['silicon valley', 'San Jose, California, United States'],
  ['beantown', 'Boston, Massachusetts, United States']]) eq(`"${q}" finds ${want}`, top(q), want);
eq('a hand alias still honours the region: "dc, canada"', top('dc, canada'), 'none, ');
// "stanford" found only Stanford-le-Hope, Essex: Stanford, CA has no row in cities15000.
// The alias puts Palo Alto (2.8 km from the campus) first and keeps the English town offered.
{ const st = L.matchPlaces(shipped.places, 'stanford', 8, aliases).map(L.placeLabel);
  eq('"stanford" offers Palo Alto first', st[0], 'Palo Alto, California, United States');
  ok('"stanford" still offers Stanford-le-Hope', st.includes('Stanford-le-Hope, England, United Kingdom'), JSON.stringify(st));
  eq('"Stanford University" finds Palo Alto', top('Stanford University'), 'Palo Alto, California, United States');
  eq('"stanford-le-hope" is still the English town', top('stanford-le-hope'), 'Stanford-le-Hope, England, United Kingdom'); }
eq('"washington" itself is still the town, not routed through the alias', top('washington'),
  'Washington, District of Columbia, United States');
{ const la = L.matchPlaces(shipped.places, 'la', 8, aliases).map(L.placeLabel);
  ok('"la" offers Los Angeles before Lagos', la.indexOf('Los Angeles, California, United States') >= 0
    && la.indexOf('Los Angeles, California, United States') < la.indexOf('Lagos, Nigeria'), JSON.stringify(la)); }
eq('an alias still honours the region after the comma', top('lax, japan') === 'Los Angeles, California, United States', false);
{ const mx = L.matchPlaces(shipped.places, 'mex', 8, aliases).map(L.placeLabel);
  eq('a town that is both the alias and a prefix is listed once', mx.filter((l) => l === 'Mexico City, Mexico').length, 1); }
{ const toy = [['Lax', '', 'X', 0, 0, 9, 0], ['Laxou', '', 'X', 0, 0, 8, 0], ['Los Angeles', '', 'X', 0, 0, 1, 0]];
  const al = { n: 3, aliases: { lax: 2 } };
  eq('the town really called that comes first, then the alias, then prefixes', L.matchPlaces(toy, 'lax', 8, al).map((p) => p[0]), ['Lax', 'Los Angeles', 'Laxou']);
  eq('an alias file for another list is ignored', L.matchPlaces(toy, 'lax', 8, { n: 4, aliases: { lax: 2 } }).map((p) => p[0]), ['Lax', 'Laxou']);
  eq('aliasRow names the row', L.aliasRow(toy, al, 'LAX, x')[0], 'Los Angeles');
  eq('aliasRow keys on the part before the comma only', L.aliasRow(toy, { n: 3, aliases: { 'lax x': 1 } }, 'lax, x'), null);
  eq('aliasRow with no file', L.aliasRow(toy, null, 'lax'), null); }
// A country or region typed whole: its biggest towns, before any prefix (biggestThere).
{ const names = (q) => L.matchPlaces(shipped.places, q, 8, aliases).map((p) => p[0]);
  for (const [q, want] of [['japan', 'Tokyo, Japan'], ['Japan', 'Tokyo, Japan'], ['india', 'Mumbai, Maharashtra, India'],
    ['china', 'Shanghai, China'], ['canada', 'Toronto, Ontario, Canada'], ['england', 'London, England, United Kingdom'],
    ['hawaii', 'Honolulu, Hawaii, United States'], ['texas', 'Houston, Texas, United States'],
    ['new south wales', 'Sydney, New South Wales, Australia'], ['uk', 'London, England, United Kingdom']]) eq(`"${q}" offers its biggest town`, top(q), want);
  eq('"india" still offers Indianapolis, after five Indian towns', names('india').indexOf('Indianapolis'), 5);
  eq('"india" lists five Indian towns, no more', L.matchPlaces(shipped.places, 'india', 8, aliases).filter((p) => p[L.P.CC] === 'India').length, L.THERE_MAX);
  eq('"georgia" is the country and the state, by size', names('georgia').slice(0, 3), ['Tbilisi', 'Atlanta', 'Columbus']);
  eq('"ind" is still a prefix search', top('ind'), 'Indianapolis, Indiana, United States');
  eq('"victoria" is still eight Victorias', names('victoria'), Array(8).fill('Victoria'));
  eq('"japan, asia" finds nothing', L.matchPlaces(shipped.places, 'japan, asia', 8, aliases).length, 0);
  eq('the most there is five', L.THERE_MAX, 5);
  const toy = [['Big', 'Ruritania', 'X', 0, 0, 9, 0], ['Ruritania', 'Y', 'Z', 0, 0, 8, 0], ['Ruritanian Falls', 'Q', 'Z', 0, 0, 7, 0], ['Ruritania Bay', 'Ruritania', 'X', 0, 0, 2, 0], ['Small', 'Ruritania', 'X', 0, 0, 1, 0]];
  eq('toy: the town called that, then the region, then prefixes', L.matchPlaces(toy, 'ruritania').map((p) => p[0]), ['Ruritania', 'Big', 'Ruritania Bay', 'Small', 'Ruritanian Falls']);
  eq('toy: a prefix of the region is not the region', L.matchPlaces(toy, 'rurit').map((p) => p[0]), ['Ruritania', 'Ruritanian Falls', 'Ruritania Bay']);
  for (const [q, want] of [['usa', 'New York City, New York, United States'], ['america', 'New York City, New York, United States'],
    ['netherlands', 'Rotterdam, South Holland, The Netherlands'], ['burma', 'Yangon, Myanmar'], ['czech republic', 'Prague, Czechia'],
    ['great britain', 'London, England, United Kingdom'], ['holland', 'Holland, Michigan, United States']]) eq(`"${q}" offers ${want}`, top(q), want);
  eq('"korea" is two countries, so neither', L.matchPlaces(shipped.places, 'korea', 8, aliases).length, 0);
  eq('"usa" still offers Concord, after the country', names('usa').filter((n) => n === 'Concord').length, 1);
  eq('"amsterdam, holland" reads it as a region', top('amsterdam, holland'), 'Amsterdam, North Holland, The Netherlands');
  { const al = { n: 5, aliases: { ruritania: 3 } };
    eq('toy: an alias inside the country is listed once, with the country', L.matchPlaces(toy, 'ruritania', 8, al).map((p) => p[0]), ['Ruritania', 'Big', 'Ruritania Bay', 'Small', 'Ruritanian Falls']);
    eq('toy: an alias outside it comes after the country', L.matchPlaces(toy, 'ruritania', 8, { n: 5, aliases: { ruritania: 2 } }).map((p) => p[0]), ['Ruritania', 'Big', 'Ruritania Bay', 'Small', 'Ruritanian Falls']); }
  eq('link: a country takes its biggest town', L.placeLabel(L.placeForLink(shipped.places, 'Japan', aliases)), 'Tokyo, Japan'); }
eq('every fact label round-trips', facts.pairs.every((f) => L.placeLabel(L.placeByLabel(shipped.places, f.from)) === f.from
  && L.placeLabel(L.placeByLabel(shipped.places, f.to)) === f.to), true);
eq('biggest town in a zone', L.placeLabel(L.biggestIn(shipped.places, shipped.zones, 'Europe/London')), 'London, England, United Kingdom');
const url = L.encodeState({ from: pa.label, to: 'Tokyo, Japan' });
eq('the URL round-trips', L.decodeState(url), { from: pa.label, to: 'Tokyo, Japan' });
eq('an empty URL', [L.encodeState({}), L.decodeState('')], ['', { from: null, to: null }]);
eq('a long value is clipped', L.decodeState(`?from=${'x'.repeat(300)}`).from.length, 120);
ok('31,000+ places, all with a zone', shipped.places.length > 31000 && shipped.places.every((p) => shipped.zones[p[L.P.TZ]]));
const land = existsSync(here('data/land.json')) ? JSON.parse(readFileSync(here('data/land.json'), 'utf8')).land : '';
ok('the land outline is a path', /^M-?\d/.test(land) && land.length > 20000, String(land.length));

// unit-wrap: a line may never break between a number and its unit. Every string the
// page prints with a unit, over hours, minutes, distances and three jet-lag shapes.
{
  const loose = /\d (h|min|km|mi|days?)\b/;
  const texts = [];
  for (const m of [5, 45, 60, 125, 660, 680, 1440]) texts.push(L.hm(m));
  for (const k of [0, 3.1, 9.99, 1456, 8777]) { const d = L.dist(k); texts.push(d.km, d.mi); }
  for (const [x, y] of [[pa, ldn], [pa, tk], [pa, ny], [ldn, pa]]) {
    texts.push(L.jetLag(x, y, nov2).text, L.diffWords(x, y, nov2).text, L.gapWords(x, y, nov2));
  }
  const bad = texts.filter((t) => loose.test(t));
  ok('unit-wrap: no number is followed by a breakable space before its unit', bad.length === 0, JSON.stringify(bad.slice(0, 3)));
  ok('  control: the strings do carry units, glued', texts.filter((t) => /\d\u00a0(h|min|km|mi|days?)\b/.test(t)).length >= 20);
  ok('  and the glue is only between number and unit: "11 h 20 min" still breaks after "h"', L.hm(680) === '11\u00a0h 20\u00a0min');
}

// flown distance: the measured median extra, interpolated (projects/flight-detour/data)
eq('flown extra: null where nothing was measured', [L.flownExtra(199.9), L.flownExtra(4400.1)], [null, null]);
eq('flown extra: flat below the first knot, exact on each knot',
  [L.flownExtra(200), L.flownExtra(357), L.flownExtra(723), L.flownExtra(1404), L.flownExtra(2551), L.flownExtra(3887), L.flownExtra(4400)],
  [54, 54, 70, 85, 90, 117, 117]);
eq('flown extra: halfway between knots is halfway between their values', L.flownExtra((723 + 1404) / 2), 77.5);
// The FIRST segment was the untested one: every case above lands either below the first knot
// or exactly on a knot, and both read the same whether the scan starts at segment 1 or 2, so
// starting it at 2 — which extrapolates (723,70)->(1404,85) backwards over the whole 357-723
// band — went unseen. These two pin the inside of that band, where the two differ by 8 min.
near('flown extra: halfway along the FIRST segment too', L.flownExtra((357 + 723) / 2), 62, 1e-12);
near('flown extra: just past the first knot it has already left the flat',
  L.flownExtra(357.1), 54 + (16 * 0.1) / 366, 1e-12);
// Knots are measured, not chosen (projects/flight-detour: ADS-B 2025-10-01 and 2025-11-01), so
// an edit to one is a change of data. Interpolation hides a knot move almost everywhere.
eq('flown extra: the knot table is the measured one',
  L.DETOUR_KNOTS, [[357, 54], [723, 70], [1404, 85], [2551, 90], [3887, 117]]);
ok('flown extra never falls as the trip gets longer',
  Array.from({ length: 420 }, (_, i) => L.flownExtra(200 + i * 10)).every((v, i, a) => i === 0 || v >= a[i - 1]));

// --- today's wind at cruising height (projects/jet-today) ------------------------------
{
  const eqA = { lat: 0, lon: 0 }, eqB = { lat: 0, lon: 40 }, km = L.measure(eqA, eqB).km, legs = L.windLegs(eqA, eqB);
  eq('wind: WIND_N legs', legs.length, L.WIND_N);
  ok('wind: an equator route heads due east on every leg', legs.every((g) => Math.abs(g.track - 90) < 1e-6), JSON.stringify(legs.map((g) => g.track)));
  ok('wind: leg middles sit at 2, 6, ... 38 degrees east', legs.every((g, i) => Math.abs(g.lon - (4 * i + 2)) < 1e-6 && Math.abs(g.lat) < 1e-9));
  const calm = legs.map(() => ({ speed: 0, from: 270 })), west100 = legs.map(() => ({ speed: 100, from: 270 }));
  near('wind: still air is zero minutes', L.windMinutes(km, legs, calm), 0, 1e-9);
  near('wind: a 100 km/h westerly flying east', L.windMinutes(km, legs, west100), (km / (L.WIND_TAS + 100) - km / L.WIND_TAS) * 60, 1e-9);
  near('wind: the same westerly flying back', L.windMinutes(km, legs, west100, true), (km / (L.WIND_TAS - 100) - km / L.WIND_TAS) * 60, 1e-9);
  near('wind: a pure crosswind is zero', L.windMinutes(km, legs, legs.map(() => ({ speed: 100, from: 0 }))), 0, 1e-9);
  ok('wind: an easterly slows the eastbound leg', L.windMinutes(km, legs, legs.map(() => ({ speed: 100, from: 90 }))) > 0);
  // The two mutants in windMinutes that pins.json licenses via differs_ok, and why. They are
  // `legs[i].track + 180 -> - 180` (L342) and `(from + 180 - track) -> (from - 180 - track)`
  // (L343). Both are the SAME identity twice over: +180 and -180 degrees name the same angle,
  // and cos is periodic in 360, so each mutant computes the same real number as the original.
  // No test can kill either, and no test should pretend to: a check written to "cover" them
  // would assert an equality that holds by arithmetic and would be green on any code at all.
  //
  // What was NOT known until 2026-12-05 is whether the floating-point residue is small enough
  // to leave the page's words alone -- and the two sections of test/aim-witness.mjs written
  // before it cannot say, because they measure the distance and the compass word, while what
  // these two lines feed is the flight-time SENTENCE (windMinutes -> windWords). Its third
  // section measures that, over 314 wind fields (155 real August-2025 250 hPa fields from
  // test/wind-days.json on five US routes, plus a direction-and-speed sweep on four
  // intercontinental ones): both move the minutes by at most 2.1e-13 and change 0 of 314
  // printed sentences. A sentence does move at 1e-4 relative on each leg's air time (0.157
  // min, 34 of 314) and stops moving at 1e-5 (0.0157 min, 0 of 314), so the residue sits nine
  // decades below the floor. Run it to re-measure; it fails if either ever starts moving one.
  eq('wind: null under WIND_MIN_KM, on a short list, or a missing value', [
    L.windMinutes(L.WIND_MIN_KM - 0.1, legs, calm), L.windMinutes(km, legs, calm.slice(1)),
    L.windMinutes(km, legs, [...calm.slice(1), { speed: null, from: 270 }])], [null, null, null]);
  // ...and the boundary itself is INSIDE. Written as `WIND_MIN_KM - 0.1`, the case above moves
  // with the constant, so it holds for < and for <= alike and says nothing about which.
  ok('wind: exactly WIND_MIN_KM is answered, not refused', L.windMinutes(L.WIND_MIN_KM, legs, calm) !== null);
  // Every wind expectation here is written in terms of L.WIND_TAS and L.WIND_MIN_KM, so it
  // follows the constant wherever it is moved. Only a literal pins the validated value:
  // 870 km/h TAS and the 1,000 km floor are what the BTS check below was run against.
  eq('wind: the modelled constants are the validated ones', [L.WIND_N, L.WIND_TAS, L.WIND_MIN_KM], [10, 870, 1000]);
  ok('wind: the URL asks for every leg, at 250 hPa', L.windURL(legs).split('latitude=')[1].split('&')[0].split(',').length === L.WIND_N
    && L.windURL(legs).includes('current=wind_speed_250hPa,wind_direction_250hPa') && L.windURL(legs).includes('wind_speed_unit=kmh'));
  // Counting the commas does not see the precision, and 250 hPa winds are a coarse grid: two
  // decimals (~1 km) is the deliberate choice, and a longer tail is a different cache key.
  ok('wind: coordinates go out at exactly 2 decimals',
    L.windURL(legs).split('latitude=')[1].split('&')[0].split(',').every((v) => /^-?\d+\.\d\d$/.test(v)),
    L.windURL(legs).split('latitude=')[1].split('&')[0]);
  eq('wind: one point is an object, several a list', [L.windsFrom({ current: { wind_speed_250hPa: 5, wind_direction_250hPa: 7 } }),
    L.windsFrom([{ current: { wind_speed_250hPa: 1, wind_direction_250hPa: 2 } }, {}])],
  [[{ speed: 5, from: 7 }], [{ speed: 1, from: 2 }, {}]]);
  eq('wind: words', [L.windWords(-14.4, 15.6, 'San Francisco, California', 'New York City, New York'), L.windWords(2.4, -2.4, 'A', 'B'), L.windWords(null, 3, 'A', 'B')],
    ['Winds at cruising height right now: San Francisco to New York City flies 14 min faster than in still air, and the way back 16 min slower than in still air.',
      'Winds at cruising height right now: A to B flies about as long as in still air, and the way back about as long as in still air.', '']);
  // 2.4 is inside the quiet band under both < 2.5 and <= 2.5. Exactly 2.5 is the only input
  // that tells them apart, and it must read as a number: the band is "under two and a half".
  eq('wind: 2.5 min is a number, not "about as long" — the cutoff is strictly below it',
    L.windWords(2.5, -2.5, 'A', 'B'),
    'Winds at cruising height right now: A to B flies 3 min slower than in still air, and the way back 3 min faster than in still air.');
  // Against reality: each day of August 2025, the page's own legs and model vs the median BTS
  // air time (test/wind-days.json). Nothing here is fitted, so the slope is a test of the model.
  const days = JSON.parse(readFileSync(here(existsSync(here('test/wind-days.json')) ? 'test/wind-days.json' : '../test/wind-days.json'), 'utf8'));
  const stat = (r) => {
    const g = L.windLegs(r.a, r.b), x = r.rows.map((d) => L.windMinutes(r.km, g, d.winds.map(([speed, from]) => ({ speed, from })))), y = r.rows.map((d) => d.air);
    const mx = x.reduce((s, v) => s + v, 0) / x.length, my = y.reduce((s, v) => s + v, 0) / y.length;
    let sxy = 0, sxx = 0, syy = 0;
    x.forEach((v, i) => { sxy += (v - mx) * (y[i] - my); sxx += (v - mx) ** 2; syy += (y[i] - my) ** 2; });
    return { r: sxy / Math.sqrt(sxx * syy), slope: sxy / sxx, n: x.length };
  };
  for (const k of ['SFO-JFK', 'JFK-SFO', 'LAX-JFK', 'JFK-LAX']) {
    const s = stat(days[k]);
    ok(`wind vs BTS ${k}: 31 days, r >= 0.8, slope 0.7-1.3`, s.n === 31 && s.r >= 0.8 && s.slope >= 0.7 && s.slope <= 1.3, JSON.stringify(s));
  }
  // The honest caveat, pinned: on the diagonal the model does NOT explain the day. If this
  // starts passing r >= 0.8, the fixture changed, not the world.
  const sm = stat(days['SEA-MIA']);
  ok('wind vs BTS SEA-MIA stays weak (the caveat holds)', sm.n === 30 && sm.r < 0.6, JSON.stringify(sm));
}

// --- "Where I am" -------------------------------------------------------------------------
{
  const n = (km) => ({ p: shipped.places.find((r) => L.placeLabel(r) === 'Palo Alto, California, United States'), km });
  eq('here: in town says so', L.hereWords(n(1.5), 20), 'Measuring from Palo Alto, California, United States, where you are.');
  eq('here: 3 km out says how far', L.hereWords(n(3.04), 20), `Measuring from Palo Alto, California, United States, the nearest town to you, 3.0 km away.`);
  eq('here: just under 3 km is still in town', L.hereWords(n(2.99), 20), 'Measuring from Palo Alto, California, United States, where you are.');
  eq('here: 35 km out', L.hereWords(n(35.04), 20), `Measuring from Palo Alto, California, United States, the nearest town to you, 35 km away.`);
  eq('here: a rough fix is flagged', L.hereWords(n(1), 12000), `Measuring from Palo Alto, California, United States, where you are. Your browser only knows where you are to about 12 km, so check it.`);
  eq('here: 5 km of accuracy is not flagged', L.hereWords(n(1), 5000), 'Measuring from Palo Alto, California, United States, where you are.');
  // both thresholds at their exact boundary: 2.99 and 3.04 straddle "3 km out" without
  // landing on it, and 5000 is the last unflagged accuracy, so neither < nor > was pinned
  eq('here: exactly 3 km is out of town, not in it', L.hereWords(n(3), 20), 'Measuring from Palo Alto, California, United States, the nearest town to you, 3.0 km away.');
  eq('here: one metre past 5 km of accuracy is flagged', L.hereWords(n(1), 5001), 'Measuring from Palo Alto, California, United States, where you are. Your browser only knows where you are to about 5.0 km, so check it.');
  // A real fix: University Ave, Palo Alto, and the Stanford Oval (2.9 km out).
  eq('here: a Palo Alto fix finds Palo Alto', L.placeLabel(L.nearest(shipped.places, { lat: 37.4443, lon: -122.1598 }).p), 'Palo Alto, California, United States');
}

// --- labels that fold alike: each must still round-trip ---------------------------------
{ const groups = new Map();
  for (const p of shipped.places) { const f = L.fold(L.placeLabel(p)); groups.set(f, (groups.get(f) || []).concat([p])); }
  const twins = [...groups.values()].filter((g) => g.length > 1 && new Set(g.map(L.placeLabel)).size > 1).flat();
  ok('twins: some labels differ only by accents (or this sweep is vacuous)', twins.length >= 10, twins.length);
  const off = twins.filter((p) => L.placeLabel(L.placeByLabel(shipped.places, L.placeLabel(p))) !== L.placeLabel(p));
  eq('twins: every accented twin round-trips through its own label', off.map(L.placeLabel), []);
  eq('twins: "Kāshān" is not "Kashan"', L.placeLabel(L.placeByLabel(shipped.places, 'Kāshān, Isfahan, Iran')), 'Kāshān, Isfahan, Iran');
  eq('twins: a typed label without accents still finds a town', !!L.placeByLabel(shipped.places, 'kashan, isfahan, iran'), true);
}

// --- two towns, one label: the smaller is hinted with a neighbour (build.py's near()) ----
// Before this, the second Hayes could be seen in the list but never picked, kept or shared:
// every label resolved to the bigger one. Its own line, its own ?from=/?to= link.
{ const labels = shipped.places.map(L.placeLabel);
  const seen = new Set(), dup = labels.filter((l) => seen.has(l) || !seen.add(l)); // a Set: indexOf here was O(n^2), 1.1 s of 2.9 per mutant
  eq('shipped: no two towns share a label', [dup.length, dup.slice(0, 3)], [0, []]);
  const hayes = L.matchPlaces(shipped.places, 'hayes, england').map(L.placeLabel).filter((l) => l.startsWith('Hayes'));
  eq('shipped: both Hayes listed, the smaller with its neighbour', hayes,
    ['Hayes, England, United Kingdom', 'Hayes (near Beckenham), England, United Kingdom']);
  const small = shipped.places.find((p) => p[L.P.NAME] === 'Hayes' && p[L.P.NEAR]);
  eq('link: the hinted label opens that town, not its namesake',
    L.placeForLink(shipped.places, 'Hayes (near Beckenham), England, United Kingdom', aliases), small);
  eq('link: the bare label still opens the bigger one, as old links did',
    L.placeForLink(shipped.places, 'Hayes, England, United Kingdom', aliases)[L.P.POP], 93928);
  ok('shipped: a hint is a real town of the same country',
    shipped.places.every((p) => !p[L.P.NEAR] || shipped.places.some((o) => o[L.P.NAME] === p[L.P.NEAR] && o[L.P.CC] === p[L.P.CC])), true);
  // How this site differs from projects/daylight, which keys the same rule on the FOLDED
  // label: here placeByLabel matches the exact label first, so the 20 accent-twins above
  // are already told apart and must NOT be hinted. Keying near() on fold() hints all 20.
  ok('shipped: enough towns are hinted for the checks above to mean something',
    shipped.places.filter((p) => p[L.P.NEAR]).length >= 50, shipped.places.filter((p) => p[L.P.NEAR]).length);
  eq('shipped: an accent-twin is not hinted -- it was never ambiguous here',
    shipped.places.filter((p) => L.fold(p[L.P.NAME]) === 'kashan').map(L.placeLabel),
    ['Kashan, Isfahan, Iran', 'Kāshān, Isfahan, Iran']);
}

// --- links typed by hand: ?from=London&to=Sydney (placeForLink) ------------------------
{ const link = (q, al = aliases) => L.placeLabel(L.placeForLink(shipped.places, q, al) || ['none', '', '']);
  eq('link: a full label is kept', link('Palo Alto, California, United States'), 'Palo Alto, California, United States');
  eq('link: a full label beats the bigger namesake', link('London, Ontario, Canada'), 'London, Ontario, Canada');
  // A name with a comma in it: the search box cannot find this one from its own label, so only
  // the exact-label step can (and a loose match tried first would lose it).
  eq('link: a full label the search cannot parse', link('Mianzhu, Deyang, Sichuan, Sichuan, China'), 'Mianzhu, Deyang, Sichuan, Sichuan, China');
  eq('link: a bare name takes the town the box would offer', link('London'), 'London, England, United Kingdom');
  eq('link: "Sydney" is the Australian one', link('Sydney'), 'Sydney, New South Wales, Australia');
  eq('link: lower case and no comma', link('paris france'), 'Paris, Île-de-France, France');
  eq('link: an airport code', link('sfo'), top('sfo'));
  ok('link: the airport code is a real town', link('sfo') !== 'none, ' && /California/.test(link('sfo')), link('sfo'));
  eq('link: a region code', link('perth wa'), 'Perth, Western Australia, Australia');
  eq('link: a name nothing matches is null', L.placeForLink(shipped.places, 'Nowhereville', aliases), null);
  eq('link: empty is null', L.placeForLink(shipped.places, null, aliases), null);
}

// --- the longest nonstop -----------------------------------------------------------------
// The bar is a fact about the world, so it is checked against the route list it came from
// (research/routes.json, Wikipedia's current non-stop tables) rather than restated.
{
  // ./research/ first, for the same reason as ./test/ above: a worktree's .publish is a
  // symlink into the main checkout. publish.sh stages research/routes.json beside this file.
  const routesFile = ['research/routes.json', '../research/routes.json'].map((r) => here(r)).find(existsSync);
  ok('research/routes.json is readable', !!routesFile);
  // The two fixture-fed checks sit behind the guard, so a missing routes.json is ONE named
  // failure and not a crash. It cost a day: bin/mutate copies site/ plus the pin's
  // --sibling dirs, the pin declared only ['test'], and readFileSync(undefined) threw — so
  // every check below this line vanished and mutate could only say "the suite fails on
  // UNMUTATED code". Still a FAIL, never a skip: the missing file must redden the suite,
  // and the shortfall in the count is what mutate's short_measure reads (2026-12-01).
  if (routesFile) {
    const routes = JSON.parse(readFileSync(routesFile, 'utf8'));
    const top = routes.reduce((x, r) => (r.km > x.km ? r : x));
    eq('the longest nonstop is the longest in the route list', [L.LONGEST_NONSTOP.km, /JFK/.test(top.from) && top.to === 'Singapore'], [top.km, true]);
    ok('every listed nonstop route stays nonstop', routes.every((r) => L.nonstop(L.measure(pt(...r.fromLL), pt(...r.toLL)).km)));
  }
  eq('nonstop: 120 km of airport slack past it, and no more', [15349, 15469, 15469.1, 19854].map(L.nonstop), [true, true, false, false]);
  const sin = pt(1.28967, 103.85007), nyc = pt(40.71427, -74.00597), mad = pt(40.4165, -3.70256), wlg = pt(-41.28664, 174.77557), lon = pt(51.50853, -0.12574), syd = pt(-33.86785, 151.20732);
  eq('town to town: Singapore-New York is nonstop, Madrid-Wellington and London-Sydney are not',
    [[sin, nyc], [mad, wlg], [lon, syd]].map(([a, b]) => L.nonstop(L.measure(a, b).km)), [true, false, false]);
  const far = 'of flying, with a stop: no airline flies this far nonstop (the longest, New York–Singapore, is 15,349 km)';
  eq('fly words: too close, still air, both winds', [L.flyWords(null, null, 50), L.flyWords(600, 605, 8000), L.flyWords(600, 615, 8000), L.flyWords(615, 600, 8000)],
    ['under 100 km, to time a flight', 'scheduled, nonstop', 'scheduled, nonstop · 10 h 15 min coming back, against the wind', 'scheduled, nonstop, into the wind · 10 h coming back']);
  eq('fly words: past the longest nonstop, a stop, and the way back either way', [L.flyWords(1340, 1345, 19854), L.flyWords(1340, 1450, 19854), L.flyWords(1450, 1340, 15470)],
    [far, far + ' · 24 h 10 min coming back', far + ' · 22 h 20 min coming back']);
  eq('fly words: at the bar it is still nonstop', L.flyWords(1100, 1100, 15469), 'scheduled, nonstop');
  // The with-a-stop branch names the way back from 15 minutes of difference, inclusive. The
  // pair either side of the cut pins both the comparison and the 15 (2026-12-02).
  eq('fly words: with a stop, the way back is named from exactly 15 minutes',
    [L.flyWords(1340, 1354, 19854), L.flyWords(1340, 1355, 19854)], [far, far + ' · 22 h 35 min coming back']);
}

// --- what the halfway point is in (data/where.json) -----------------------------------------
{
  // A 10x10 square with a 2x2 hole: the hole is an island, outside the sea.
  const sq = [0, 0, 10, 0, 10, 10, 0, 10], hole = [4, 4, 6, 4, 6, 6, 4, 6];
  const tw = { seas: [['the Test Sea', [sq, hole]]], lands: [['the Testlands', 'Testland', [[20, 0, 30, 0, 30, 10, 20, 10]]]] };
  eq('region: inside a sea', L.regionAt(tw, pt(2, 2)), { words: 'the Test Sea', country: null, sea: true });
  eq('region: an island in the sea is not the sea', L.regionAt(tw, pt(5, 5)), null);
  eq('region: inside a country', L.regionAt(tw, pt(5, 25)), { words: 'the Testlands', country: 'Testland', sea: false });
  eq('region: outside everything', L.regionAt(tw, pt(5, 15)), null);
  eq('region: a longitude past 180 is wrapped', L.regionAt(tw, pt(5, 385)), { words: 'the Testlands', country: 'Testland', sea: false });
  eq('region: a sea wins over a country it overlaps', L.regionAt({ seas: tw.seas, lands: [['X', 'X', [sq]]] }, pt(2, 2)).words, 'the Test Sea');
  eq('region: no file, no region', L.regionAt(null, pt(2, 2)), null);
  // The ray-cast's own edges (2026-12-03). bin/mutwatch found three survivors in inRing
  // and regionAt, all reading "same" only because the sweep never loaded where.json and so
  // never called either. Once it did, two of the three changed the answer.
  // A ray is cast to the RIGHT, and an edge crossing exactly at x is not to its right: so
  // `x < crossing` and `x <= crossing` part on the one point that sits on an edge, and they
  // part in BOTH directions -- the left edge of a square is inside it, the right edge out.
  eq('ring: a point exactly on the left edge is inside', L.inRing(sq, 0, 5), true);
  eq('ring: a point exactly on the right edge is outside', L.inRing(sq, 10, 5), false);
  // regionAt projects a point with wrapLon(lon, 0) -- centred on Greenwich, so the seam is
  // the dateline. Any other centre moves the seam onto inhabited longitudes: a centre of 1
  // sends everything in [-180, -179) out to [180, 181), off the end of every ring there is.
  {
    const anti = { seas: [['the Test Strait', [[-180, -5, -179, -5, -179, 5, -180, 5]]]], lands: [] };
    const got = { words: 'the Test Strait', country: null, sea: true };
    eq('region: the wrap seam is the dateline, not a degree east of it', L.regionAt(anti, pt(0, -179.5)), got);
    eq('region: and the same point named the long way round', L.regionAt(anti, pt(0, 180.5)), got);
  }
  // The ocean halves follow the point's own hemisphere, not the simplified ring's edge.
  const ocean = { seas: [['the South Pacific Ocean', [[-10, -10, 10, -10, 10, 10, -10, 10]]]], lands: [] };
  eq('region: just north of the equator is North', L.regionAt(ocean, pt(0.1, 0)).words, 'the North Pacific Ocean');
  eq('region: just south is South', L.regionAt(ocean, pt(-0.1, 0)).words, 'the South Pacific Ocean');
  eq('region: on the equator is North (as coord says N)', L.regionAt(ocean, pt(0, 0)).words, 'the North Pacific Ocean');
  eq('region: other seas keep their name', L.regionAt({ seas: [['the Coral Sea', ocean.seas[0][1]]], lands: [] }, pt(-0.1, 0)).words, 'the Coral Sea');

  const wfile = here(existsSync(here('data/where.json')) ? 'data/where.json' : '../site/data/where.json');
  const W = JSON.parse(readFileSync(wfile, 'utf8'));
  const at = (lat, lon) => L.regionAt(W, pt(lat, lon))?.words ?? null;
  eq('where: Honolulu-Tokyo halfway is mid-Pacific', at(32.4, 173.3), 'the North Pacific Ocean');
  eq('where: London-New York halfway is mid-Atlantic', at(52.4, -41.3), 'the North Atlantic Ocean');
  eq('where: Cape Town-Perth halfway', at(-44.5, 67.9), 'the Indian Ocean');
  eq('where: the Southern Ocean is not shouted', at(-62, 0), 'the Southern Ocean');
  eq('where: a sea inside the land (the Caspian)', at(41.5, 50.5), 'the Caspian Sea');
  eq('where: the Sahara is in Libya', at(25, 18), 'Libya');
  eq('where: Lesotho is not South Africa', at(-29.5, 28.2), 'Lesotho');
  eq('where: the US takes "the"', at(39, -100), 'the United States');
  eq('where: Greenland', at(72.9, -40), 'Greenland');
  eq('where: the Big Island is not the sea', L.regionAt(W, pt(19.6, -155.5))?.sea ?? false, false);
  eq('where: no river is a sea', W.seas.filter(([w]) => / River$/.test(w)), []);
  // Antarctica has no town of 15,000; every other country must be spelled as its towns' labels
  // spell it, or midWords would say "in X" beside a town in X.
  const unspelled = W.lands.filter(([, c]) => !shipped.places.some((p) => p[L.P.CC] === c)).map(([, c]) => c);
  eq('where: every country is spelled as some town labels it', unspelled, ['Antarctica']);

  // The line under the map.
  const vil = ['Vilyuchinsk', 'Kamchatka', 'Russia'], fada = ['Fada', 'Ennedi-Ouest', 'Chad'], gi = ['Grand Island', 'Nebraska', 'United States'];
  const m = pt(32.4, 173.3);
  eq('mid: no town list yet', L.midWords(m, null, null), 'Halfway is at 32.4° N, 173.3° E.');
  eq('mid: at sea names the sea, then the town', L.midWords(m, { p: vil, km: 2577 }, { words: 'the North Pacific Ocean', country: null, sea: true }),
    'Halfway is at 32.4° N, 173.3° E, in the North Pacific Ocean, 2,577 km from the nearest town, Vilyuchinsk, Kamchatka, Russia.');
  eq('mid: at sea before where.json is in', L.midWords(m, { p: vil, km: 2577 }, null),
    'Halfway is at 32.4° N, 173.3° E. The nearest town is Vilyuchinsk, Kamchatka, Russia, 2,577 km away.');
  eq('mid: another country than the town\'s', L.midWords(pt(20, 23.2), { p: fada, km: 357 }, { words: 'Libya', country: 'Libya', sea: false }),
    'Halfway is at 20.0° N, 23.2° E, in Libya. The nearest town is Fada, Ennedi-Ouest, Chad, 357 km away.');
  eq('mid: the town\'s own country is not repeated', L.midWords(pt(41.8, -98.8), { p: gi, km: 108 }, { words: 'the United States', country: 'United States', sea: false }),
    'Halfway is at 41.8° N, 98.8° W. The nearest town is Grand Island, Nebraska, United States, 108 km away.');
  eq('mid: just under 25 km is in town, sea or not', L.midWords(m, { p: vil, km: 24.99 }, { words: 'the Sea', country: null, sea: true }),
    'Halfway is at 32.4° N, 173.3° E. That is in or next to Vilyuchinsk, Kamchatka, Russia.');
  eq('mid: 25 km is out of town', L.midWords(m, { p: vil, km: 25 }, { words: 'the Sea', country: null, sea: true }),
    'Halfway is at 32.4° N, 173.3° E, in the Sea, 25 km from the nearest town, Vilyuchinsk, Kamchatka, Russia.');
  eq('mid: the near-town bar the page waits on', L.NEAR_KM, 25);
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
