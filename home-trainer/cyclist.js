// Cyclistes 3D : volumes lisses générés par le code, jambes animées par cinématique inverse.
// Repère du vélo : x = avant, y = haut, z = droite. Origine au sol, entre les roues.
import * as THREE from './vendor/three.module.min.js';

export const LOOKS = {
  tri: { name: 'Triathlète', maillot: '#d6127e', short: '#1b2430', casque: '#f7f7f5', velo: '#16a3b8', peau: '#dba27c', hat: 'aero', w: 1, motif: 'cotes', bande: '#ffffff' },
  route: { name: 'Routier', maillot: '#1f62d0', short: '#15181d', casque: '#f2c230', velo: '#e23b2e', peau: '#f0c6a4', hat: 'road', w: 1.05, motif: 'bande', bande: '#f2c230' },
  grimpeur: { name: 'Grimpeur', maillot: '#f6f6f2', short: '#a80f26', casque: '#c8102e', velo: '#2b2f36', peau: '#8a5a3c', hat: 'road', w: .9, motif: 'epaules', bande: '#c8102e' },
  retro: { name: 'Rétro', maillot: '#2f7d4f', short: '#22252b', casque: '#f4e9cf', velo: '#d99a2b', peau: '#c98f68', hat: 'cap', w: 1.1, motif: 'cerceaux', bande: '#f4e9cf' }
};
export const SKINS = ['#fbe0cc', '#f0c6a4', '#dba27c', '#c98f68', '#a87048', '#8a5a3c', '#64402b', '#3f281c'];

const POSE = { // épaule, coude, main
  '0.25': { sh: [.27, 1.25], el: [.39, .985, .12], ha: [.67, 1.05, .055] },
  '0.32': { sh: [.19, 1.36], el: [.35, 1.12, .225], ha: [.555, .985, .2] },
  '0.40': { sh: [.10, 1.43], el: [.27, 1.17, .23], ha: [.43, .985, .13] }
};
const HIP = [-.2, 1.0], BB = [-.08, .28], R = .335, L1 = .45, L2 = .44, CR = .172;
const V3 = THREE.Vector3;

// Volume lisse le long d'une ligne : points [x, y, z, demi-largeur, demi-épaisseur]
function loft(pts, seg = 14, sub = 4) {
  const cr = (a, b, c, d, t) => .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  const rings = [], n = pts.length;
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sub + (i === n - 2 ? 1 : 0); k++) {
    const p = j => pts[Math.max(0, Math.min(n - 1, j))];
    rings.push([0, 1, 2, 3, 4].map(c => { const v = cr(p(i - 1)[c], p(i)[c], p(i + 1)[c], p(i + 2)[c], k / sub); return c > 2 ? Math.max(.0015, v) : v; }));
  }
  const pos = [], idx = [], uv = [], m = rings.length;
  for (let i = 0; i < m; i++) {
    const a = rings[Math.max(0, i - 1)], b = rings[Math.min(m - 1, i + 1)], T = new V3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const S = new V3(0, 0, 1).addScaledVector(T, -T.z); if (S.length() < .2) S.set(1, 0, 0).addScaledVector(T, -T.x); S.normalize();
    const N = new V3().crossVectors(T, S), r = rings[i];
    for (let k = 0; k < seg; k++) {
      const f = k / seg * Math.PI * 2, c = Math.cos(f) * r[3], s = Math.sin(f) * r[4];
      pos.push(r[0] + S.x * c + N.x * s, r[1] + S.y * c + N.y * s, r[2] + S.z * c + N.z * s); uv.push(k / seg, i / (m - 1));
      if (i < m - 1) { const q = (k + 1) % seg, A = i * seg + k, B = i * seg + q; idx.push(A, B, B + seg, A, B + seg, A + seg); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
const tube = (a, b, r, r2 = r, flat = 1) => { const p = (t, k) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (a[2] || 0) + ((b[2] || 0) - (a[2] || 0)) * t, k, k * flat]; return loft([p(0, r), p(.5, (r + r2) / 2), p(1, r2)], 10, 1); };
const ball = (x, y, z, a, b, c, s = 18) => new THREE.SphereGeometry(1, s, Math.round(s * .7)).scale(a, b, c).translate(x, y, z);

// Fusionne des pièces colorées en une seule géométrie. La couleur peut dépendre de (v, u) le long de la pièce.
class Kit {
  constructor() { this.p = []; this.n = []; this.c = []; }
  add(geo, color) {
    const g = geo.index ? geo.toNonIndexed() : geo, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, cache = {};
    const col = h => cache[h] || (cache[h] = new THREE.Color(h));
    for (let i = 0; i < P.count; i += 3) {
      const h = typeof color === 'function' ? color((U.getY(i) + U.getY(i + 1) + U.getY(i + 2)) / 3, U.getX(i)) : color, c = col(h);
      for (let k = i; k < i + 3; k++) { this.p.push(P.getX(k), P.getY(k), P.getZ(k)); this.n.push(N.getX(k), N.getY(k), N.getZ(k)); this.c.push(c.r, c.g, c.b); }
    }
    return this;
  }
  mesh(mat) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; return m;
  }
}
const cloth = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .72 });
const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .32, metalness: .15 });
const BLACK = '#1c1e23', GREY = '#a9afb8', SHOE = '#f3f3ef';

let blobMat = null; // ombre simple sous le vélo quand les ombres portées sont coupées
function blob() {
  if (blobMat) return blobMat;
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 2, 32, 32, 32); g.addColorStop(0, 'rgba(0,0,0,.6)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return blobMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
}
export class Cyclist {
  firstPerson(on) { if (this.hide) for (const m of this.hide) m.visible = !on; }
  constructor() { this.group = new THREE.Group(); this.group.matrixAutoUpdate = false; this.key = ''; }
  set(look, pos) {
    const key = JSON.stringify(look) + pos; if (key === this.key) return; this.key = key;
    this.dispose(); this.build(look, POSE[pos] || POSE['0.32'], pos === '0.25');
  }
  dispose() { this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); }); this.group.clear(); }
  build(k, P, aero) {
    const G = this.group, w = k.w, bike = new Kit(), body = new Kit(), arms = new Kit(), head = new Kit(), c = k.velo;
    // --- Cadre
    const seat = [-.215, .8], ht = [.355, .87], hb = [.385, .73];
    bike.add(tube(BB, seat, .019, .017, 1.5), c).add(tube(seat, ht, .017, .02, 1.3), c).add(tube(BB, hb, .025, .023, 1.5), c).add(tube(hb, ht, .025, .024), c);
    for (const s of [-1, 1]) {
      bike.add(tube([-.52, R, .06 * s], [BB[0], BB[1], .035 * s], .01, .013), c).add(tube([-.52, R, .06 * s], [-.19, .74, .02 * s], .008, .009), c);
      bike.add(loft([[.385, .72, .045 * s, .012, .018], [.43, .52, .05 * s, .011, .017], [.5, R, .055 * s, .008, .01]], 10, 3), c);
      // cintre et cocottes
      bike.add(loft([[.45, .955, 0, .014, .014], [.45, .955, .16 * s, .014, .014], [.48, .955, .2 * s, .014, .014], [.545, .945, .2 * s, .015, .016], [.565, .88, .205 * s, .014, .014], [.53, .815, .21 * s, .014, .014], [.45, .81, .215 * s, .014, .014]], 9, 4), BLACK);
      bike.add(loft([[.53, .955, .2 * s, .012, .014], [.58, .985, .2 * s, .016, .02], [.605, 1.02, .2 * s, .012, .014], [.607, 1.03, .2 * s, .002, .002]], 9, 3), BLACK).add(tube([.6, .99, .2 * s], [.585, .85, .205 * s], .006, .006), GREY);
      if (aero) bike.add(loft([[.4, .97, .1 * s, .012, .012], [.58, .985, .07 * s, .012, .012], [.7, 1.02, .055 * s, .013, .013], [.76, 1.06, .055 * s, .012, .012]], 9, 3), BLACK).add(ball(.4, .975, .115 * s, .05, .012, .04, 10), BLACK);
    }
    bike.add(tube(hb, [.35, .935], .021, .018), BLACK).add(tube([.35, .93], [.45, .955], .017, .016), BLACK).add(tube(seat, [-.24, .925], .013, .013, 1.6), BLACK);
    bike.add(loft([[-.385, .95, 0, .02, .012], [-.36, .955, 0, .068, .024], [-.27, .945, 0, .055, .022], [-.17, .942, 0, .022, .018], [-.09, .935, 0, .016, .014], [-.08, .93, 0, .004, .004]], 14, 4), BLACK);
    bike.add(tube([.06, .43], [.17, .55], .035, .035), k.bande).add(tube([.17, .55], [.19, .572], .018, .016), BLACK); // bidon
    bike.add(new THREE.TorusGeometry(.047, .008, 6, 20).translate(-.52, R, .045), GREY);
    bike.add(tube([-.52, R + .047, .047], [BB[0], BB[1] + .092, .06], .004), BLACK).add(tube([-.52, R - .047, .047], [BB[0], BB[1] - .092, .06], .004), BLACK);
    G.add(bike.mesh(paint));
    // --- Roues
    this.wheels = [-.52, .5].map(x => {
      const a = new Kit().add(new THREE.TorusGeometry(R - .013, .0135, 10, 48), BLACK).add(new THREE.CylinderGeometry(1, 1, 1, 48, 1, true).rotateX(Math.PI / 2).scale(R - .022, R - .022, .022), '#30343b');
      a.add(new THREE.RingGeometry(R - .062, R - .02, 48).translate(0, 0, .011), '#30343b').add(new THREE.RingGeometry(R - .062, R - .02, 48).rotateY(Math.PI).translate(0, 0, -.011), '#30343b');
      a.add(new THREE.CylinderGeometry(.02, .02, .1, 12).rotateX(Math.PI / 2), GREY);
      for (let i = 0; i < 18; i++) { const t = i / 18 * Math.PI * 2, s = i % 2 ? .03 : -.03; a.add(tube([0, 0, s], [Math.cos(t) * (R - .06), Math.sin(t) * (R - .06), 0], .0022), '#cfd4da'); }
      for (const s of [0, Math.PI]) a.add(ball(Math.cos(s) * (R - .041), Math.sin(s) * (R - .041), 0, .03, .012, .0135, 8), c);
      const m = a.mesh(paint); m.material = paint; m.position.set(x, R, 0); G.add(m); return m;
    });
    // --- Pédalier
    const cr = new Kit().add(new THREE.TorusGeometry(.092, .007, 6, 32).translate(0, 0, .06), GREY).add(ball(0, 0, 0, .025, .025, .07, 10), BLACK);
    for (let i = 0; i < 5; i++) { const a = i / 5 * 6.283; cr.add(tube([0, 0, .06], [Math.cos(a) * .09, Math.sin(a) * .09, .06], .009), BLACK); }
    cr.add(tube([0, 0, .075], [CR, 0, .085], .014, .011), BLACK).add(tube([0, 0, -.075], [-CR, 0, -.085], .014, .011), BLACK);
    this.crank = cr.mesh(paint); this.crank.position.set(BB[0], BB[1], 0); G.add(this.crank);
    // --- Buste
    const [sx, sy] = P.sh, dx = sx - HIP[0], dy = sy - HIP[1], l = Math.hypot(dx, dy), nx = -dy / l, ny = dx / l;
    const on = (t, o, rs, rt) => [HIP[0] + dx * t + nx * o, HIP[1] + dy * t + ny * o, 0, rs * w, rt * w];
    const jersey = (v, u) => {
      if (v < .27) return k.short;
      if (k.motif === 'bande') return v > .55 && v < .66 ? k.bande : k.maillot;
      if (k.motif === 'cerceaux') return (v > .42 && v < .5) || (v > .58 && v < .66) || (v > .74 && v < .8) ? k.bande : k.maillot;
      if (k.motif === 'epaules') return v > .72 ? k.bande : k.maillot;
      if (k.motif === 'cotes') return (u < .07 || u > .93 || (u > .43 && u < .57)) && v < .7 ? k.bande : k.maillot;
      return k.maillot;
    };
    body.add(loft([on(-.2, -.02, .03, .03), on(-.15, 0, .13, .09), on(.02, .015, .168, .122), on(.28, .035, .146, .108), on(.55, .05, .152, .112), on(.8, .035, .182, .112), on(.96, .012, .178, .088), on(1.06, .0, .1, .066), on(1.1, 0, .05, .045)], 28, 6), jersey);
    // --- Bras
    for (const s of [-1, 1]) {
      const [ex, ey, ez] = P.el, [hx, hy, hz] = P.ha, z0 = .158 * w, mid = (a, b, t) => a + (b - a) * t;
      const arm = [[sx - .02, sy + .012, z0 * s * .8, .03, .03], [sx + .005, sy - .005, z0 * s, .06 * w, .064 * w], [mid(sx, ex, .45), mid(sy, ey, .45), mid(z0, ez, .5) * s, .049 * w, .052 * w], [ex, ey, ez * s, .037 * w, .038 * w], [mid(ex, hx, .3), mid(ey, hy, .3), mid(ez, hz, .3) * s, .038 * w, .039 * w], [mid(ex, hx, .85), mid(ey, hy, .85), mid(ez, hz, .85) * s, .024, .026], [hx, hy, hz * s, .022, .026]];
      arms.add(loft(arm, 14, 6), v => v < .33 ? (k.motif === 'epaules' ? k.bande : k.maillot) : v < .35 ? k.bande : k.peau);
      arms.add(ball(hx + .015, hy + .004, hz * s, .046, .03, .028, 12), k.peau).add(ball(hx + .035, hy - .02, hz * s, .03, .028, .03, 10), k.peau);
    }
    // --- Tête
    const hd = [sx + .135, sy + .155], hair = '#3a2a20', H = (g, col) => head.add(g.rotateZ(aero ? -.12 : -.05).translate(hd[0], hd[1], 0), col);
    head.add(loft([[sx - .0, sy + .0, 0, .062, .06], [sx + .05, sy + .06, 0, .054, .056], [hd[0] - .025, hd[1] - .05, 0, .052, .054]], 14, 4), k.peau);
    H(ball(0, .015, 0, .102, .112, .08, 22), k.peau); H(ball(.03, -.055, 0, .064, .062, .056, 16), k.peau); // crâne, mâchoire
    H(loft([[.092, .02, 0, .008, .008], [.108, -.012, 0, .013, .013], [.1, -.028, 0, .012, .008], [.09, -.03, 0, .003, .003]], 8, 3), k.peau); // nez
    H(ball(.083, -.062, 0, .012, .006, .022, 8), '#a65a4c');
    H(ball(-.03, .0, 0, .083, .085, .0835, 16), hair);
    for (const s of [-1, 1]) { H(ball(-.002, -.005, .081 * s, .018, .027, .009, 10), k.peau); H(tube([.07, .028, .072 * s], [-.02, .022, .087 * s], .004), BLACK); H(tube([.005, .02, .086 * s], [.035, -.1, .035 * s], .0035), BLACK); }
    H(new THREE.SphereGeometry(1, 20, 8, Math.PI * .5 + .55, Math.PI - 1.1, 1.2, .55).rotateY(Math.PI / 2 * 0).scale(-.112, .112, .092), '#20242c'); // verres (face avant)
    H(ball(.094, .024, 0, .016, .022, .058, 14), '#20242c');
    const Kc = k.casque;
    if (k.hat === 'cap') {
      H(new THREE.SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, Math.PI * .52).scale(.114, .108, .092).translate(-.006, .035, 0), Kc);
      H(loft([[.07, .055, 0, .07, .006], [.12, .06, 0, .066, .005], [.165, .045, 0, .045, .004], [.18, .038, 0, .012, .003]], 14, 4), Kc); H(ball(-.006, .1, 0, .115, .05, .012, 14), k.bande);
    } else {
      H(new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI * .54).scale(.142, .122, .104).translate(-.016, .032, 0), Kc);
      H(new THREE.TorusGeometry(1, .06, 8, 28).rotateX(Math.PI / 2).scale(.137, .1, .1).translate(-.016, .022, 0), k.hat === 'aero' ? Kc : BLACK);
      if (k.hat === 'aero') { H(loft([[-.02, .1, 0, .085, .045], [-.13, .075, 0, .078, .06], [-.23, .045, 0, .042, .036], [-.3, .025, 0, .012, .012], [-.31, .022, 0, .002, .002]], 18, 5), Kc); H(ball(-.06, .152, 0, .1, .006, .012, 12), k.maillot); }
      else for (const z of [-.056, -.02, .02, .056]) for (const x of [-.085, -.01, .055]) {
        const y = Math.sqrt(Math.max(0, 1 - (x / .142) ** 2 - (z / .104) ** 2)) * .122; H(ball(0, 0, 0, .029, .006, .009, 10).rotateZ(-x * 6.5).rotateX(z * 9).translate(x - .016, y + .031, z), BLACK);
      }
    }
    this.hide = [body.mesh(cloth), head.mesh(cloth)]; G.add(arms.mesh(cloth), ...this.hide);
    const spot = new THREE.Mesh(new THREE.PlaneGeometry(2.1, .75).rotateX(-Math.PI / 2).translate(-.05, .03, 0), blob()); spot.name = 'ombre'; G.add(spot); this.spot = spot;
    // --- Jambes
    this.legs = [-1, 1].map(s => {
      const z = .088 * s, th = new Kit().add(loft([[0, .05, 0, .04, .05], [0, .01, 0, .08 * w, .096 * w], [.004, -.12, 0, .079 * w, .094 * w], [.008, -.27, 0, .063 * w, .072 * w], [.004, -.39, 0, .052 * w, .056 * w], [0, -L1, 0, .05 * w, .053 * w], [0, -L1 - .045, 0, .025, .025]], 18, 5), v => v < .62 ? k.short : v < .65 ? k.bande : k.peau);
      const ca = new Kit().add(loft([[.006, .035, 0, .025, .028], [.006, 0, 0, .048 * w, .05 * w], [-.006, -.1, 0, .05 * w, .054 * w], [-.014, -.17, 0, .049 * w, .056 * w], [-.004, -.3, 0, .034 * w, .038 * w], [0, -.4, 0, .027, .032], [0, -L2 - .02, 0, .03, .034]], 16, 5), v => v > .72 ? (v < .755 ? k.maillot : SHOE) : k.peau);
      const fo = new Kit().add(loft([[-.075, -.035, 0, .012, .014], [-.06, -.032, 0, .031, .036], [.0, -.03, 0, .035, .04], [.07, -.055, 0, .04, .027], [.13, -.066, 0, .034, .019], [.155, -.068, 0, .012, .01]], 14, 4), SHOE).add(ball(.075, -.09, 0, .038, .008, .042, 10), BLACK);
      const o = { s, z, th: th.mesh(cloth), ca: ca.mesh(cloth), fo: fo.mesh(cloth) }; G.add(o.th, o.ca, o.fo); return o;
    });
    this.pose(0, 0);
  }
  pose(crank, wheel) {
    if (!this.legs) return;
    this.crank.rotation.z = -crank; for (const w of this.wheels) w.rotation.z = -wheel;
    for (const L of this.legs) {
      const a = -crank + (L.s > 0 ? 0 : Math.PI), tilt = -.12 - .16 * Math.cos(a + .6), px = BB[0] + Math.cos(a) * CR, py = BB[1] + Math.sin(a) * CR;
      const ax = px - .075 * Math.cos(tilt) - .1 * Math.sin(tilt), ay = py - .075 * Math.sin(tilt) + .1 * Math.cos(tilt); // cheville
      let dx = ax - HIP[0], dy = ay - HIP[1]; const h = Math.hypot(dx, dy), d = Math.min(h, L1 + L2 - .002); dx /= h; dy /= h;
      const k = (L1 * L1 - L2 * L2 + d * d) / (2 * d), o = Math.sqrt(Math.max(0, L1 * L1 - k * k)), kx = HIP[0] + dx * k - dy * o, ky = HIP[1] + dy * k + dx * o;
      L.th.position.set(HIP[0], HIP[1], L.z); L.th.rotation.z = Math.atan2(kx - HIP[0], HIP[1] - ky);
      L.ca.position.set(kx, ky, L.z); L.ca.rotation.z = Math.atan2(ax - kx, ky - ay);
      L.fo.position.set(ax, ay, L.z); L.fo.rotation.z = tilt;
    }
  }
}
