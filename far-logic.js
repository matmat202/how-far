// How Far? — pure logic, no DOM. The page and the suite both import this file.
//
// Distance and the starting bearing are Vincenty's inverse formula on the WGS84 ellipsoid,
// the shape GPS uses; the suite checks them against GeographicLib (Karney) to the metre.
// Vincenty does not converge for nearly antipodal pairs; there antipodal() aims the direct
// formula instead (aimed: true), and only if that misses too is it the sphere (exact: false).
// The route drawn and the halfway point are on the
// sphere: at map scale nobody can see the difference.

const RAD = Math.PI / 180, DEG = 180 / Math.PI;
export const R_KM = 6371.0088; // mean Earth radius (IUGG)
const A = 6378137, F = 1 / 298.257223563, B = A * (1 - F);

// Haversine distance (km) and initial bearing (deg) on the sphere.
export function sphere(a, b) {
  const p1 = a.lat * RAD, p2 = b.lat * RAD, dl = (b.lon - a.lon) * RAD;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const km = 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return { km, bearing: (Math.atan2(y, x) * DEG + 360) % 360 };
}

// Vincenty inverse on WGS84: { km, bearing, exact[, aimed] }. exact=false means the sphere was used.
export function measure(a, b) {
  const L = (b.lon - a.lon) * RAD;
  const U1 = Math.atan((1 - F) * Math.tan(a.lat * RAD)), U2 = Math.atan((1 - F) * Math.tan(b.lat * RAD));
  const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
  let lam = L, prev, sinS, cosS, sigma, cos2a, cos2Sm, sinL, cosL;
  for (let i = 0; i < 200; i++) {
    sinL = Math.sin(lam); cosL = Math.cos(lam);
    sinS = Math.sqrt((cU2 * sinL) ** 2 + (cU1 * sU2 - sU1 * cU2 * cosL) ** 2);
    if (sinS === 0) return { km: 0, bearing: 0, exact: true }; // the same point
    cosS = sU1 * sU2 + cU1 * cU2 * cosL;
    sigma = Math.atan2(sinS, cosS);
    const sinA = (cU1 * cU2 * sinL) / sinS;
    cos2a = 1 - sinA * sinA;
    cos2Sm = cos2a ? cosS - (2 * sU1 * sU2) / cos2a : 0; // both on the equator
    const C = (F / 16) * cos2a * (4 + F * (4 - 3 * cos2a));
    prev = lam;
    lam = L + (1 - C) * F * sinA * (sigma + C * sinS * (cos2Sm + C * cosS * (-1 + 2 * cos2Sm * cos2Sm)));
    if (Math.abs(lam - prev) < 1e-12) {
      const u2 = (cos2a * (A * A - B * B)) / (B * B);
      const k1 = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
      const k2 = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
      const dS = k2 * sinS * (cos2Sm + (k2 / 4) * (cosS * (-1 + 2 * cos2Sm * cos2Sm)
        - (k2 / 6) * cos2Sm * (-3 + 4 * sinS * sinS) * (-3 + 4 * cos2Sm * cos2Sm)));
      const az = Math.atan2(cU2 * sinL, cU1 * sU2 - sU1 * cU2 * cosL) * DEG;
      return { km: (B * k1 * (sigma - dS)) / 1000, bearing: (az + 360) % 360, exact: true };
    }
  }
  return antipodal(a, b) || { ...sphere(a, b), exact: false };
}

// Vincenty's direct formula, run by the arc sig on the auxiliary sphere rather than by the
// distance: where the geodesic leaving latitude U1 (reduced) at azimuth a1 is after sig, and
// how far that is in metres.
function direct(U1, a1, sig) {
  const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sa1 = Math.sin(a1), ca1 = Math.cos(a1);
  const s1 = Math.atan2(Math.tan(U1), ca1), sinA = cU1 * sa1, cos2a = 1 - sinA * sinA;
  const ss = Math.sin(sig), cs = Math.cos(sig), c2m = Math.cos(2 * s1 + sig);
  const lat = Math.atan2(sU1 * cs + cU1 * ss * ca1, (1 - F) * Math.hypot(sinA, sU1 * ss - cU1 * cs * ca1));
  const lam = Math.atan2(ss * sa1, cU1 * cs - sU1 * ss * ca1);
  const C = (F / 16) * cos2a * (4 + F * (4 - 3 * cos2a));
  const lon = lam - (1 - C) * F * sinA * (sig + C * ss * (c2m + C * cs * (-1 + 2 * c2m * c2m)));
  const u2 = (cos2a * (A * A - B * B)) / (B * B);
  const k1 = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const k2 = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const dS = k2 * ss * (c2m + (k2 / 4) * (cs * (-1 + 2 * c2m * c2m) - (k2 / 6) * c2m * (-3 + 4 * ss * ss) * (-3 + 4 * c2m * c2m)));
  return { lat, lon, m: B * k1 * (sig - dS) };
}

// Where Vincenty's inverse gives up (nearly antipodal), aim instead: Newton on the starting
// azimuth and the arc until the direct formula lands on b, from 36 azimuths x an arc just
// short of and just past half the Earth, keeping the shortest landing. The sphere it replaced
// was within 0.5% on distance but chose the wrong compass word for 6,183 of the 7,756 town
// pairs that reach here (median 23° off, Da Nang to Arequipa "southwest" for south-southwest);
// this agrees with GeographicLib on all 7,756 and on 18,152 random near-antipodes (2026-11-23).
// Two mirror-image geodesics tie when the latitudes are exactly opposite; either is right.
const wrapPi = (x) => x - 2 * Math.PI * Math.round(x / (2 * Math.PI));
function antipodal(a, b) {
  const U1 = Math.atan((1 - F) * Math.tan(a.lat * RAD)), p2 = b.lat * RAD, L = (b.lon - a.lon) * RAD;
  const miss = (x, y) => { const d = direct(U1, x, y); return [d.lat - p2, wrapPi(d.lon - L), d.m]; };
  let best = null;
  for (let k = 0; k < 72; k++) {
    let x = ((k >> 1) + 0.5) * 10 * RAD, y = Math.PI + (k & 1 ? 0.01 : -0.01);
    for (let it = 0; it < 40; it++) {
      const [f, g, m] = miss(x, y), h = 1e-7;
      if (Math.abs(f) < 1e-13 && Math.abs(g) < 1e-13) { if (!best || m < best.m - 1e-6) best = { m, x }; break; }
      const [fx, gx] = miss(x + h, y), [fy, gy] = miss(x, y + h);
      const j11 = (fx - f) / h, j12 = (fy - f) / h, j21 = (gx - g) / h, j22 = (gy - g) / h, det = j11 * j22 - j12 * j21;
      if (!det) break;
      x -= (f * j22 - g * j12) / det; y -= (g * j11 - f * j21) / det;
      if (!(y > 0 && y < 1.5 * Math.PI)) break;
    }
  }
  return best && { km: best.m / 1000, bearing: (((best.x * DEG) % 360) + 360) % 360, exact: true, aimed: true };
}

// Points along the great circle, as [lon, lat], from a to b.
export function route(a, b, n = 128) {
  const p1 = a.lat * RAD, l1 = a.lon * RAD, p2 = b.lat * RAD, l2 = b.lon * RAD;
  const v1 = [Math.cos(p1) * Math.cos(l1), Math.cos(p1) * Math.sin(l1), Math.sin(p1)];
  const v2 = [Math.cos(p2) * Math.cos(l2), Math.cos(p2) * Math.sin(l2), Math.sin(p2)];
  const d = Math.acos(Math.max(-1, Math.min(1, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2])));
  if (d < 1e-9) return [[a.lon, a.lat]];
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, s = Math.sin(d);
    const k1 = Math.sin((1 - t) * d) / s, k2 = Math.sin(t * d) / s;
    const x = k1 * v1[0] + k2 * v2[0], y = k1 * v1[1] + k2 * v2[1], z = k1 * v1[2] + k2 * v2[2];
    out.push([Math.atan2(y, x) * DEG, Math.atan2(z, Math.hypot(x, y)) * DEG]);
  }
  return out;
}

// Cut a route where it crosses the 180th meridian, closing each piece at the map's edge.
export function splitAtDateLine(pts) {
  const parts = [[pts[0]]];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    if (Math.abs(x1 - x0) > 180) {
      const edge = x0 > 0 ? 180 : -180;
      const x1u = x1 + (x0 > 0 ? 360 : -360); // x1 unwrapped onto x0's side
      const y = y0 + ((y1 - y0) * (edge - x0)) / (x1u - x0);
      parts[parts.length - 1].push([edge, y]);
      parts.push([[-edge, y]]);
    }
    parts[parts.length - 1].push(pts[i]);
  }
  return parts;
}

// The map's window. A route that stays off the 180th meridian keeps the familiar map centred
// on Greenwich (c = 0). One that would cross it (Palo Alto to Tokyo, Sydney to Santiago) is
// drawn on a map centred on its own middle longitude instead, so it is one unbroken line, not
// two stubs at the edges. A great circle shorter than half the Earth spans under 180° of
// longitude, so every point lands within 90° of c. Returns c and each [lon, lat] moved into
// [c - 180, c + 180]; the page repeats the land either side to fill a shifted window.
export const wrapLon = (lon, c) => lon - 360 * Math.floor((lon - c + 180) / 360);
export function mapFrame(pts) {
  let c = 0;
  if (splitAtDateLine(pts).length > 1) {
    let x = pts[0][0], lo = x, hi = x;
    for (let i = 1; i < pts.length; i++) {
      let d = pts[i][0] - pts[i - 1][0];
      if (d > 180) d -= 360; else if (d < -180) d += 360;
      x += d; lo = Math.min(lo, x); hi = Math.max(hi, x);
    }
    c = wrapLon(Math.round((lo + hi) / 2), 0);
  }
  return { c, pts: c ? pts.map(([x, y]) => [wrapLon(x, c), y]) : pts };
}

// The map's zoom. On a phone the whole world is ~310 px wide, so Paris to Berlin (13° of
// longitude) was one dot. The view is the route's box with a quarter of its size spare on each
// side, at least 16° x 8°, widened to the map's 2:1 so the card's height never changes, and
// kept between the poles. A box that would be wider than half the Earth shows the whole map
// instead: by then zooming in buys little and loses where in the world it is. pts are
// mapFrame's, already moved into [c - 180, c + 180]; y in the result is -lat, as drawn.
export const MIN_VIEW = 16, MAX_VIEW = 180;
export function mapView(pts, c) {
  let lo = Infinity, hi = -Infinity, s = Infinity, n = -Infinity;
  for (const [x, y] of pts) { lo = Math.min(lo, x); hi = Math.max(hi, x); s = Math.min(s, y); n = Math.max(n, y); }
  let w = Math.max((hi - lo) * 1.5, MIN_VIEW), h = Math.max((n - s) * 1.5, MIN_VIEW / 2);
  if (w < 2 * h) w = 2 * h; else h = w / 2;
  if (w > MAX_VIEW) return { x: c - 180, y: -90, w: 360, h: 180, zoom: 1 };
  const y = Math.min(Math.max(-(s + n) / 2 - h / 2, -90), 90 - h);
  return { x: (lo + hi) / 2 - w / 2, y, w, h, zoom: 360 / w };
}

// Where a town's name goes on the map. A zoomed map of inland Europe is all land, so the two
// names are what say where it is. The northern town's name sits above its dot and the other's
// below, so an east-west pair never stacks them; each is centred on its dot, then pushed in
// until it fits the view. p and other are [x, lat] as drawn; u is view units per CSS pixel;
// chars the name's length. Returns the centre-x, baseline-y and font size, in view units.
export function nameSpot(p, other, v, u, chars) {
  const fs = 12 * u, half = 0.31 * fs * chars + 3 * u, gap = 6 * u;
  const above = p[1] > other[1] || (p[1] === other[1] && p[0] < other[0]);
  const y = above ? -p[1] - gap : -p[1] + gap + 0.8 * fs;
  return { x: Math.min(Math.max(p[0], v.x + half), v.x + v.w - half),
    y: Math.min(Math.max(y, v.y + fs), v.y + v.h - 0.3 * fs), fs };
}

// The halfway point along the great circle.
export function midpoint(a, b) {
  const pts = route(a, b, 2);
  const [lon, lat] = pts[Math.min(1, pts.length - 1)];
  return { lat, lon };
}

// The nearest place in the list to a point: { p, km }.
export function nearest(places, pt) {
  let best = null, bestKm = Infinity;
  for (const p of places) {
    const km = sphere(pt, { lat: p[P.LAT], lon: p[P.LON] }).km;
    if (km < bestKm) { best = p; bestKm = km; }
  }
  return { p: best, km: bestKm };
}

// What a point is in, from data/where.json: { words, country, sea } or null. Seas are read
// first (they are 1:50m, the countries 1:110m, so near a coast the sea's line is the better
// one). Each ring is flat [lon, lat, ...]; a feature's rings are read even-odd, so an island
// inside a sea or an enclave inside a country is outside it.
export function inRing(r, x, y) {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const inRings = (rings, x, y) => rings.reduce((c, r) => c !== inRing(r, x, y), false);
export function regionAt(where, pt) {
  if (!where) return null;
  const x = wrapLon(pt.lon, 0), y = pt.lat;
  for (const [words, rings] of where.seas) {
    if (!inRings(rings, x, y)) continue;
    // Natural Earth splits the Atlantic and Pacific at the equator, but a ring simplified to
    // 0.1 degree wanders off it: Los Angeles-Sydney's halfway, 0.1 degrees N, read "South".
    const half = /^the (North|South) (Atlantic|Pacific) Ocean$/.exec(words);
    return { words: half ? `the ${y >= 0 ? 'North' : 'South'} ${half[2]} Ocean` : words, country: null, sea: true };
  }
  for (const [words, country, rings] of where.lands) if (inRings(rings, x, y)) return { words, country, sea: false };
  return null;
}
// The line under the map. n: nearest(places, mid); r: regionAt(where, mid) or null. A
// mid-ocean halfway used to name only a town thousands of km off ("The nearest town is
// Vilyuchinsk, Kamchatka, Russia, 2,577 km away" for Honolulu-Tokyo); now it says the sea
// first. A country is named only when the nearest town is in a different one.
export const NEAR_KM = 25;
export function midWords(mid, n, r) {
  const at = `Halfway is at ${coord(mid)}`;
  if (!n) return `${at}.`;
  const where = placeLabel(n.p), km = dist(n.km).km;
  if (n.km < NEAR_KM) return `${at}. That is in or next to ${where}.`;
  if (r && r.sea) return `${at}, in ${r.words}, ${km} from the nearest town, ${where}.`;
  if (r && r.country !== n.p[P.CC]) return `${at}, in ${r.words}. The nearest town is ${where}, ${km} away.`;
  return `${at}. The nearest town is ${where}, ${km} away.`;
}

// "Where I am": the browser's position becomes the nearest town in the list, because
// every other line on the page (clocks, zone, the URL) needs a town. Said plainly, so a
// reader 30 km out of town knows the distance is measured from that town's centre.
// fix: {lat, lon, acc} (acc in metres); n: nearest(places, fix).
export function hereWords(n, acc) {
  const name = placeLabel(n.p);
  const rough = acc > 5000 ? ` Your browser only knows where you are to about ${dist(acc / 1000).km}, so check it.` : '';
  return (n.km < 3 ? `Measuring from ${name}, where you are.` : `Measuring from ${name}, the nearest town to you, ${dist(n.km).km} away.`) + rough;
}

const POINTS = ['north', 'north-northeast', 'northeast', 'east-northeast', 'east', 'east-southeast', 'southeast',
  'south-southeast', 'south', 'south-southwest', 'southwest', 'west-southwest', 'west', 'west-northwest', 'northwest',
  'north-northwest'];
export const compass = (deg) => POINTS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

// A scheduled flight time in minutes, gate to gate, fitted to the median scheduled time of
// 5,955 US routes (BTS, August 2025; projects/flight-time): 45 minutes for taxi, climb and
// descent, then 820 km/h for the first 4,000 km and 900 km/h after, as long-haul jets cruise
// faster. In the westerly belts (25-60 degrees, either hemisphere) the wind takes 3.7 minutes
// per 1,000 km off flying east and adds it flying west, scaled by how much of the leg runs
// east-west and by how many of its two ends lie in a belt. It holds down to 100 km: on the 108 US
// routes of 100-200 km left out of the fit (Honolulu-Kahului, SFO-Monterey, Boston-Nantucket)
// the median miss is 5 min and 93% land within 15. Under 100 km only 4 routes were flown, all in Alaska, 14 min quicker than this: null.
export const beltShare = (lat) => (Math.abs(lat) >= 25 && Math.abs(lat) <= 60 ? 0.5 : 0);
export function flightMin(km, bearing = 0, latA = 0, latB = 0) {
  if (km < 100) return null;
  const cruise = (Math.min(km, 4000) / 820 + Math.max(0, km - 4000) / 900) * 60;
  const wind = 0.0037 * km * Math.sin(bearing * RAD) * (beltShare(latA) + beltShare(latB));
  return Math.round((45 + cruise - wind) / 5) * 5;
}

// The longest nonstop any airline schedules: New York-Singapore, 15,349 km (Wikipedia's
// "Longest flights", non-stop table, read 2026-11-14: research/routes.json; Newark-Singapore
// 15,344, then Auckland-Doha 14,535). Past it the time is still the time in the air, but the
// trip takes a stop, so the card must not say "nonstop": Madrid-Wellington and London-Sydney
// did. A town's centre can lie up to 60 km from the airport serving it (build.py's airport
// rule), so the bar stands 2 x 60 km above the route itself.
export const LONGEST_NONSTOP = { km: 15349, from: 'New York', to: 'Singapore' };
export const nonstop = (km) => km <= LONGEST_NONSTOP.km + 120;
export function flyWords(f, back, km) {
  if (f == null) return 'under 100 km, to time a flight';
  if (!nonstop(km)) {
    const L = LONGEST_NONSTOP;
    return `of flying, with a stop: no airline flies this far nonstop (the longest, ${L.from}–${L.to}, is ${dist(L.km).km})`
      + (Math.abs(back - f) >= 15 ? ` · ${hm(back)} coming back` : '');
  }
  return back - f >= 15 ? `scheduled, nonstop · ${hm(back)} coming back, against the wind`
    : f - back >= 15 ? `scheduled, nonstop, into the wind · ${hm(back)} coming back` : 'scheduled, nonstop';
}

// How much farther a real airliner flies than the great circle, in km: the median of 5,948
// US flights traced by ADS-B on 2025-10-01 and 2025-11-01 (projects/flight-detour), joined
// linearly between the median distance of each band and flat below the first. About three
// quarters of it is climbing out and lining up to land within 100 km of the airports, not
// en route. Nothing was measured past 4,400 km, so past it, and under 200 km, null.
export const DETOUR_KNOTS = [[357, 54], [723, 70], [1404, 85], [2551, 90], [3887, 117]];
export function flownExtra(km) {
  if (km < 200 || km > 4400) return null;
  const K = DETOUR_KNOTS;
  if (km <= K[0][0]) return K[0][1];
  for (let i = 1; i < K.length; i++) {
    if (km <= K[i][0]) {
      const [x0, y0] = K[i - 1], [x1, y1] = K[i];
      return y0 + ((y1 - y0) * (km - x0)) / (x1 - x0);
    }
  }
  return K[K.length - 1][1];
}

// Today's wind at cruising height (projects/jet-today). The route is cut into WIND_N equal
// legs; each leg's middle gets the 250 hPa wind (about 34,000 ft) from Open-Meteo, and a jet
// at WIND_TAS km/h through the air covers the leg at that speed plus the wind's share along
// the track. The answer is minutes against still air, + slower and - faster. Checked against
// BTS August 2025 (state/scratch/jet-today/validate.py): on 12 coast-to-coast and
// cross-country routes it tracked each day's median air time at r = 0.71-0.95, slope near 1,
// with nothing fitted; on the diagonal Seattle-Miami it did not (r 0.39-0.51). Under
// WIND_MIN_KM the effect is a minute or two, so null.
export const WIND_N = 10, WIND_TAS = 870, WIND_MIN_KM = 1000;
export function windLegs(a, b) {
  const pts = route(a, b, 2 * WIND_N);
  const legs = [];
  for (let i = 0; i < WIND_N; i++) {
    const [lon0, lat0] = pts[2 * i], [lon, lat] = pts[2 * i + 1], [lon1, lat1] = pts[2 * i + 2];
    legs.push({ lat, lon, track: sphere({ lat: lat0, lon: lon0 }, { lat: lat1, lon: lon1 }).bearing });
  }
  return legs;
}
export function windURL(legs) {
  const f = (k) => legs.map((p) => p[k].toFixed(2)).join(',');
  return `https://api.open-meteo.com/v1/forecast?latitude=${f('lat')}&longitude=${f('lon')}`
    + '&current=wind_speed_250hPa,wind_direction_250hPa&wind_speed_unit=kmh';
}
// winds: [{ speed km/h, from: degrees the wind blows FROM }], one per leg. back=true flies b to a.
export function windMinutes(km, legs, winds, back = false) {
  if (km < WIND_MIN_KM || winds.length !== legs.length) return null;
  let h = 0;
  for (let i = 0; i < legs.length; i++) {
    const { speed, from } = winds[i];
    if (!Number.isFinite(speed) || !Number.isFinite(from)) return null;
    const track = back ? legs[i].track + 180 : legs[i].track;
    h += km / legs.length / (WIND_TAS + speed * Math.cos((from + 180 - track) * RAD));
  }
  return (h - km / WIND_TAS) * 60;
}
// Open-Meteo answers one point as an object and several as a list.
export function windsFrom(json) {
  return (Array.isArray(json) ? json : [json]).map((r) => ({ speed: r?.current?.wind_speed_250hPa, from: r?.current?.wind_direction_250hPa }));
}
export function windWords(out, back, a, b) {
  if (out == null || back == null) return '';
  const say = (m) => (Math.abs(m) < 2.5 ? 'about as long as in still air' : `${num(Math.abs(m))}${NB}min ${m < 0 ? 'faster' : 'slower'} than in still air`);
  return `Winds at cruising height right now: ${short(a)} to ${short(b)} flies ${say(out)}, and the way back ${say(back)}.`;
}

// ---- words ---------------------------------------------------------------------------

export const num = (n) => Math.round(n).toLocaleString('en-US');
export function dist(km) {
  const mi = km / 1.609344;
  const f = (v) => (v < 10 ? v.toFixed(1) : num(v));
  return { km: `${f(km)}${NB}km`, mi: `${f(mi)}${NB}mi` };
}
// A line may break anywhere but between a number and its unit: on a 390px phone the
// flight card read "11" at the end of one line and "h 20 min" on the next (unit-wrap,
// 18 of 18 renders over 6 pairs x 3 iPhone widths split one somewhere).
export const NB = '\u00a0';
export function hm(min) {
  const m = Math.abs(Math.round(min)), h = Math.floor(m / 60), r = m % 60;
  return h && r ? `${h}${NB}h ${r}${NB}min` : h ? `${h}${NB}h` : `${r}${NB}min`;
}
export function coord({ lat, lon }) {
  const f = (v, pos, neg) => `${Math.abs(v).toFixed(1)}° ${v >= 0 ? pos : neg}`;
  return `${f(lat, 'N', 'S')}, ${f(lon, 'E', 'W')}`;
}
// How much of the way to the opposite side of the Earth (half a circumference).
export const ofHalf = (km) => Math.round((km / (Math.PI * R_KM)) * 100);

// ---- time zones ----------------------------------------------------------------------

// Minutes east of UTC in a zone at an instant, from Intl ("GMT+5:45", "GMT-07:00", "GMT").
// One formatter per zone: the gap scan below asks about 900 times per route.
const OFFSET_FMT = new Map();
export function offsetMin(tz, ms) {
  if (!OFFSET_FMT.has(tz)) OFFSET_FMT.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }));
  const part = OFFSET_FMT.get(tz).formatToParts(new Date(ms))
    .find((p) => p.type === 'timeZoneName').value;
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(part);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) : 0;
}

export const short = (label) => String(label).split(',')[0];

// "Tokyo is 16 h ahead of Palo Alto", "… behind …", or the same time.
export function diffWords(a, b, ms) {
  const d = offsetMin(b.tz, ms) - offsetMin(a.tz, ms);
  if (!d) return { min: 0, text: `${short(b.label)} and ${short(a.label)} keep the same time.` };
  return { min: d, text: `${short(b.label)} is ${hm(d)} ${d > 0 ? 'ahead of' : 'behind'} ${short(a.label)}.` };
}

// When the gap between the two clocks next changes, by the zone rules the browser carries.
// Each zone is sampled once a day for a year and every step found is pinned to the minute.
// Steps less than two days apart are one event: New York and Los Angeles change three hours
// apart on the same night, which moves their gap for those three hours and for nobody else.
export const DAY_MS = 86400000, GAP_DAYS = 366, GAP_GROUP_MS = 2 * DAY_MS;
function zoneSteps(tz, ms, days) {
  const out = [];
  let prev = offsetMin(tz, ms);
  for (let i = 1; i <= days; i++) {
    const t = ms + i * DAY_MS, o = offsetMin(tz, t);
    if (o === prev) continue;
    // On whole minutes, so the step lands exactly: zones change on the minute.
    let lo = Math.floor((t - DAY_MS) / 60000) * 60000, hi = Math.ceil(t / 60000) * 60000;
    while (hi - lo > 60000) { const mid = lo + Math.floor((hi - lo) / 120000) * 60000; if (offsetMin(tz, mid) === prev) lo = mid; else hi = mid; }
    out.push({ tz, at: hi, from: prev, to: o });
    prev = o;
  }
  return out;
}
export function gapChanges(a, b, ms, days = GAP_DAYS) {
  const steps = [...zoneSteps(a.tz, ms, days).map((s) => ({ ...s, who: a })), ...zoneSteps(b.tz, ms, days).map((s) => ({ ...s, who: b }))]
    .sort((x, y) => x.at - y.at);
  const groups = [];
  for (const s of steps) {
    const g = groups.at(-1);
    if (g && s.at - g[0].at < GAP_GROUP_MS) g.push(s); else groups.push([s]);
  }
  let gap = offsetMin(b.tz, ms) - offsetMin(a.tz, ms);
  const changes = [];
  for (const g of groups) {
    const t = g.at(-1).at, next = offsetMin(b.tz, t) - offsetMin(a.tz, t);
    if (next === gap) continue;
    changes.push({ at: g[0].at, gap: next, steps: g });
    gap = next;
  }
  return { steps: steps.length, changes };
}
const onDay = (at, tz, ms) => {
  const y = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: tz, year: 'numeric' });
  return new Date(at).toLocaleDateString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', ...(y(at) !== y(ms) ? { year: 'numeric' } : {}) });
};
// "From Sun, Mar 28, when London's clocks go forward, Sydney will be 10 h ahead; from …"
export function gapWords(a, b, ms) {
  if (a.tz === b.tz) return '';
  const { steps, changes } = gapChanges(a, b, ms);
  const A = short(a.label), B = short(b.label);
  if (!steps) return `Neither ${A} nor ${B} changes its clocks, so this holds all year.`;
  if (!changes.length) return `${A} and ${B} change their clocks on the same nights, so this holds all year.`;
  const say = (c, i) => {
    const who = [...new Map(c.steps.map((s) => [s.who.label, s])).values()];
    const s0 = who[0], own = who.length > 1 ? `${A}'s and ${B}'s clocks change` : `${short(s0.who.label)}'s ${i ? '' : 'clocks '}go ${s0.to > s0.from ? 'forward' : 'back'}`;
    const gap = c.gap ? `${i ? '' : `${B} will be `}${hm(c.gap)} ${c.gap > 0 ? 'ahead' : 'behind'}` : (i ? 'the same time' : 'the two will keep the same time');
    return `${i ? 'from' : 'From'} ${onDay(c.at, s0.tz, ms)}, when ${own}, ${gap}`;
  };
  return `${changes.slice(0, 2).map(say).join('; ')}.`;
}

// The shift a body clock makes, from a clock difference in minutes: a day is a full turn,
// so 16 h ahead is 8 h behind. At exactly 12 h it goes later, the easier way (CDC).
export function bodyShift(min) {
  const s = ((min % 1440) + 1440) % 1440;
  return s >= 720 ? s - 1440 : s;
}

// Jet lag flying a -> b, at the CDC Yellow Book's average rates (2026, "Jet Lag Disorder"):
// 1 h a day after flying east, 1.5 h a day after flying west; the disorder starts at two time
// zones. The CDC gives no light-timing rule of its own, so neither does this.
export const RATE = { east: 1, west: 1.5 };
export function jetLag(a, b, ms) {
  const d = offsetMin(b.tz, ms) - offsetMin(a.tz, ms), s = bodyShift(d);
  if (!d) return { shift: 0, days: 0, back: 0, text: '' };
  if (!s) return { shift: 0, days: 0, back: 0, text: `Jet lag: none. ${hm(Math.abs(d))} on the clock is the same time of day to a body.` };
  if (Math.abs(s) < 120) return { shift: s, days: 0, back: 0, text: `Jet lag: little or none. A shift under 2${NB}h is below the CDC's two time zones for jet lag disorder.` };
  const east = s > 0;
  // Home is its own shift: at exactly 12 h both legs go later, so it is not just the reverse.
  const daysFor = (x) => Math.max(1, Math.round(Math.abs(x) / 60 / (x > 0 ? RATE.east : RATE.west)));
  const days = daysFor(s), back = daysFor(bodyShift(-d));
  const way = east ? 'earlier' : 'later';
  const wrap = s !== d ? `${hm(Math.abs(d))} ${d > 0 ? 'ahead' : 'behind'} is the same body clock as ${hm(Math.abs(s))} ${east ? 'ahead' : 'behind'}, so ` : '';
  return {
    shift: s, days, back,
    text: `Jet lag: ${wrap}your body clock has to run ${hm(Math.abs(s))} ${way}. At the CDC's average of ${east ? `1${NB}h` : `1.5${NB}h`} a day `
      + `that takes about ${days}${NB}day${days === 1 ? '' : 's'} in ${short(b.label)}, and about ${back} coming home. Moving your sleep 1${NB}h ${way} `
      + `a day for 2–3${NB}days before you fly shortens it; for a trip under 2${NB}days, the CDC suggests keeping ${short(a.label)} hours.`,
  };
}

// When a call reaches both towns at a decent hour: between WAKE and SLEEP on both clocks,
// at today's offsets. The windows are 14 h long and the circle 24 h, so some overlap is
// always left (4 h at the worst, a 10 to 12 h gap); it can come in two pieces, morning in
// one town and evening in the other, and a piece under MIN_CALL is not offered.
export const WAKE = 8 * 60, SLEEP = 22 * 60, MIN_CALL = 60;
export function callWindows(d, wake = WAKE, sleep = SLEEP, least = MIN_CALL) {
  const out = [];
  // Gaps run to 26 h (Kiritimati to Baker Island), so one turn of the day either way reaches them all.
  for (let k = -1; k <= 1; k++) {
    const lo = Math.max(wake, wake - d + 1440 * k), hi = Math.min(sleep, sleep - d + 1440 * k);
    if (hi - lo >= least) out.push({ a: [lo, hi], b: [lo + d, hi + d] });
  }
  return out; // a later turn starts later, so the pieces come in order
}
// Minutes after midnight as "8 AM", "9:30 PM"; noon is 12 PM and midnight 12 AM.
export function clockAt(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440, h = Math.floor(m / 60), r = m % 60;
  return `${h % 12 || 12}${r ? `:${String(r).padStart(2, '0')}` : ''}${NB}${h < 12 ? 'AM' : 'PM'}`;
}
// "8–11 AM", "9 PM–1 AM": the AM/PM is said once when both ends share it. The dash is held
// to both ends (U+2060): on a 390px phone "9–" ended one line and "10 PM" began the next.
export const WJ = '\u2060', DASH = `${WJ}–${WJ}`;
export function clockSpan([lo, hi]) {
  const x = clockAt(lo), y = clockAt(hi), xs = x.slice(-2);
  return xs === y.slice(-2) ? `${x.slice(0, -3)}${DASH}${y}` : `${x}${DASH}${y}`;
}
export function callWords(a, b, ms) {
  const d = offsetMin(b.tz, ms) - offsetMin(a.tz, ms);
  if (!(d % 1440)) return '';
  const A = short(a.label), B = short(b.label);
  const w = callWindows(d).map((c) => `${clockSpan(c.a)} in ${A} is ${clockSpan(c.b)} in ${B}`);
  return `To call at a decent hour (8${NB}AM to 10${NB}PM in both): ${w.join('; or ')}.`;
}

// When a work call fits 9 to 5 in both towns (2026-12-12). Two 8 h days overlap only within 8 h
// of each other, and then in one piece; any overlap is said, even half an hour. When that piece
// falls on the other town's next day, a Friday afternoon here is its Saturday, so the week shrinks.
export const WORK_START = 9 * 60, WORK_END = 17 * 60;
export function workWords(a, b, ms) {
  const d = offsetMin(b.tz, ms) - offsetMin(a.tz, ms);
  // Only a ZERO gap has nothing to say. 24 h apart (Pago Pago and Apia, across the date
  // line) the hours overlap all day, but on the other town's next day, so the week shrinks
  // -- the very case this line exists for. `!(d % 1440)` hid it (land-review, e07dbae93).
  if (!d) return '';
  const A = short(a.label), B = short(b.label), head = `Working hours (9${NB}to${NB}5 in both)`;
  const w = callWindows(d, WORK_START, WORK_END, 1)[0];
  if (!w) return `${head} never overlap: 9${NB}AM in ${B} is ${clockAt(WORK_START - d)} in ${A}, and 9${NB}AM in ${A} is ${clockAt(WORK_START + d)} in ${B}.`;
  const turn = Math.floor(w.b[0] / 1440);
  const week = turn > 0 ? ` the next day in ${B}, so only Monday to Thursday in ${A}`
    : turn < 0 ? ` the day before in ${B}, so only Tuesday to Friday in ${A}` : ` in ${B}`;
  return `${head} overlap ${clockSpan(w.a)} in ${A}, which is ${clockSpan(w.b)}${week}.`;
}

// The clock in a zone: { time: "9:41 AM", day: "Tue" }.
export function clock(ms, tz) {
  const o = { timeZone: tz };
  return {
    time: new Date(ms).toLocaleTimeString('en-US', { ...o, hour: 'numeric', minute: '2-digit' }),
    day: new Date(ms).toLocaleDateString('en-US', { ...o, weekday: 'short' }),
  };
}

// ---- places: [name, admin1, country, lat, lon, pop, tzIndex], most populous first ------
// Copied from projects/daylight/site/sun-logic.js, which shares the data file.

export const P = { NAME: 0, A1: 1, CC: 2, LAT: 3, LON: 4, POP: 5, TZ: 6, NEAR: 7 };

// Letters NFD does not take apart: "tromso" has to find the slashed o of Tromso, "lodz" the barred l of Lodz.
const LETTERS = { 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ı': 'i', 'ħ': 'h' };
// Memoised on the coerced string: matchPlaces and placeByLabel fold every name in the
// places file on every call, so the live search re-folded thousands of names per keystroke.
// node --cpu-prof put fold at 59% of how-far's equivalence sweep and 27% of when-works'
// (2026-11-11). The key is the coerced string, never the argument, so a non-string cannot
// hold a reference; distinct keys are bounded by the place names plus the queries typed.
const foldCache = new Map();
export function fold(s) {
  const k = String(s);
  if (foldCache.has(k)) return foldCache.get(k);
  const v = k.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[øæœßłđðþıħ]/g, (c) => LETTERS[c]).replace(/[^a-z0-9]+/g, ' ').trim();
  foldCache.set(k, v);
  return v;
}

// Two towns can carry one name in one region (two Hayes in England). build.py gives the
// smaller of a colliding pair a NEAR field -- a bigger neighbour's name -- so each town is
// its own line, its own link and its own share. The biggest namesake keeps the bare label,
// so links made before this still open the town they opened then.
export function placeLabel(p) {
  const parts = [p[P.NEAR] ? `${p[P.NAME]} (near ${p[P.NEAR]})` : p[P.NAME]];
  if (p[P.A1] && p[P.A1] !== p[P.NAME]) parts.push(p[P.A1]);
  parts.push(p[P.CC]);
  return parts.join(', ');
}

// The part before the first comma starts the name; each later part starts the region or
// the country. Whole-name matches first, then the list's order (most populous first).
// With aliases (data/aliases.json: an airport code or another name -> row), a query that is
// exactly one ("lax", "bombay", "kiev, ukraine") also offers that town, after the towns
// really called that and before the rest.
// A region part may also be a postal code for a US state ("austin, tx"), a Canadian
// province ("vancouver, bc") or an Australian state ("perth, wa"), or one of the short
// country names people type ("london, uk"). A code is read only against its own country,
// so "wa" names Washington on a US town and Western Australia on an Australian one, and
// "tbilisi, ga" still finds nothing. A query that finds nothing is retried with its
// last words as the region, so the comma is optional ("paris france", "austin tx").
export function matchPlaces(places, q, limit = 8, aliases = null) {
  const found = matchParts(places, q, limit, aliases);
  if (found.length) return found;
  const words = fold(q).split(' ');
  for (let i = words.length - 1; i >= 1; i--) {
    const more = matchParts(places, `${words.slice(0, i).join(' ')}, ${words.slice(i).join(' ')}`, limit, aliases);
    if (more.length) return more;
  }
  // Last words that name a region somewhere stay the region ("houston ab" must not
  // become Houston, Texas, by counting "ab" as two slips).
  if (!String(q).includes(',')) {
    for (let i = words.length - 1; i >= 1; i--) {
      const r = words.slice(i).join(' ');
      if (places.some((p) => regionFits(p, r))) return nearMiss(places, `${words.slice(0, i).join(' ')}, ${r}`, limit);
    }
  }
  return nearMiss(places, q, limit);
}

// A typo found nothing at all: "pairs", "chicgo", "seatle", "los angles", "new yrok" and
// "sanfrancisco" each left an empty list (2026-12-08). Offer the towns whose name starts
// within one slip of what was typed -- a letter missing, extra, wrong or two swapped,
// spaces ignored -- two slips from nine letters on, none under five (four letters are one
// slip from far too much), and none for a word of a country's name ("korea" is two). Fewest slips first, then the list's order; the array is marked
// .near so the page can say these are guesses.
export const NEAR_MIN = 5, NEAR_TWO = 9;
function nearMiss(places, q, limit) {
  const [head0, ...rest] = String(q).split(',').map(fold);
  const head = (head0 || '').replace(/ /g, '');
  const country = places.some((p) => fold(p[P.CC]).split(' ').includes(head0));
  const k = country || head.length < NEAR_MIN ? 0 : head.length < NEAR_TWO ? 1 : 2;
  const out = [];
  if (k) {
    for (const p of places) {
      const n = squash(p[P.NAME]);
      if (n.length < head.length - k) continue;
      const d = slips(head, n.slice(0, head.length + k), k);
      if (d <= k && !rest.some((r) => r && !regionFits(p, r))) out.push([d, p]);
    }
  }
  const near = out.sort((x, y) => x[0] - y[0]).slice(0, limit).map(([, p]) => p);
  near.near = true;
  return near;
}
const squashCache = new Map();
const squash = (s) => { if (!squashCache.has(s)) squashCache.set(s, fold(s).replace(/ /g, '')); return squashCache.get(s); };
// Edits from q to the closest start of n (optimal string alignment), or k + 1 once past k.
// A start longer than q by more than k is past k, so callers may cut n there first.
export function slips(q, n, k) {
  let prev2 = null, prev = Array.from({ length: n.length + 1 }, (_, j) => j);
  for (let i = 1; i <= q.length; i++) {
    const row = [i];
    let lo = i;
    for (let j = 1; j <= n.length; j++) {
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (q[i - 1] === n[j - 1] ? 0 : 1));
      if (prev2 && i > 1 && j > 1 && q[i - 1] === n[j - 2] && q[i - 2] === n[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      row.push(v);
      if (v < lo) lo = v;
    }
    if (lo > k) return k + 1;
    prev2 = prev; prev = row;
  }
  return Math.min(...prev);
}

// USPS state abbreviations, and DC (pe.usps.com, Publication 28, appendix B).
const US_STATES = {
  al: 'alabama', ak: 'alaska', az: 'arizona', ar: 'arkansas', ca: 'california', co: 'colorado',
  ct: 'connecticut', de: 'delaware', dc: 'district of columbia', fl: 'florida', ga: 'georgia',
  hi: 'hawaii', id: 'idaho', il: 'illinois', in: 'indiana', ia: 'iowa', ks: 'kansas',
  ky: 'kentucky', la: 'louisiana', me: 'maine', md: 'maryland', ma: 'massachusetts',
  mi: 'michigan', mn: 'minnesota', ms: 'mississippi', mo: 'missouri', mt: 'montana',
  ne: 'nebraska', nv: 'nevada', nh: 'new hampshire', nj: 'new jersey', nm: 'new mexico',
  ny: 'new york', nc: 'north carolina', nd: 'north dakota', oh: 'ohio', ok: 'oklahoma',
  or: 'oregon', pa: 'pennsylvania', ri: 'rhode island', sc: 'south carolina', sd: 'south dakota',
  tn: 'tennessee', tx: 'texas', ut: 'utah', vt: 'vermont', va: 'virginia', wa: 'washington',
  wv: 'west virginia', wi: 'wisconsin', wy: 'wyoming',
};
// Also the other names people type for a country GeoNames spells otherwise ("korea" is left
// out: there are two).
const COUNTRY_SHORT = { uk: 'united kingdom', gb: 'united kingdom', britain: 'united kingdom', 'great britain': 'united kingdom',
  us: 'united states', usa: 'united states', america: 'united states', uae: 'united arab emirates',
  netherlands: 'the netherlands', holland: 'the netherlands', burma: 'myanmar', 'czech republic': 'czechia' };

// Canada Post provincial symbols and the Australia Post state abbreviations. Unlike most
// USPS codes these are mostly NOT a prefix of the name GeoNames carries, so the
// a1.startsWith(r) line above never reached them: "on" and "vic" happened to work
// ("ontario", "victoria") while "bc", "ab", "qc", "nsw" and "wa" found nothing at all.
// Each table is checked against the admin1 names actually in places.json by the suite, so
// a GeoNames rename fails loudly instead of quietly dropping a code.
const CA_PROVINCES = { ab: 'alberta', bc: 'british columbia', mb: 'manitoba', nb: 'new brunswick',
  nl: 'newfoundland and labrador', ns: 'nova scotia', nt: 'northwest territories', nu: 'nunavut',
  on: 'ontario', pe: 'prince edward island', qc: 'quebec', sk: 'saskatchewan', yt: 'yukon' };
const AU_STATES = { act: 'australian capital territory', nsw: 'new south wales', nt: 'northern territory',
  qld: 'queensland', sa: 'south australia', tas: 'tasmania', vic: 'victoria', wa: 'western australia' };

function regionFits(p, r) {
  const a1 = fold(p[P.A1]), cc = fold(p[P.CC]);
  if (a1.startsWith(r) || cc.startsWith(r)) return true;
  if (COUNTRY_SHORT[r] === cc) return true;
  if (cc === 'united states') return US_STATES[r] === a1;
  if (cc === 'canada') return CA_PROVINCES[r] === a1;
  if (cc === 'australia') return AU_STATES[r] === a1;
  return false;
}

// GeoNames spells the same first word both ways: "St. Louis" and "Saint Paul", "Fort Wayne"
// but no "Ft.", so "saint louis" missed St. Louis and "ft lauderdale" found nothing. Both
// sides compare with the first word written out, but only once another word follows, so
// "st" alone still reaches Stockholm. "pt" is left alone: Port or Point.
const LEAD = { st: 'saint', ste: 'sainte', mt: 'mount', ft: 'fort' };
export function leadOut(n) {
  const i = n.indexOf(' ');
  return i > 0 && LEAD[n.slice(0, i)] ? LEAD[n.slice(0, i)] + n.slice(i) : n;
}
function matchParts(places, q, limit, aliases) {
  const [head, ...rest] = String(q).split(',').map(fold);
  if (!head) return [];
  const inRest = (p) => !rest.some((r) => r && !regionFits(p, r));
  const lead = leadOut(head);
  const exact = [], prefix = [];
  for (const p of places) {
    const n = fold(p[P.NAME]), ln = leadOut(n);
    if (!n.startsWith(head) && !ln.startsWith(lead)) continue;
    if (!inRest(p)) continue;
    (n === head || ln === lead ? exact : prefix).push(p);
    if (exact.length >= limit) break;
  }
  const there = rest.length ? [] : biggestThere(places, head).filter((p) => !exact.includes(p));
  const a = aliasRow(places, aliases, q);
  const also = a && inRest(a) && !exact.includes(a) && !there.includes(a) ? [a] : [];
  return exact.concat(there, also, prefix.filter((p) => p !== a && !there.includes(p))).slice(0, limit);
}

// A country or region typed whole ("japan", "england", "hawaii", "usa") is no town's name, so
// it found nothing, or worse a prefix: "india" offered Indianapolis, "china" Chinandega,
// "canada" Cañada de Gómez. Its biggest towns now come after the towns really called that
// and before an alias ("usa" is also Concord's airport code) and the prefixes. Whole names only: "ind" stays a prefix search.
export const THERE_MAX = 5;
function biggestThere(places, head) {
  const out = [];
  for (const p of places) {
    const a1 = fold(p[P.A1]), cc = fold(p[P.CC]);
    if (a1 === head || cc === head || COUNTRY_SHORT[head] === cc) out.push(p);
    if (out.length >= THERE_MAX) break;
  }
  return out;
}

// The row an alias names, or null. The file carries the length of the list it indexes, so a
// stale copy or the seed list never resolves a code to whichever town now sits at that row.
export function aliasRow(places, aliases, q) {
  if (!aliases || aliases.n !== places.length) return null;
  const i = aliases.aliases[fold(String(q).split(',')[0])];
  return Number.isInteger(i) ? places[i] : null;
}

// The exact label first: 20 towns fold to the same label as a bigger twin ("Kāshān" and
// "Kashan", both Isfahan, Iran), and a link the page wrote for one reopened on the other.
export function placeByLabel(places, label) {
  const exact = places.find((p) => placeLabel(p) === label);
  if (exact) return exact;
  const f = fold(label);
  return places.find((p) => fold(placeLabel(p)) === f) || null;
}

// The town a link names. The page writes full labels, but people type links by hand and
// paste them from elsewhere: ?from=London&to=Sydney, ?from=sfo. An exact label wins, then
// the first town the search box would offer for the same words. Null if it offers none,
// so the page can say so rather than open on a route nobody asked for.
export function placeForLink(places, label, aliases = null) {
  if (!label) return null;
  return placeByLabel(places, label) || matchPlaces(places, label, 1, aliases)[0] || null;
}

// The biggest town in a time zone: where the page starts when nothing else says.
export function biggestIn(places, zones, tz) {
  const i = zones.indexOf(tz);
  return i < 0 ? null : places.find((p) => p[P.TZ] === i) || null;
}

export const toPlace = (p, zones) => ({ label: placeLabel(p), lat: p[P.LAT], lon: p[P.LON], tz: zones[p[P.TZ]] });

// ?from=Palo Alto, California, United States&to=Tokyo, Tokyo, Japan
export function encodeState({ from, to }) {
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const s = q.toString();
  return s ? `?${s}` : '';
}
export function decodeState(search) {
  const q = new URLSearchParams(search || '');
  const clip = (v) => (v || '').slice(0, 120).trim() || null;
  return { from: clip(q.get('from')), to: clip(q.get('to')) };
}
