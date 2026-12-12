// How Far? — the page. Logic lives in far-logic.js; this file only reads and draws.
import * as L from './far-logic.js';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
let PLACES = [], ZONES = [], LAND = '';
let ALIASES = null; // data/aliases.json: airport codes and other names -> row in places.json
let MORE = null; // while the page runs on seed.json: what a search with no match says
let FULL = null; // resolves once PLACES is the full list (the seed would give the zone's biggest city)
const state = { from: null, to: null };

function sync() {
  history.replaceState(null, '', location.pathname + L.encodeState({ from: state.from.label, to: state.to.label }));
}

function zoneName(tz, ms) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(ms))
    .find((p) => p.type === 'timeZoneName');
  return `${tz.replace(/_/g, ' ')}${part ? ` (${part.value})` : ''}`;
}

function clocks() {
  const now = Date.now(), { from, to } = state;
  for (const [id, p] of [['from', from], ['to', to]]) {
    const c = L.clock(now, p.tz);
    $(`${id}Clock`).textContent = `${c.day} ${c.time}`;
    $(`${id}Zone`).textContent = `in ${L.short(p.label)} · ${zoneName(p.tz, now)}`;
  }
  const d = L.diffWords(from, to, now);
  const day = L.clock(now, from.tz).day !== L.clock(now, to.tz).day ? ' It is a different day there right now.' : '';
  const same = from.label === to.label;
  $('diff').textContent = same ? '' : d.text + day;
  // The scan is a year of zone lookups, so it runs once an hour per pair, not every 20 s.
  const gapKey = `${from.tz}|${to.tz}|${Math.floor(now / 3600000)}`;
  if (gapKey !== gapFor) { gapFor = gapKey; gapText = L.gapWords(from, to, now); }
  $('gap').textContent = same ? '' : gapText;
  $('call').textContent = same ? '' : L.callWords(from, to, now);
  $('work').textContent = same ? '' : L.workWords(from, to, now);
  $('jet').textContent = same ? '' : L.jetLag(from, to, now).text;
}
let gapFor = '', gapText = '';

function drawMap(a, b) {
  const { c, pts } = L.mapFrame(L.route(a, b)), v = L.mapView(pts, c), k = v.w / 360;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', [v.x, v.y, v.w, v.h].map((n) => +n.toFixed(3)).join(' '));
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${v.zoom > 1 ? 'Map of the area around the route' : 'World map'}${c ? `, centred on ${Math.abs(c)}° ${c < 0 ? 'W' : 'E'}` : ''}: the shortest route from ${a.label} to ${b.label}`);
  const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); svg.append(e); return e; };
  el('rect', { class: 'sea', x: v.x, y: v.y, width: v.w, height: v.h });
  const step = v.w > 120 ? 30 : v.w > 40 ? 10 : 5;
  let g = '';
  for (let x = Math.floor(v.x / step + 1) * step; x < v.x + v.w; x += step) g += `M${x} ${v.y}v${v.h}`;
  for (let y = Math.floor(v.y / step + 1) * step; y < v.y + v.h; y += step) if (Math.abs(y) < 90) g += `M${v.x} ${y}h${v.w}`;
  el('path', { class: 'grat', d: g });
  // Natural Earth's land is cut at ±180, so copies a world to either side tile a shifted window.
  for (const dx of [-360, 0, 360]) if (dx - 180 < v.x + v.w && dx + 180 > v.x) el('path', { class: 'land', d: LAND, ...(dx && { transform: `translate(${dx} 0)` }) });
  const path = (parts) => parts.map((pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${(-y).toFixed(2)}`).join('')).join('');
  const at = (p) => [L.wrapLon(p.lon, c), p.lat];
  el('path', { class: 'straight', d: path([[at(a), at(b)]]) });
  el('path', { class: 'route', d: path([pts]) });
  const m = L.midpoint(a, b);
  el('circle', { class: 'mid', cx: L.wrapLon(m.lon, c), cy: -m.lat, r: 2.2 * k });
  for (const p of [a, b]) el('circle', { class: 'end', cx: L.wrapLon(p.lon, c), cy: -p.lat, r: 2.6 * k });
  const u = v.w / ($('map').clientWidth || 600);
  for (const [p, o] of a.label === b.label ? [[a, a]] : [[a, b], [b, a]]) {
    const name = p.label.split(',')[0], s = L.nameSpot(at(p), at(o), v, u, name.length);
    el('text', { class: 'name', x: s.x, y: s.y, 'font-size': s.fs, 'stroke-width': 3 * u, 'text-anchor': 'middle' }).textContent = name;
  }
  $('map').replaceChildren(svg);
  return m;
}

// Today's wind at cruising height, from Open-Meteo: one request per pair of towns (the swap
// reuses it, flying the same points the other way), kept for the visit. A route picked while
// one is in flight wins; a failure just leaves the line out.
const WIND = new Map();
let windFor = '';
function winds(a, b, km) {
  const flip = a.label > b.label, [p, q] = flip ? [b, a] : [a, b], key = `${p.label}|${q.label}|${a.label}`;
  windFor = key;
  $('wind').textContent = '';
  if (km < L.WIND_MIN_KM) return;
  const pair = `${p.label}|${q.label}`, legs = L.windLegs(p, q);
  if (!WIND.has(pair)) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    WIND.set(pair, fetch(L.windURL(legs), { signal: ctl.signal }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(L.windsFrom).finally(() => clearTimeout(t)));
    WIND.get(pair).catch(() => WIND.delete(pair));
  }
  WIND.get(pair).then((w) => {
    if (windFor === key) $('wind').textContent = L.windWords(L.windMinutes(km, legs, w, flip), L.windMinutes(km, legs, w, !flip), a.label, b.label);
  }, () => {});
}

function draw() {
  const a = state.from, b = state.to;
  sync();
  clocks();
  const m = L.measure(a, b);
  if (a.label === b.label) {
    $('km').textContent = `0${L.NB}km`;
    $('mi').textContent = 'That is the same town twice. Pick a second one.';
    for (const id of ['heading', 'fly', 'half']) $(id).textContent = '–';
    $('flown').textContent = '';
    $('wind').textContent = '';
    $('flySub').textContent = 'a scheduled flight';
    $('headingSub').textContent = 'to set off in';
    drawMap(a, b);
    $('midNote').textContent = '';
    return;
  }
  const d = L.dist(m.km);
  $('km').textContent = d.km;
  $('mi').textContent = `${d.mi}${m.exact ? '' : ' · nearly opposite sides of the Earth, so measured on a sphere (within 0.5%)'}`;
  $('heading').textContent = L.compass(m.bearing);
  $('headingSub').textContent = `${Math.round(m.bearing) % 360}° as you leave ${L.short(a.label)}`;
  const f = L.flightMin(m.km, m.bearing, a.lat, b.lat), back = L.flightMin(m.km, L.measure(b, a).bearing, b.lat, a.lat);
  $('fly').textContent = f == null ? 'too close' : `${L.hm(f)}`;
  $('flySub').textContent = L.flyWords(f, back, m.km);
  const x = f == null ? null : L.flownExtra(m.km);
  $('flown').textContent = x == null ? '' : `An airliner actually flies about ${L.dist(m.km + x).km}, ${L.dist(Math.round(x / 5) * 5).km} more than this,`
    + ' most of it climbing out and lining up to land near the airports rather than on the way.';
  winds(a, b, m.km);
  $('half').textContent = `${L.ofHalf(m.km)}%`;
  const mid = drawMap(a, b);
  // On the seed list the nearest town would be the nearest big city, so name none until the full list is in.
  const n = MORE ? null : L.nearest(PLACES, mid);
  $('midNote').textContent = L.midWords(mid, n, null);
  if (n && n.km >= L.NEAR_KM) seaOrCountry(mid, n, `${a.label}|${b.label}`);
}

// The seas and countries (data/where.json, 69 KB gzipped) are fetched the first time a
// halfway point is far from every town; until then, or if it fails, the line names the town only.
let WHERE = null;
function seaOrCountry(mid, n, key) {
  WHERE ??= getJSON('data/where.json');
  WHERE.then((w) => {
    if (`${state.from.label}|${state.to.label}` === key) $('midNote').textContent = L.midWords(mid, n, L.regionAt(w, mid));
  }, () => { WHERE = null; });
}

// ---- the two town boxes (as in projects/daylight) ----------------------------------------

function combo(boxId, listId, onPick) {
  const box = $(boxId), ul = $(listId);
  let opts = [], active = -1, hit = null, said = '';
  const close = () => { opts = []; active = -1; ul.hidden = true; box.setAttribute('aria-expanded', 'false'); box.removeAttribute('aria-activedescendant'); };
  const drawOpts = () => {
    ul.replaceChildren();
    if (opts.near && opts.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = 'No town spelled quite like that. Did you mean:'; ul.append(li); }
    opts.forEach((p, i) => {
      const li = document.createElement('li');
      li.id = `${listId}${i}`; li.setAttribute('role', 'option'); li.dataset.i = i;
      li.setAttribute('aria-selected', String(i === active));
      li.textContent = L.placeLabel(p);
      if (p === hit) { const s = document.createElement('span'); s.className = 'aka'; s.textContent = ` · ${said}`; li.append(s); }
      ul.append(li);
    });
    if (!opts.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = MORE || 'No town by that name. Try a bigger place nearby.'; ul.append(li); }
    ul.hidden = false;
    box.setAttribute('aria-expanded', 'true');
    if (active >= 0) { box.setAttribute('aria-activedescendant', `${listId}${active}`); $(`${listId}${active}`).scrollIntoView({ block: 'nearest' }); }
  };
  const pick = (p) => { close(); onPick(L.toPlace(p, ZONES)); };
  box.addEventListener('input', () => {
    if (!box.value.trim()) { close(); return; }
    hit = L.aliasRow(PLACES, ALIASES, box.value);
    said = box.value.split(',')[0].trim();
    if (said.length <= 3) said = said.toUpperCase();
    opts = L.matchPlaces(PLACES, box.value, 8, ALIASES); active = opts.length ? 0 : -1; drawOpts();
  });
  box.addEventListener('keydown', (e) => {
    if (ul.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!opts.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : opts.length - 1)) % opts.length; drawOpts(); e.preventDefault();
    } else if (e.key === 'Enter') { if (opts[active]) pick(opts[active]); e.preventDefault(); }
    else if (e.key === 'Escape') { close(); e.preventDefault(); }
  });
  ul.addEventListener('mousedown', (e) => e.preventDefault());
  ul.addEventListener('click', (e) => { const i = e.target.closest('li[data-i]')?.dataset.i; if (i != null && opts[i]) pick(opts[i]); });
  box.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== box) { close(); box.value = state[boxId].label; } }, 150));
}

function wire() {
  combo('from', 'fromList', (p) => { state.from = p; $('from').value = p.label; $('hereNote').textContent = ''; draw(); });
  combo('to', 'toList', (p) => { state.to = p; $('to').value = p.label; draw(); });
  $('swap').addEventListener('click', () => {
    [state.from, state.to] = [state.to, state.from];
    $('hereNote').textContent = '';
    $('from').value = state.from.label; $('to').value = state.to.label;
    draw();
  });
  if ('geolocation' in navigator) { $('here').hidden = false; $('here').addEventListener('click', here); }
  setInterval(clocks, 20000);
}

// "Where I am": the browser's position -> the nearest town in the full list -> From.
function here() {
  const note = $('hereNote');
  note.textContent = 'Finding where you are…';
  navigator.geolocation.getCurrentPosition((pos) => {
    const c = pos.coords, fix = { lat: c.latitude, lon: c.longitude };
    FULL.then(() => {
      const n = L.nearest(PLACES, fix);
      state.from = L.toPlace(n.p, ZONES); $('from').value = state.from.label;
      note.textContent = L.hereWords(n, c.accuracy);
      draw();
    }, () => { note.textContent = 'Could not load the full list of towns to find yours. Reload to try again.'; });
  }, (e) => {
    note.textContent = e.code === 1 ? 'Your browser was not allowed to say where you are. Type your town instead, or allow location for this site.'
      : 'Your browser could not tell where you are just now. Type your town instead.';
  }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
}

// The first screen draws from data/seed.json (the biggest town in each zone plus the
// fallbacks: ~15 KB gzipped, preloaded by index.html) instead of waiting on all of places.json (~770 KB, measured
// 6.8 s before anything drew on Lighthouse's phone profile). The full list follows for
// search. A link naming a town the seed lacks waits for the full list, so a shared link
// never opens on the wrong town.
const getJSON = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
function loadPlaces(wanted) {
  // The full list starts only once the seed is in: on a slow link the two would split it.
  const seed = getJSON('data/seed.json');
  const full = seed.then(() => getJSON('data/places.json'), () => getJSON('data/places.json'));
  full.catch(() => {});
  return seed.then(
    (seed) => (wanted.some((l) => l && !L.placeByLabel(seed.places, l)) ? full.then((d) => [d, null]) : [seed, full]),
    () => full.then((d) => [d, null]));
}
// Swap the full list in when it lands: search then covers every town, and an open list redraws.
function swapIn(rest, redraw) {
  if (!rest) return;
  MORE = 'Still loading the full list of towns…';
  const reopen = () => { const a = document.activeElement; if (a && a.getAttribute('role') === 'combobox' && a.value.trim()) a.dispatchEvent(new Event('input')); };
  rest.then((d) => { PLACES = d.places; MORE = null; reopen(); if (redraw) redraw(); },
    () => { MORE = 'Could not load the full list of towns, so only big cities can be found. Reload to try again.'; reopen(); });
}

async function main() {
  const want = L.decodeState(location.search);
  const aliases = getJSON('data/aliases.json').catch(() => null);
  let doc, rest, land;
  try { [[doc, rest], land] = await Promise.all([loadPlaces([want.from, want.to]), getJSON('data/land.json')]); } catch (e) { $('mi').textContent = `Could not load the list of towns (${e.message}). Reload to try again.`; return; }
  PLACES = doc.places; ZONES = doc.zones; LAND = land.land;
  const find = (label) => { const p = label && L.placeByLabel(PLACES, label); return p ? L.toPlace(p, ZONES) : null; };
  // A hand-typed link (?from=London&to=sfo) is not a full label: read it the way the search
  // box would, airport codes included. loadPlaces has already waited for the full list.
  const loose = [want.from, want.to].some((l) => l && !find(l));
  if (loose) ALIASES = await aliases;
  const link = (label) => { const p = L.placeForLink(PLACES, label, ALIASES); return p ? L.toPlace(p, ZONES) : null; };
  let mine = null;
  try { mine = L.biggestIn(PLACES, ZONES, Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { /* no zone */ }
  const london = find('London, England, United Kingdom');
  state.from = link(want.from) || (mine && L.toPlace(mine, ZONES)) || london;
  state.to = link(want.to) || (state.from.label === london.label ? find('New York City, New York, United States') : london);
  const lost = [want.from, want.to].filter((l) => l && !link(l));
  if (lost.length) $('hereNote').textContent = `The link names ${lost.map((l) => `“${l}”`).join(' and ')}, which no town here matches, so a default town stands in. Type a town to change it.`;
  $('from').value = state.from.label;
  $('to').value = state.to.label;
  wire();
  draw();
  swapIn(rest, draw);
  // After swapIn: handlers on one promise run in order, so PLACES is already the full list here.
  FULL = rest ? rest.then(() => {}) : Promise.resolve();
  // Only used once the full list is in (aliasRow checks the length); a failure loses nothing else.
  aliases.then((a) => { ALIASES = a; });
}
main();
