// Calcul des tuiles du décor IGN : téléchargement, relief, route, bâtiments, arbres.
// Tourne dans un fil séparé (Web Worker) pour ne jamais retenir l'affichage. La page n'a plus qu'à envoyer le résultat à la carte graphique.
import * as THREE from './vendor/three.module.min.js';

export const TILE = 256, CELLS = 32, CS = TILE / CELLS, STEP = 10, IGN = 'https://data.geopf.fr/', ROAD_W = 3.3, NB = CELLS + 3; // grille de hauteurs avec une rangée de marge, pour des normales sans couture
const FLAT_IN = 15, FLAT_OUT = 38;
const rnd = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const pick = (a, r) => a[Math.min(a.length - 1, Math.floor(r * a.length))];
const area = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return s / 2; };
function pip(ring, x, z) {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) r = !r;
  }
  return r;
}
function simplify(ring, eps) { // retire les sommets qui ne changent presque pas la forme
  const p = ring.slice();
  while (p.length > 4) {
    let best = eps, at = -1;
    for (let i = 0; i < p.length; i++) {
      const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const d = l < .01 ? 0 : Math.abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / l;
      if (d < best) { best = d; at = i; }
    }
    if (at < 0) break; p.splice(at, 1);
  }
  return p;
}
export { rnd, lin };
export function sphere(p) { // boîte puis rayon : évite ce calcul à la page
  const a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9]; for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { const v = p[i + k]; if (v < a[k]) a[k] = v; if (v > b[k]) b[k] = v; }
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2];
}
let route = null, post = null; const live = new Map(), at = d => courseAt(route, d);
const toLocal = (lat, lon) => [(lon - route.lon0) * route.kx, (route.lat0 - lat) * route.kz], toGeo = (x, z) => [route.lat0 - z / route.kz, route.lon0 + x / route.kx];
export function courseAt(route, dist) { // courbe lissée passant par les points espacés de 10 m
  const t = Math.max(0, Math.min(route.n - 1.0001, dist / STEP)), i = Math.floor(t), f = t - i, p = a => {
    const A = a[Math.max(0, i - 1)], B = a[i], C = a[i + 1], D = a[Math.min(route.n - 1, i + 2)];
    return .5 * (2 * B + (C - A) * f + (2 * A - 5 * B + 4 * C - D) * f * f + (3 * B - A - 3 * C + D) * f * f * f);
  };
  return [p(route.x), p(route.y), p(route.z)];
}

// Accès à l'IGN : départs espacés (le service limite le nombre de requêtes par seconde), nouvel essai s'il demande d'attendre,
// et mémoire locale du navigateur pour ne pas retélécharger un secteur déjà parcouru.
const DEPOT = 'ht-ign-1', MAX = 3000, sleep = ms => new Promise(r => setTimeout(r, ms)); let nextStart = 0, stored = 0;
const depot = typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(DEPOT).catch(() => null);
export async function polite(url, opt = {}, key = url) {
  const c = await depot, hit = c && await c.match(key).catch(() => null); if (hit) return hit;
  for (let n = 0; ; n++) {
    const t = Date.now(), go = Math.max(t, nextStart); nextStart = go + 50; if (go > t) await sleep(go - t);
    const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(25000) });
    if (r.ok) { if (c && !/exception|xml/i.test(r.headers.get('content-type') || '')) c.put(key, r.clone()).then(() => { if (++stored % 200 === 0) trim(c); }).catch(() => {}); return r; }
    if ((r.status !== 429 && r.status < 500) || n >= 4) throw new Error('IGN ' + r.status);
    const w = Math.min(15, +r.headers.get('retry-after') || 1.5 * 2 ** n) * 1000; if (r.status === 429) nextStart = Math.max(nextStart, Date.now() + w); await sleep(w);
  }
}
async function trim(c) { const k = await c.keys(); for (const q of k.slice(0, Math.max(0, k.length - MAX))) await c.delete(q); }
let active = 0; const queue = [];
const get = (url, type) => new Promise((ok, ko) => { queue.push({ url, type, ok, ko }); pump(); });
function pump() {
  while (active < 6 && queue.length) {
    const q = queue.shift(); active++;
    polite(q.url).then(r => r[q.type]()).then(q.ok, q.ko).finally(() => { active--; pump(); });
  }
}
function nearRoute(t) { const m = 60, o = []; for (let i = 0; i < route.n; i++) if (route.x[i] > t.x - m && route.x[i] < t.x + TILE + m && route.z[i] > t.z - m && route.z[i] < t.z + TILE + m) o.push(i); return o; }
function closest(list, x, z) {
  let bd = 1e18, by = 0, bi = 0;
  for (const i of list) {
    const ax = route.x[i], az = route.z[i], j = Math.min(route.n - 1, i + 1), dx = route.x[j] - ax, dz = route.z[j] - az, l = dx * dx + dz * dz;
    const u = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0, d = (ax + u * dx - x) ** 2 + (az + u * dz - z) ** 2;
    if (d < bd) { bd = d; bi = i; by = route.y[i] + u * (route.y[j] - route.y[i]); }
  }
  return [Math.sqrt(bd), by, bi];
}

async function build(q) {
  const r0 = route, t = { x: q.x, z: q.z, trees: q.trees }; live.set(q.id, t);
  const alive = () => route === r0 && live.get(q.id) === t, box = m => { const a = toGeo(t.x - m, t.z + TILE + m), b = toGeo(t.x + TILE + m, t.z - m); return `${a[0]},${a[1]},${b[0]},${b[1]}`; };
  const wms = (layer, size, m, fmt) => `${IGN}wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=&CRS=EPSG:4326&BBOX=${box(m)}&WIDTH=${size}&HEIGHT=${size}&FORMAT=${encodeURIComponent(fmt)}`;
  const photo = get(wms('ORTHOIMAGERY.ORTHOPHOTOS', q.px, 0, 'image/jpeg'), 'blob').then(b => createImageBitmap(b)); photo.catch(() => {});
  let failed = false;
  try {
    const buf = await get(wms('ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES', NB, CS * 1.5, 'image/x-bil;bits=32'), 'arrayBuffer');
    if (buf.byteLength !== NB * NB * 4) throw new Error('relief inattendu'); t.raw = Float32Array.from(new Float32Array(buf), v => v > -100 && v < 5000 ? v : 0);
  } catch (e) { failed = true; console.warn('[3D] relief', e); }
  if (!alive()) return;
  t.near = nearRoute(t); const land = terrain(t); send({ id: q.id, land, h: t.h.slice(), sea: t.sea, failed, pieces: road(t, null) });
  const wfs = (type, props) => get(`${IGN}wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&OUTPUTFORMAT=application/json&SRSNAME=EPSG:4326&TYPENAMES=BDTOPO_V3:${type}&PROPERTYNAME=${props}&BBOX=${box(0)},urn:ogc:def:crs:EPSG::4326`, 'json');
  photo.then(bmp => { if (alive()) send({ id: q.id, bmp }); else bmp.close(); }).catch(e => console.warn('[3D] photo aérienne', e));
  if (failed) return;
  const [bat, veg, eau] = await Promise.allSettled([wfs('batiment', 'geometrie,hauteur'), wfs('zone_de_vegetation', 'geometrie,nature'), wfs('surface_hydrographique', 'geometrie')]);
  if (!alive()) return;
  const rings = r => {
    if (r.status !== 'fulfilled') { console.warn('[3D] BD TOPO', r.reason); return []; }
    const o = [];
    for (const f of r.value.features) {
      if (!f.geometry) continue;
      for (const p of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) {
        const all = p.map(h => h.slice(0, -1).map(q => { const l = toLocal(q[1], q[0]); return [l[0] - t.x, l[1] - t.z, q[2]]; })), ring = all[0]; if (ring.length < 3) continue;
        const xs = ring.map(q => q[0]), zs = ring.map(q => q[1]); o.push({ ring, holes: all.slice(1).filter(h => h.length > 2), p: f.properties, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) });
      }
    }
    return o;
  };
  const v = { bat: rings(bat), veg: rings(veg), eau: rings(eau) };
  t.houses = v.bat.map(b => [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2]);
  const pieces = road(t, i => { const x = route.x[i] - t.x, z = route.z[i] - t.z; let n = 0; for (const h of t.houses) if (Math.abs(h[0] - x) < 42 && Math.abs(h[1] - z) < 42 && ++n > 4) return true; return false; });
  pieces.push(...water(t, v.eau), ...houses(t, v.bat), ...vegetation(t, v)); send({ id: q.id, full: true, pieces });
}
function send(m) { // les tableaux sont transférés, pas copiés
  if (m.pieces) m.pieces = m.pieces.filter(Boolean); const tr = m.bmp ? [m.bmp] : [];
  for (const o of [m.land, ...m.pieces || []]) if (o) for (const k in o) if (ArrayBuffer.isView(o[k])) tr.push(o[k].buffer); post(m, tr);
}
export function handle(m, reply) {
  post = reply; if (m.type === 'route') { route = m.route; live.clear(); queue.length = 0; }
  else if (m.type === 'drop') live.delete(m.id); else if (m.type === 'tile' && route) build(m).catch(e => console.error('[3D] tuile', e));
}

function terrain(t) {
  const h = t.h = new Float32Array(NB * NB), near = t.near, all = near.length ? near : Array.from({ length: Math.ceil(route.n / 20) }, (_, i) => i * 20); t.sea = false;
  for (let j = 0; j < NB; j++) for (let i = 0; i < NB; i++) {
    const k = j * NB + i; let raw = t.raw ? t.raw[k] : null;
    if (!near.length && raw !== null) { h[k] = raw < .35 ? (t.sea = true, -1.6) : raw; continue; }
    const [d, y] = closest(all, t.x + (i - 1) * CS, t.z + (j - 1) * CS); if (raw === null) raw = y - .3; else if (raw < .35) { raw = -1.6; t.sea = true; }
    let w = Math.max(0, Math.min(1, (d - FLAT_IN) / (FLAT_OUT - FLAT_IN))); w = w * w * (3 - 2 * w); h[k] = (y - .26) * (1 - w) + raw * w;
  }
  const N = CELLS + 1, P = new Float32Array(N * N * 3), Q = new Float32Array(N * N * 3), U = new Float32Array(N * N * 2), I = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, m = (j + 1) * NB + i + 1, dx = (h[m - 1] - h[m + 1]) / (2 * CS), dz = (h[m - NB] - h[m + NB]) / (2 * CS), l = Math.hypot(dx, 1, dz);
    P.set([i * CS, h[m], j * CS], k * 3); Q.set([dx / l, 1 / l, dz / l], k * 3); U.set([i / CELLS, j / CELLS], k * 2);
    if (i < CELLS && j < CELLS) I.push(k, k + N, k + 1, k + 1, k + N, k + N + 1);
  }
  return { p: P, n: Q, u: U, i: new Uint16Array(I), s: sphere(P) };
}
export function heightIn(t, x, z) {
  const u = Math.max(0, Math.min(CELLS - 1e-3, x / CS)), v = Math.max(0, Math.min(CELLS - 1e-3, z / CS)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = (j + 1) * NB + i + 1, h = t.h;
  return a + b < 1 ? h[k] + (h[k + 1] - h[k]) * a + (h[k + NB] - h[k]) * b : h[k + NB + 1] + (h[k + NB] - h[k + NB + 1]) * (1 - a) + (h[k + 1] - h[k + NB + 1]) * (1 - b);
}

// Accumulateur de facettes orientées vers l'extérieur
export class Geo {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; }
  tri(a, b, c, col, uv, inside) {
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz); if (l < 1e-7) return; uv = uv || [[.1, .62], [.1, .62], [.1, .62]];
    if ((inside ? nx * (a[0] - inside[0]) + ny * (a[1] - inside[1]) + nz * (a[2] - inside[2]) : ny) < 0) { [b, c] = [c, b]; uv = [uv[0], uv[2], uv[1]]; nx = -nx; ny = -ny; nz = -nz; }
    [a, b, c].forEach((q, i) => { this.p.push(q[0], q[1], q[2]); this.n.push(nx / l, ny / l, nz / l); this.u.push(uv[i][0], uv[i][1]); this.c.push(col[0], col[1], col[2]); });
  }
  quad(a, b, c, d, col, uv, inside) { uv = uv || Array(4).fill([.1, .62]); this.tri(a, b, c, col, [uv[0], uv[1], uv[2]], inside); this.tri(a, c, d, col, [uv[0], uv[2], uv[3]], inside); }
  out(mat, cast) {
    if (!this.p.length) return null; const p = new Float32Array(this.p);
    return { mat, cast, p, n: new Float32Array(this.n), u: new Float32Array(this.u), c: new Float32Array(this.c), s: sphere(p) };
  }
}
const COL = { verge: lin('#8d9a5a'), walk: lin('#c9c5bb'), curb: lin('#e2dfd6'), white: [1, 1, 1], pole: lin('#3f4a4d'), lamp: lin('#fff3cf'), brick: lin('#b06a4c') };

function road(t, urban) {
  const A = new Geo(), B = new Geo(), E = new Geo(); t.urban = new Set();
  // Trottoirs continus : une portion est « en ville » si la majorité de ses 150 m voisins l'est
  const flag = new Map(); if (urban) for (const i of t.near) flag.set(i, urban(i));
  if (urban) urban = i => { let s = 0, n = 0; for (let k = i - 7; k <= i + 7; k++) if (flag.has(k)) { n++; s += flag.get(k); } return s * 2 > n; };
  for (const i of t.near) {
    const x = route.x[i] - t.x, z = route.z[i] - t.z; if (i >= route.n - 1 || x < 0 || z < 0 || x >= TILE || z >= TILE || route.dup[i]) continue;
    const town = urban && urban(i); if (town) t.urban.add(i);
    const cut = k => { const d = (i + k / 4) * STEP, p = at(d), a = at(d - 1.5), b = at(d + 1.5), dx = b[0] - a[0], dz = b[2] - a[2], l = Math.hypot(dx, dz) || 1; return { v: d / 10, at: (o, up) => [p[0] - t.x - dz / l * o, p[1] + up, p[2] - t.z + dx / l * o] }; };
    for (let k = 0; k < 4; k++) {
      const a = cut(k), b = cut(k + 1), W = ROAD_W; A.quad(a.at(-W, 0), b.at(-W, 0), b.at(W, 0), a.at(W, 0), COL.white, [[0, a.v], [0, b.v], [1, b.v], [1, a.v]]);
      for (const s of [-1, 1]) {
        const strip = (o1, u1, o2, u2, c, ins) => B.quad(a.at(o1 * s, u1), b.at(o1 * s, u1), b.at(o2 * s, u2), a.at(o2 * s, u2), c, null, ins);
        if (town) { strip(W, -.02, W, .13, COL.curb, a.at((W + 1) * s, 0)); strip(W, .13, W + .2, .13, COL.curb); strip(W + .2, .13, W + 1.9, .13, COL.walk); strip(W + 1.9, .13, W + 2.3, -.5, COL.walk); }
        else E.quad(a.at(W * s, -.01), b.at(W * s, -.01), b.at((W + 1.5) * s, -.42), a.at((W + 1.5) * s, -.42), COL.white, [[0, a.v * 5], [0, b.v * 5], [.75, b.v * 5], [.75, a.v * 5]]);
      }
    }
    if (town && i % 4 === 0) { // lampadaires
      const c = cut(0), s = i % 8 ? 1 : -1, o = (ROAD_W + 1.5) * s, bar = (p, q, r) => { for (let e = 0; e < 5; e++) { const f = e * 1.2566, g = f + 1.2566, w = (P, h) => [P[0] + Math.cos(h) * r, P[1], P[2] + Math.sin(h) * r]; B.quad(w(p, f), w(p, g), w(q, g), w(q, f), COL.pole, null, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]); } };
      bar(c.at(o, .1), c.at(o, 5.6), .06); const e = c.at(o - 1 * s, 5.75); bar(c.at(o, 5.5), e, .045); B.quad([e[0] - .22, e[1] - .06, e[2] - .22], [e[0] + .22, e[1] - .06, e[2] - .22], [e[0] + .22, e[1] - .06, e[2] + .22], [e[0] - .22, e[1] - .06, e[2] + .22], COL.lamp);
    }
  }
  return [A.out('road', false), B.out('plain', false), E.out('verge', false)];
}

function water(t, list) {
  const g = new Geo();
  for (const w of list) {
    const all = [w.ring, ...w.holes], flat = all.flat(), V = r => r.map(q => new THREE.Vector2(q[0], q[1])); let f; try { f = THREE.ShapeUtils.triangulateShape(V(w.ring), w.holes.map(V)); } catch { continue; }
    const P = flat.map(q => [q[0], (q[2] > -50 ? q[2] : heightIn(t, q[0], q[1])) + .3, q[1]]);
    for (const k of f) { const c = [(P[k[0]][0] + P[k[1]][0] + P[k[2]][0]) / 3, (P[k[0]][2] + P[k[1]][2] + P[k[2]][2]) / 3]; if (c[0] < 0 || c[1] < 0 || c[0] >= TILE || c[1] >= TILE) continue; g.tri(P[k[0]], P[k[1]], P[k[2]], COL.white); }
  }
  return [g.out('water', false)];
}

const WALL = ['#f3ead6', '#ecdcc0', '#f8f3e8', '#e6c9a6', '#efd9c0', '#e9e4da', '#dcb596'].map(lin), SLATE = ['#5d6875', '#6b7682', '#545d69'].map(lin), TILES = ['#a9553a', '#b9654a', '#96503a'].map(lin);
function houses(t, list) {
  const W = [new Geo(), new Geo(), new Geo()], Rf = new Geo(), Pl = new Geo();
  for (const b of list) {
    const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2; if (cx < 0 || cz < 0 || cx >= TILE || cz >= TILE) continue;
    const p = simplify(b.ring, 1), s = Math.abs(area(p)); if (s < 18) continue;
    const d = t.near.length ? closest(t.near, t.x + cx, t.z + cz)[0] : 999; if (d > 420 && s < 120) continue;
    if (t.near.length && d < 80 && p.some(q => closest(t.near, t.x + q[0], t.z + q[1])[0] < ROAD_W + 1.4)) continue;
    const hs = p.map(q => heightIn(t, q[0], q[1])), y0 = Math.min(...hs) - .6, H = Math.max(2.4, b.p.hauteur || 5), y1 = Math.max(...hs) + H;
    const r = rnd(t.x + cx, t.z + cz), r2 = rnd(cz, cx), big = s > 420 || H > 12, style = big ? 2 : r2 > .72 ? 1 : 0, wall = style === 1 ? WALL[2] : pick(WALL, r), roof = r2 > .4 ? pick(SLATE, r) : pick(TILES, r), G = W[style], sg = area(p) > 0 ? 1 : -1;
    const base = Math.max(...hs), fl = Math.max(1, Math.round(H / 2.9));
    for (let i = 0; i < p.length; i++) {
      const a = p[i], c = p[(i + 1) % p.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, ref = [(a[0] + c[0]) / 2 - sg * (c[1] - a[1]) / l, (y0 + y1) / 2, (a[1] + c[1]) / 2 + sg * (c[0] - a[0]) / l];
      const n = l < 2.6 || s < 30 ? 0 : Math.max(1, Math.round(l / 3.4)), P = (q, y) => [q[0], y, q[1]];
      G.quad(P(a, y0), P(c, y0), P(c, base), P(a, base), wall, null, ref);
      G.quad(P(a, base), P(c, base), P(c, y1), P(a, y1), wall, n ? [[0, 0], [n, 0], [n, fl], [0, fl]] : null, ref);
    }
    // Toit : deux pans si le plan est proche d'un rectangle, sinon quatre pans ou terrasse
    let bi = 0, bl = 0; for (let i = 0; i < p.length; i++) { const c = p[(i + 1) % p.length], l = Math.hypot(c[0] - p[i][0], c[1] - p[i][1]); if (l > bl) { bl = l; bi = i; } }
    const q0 = p[bi], q1 = p[(bi + 1) % p.length], ux = (q1[0] - q0[0]) / bl, uz = (q1[1] - q0[1]) / bl; let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
    for (const q of p) { const a = q[0] * ux + q[1] * uz, c = -q[0] * uz + q[1] * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, c); b1 = Math.max(b1, c); }
    const fill = s / ((a1 - a0) * (b1 - b0)), X = (a, c, y) => [a * ux - c * uz, y, a * uz + c * ux];
    if (fill > .8 && s < 900) {
      const long = a1 - a0 >= b1 - b0, Y = long ? X : (a, c, y) => X(c, a, y); let [m0, m1, n0, n1] = long ? [a0, a1, b0, b1] : [b0, b1, a0, a1];
      const o = .45, w = (n1 - n0) / 2, rh = y1 + Math.min(6.5, w * (big ? .55 : .85)), mid = (n0 + n1) / 2, dr = o * (rh - y1) / w, hip = r > .6 ? Math.min((m1 - m0) * .3, w * .8) : 0, L = (m1 - m0) / 2.4, S = Math.hypot(w, rh - y1) / 2.4, ins = Y((m0 + m1) / 2, mid, y1 - 1);
      const e0 = Y(m0 - o, n0 - o, y1 - dr), e1 = Y(m1 + o, n0 - o, y1 - dr), f0 = Y(m0 - o, n1 + o, y1 - dr), f1 = Y(m1 + o, n1 + o, y1 - dr), k0 = Y(m0 - (hip ? -hip : o), mid, rh), k1 = Y(m1 + (hip ? -hip : o), mid, rh), h = hip / 2.4;
      Rf.quad(e0, e1, k1, k0, roof, [[0, 0], [L, 0], [L - h, S], [h, S]], ins); Rf.quad(f0, f1, k1, k0, roof, [[0, 0], [L, 0], [L - h, S], [h, S]], ins);
      if (hip) { Rf.tri(e0, f0, k0, roof, [[0, 0], [w / 1.2, 0], [w / 2.4, S]], ins); Rf.tri(e1, f1, k1, roof, [[0, 0], [w / 1.2, 0], [w / 2.4, S]], ins); }
      else for (const m of [m0, m1]) G.tri(Y(m, n0, y1), Y(m, n1, y1), Y(m, mid, rh), wall, null, ins);
      if (s > 45) { // cheminée
        const m = m0 + (m1 - m0) * (.22 + r * .5), c = [[m - .35, mid - .3], [m + .35, mid - .3], [m + .35, mid + .3], [m - .35, mid + .3]], top = rh + 1, cc = Y(m, mid, rh);
        for (let i = 0; i < 4; i++) Pl.quad(Y(...c[i], rh - 1), Y(...c[(i + 1) % 4], rh - 1), Y(...c[(i + 1) % 4], top), Y(...c[i], top), COL.brick, null, cc); Pl.quad(...c.map(v => Y(...v, top)), COL.curb);
      }
    } else {
      const V = p.map(q => new THREE.Vector2(q[0], q[1])), star = p.every((q, i) => { const n = p[(i + 1) % p.length]; return ((n[0] - q[0]) * (cx - q[1] * 0 - q[0]) * 0 + (n[0] - q[0]) * (cz - q[1]) - (n[1] - q[1]) * (cx - q[0])) * sg > 0; });
      if (star && s < 900) { // comble brisé : pan incliné puis sommet plat
        const rh = y1 + Math.min(4.5, Math.sqrt(s) * .28), I = p.map(q => [cx + (q[0] - cx) * .5, rh, cz + (q[1] - cz) * .5]);
        p.forEach((q, i) => { const j = (i + 1) % p.length, l = Math.hypot(p[j][0] - q[0], p[j][1] - q[1]) / 2.4; Rf.quad([q[0], y1, q[1]], [p[j][0], y1, p[j][1]], I[j], I[i], roof, [[0, 0], [l, 0], [l * .75, 1.6], [l * .25, 1.6]], [cx, y1 - 2, cz]); });
        for (const k of THREE.ShapeUtils.triangulateShape(V, [])) Rf.tri(I[k[0]], I[k[1]], I[k[2]], roof, null);
      } else for (const k of THREE.ShapeUtils.triangulateShape(V, [])) Pl.tri(...k.map(i => [p[i][0], y1, p[i][1]]), COL.walk);
    }
  }
  return [...W.map((g, i) => g.out('wall' + i, true)), Rf.out('roof', true), Pl.out('plain', true)];
}

const linCache = new Map(), linOf = h => { if (!linCache.has(h)) linCache.set(h, lin(h)); return linCache.get(h); };
function plant(kind, list) {
  if (!list.length) return null; const n = list.length, m = new Float32Array(n * 16), c = new Float32Array(n * 3), p = new Float32Array(n * 3); let big = 0;
  list.forEach((q, i) => { const f = q[3] * 6.283, C = Math.cos(f), S = Math.sin(f), w = q[4], h = q[5]; m.set([C * w, 0, -S * w, 0, 0, h, 0, 0, S * w, 0, C * w, 0, q[0], q[1], q[2], 1], i * 16); c.set(linOf(q[6] || 0xffffff), i * 3); p.set([q[0], q[1], q[2]], i * 3); big = Math.max(big, w, h); });
  const s = sphere(p); s[3] += big * 1.4; return { kind, m, c, s, cast: true };
}
function vegetation(t, v) {
  const inside = (l, x, z) => l.some(p => x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1 && pip(p.ring, x, z)), rich = t.trees > 80, L = { chene: [], hetre: [], pin: [], haie: [] }, tints = [0xffffff, 0xf0f5dc, 0xdfeccf, 0xfff3cf, 0xe6f0e0];
  const ok = (x, z, gap) => x >= 0 && z >= 0 && x < TILE && z < TILE && !(t.near.length && closest(t.near, t.x + x, t.z + z)[0] < gap) && !inside(v.bat, x, z), max = t.trees; let n = 0;
  const tree = (x, z, low) => { if (n >= max || !ok(x, z, ROAD_W + 3.6)) return; const far = t.near.length ? closest(t.near, t.x + x, t.z + z)[0] : 999; if (far > 160 && rnd(x + 9, z) > (far > 400 ? .3 : .55)) return; n++; const r = rnd(t.x + x, t.z + z), q = rnd(z + 5, x), h = (low ? 5 : 8) + r * 6; L[q > .87 ? 'pin' : q > .5 ? 'hetre' : 'chene'].push([x, heightIn(t, x, z), z, r, h * (1 + (q - .5) * .3), h, pick(tints, rnd(x, z))]); };
  for (const p of v.veg) if (/haie/i.test(p.p.nature || '')) { let acc = 0; const step = rich ? 2.6 : 4.5;
    for (let i = 0; i < p.ring.length; i++) { const a = p.ring[i], b = p.ring[(i + 1) % p.ring.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (; acc < l; acc += step) { const x = a[0] + (b[0] - a[0]) * acc / l, z = a[1] + (b[1] - a[1]) * acc / l, r = rnd(t.x + x, t.z + z); if (r > .93) tree(x, z, true); else if (L.haie.length < 220 && ok(x, z, ROAD_W + 2.4)) L.haie.push([x, heightIn(t, x, z) - .15, z, r, 1.5 + r * .7, 1.8 + r * 1.1, pick(tints, r)]); } acc -= l; } }
  const G = rich ? 9 : 13;
  for (let z = G / 2; z < TILE; z += G) for (let x = G / 2; x < TILE; x += G) { const px = x + (rnd(t.x + x, t.z + z) - .5) * G, pz = z + (rnd(z, x) - .5) * G; if (inside(v.veg, px, pz) && (n < max * .6 || rnd(px, pz) > .5)) tree(px, pz); }
  for (const h of t.houses) { const r = rnd(h[0], h[1]); if (r > .55) { const a = r * 40, x = h[0] + Math.cos(a) * 12, z = h[1] + Math.sin(a) * 12; if (r > .85) tree(x, z, true); else if (ok(x, z, ROAD_W + 3.2)) L.haie.push([x, heightIn(t, x, z) - .1, z, r, 1 + r * .5, 1 + r * .6, pick(tints, r)]); } }
  return Object.keys(L).map(k => plant(k, L[k]));
}

if (typeof window === 'undefined') self.onmessage = e => handle(e.data, (m, tr) => self.postMessage(m, tr));
