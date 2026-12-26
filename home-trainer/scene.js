// Vue 3D : relief, photos aériennes, bâtiments, végétation et eau de l'IGN (Géoplateforme), rendu three.js.
// Repère local en mètres : x = est, y = haut, z = sud. Chaque tuile a son propre repère.
import * as THREE from './vendor/three.module.min.js';
import { Cyclist, LOOKS, SKINS } from './cyclist.js?v=10';

const TILE = 256, CELLS = 32, CS = TILE / CELLS, STEP = 10, IGN = 'https://data.geopf.fr/';
const ROAD_W = 3.3, FLAT_IN = 15, FLAT_OUT = 38, HAZE = '#cfe2ea';
const VIEWS = ['Guidon', 'Derrière']; // toujours vers l'avant : inutile de charger ce qui est derrière
const PHONE = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
// Niveaux : distance d'affichage (m), netteté, ombres, photo du sol (px), arbres et herbes par tuile, densité du feuillage
const LEVELS = [
  { view: 340, dpr: .85, shadow: 0, px: 256, trees: 40, herb: 8, leaf: .4 }, { view: 440, dpr: 1.1, shadow: 0, px: 256, trees: 60, herb: 16, leaf: .55 },
  { view: 600, dpr: 1.35, shadow: 1024, px: 512, trees: 95, herb: 36, leaf: .8 }, { view: 800, dpr: 1.75, shadow: 2048, px: 512, trees: 120, herb: 60, leaf: 1 }];
let quality = '', Q = { ...LEVELS[PHONE ? 1 : 2] }, viewDist = Q.view;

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

// ---------- Textures dessinées ----------
function canvas(w, h, draw, opt = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = opt.data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = opt.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
function speckle(x, w, h, n, a, sizes = 2) { for (let i = 0; i < n; i++) { const v = Math.random() * 255 | 0; x.fillStyle = `rgba(${v},${v},${v},${a})`; const s = 1 + Math.random() * sizes; x.fillRect(Math.random() * w, Math.random() * h, s, s); } }
const texNoise = () => canvas(256, 256, (x, w, h) => {
  x.fillStyle = '#808080'; x.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) {
    const v = Math.random() < .5 ? 60 : 200, px = Math.random() * w, py = Math.random() * h, l = 3 + Math.random() * 7; x.strokeStyle = `rgba(${v},${v},${v},.22)`; x.lineWidth = 1 + Math.random();
    for (const ox of [0, w]) for (const oy of [0, h]) { x.beginPath(); x.moveTo(px - ox, py - oy); x.lineTo(px - ox + (Math.random() - .5) * 4, py - oy + l); x.stroke(); }
  }
}, { data: true });
const texRoad = () => canvas(256, 512, (x, w, h) => {
  x.fillStyle = '#62656a'; x.fillRect(0, 0, w, h); speckle(x, w, h, 16000, .07, .6);
  x.fillStyle = 'rgba(30,32,36,.10)'; x.fillRect(w * .16, 0, w * .13, h); x.fillRect(w * .36, 0, w * .1, h); x.fillRect(w * .55, 0, w * .1, h); x.fillRect(w * .72, 0, w * .13, h);
  x.fillStyle = 'rgba(244,243,236,.92)'; x.fillRect(w * .49, h * .1, w * .02, h * .3); // T1 : 3 m tous les 10 m
  x.fillStyle = 'rgba(244,243,236,.75)'; x.fillRect(w * .035, 0, w * .018, h); x.fillRect(w * .947, 0, w * .018, h);
});
const texVerge = () => canvas(128, 128, (x, w, h) => { // gravillons puis herbe rase
  const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#8b8777'); g.addColorStop(.22, '#7d8150'); g.addColorStop(.5, '#6c8040'); g.addColorStop(1, '#647a3a'); x.fillStyle = g; x.fillRect(0, 0, w, h);
  for (let i = 0; i < 1500; i++) { const p = Math.random() * w, v = Math.random() < .5; x.fillStyle = p < w * .22 ? (v ? 'rgba(200,195,180,.4)' : 'rgba(70,68,60,.35)') : v ? 'rgba(160,180,90,.4)' : 'rgba(50,70,25,.35)'; x.fillRect(p, Math.random() * h, 1.5, p < w * .22 ? 1.5 : 4); }
});
function wallBase(x, w, h) { x.fillStyle = '#f4f1ea'; x.fillRect(0, 0, w, h); speckle(x, w, h, 5000, .05, 3); }
function windowAt(x, l, t, w, h, shutter) {
  if (shutter) { x.fillStyle = shutter; x.fillRect(l - w * .52, t, w * .46, h); x.fillRect(l + w * 1.06, t, w * .46, h); x.fillStyle = 'rgba(0,0,0,.13)'; for (let i = 4; i < h; i += 7) { x.fillRect(l - w * .52, t + i, w * .46, 2); x.fillRect(l + w * 1.06, t + i, w * .46, 2); } }
  x.fillStyle = 'rgba(0,0,0,.2)'; x.fillRect(l - 5, t - 5, w + 10, h + 8); x.fillStyle = '#ffffff'; x.fillRect(l - 4, t - 3, w + 8, h + 6);
  const g = x.createLinearGradient(0, t, 0, t + h); g.addColorStop(0, '#50687a'); g.addColorStop(1, '#92b0c0'); x.fillStyle = g; x.fillRect(l, t, w, h);
  x.fillStyle = '#ffffff'; x.fillRect(l + w / 2 - 2, t, 4, h); x.fillRect(l, t + h * .36, w, 3); x.fillStyle = '#d6d0c4'; x.fillRect(l - 8, t + h + 3, w + 16, 6);
}
const texWalls = [
  () => canvas(256, 256, (x, w, h) => { wallBase(x, w, h); windowAt(x, 96, 74, 64, 104, '#8fa6ad'); }),
  () => canvas(256, 256, (x, w, h) => { // colombages normands
    wallBase(x, w, h); x.fillStyle = '#7b5a41'; x.fillRect(0, 0, w, 13); x.fillRect(0, h - 13, w, 13);
    for (const p of [0, 40, 78, 170, 208, 248]) x.fillRect(p, 0, 9, h);
    x.strokeStyle = '#7b5a41'; x.lineWidth = 9; x.beginPath(); x.moveTo(8, h - 8); x.lineTo(44, 120); x.moveTo(248, h - 8); x.lineTo(212, 120); x.stroke(); windowAt(x, 94, 76, 68, 98, null);
  }),
  () => canvas(256, 256, (x, w, h) => { wallBase(x, w, h); x.fillStyle = 'rgba(0,0,0,.08)'; x.fillRect(0, h - 12, w, 5); windowAt(x, 40, 62, 66, 130, null); windowAt(x, 150, 62, 66, 130, null); x.strokeStyle = '#59636b'; x.lineWidth = 3; for (let i = 30; i < 230; i += 9) { x.beginPath(); x.moveTo(i, 150); x.lineTo(i, 200); x.stroke(); } x.fillStyle = '#59636b'; x.fillRect(26, 148, 206, 5); })
];
const texRoof = () => canvas(256, 256, (x, w, h) => {
  x.fillStyle = '#dedede'; x.fillRect(0, 0, w, h);
  for (let r = 0; r < 16; r++) for (let c = -1; c < 17; c++) { const v = 175 + Math.random() * 80 | 0; x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(c * 16 + (r % 2) * 8, r * 16, 15, 15); x.fillStyle = 'rgba(0,0,0,.28)'; x.fillRect(c * 16 + (r % 2) * 8, r * 16 + 13, 16, 3); }
});
const texLeaf = () => canvas(256, 256, (x, w, h) => {
  x.clearRect(0, 0, w, h); x.fillStyle = '#fff'; x.fillRect(0, 0, 22, 22); // coin opaque, utilisé par le tronc
  for (let i = 0; i < 150; i++) {
    const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * 98, v = 150 + Math.random() * 105 | 0; x.save(); x.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); x.rotate(Math.random() * 6.28);
    x.fillStyle = `rgb(${v},${v},${v})`; x.beginPath(); x.ellipse(0, 0, 15, 7.5, 0, 0, 7); x.fill(); x.restore();
  }
}, { clamp: true });
const texGrass = () => canvas(256, 256, (x, w, h) => {
  x.clearRect(0, 0, w, h);
  for (let i = 0; i < 70; i++) {
    const b = 20 + Math.random() * 216, top = 20 + Math.random() * 130, lean = (Math.random() - .5) * 70, g = x.createLinearGradient(0, h, 0, top); g.addColorStop(0, '#8b8b8b'); g.addColorStop(1, '#ffffff'); x.fillStyle = g;
    x.beginPath(); x.moveTo(b - 4, h); x.quadraticCurveTo(b + lean * .3, (h + top) / 2, b + lean, top); x.quadraticCurveTo(b + lean * .3 + 5, (h + top) / 2, b + 5, h); x.fill();
  }
}, { clamp: true });

// ---------- Moteur ----------
const cv = document.getElementById('view3d'), infoEl = document.getElementById('info3d');
let infoTxt = null; function info(t) { if (t !== infoTxt) { infoTxt = t; infoEl.textContent = t; infoEl.hidden = !t; } }
let renderer = null;
try { renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' }); } catch (e) { console.error('[3D]', e); info('Vue 3D indisponible sur cet appareil (WebGL absent)'); }
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(52, 2, .25, 4000), time = { value: 0 };
scene.fog = new THREE.Fog(HAZE, 180, 930);
const SUN = new THREE.Vector3(-.55, .62, .5).normalize();
const lights = s => {
  const sun = new THREE.DirectionalLight('#fff0d2', 3.1); sun.position.copy(SUN).multiplyScalar(200);
  s.add(sun, sun.target, new THREE.HemisphereLight('#cfe6ff', '#8f9a66', 1.75)); return sun;
};
const sun = lights(scene);
let M = null, sky, sea;
const wind = m => { m.onBeforeCompile = s => {
  s.uniforms.uT = time;
  s.vertexShader = 'uniform float uT;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\nfloat wv=sin(uT*1.5+instanceMatrix[3][0]*.35+instanceMatrix[3][2]*.3+position.y*3.);transformed.x+=wv*.028*position.y;transformed.z+=wv*.018*position.y;\n#endif');
  s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);'); // éclairage doux, sans face arrière noire
}; return m; };

function setup() {
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .95;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .05;
  Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 10, far: 420 });
  const noise = texNoise();
  const ground = map => {
    const m = new THREE.MeshLambertMaterial({ map, color: map ? '#ffffff' : '#7f9a55' });
    m.onBeforeCompile = s => {
      s.uniforms.uN = { value: noise };
      s.vertexShader = 'varying vec3 vL;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvL=position;');
      s.fragmentShader = 'varying vec3 vL;uniform sampler2D uN;\n' + s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        vec3 c=diffuseColor.rgb; float l=dot(c,vec3(.3,.59,.11));
        c=mix(vec3(l),c,1.5)*1.12+vec3(.004,.008,.0);
        c+=(1.-smoothstep(.0,.13,l))*vec3(.062,.09,.03); l=dot(c,vec3(.3,.59,.11));
        float veg=smoothstep(.0,.035,c.g-max(c.r*.93,c.b*1.08));
        c=mix(c,vec3(.15,.25,.045)*(.5+l*3.4),veg*.65);
        float dist=length(vViewPosition);
        float n=texture2D(uN,vL.xz/4.).r*.55+texture2D(uN,vL.xz/32.).r*.45;
        c*=mix(1.,.45+n*1.1,.95*(1.-smoothstep(20.,260.,dist)));
        diffuseColor.rgb=c;`);
    }; m.customProgramCacheKey = () => 'sol'; return m;
  };
  const std = o => new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
  M = {
    ground, bare: ground(null), road: new THREE.MeshLambertMaterial({ map: texRoad(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), plain: std({}), verge: std({ map: texVerge() }), walls: texWalls.map(f => std({ map: f() })), roof: std({ map: texRoof() }),
    leaf: wind(std({ color: new THREE.Color(1.55, 1.5, 1.3), map: texLeaf(), alphaTest: .4, side: THREE.DoubleSide })), grass: wind(new THREE.MeshLambertMaterial({ map: texGrass(), alphaTest: .4, side: THREE.DoubleSide })),
    water: new THREE.MeshPhongMaterial({ color: '#4d97b0', specular: '#fff6dd', shininess: 90 })
  };
  M.water.onBeforeCompile = s => {
    s.uniforms.uT = time; s.vertexShader = 'varying vec2 vW;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xz;');
    s.fragmentShader = 'varying vec2 vW;uniform float uT;\n' + s.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nvec2 q=vW;vec3 wn=vec3(cos(q.x*.9+q.y*.4+uT*1.3)*.06+cos(q.x*.23-q.y*.31+uT*.7)*.05,1.,cos(q.y*1.1-q.x*.3+uT*1.1)*.06+cos(q.y*.27+q.x*.2-uT*.6)*.05);normal=normalize((viewMatrix*vec4(normalize(wn),0.)).xyz);');
  };
  sea = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000).rotateX(-Math.PI / 2), M.water); sea.visible = false; scene.add(sea);
  sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uT: time, uS: { value: SUN } }, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 d;uniform float uT;uniform vec3 uS;
      float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
      float fb(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
      void main(){vec3 v=normalize(d);float y=max(v.y,0.);
        vec3 c=mix(vec3(.812,.886,.918),vec3(.29,.55,.82),pow(smoothstep(0.,.62,y),.72));
        float s=max(dot(v,uS),0.);c+=vec3(1.,.86,.6)*(pow(s,9.)*.16+pow(s,700.)*.9);
        vec2 p=v.xz/(v.y+.16)*1.15+uT*.006;float k=fb(p*1.5),e=fb(p*1.5+uS.xz*.16);
        float a=smoothstep(.47,.74,k)*smoothstep(.015,.2,v.y);
        c=mix(c,mix(vec3(.76,.81,.87),vec3(1.,.99,.96),clamp(.62+(k-e)*5.,0.,1.)),a*.93);
        gl_FragColor=vec4(c,1.);}`
  })); sky.renderOrder = -1; sky.frustumCulled = false; scene.add(sky);
  applyQuality(); species();
}
function applyQuality() {
  viewDist = Q.view; scene.fog.near = viewDist * .3; scene.fog.far = viewDist - 15; sun.castShadow = Q.shadow > 0;
  if (Q.shadow && sun.shadow.mapSize.x !== Q.shadow) { sun.shadow.mapSize.set(Q.shadow, Q.shadow); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
}
// Mode automatique : si les images tardent, on réduit d'abord la netteté et la distance, puis les ombres.
const pace = []; let paceAt = 0;
function adapt(ms, now) {
  if (quality !== 'auto' || ms > 250) return; pace.push(ms); if (now - paceAt < 3000) return; paceAt = now;
  const m = pace.sort((a, b) => a - b)[Math.floor(pace.length * .6)]; pace.length = 0; if (m < 24) return;
  if (Q.view <= 300 && Q.dpr <= .65 && !Q.shadow) return;
  Q.view = Math.max(300, Q.view - 70); Q.dpr = Math.max(.65, Q.dpr * .85); if (m > 32 || Q.view < 480) Q.shadow = 0; applyQuality();
}

// ---------- Végétation ----------
let SP = null;
function species() {
  const make = (blobs, trunkH, trunkR, cards, size, top, bottom) => {
    cards = Math.max(9, Math.round(cards * Q.leaf)); size /= Math.pow(Q.leaf, .42);
    const P = [], N = [], U = [], C = [], v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(); let seed = 1; const R = () => rnd(seed++, 7.7);
    const T = lin(top), B = lin(bottom), bark = lin('#6d5440');
    for (const [cx, cy, cz, rx, ry, cone] of blobs) for (let i = 0; i < cards; i++) {
      const y = 1 - 2 * (i + .5) / cards, r = Math.sqrt(1 - y * y), f = i * 2.39996 + R(), sh = .72 + R() * .24; v.set(Math.cos(f) * r, y, Math.sin(f) * r);
      const k = cone ? (1 - (y + 1) / 2) * 1.15 + .08 : 1, ox = cx + (cone ? Math.cos(f) * k : v.x) * rx * sh, oy = cy + y * ry * sh, oz = cz + (cone ? Math.sin(f) * k : v.z) * rx * sh;
      a.set(R() - .5, R() - .5, R() - .5).cross(v).normalize(); b.crossVectors(v, a).normalize(); const s = size * (.75 + R() * .5) * (cone ? .55 + k * .5 : 1);
      const q = (i1, j1) => [ox + (a.x * i1 + b.x * j1) * s, oy + (a.y * i1 + b.y * j1) * s, oz + (a.z * i1 + b.z * j1) * s];
      const Q = [q(-1, -1), q(1, -1), q(1, 1), q(-1, 1)], W = [[0, 0], [1, 0], [1, 1], [0, 1]], t = Math.max(0, Math.min(1, y * .5 + .5 + (R() - .5) * .3)), nn = v.clone().setY(v.y + .35).normalize();
      for (const j of [0, 1, 2, 0, 2, 3]) { P.push(...Q[j]); N.push(nn.x, nn.y, nn.z); U.push(.09 + W[j][0] * .82, .09 + W[j][1] * .82); C.push(...B.map((c, m) => c + (T[m] - c) * t)); }
    }
    for (let i = 0; i < 6 && trunkH; i++) {
      const g = i / 6 * 6.283, e = g + 6.283 / 6, p = (f, y, r) => [Math.cos(f) * r, y, Math.sin(f) * r], Q = [p(g, -.06, trunkR * 1.35), p(e, -.06, trunkR * 1.35), p(e, trunkH, trunkR * .7), p(g, trunkH, trunkR * .7)];
      for (const j of [0, 1, 2, 0, 2, 3]) { P.push(...Q[j]); const f = j === 0 || j === 3 ? g : e; N.push(Math.cos(f), 0, Math.sin(f)); U.push(.03, .97); C.push(...bark); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); return g;
  };
  SP = {
    chene: make([[0, .62, 0, .3, .27], [.17, .5, .08, .2, .17], [-.15, .52, -.1, .21, .18], [.02, .8, -.04, .2, .17]], .55, .028, 24, .13, '#8fb04a', '#3c5a26'),
    hetre: make([[0, .6, 0, .23, .36], [.08, .42, -.08, .19, .2]], .45, .022, 34, .12, '#a3bd55', '#46682a'),
    pin: make([[0, .58, 0, .24, .44, 1]], .3, .02, 64, .1, '#5f8a4a', '#28452a'),
    haie: make([[0, .45, 0, .62, .5], [.5, .4, .1, .5, .42]], 0, 0, 20, .33, '#86a548', '#39552a')
  };
  const g = new THREE.BufferGeometry(), P = [], N = [], U = [];
  for (const f of [0, 1.05, 2.1]) { const c = Math.cos(f) * .5, s = Math.sin(f) * .5, Q = [[-c, 0, -s], [c, 0, s], [c, 1, s], [-c, 1, -s]], W = [[0, 0], [1, 0], [1, 1], [0, 1]]; for (const j of [0, 1, 2, 0, 2, 3]) { P.push(...Q[j]); N.push(0, 1, 0); U.push(...W[j]); } }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); SP.herbe = g;
}
const dummy = new THREE.Object3D(), tint = new THREE.Color();
function plant(t, kind, list, mat, cast) {
  if (!list.length) return;
  const m = new THREE.InstancedMesh(SP[kind], mat, list.length);
  list.forEach((p, i) => { dummy.position.set(p[0], p[1], p[2]); dummy.rotation.set(0, p[3] * 6.283, 0); dummy.scale.set(p[4], p[5], p[4]); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, tint.setHex(p[6] || 0xffffff)); });
  m.castShadow = cast; m.receiveShadow = true; m.computeBoundingSphere(); t.stuff.add(m);
}

// ---------- Parcours ----------
let route = null, gen = 0; const tiles = new Map(), smoothDist = new Map();
const toLocal = (lat, lon) => [(lon - route.lon0) * route.kx, (route.lat0 - lat) * route.kz], toGeo = (x, z) => [route.lat0 - z / route.kz, route.lon0 + x / route.kx];
function at(dist) { // courbe lissée passant par les points espacés de 10 m
  const t = Math.max(0, Math.min(route.n - 1.0001, dist / STEP)), i = Math.floor(t), f = t - i, p = a => {
    const A = a[Math.max(0, i - 1)], B = a[i], C = a[i + 1], D = a[Math.min(route.n - 1, i + 2)];
    return .5 * (2 * B + (C - A) * f + (2 * A - 5 * B + 4 * C - D) * f * f + (3 * B - A - 3 * C + D) * f * f * f);
  };
  return [p(route.x), p(route.y), p(route.z)];
}
function smooth(a, r) { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) { let s = 0, c = 0; for (let k = Math.max(0, i - r); k <= Math.min(a.length - 1, i + r); k++) { s += a[k]; c++; } o[i] = s / c; } return o; }

async function setCourse(pts, ele) { // pts : [lat, lon] tous les 10 m
  const g = ++gen; for (const k of [...tiles.keys()]) dropTile(k); smoothDist.clear(); route = null;
  if (!renderer || pts.length < 3) return;
  const lat0 = pts[0][0], lon0 = pts[0][1], r = { n: pts.length, lat0, lon0, kz: 111195, kx: 111195 * Math.cos(lat0 * Math.PI / 180) };
  r.x = smooth(pts.map(p => (p[1] - lon0) * r.kx), 1); r.z = smooth(pts.map(p => (lat0 - p[0]) * r.kz), 1); r.y = smooth(Array.from(ele), 2);
  r.dup = new Uint8Array(r.n); const grid = new Map(); // portions déjà parcourues : une seule chaussée dessinée
  for (let i = 0; i < r.n; i++) {
    const a = Math.floor(r.x[i] / 10), b = Math.floor(r.z[i] / 10);
    for (let u = -1; u < 2 && !r.dup[i]; u++) for (let v = -1; v < 2; v++) for (const j of grid.get((a + u) + ',' + (b + v)) || []) if (i - j > 20 && !r.dup[j] && Math.hypot(r.x[i] - r.x[j], r.z[i] - r.z[j]) < 5.2) r.dup[i] = 1;
    const k = a + ',' + b; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i);
  }
  info('Chargement du décor IGN…');
  try { // altitude IGN de la route, pour qu'elle épouse le relief affiché
    const all = [];
    for (let i = 0; i < pts.length; i += 4000) {
      const part = pts.slice(i, i + 4000), res = await fetch(IGN + 'altimetrie/1.0/calcul/alti/rest/elevation.json', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ lon: part.map(p => p[1].toFixed(6)).join('|'), lat: part.map(p => p[0].toFixed(6)).join('|'), resource: 'ign_rge_alti_wld', delimiter: '|', zonly: 'true' })
      });
      if (!res.ok) throw new Error('altimétrie ' + res.status); all.push(...(await res.json()).elevations);
    }
    if (all.length === pts.length && all.every(z => z > -100)) r.y = smooth(all, 3);
  } catch (e) { console.warn('[3D] profil IGN indisponible, altitude du GPX utilisée', e); }
  if (g === gen) { r.signs = findSigns(r); route = r; }
}

// ---------- Tuiles IGN ----------
let active = 0; const queue = [];
const get = (url, type) => new Promise((ok, ko) => { queue.push({ url, type, ok, ko }); pump(); });
function pump() {
  while (active < 6 && queue.length) {
    const q = queue.shift(); active++;
    fetch(q.url, { signal: AbortSignal.timeout(25000) }).then(r => { if (!r.ok) throw new Error('IGN ' + r.status); return r[q.type](); }).then(q.ok, q.ko).finally(() => { active--; pump(); });
  }
}
// Une seule étape de construction à la fois, espacée, pour ne pas bloquer l'image
let napQ = Promise.resolve(); const nap = () => napQ = napQ.then(() => new Promise(r => setTimeout(r, 24)));
function clean(g) { g.traverse(o => { if (o.isInstancedMesh) o.dispose(); else if (o.geometry) o.geometry.dispose(); }); g.clear(); }
function dropTile(k) {
  const t = tiles.get(k); if (!t) return; tiles.delete(k); clean(t.stuff); if (t.land) t.land.geometry.dispose();
  if (t.mat) { t.mat.map.dispose(); t.mat.dispose(); } scene.remove(t.group);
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
const NB = CELLS + 3; // grille de hauteurs avec une rangée de marge, pour des normales sans couture
async function loadTile(key, tx, tz) {
  const g = gen, t = { x: tx * TILE, z: tz * TILE, group: new THREE.Group(), stuff: new THREE.Group() };
  t.group.position.set(t.x, 0, t.z); t.group.add(t.stuff); scene.add(t.group); tiles.set(key, t);
  const alive = () => g === gen && tiles.get(key) === t, box = m => { const a = toGeo(t.x - m, t.z + TILE + m), b = toGeo(t.x + TILE + m, t.z - m); return `${a[0]},${a[1]},${b[0]},${b[1]}`; };
  const wms = (layer, size, m, fmt) => `${IGN}wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=&CRS=EPSG:4326&BBOX=${box(m)}&WIDTH=${size}&HEIGHT=${size}&FORMAT=${encodeURIComponent(fmt)}`;
  const px = Q.px, photo = get(wms('ORTHOIMAGERY.ORTHOPHOTOS', px, 0, 'image/jpeg'), 'blob').then(b => createImageBitmap(b)); photo.catch(() => {});
  try {
    const buf = await get(wms('ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES', NB, CS * 1.5, 'image/x-bil;bits=32'), 'arrayBuffer');
    if (buf.byteLength !== NB * NB * 4) throw new Error('relief inattendu'); t.raw = Float32Array.from(new Float32Array(buf), v => v > -100 && v < 5000 ? v : 0);
  } catch (e) { t.failed = performance.now(); console.warn('[3D] relief', e); }
  if (!alive()) return;
  await nap(); if (!alive()) return; t.near = nearRoute(t); terrain(t); road(t, null);
  const wfs = (type, props) => get(`${IGN}wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&OUTPUTFORMAT=application/json&SRSNAME=EPSG:4326&TYPENAMES=BDTOPO_V3:${type}&PROPERTYNAME=${props}&BBOX=${box(0)},urn:ogc:def:crs:EPSG::4326`, 'json');
  photo.then(bmp => {
    if (!alive()) { bmp.close(); return; }
    const x = new THREE.Texture(bmp); x.flipY = false; x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = 8; x.needsUpdate = true; t.mat = M.ground(x); t.land.material = t.mat;
  }).catch(e => console.warn('[3D] photo aérienne', e));
  if (t.failed) return;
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
  await nap(); if (!alive()) return; const v = { bat: rings(bat), veg: rings(veg), eau: rings(eau) }; await nap(); if (!alive()) return;
  clean(t.stuff); t.houses = v.bat.map(b => [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2]);
  road(t, i => { const x = route.x[i] - t.x, z = route.z[i] - t.z; let n = 0; for (const h of t.houses) if (Math.abs(h[0] - x) < 42 && Math.abs(h[1] - z) < 42 && ++n > 4) return true; return false; });
  water(t, v.eau); signs(t); await nap(); if (!alive()) return; houses(t, v.bat); await nap(); if (!alive()) return; vegetation(t, v); t.full = true;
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
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(Q, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setIndex(I);
  t.land = new THREE.Mesh(g, M.bare); t.land.receiveShadow = true; t.group.add(t.land);
}
function heightIn(t, x, z) {
  const u = Math.max(0, Math.min(CELLS - 1e-3, x / CS)), v = Math.max(0, Math.min(CELLS - 1e-3, z / CS)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = (j + 1) * NB + i + 1, h = t.h;
  return a + b < 1 ? h[k] + (h[k + 1] - h[k]) * a + (h[k + NB] - h[k]) * b : h[k + NB + 1] + (h[k + NB] - h[k + NB + 1]) * (1 - a) + (h[k + 1] - h[k + NB + 1]) * (1 - b);
}
function groundAt(x, z) { const t = tiles.get(Math.floor(x / TILE) + ',' + Math.floor(z / TILE)); return t && t.h ? heightIn(t, x - t.x, z - t.z) : -1e9; }

// Accumulateur de facettes orientées vers l'extérieur
class Geo {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; }
  tri(a, b, c, col, uv, inside) {
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz); if (l < 1e-7) return; uv = uv || [[.1, .62], [.1, .62], [.1, .62]];
    if ((inside ? nx * (a[0] - inside[0]) + ny * (a[1] - inside[1]) + nz * (a[2] - inside[2]) : ny) < 0) { [b, c] = [c, b]; uv = [uv[0], uv[2], uv[1]]; nx = -nx; ny = -ny; nz = -nz; }
    [a, b, c].forEach((q, i) => { this.p.push(q[0], q[1], q[2]); this.n.push(nx / l, ny / l, nz / l); this.u.push(uv[i][0], uv[i][1]); this.c.push(col[0], col[1], col[2]); });
  }
  quad(a, b, c, d, col, uv, inside) { uv = uv || Array(4).fill([.1, .62]); this.tri(a, b, c, col, [uv[0], uv[1], uv[2]], inside); this.tri(a, c, d, col, [uv[0], uv[2], uv[3]], inside); }
  into(t, mat, cast) {
    if (!this.p.length) return; const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    const m = new THREE.Mesh(g, mat); m.castShadow = cast; m.receiveShadow = true; t.stuff.add(m);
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
  A.into(t, M.road, false); B.into(t, M.plain, false); E.into(t, M.verge, false);
}

// ---------- Panneaux en haut des côtes ----------
const MOTS = ['Promis,\nc\'était la dernière\n(non)', 'Tes cuisses\nont demandé\nun avocat', 'Allez champion !\nLe canapé attendra', 'Sommet !\nVue imprenable\nsur ton salon', 'Souris,\nça descend', 'Même ton vélo\nest essoufflé', 'Respire.\nC\'est gratuit', 'La pente a perdu.\nBravo !',
  'Ici, un cycliste\na dit « facile ».\nOn le cherche encore', 'Pense à la bière.\nEnfin, à l\'eau', 'Tu montes mieux\nque l\'ascenseur', 'Le ventilateur\nest fier de toi', 'Encore une côte\net tu as droit\nau fromage', 'Aucun mollet\nn\'a été maltraité\n(presque)', 'Vas-y !\nMême les vaches\nt\'encouragent', 'Tu as laissé\nton souffle en bas ?'];
const signMats = new Map();
function signMat(k) {
  if (signMats.has(k)) return signMats.get(k);
  const pal = [['#ffd23f', '#1d2430'], ['#ffffff', '#c8102e'], ['#1f62d0', '#ffffff'], ['#2f7d4f', '#fff7dc']][k % 4];
  const map = canvas(512, 288, (x, w, h) => {
    x.fillStyle = pal[1]; x.fillRect(0, 0, w, h); x.fillStyle = pal[0]; x.fillRect(12, 12, w - 24, h - 24); x.fillStyle = pal[1]; x.textAlign = 'center'; x.textBaseline = 'middle';
    const L = MOTS[k].split('\n'); let s = 66; do { x.font = `800 ${s}px Overpass,system-ui,sans-serif`; s -= 2; } while (L.some(l => x.measureText(l).width > w - 64) || s * L.length * 1.2 > h - 50);
    L.forEach((l, i) => x.fillText(l, w / 2, h / 2 + (i - (L.length - 1) / 2) * s * 1.2));
  }, { clamp: true });
  const m = new THREE.MeshLambertMaterial({ map, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: .3 }); signMats.set(k, m); return m;
}
// Une côte : au moins 18 m gagnés à 2,5 % de moyenne. Environ deux sommets sur trois ont un panneau.
function findSigns(r) {
  const o = []; let low = 0, top = 0, last = -1e9;
  const close = () => {
    const gain = r.y[top] - r.y[low]; if (gain < 18 || gain / ((top - low) * STEP) < .025 || top - last < 120 || rnd(top, r.n) > .67) return;
    if (top > r.n - 4 || o.some(s => Math.hypot(r.x[s.i] - r.x[top], r.z[s.i] - r.z[top]) < 60)) return;
    let k = Math.floor(rnd(r.n, 3) * MOTS.length) + o.length * 5; o.push({ i: top, k: k % MOTS.length }); last = top; // pas de 5 : aucun message répété avant d'avoir tout vu
  };
  for (let i = 1; i < r.n; i++) { if (r.y[i] > r.y[top]) top = i; else if (r.y[top] - r.y[i] > 5) { close(); low = top = i; } if (r.y[i] < r.y[low]) low = top = i; }
  close(); return o;
}
function signs(t) {
  const wood = new Geo(), brown = lin('#8a6a4a');
  for (const s of route.signs) {
    const p = at(s.i * STEP), b = at(s.i * STEP + 3), l = Math.hypot(b[0] - p[0], b[2] - p[2]) || 1, fx = (b[0] - p[0]) / l, fz = (b[2] - p[2]) / l, o = ROAD_W + 2.7, x = p[0] - fz * o - t.x, z = p[2] + fx * o - t.z;
    if (x < 0 || z < 0 || x >= TILE || z >= TILE) continue;
    const y = p[1], m = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 1.63), signMat(s.k)); m.position.set(x, y + 2.05, z); m.rotation.y = Math.atan2(-fx, -fz) + .22; m.castShadow = true; t.stuff.add(m); // tourné vers la route
    const ax = Math.cos(m.rotation.y), az = -Math.sin(m.rotation.y), nx = Math.sin(m.rotation.y), nz = Math.cos(m.rotation.y), box = (c, w, y0, y1, d, k) => { const P = (a, h, e) => [x + ax * (c + a * w) + nx * (e * d - k), h, z + az * (c + a * w) + nz * (e * d - k)], mid = P(0, (y0 + y1) / 2, 0), R = [[-1, -1], [1, -1], [1, 1], [-1, 1]]; for (let i = 0; i < 4; i++) { const q = R[i], r = R[(i + 1) % 4]; wood.quad(P(q[0], y0, q[1]), P(r[0], y0, r[1]), P(r[0], y1, r[1]), P(q[0], y1, q[1]), brown, null, mid); } };
    box(-1.05, .05, y - .9, y + 2.8, .05, .09); box(1.05, .05, y - .9, y + 2.8, .05, .09); box(0, 1.45, y + 1.235, y + 2.865, .015, .03);
  }
  wood.into(t, M.plain, true);
}

function water(t, list) {
  const g = new Geo();
  for (const w of list) {
    const all = [w.ring, ...w.holes], flat = all.flat(), V = r => r.map(q => new THREE.Vector2(q[0], q[1])); let f; try { f = THREE.ShapeUtils.triangulateShape(V(w.ring), w.holes.map(V)); } catch { continue; }
    const P = flat.map(q => [q[0], (q[2] > -50 ? q[2] : heightIn(t, q[0], q[1])) + .3, q[1]]);
    for (const k of f) { const c = [(P[k[0]][0] + P[k[1]][0] + P[k[2]][0]) / 3, (P[k[0]][2] + P[k[1]][2] + P[k[2]][2]) / 3]; if (c[0] < 0 || c[1] < 0 || c[0] >= TILE || c[1] >= TILE) continue; g.tri(P[k[0]], P[k[1]], P[k[2]], COL.white); }
  }
  g.into(t, M.water, false);
}

const WALL = ['#f3ead6', '#ecdcc0', '#f8f3e8', '#e6c9a6', '#efd9c0', '#e9e4da', '#dcb596'].map(lin), SLATE = ['#5d6875', '#6b7682', '#545d69'].map(lin), TILES = ['#a9553a', '#b9654a', '#96503a'].map(lin);
function houses(t, list) {
  const W = M.walls.map(() => new Geo()), Rf = new Geo(), Pl = new Geo();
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
  W.forEach((g, i) => g.into(t, M.walls[i], true)); Rf.into(t, M.roof, true); Pl.into(t, M.plain, true);
}

function vegetation(t, v) {
  const inside = (l, x, z) => l.some(p => x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1 && pip(p.ring, x, z)), rich = Q.trees > 80, L = { chene: [], hetre: [], pin: [], haie: [] }, tints = [0xffffff, 0xf0f5dc, 0xdfeccf, 0xfff3cf, 0xe6f0e0];
  const ok = (x, z, gap) => x >= 0 && z >= 0 && x < TILE && z < TILE && !(t.near.length && closest(t.near, t.x + x, t.z + z)[0] < gap) && !inside(v.bat, x, z), max = Q.trees; let n = 0;
  const tree = (x, z, low) => { if (n >= max || !ok(x, z, ROAD_W + 3.6)) return; const far = t.near.length ? closest(t.near, t.x + x, t.z + z)[0] : 999; if (far > 160 && rnd(x + 9, z) > (far > 400 ? .3 : .55)) return; n++; const r = rnd(t.x + x, t.z + z), q = rnd(z + 5, x), h = (low ? 5 : 8) + r * 6; L[q > .87 ? 'pin' : q > .5 ? 'hetre' : 'chene'].push([x, heightIn(t, x, z), z, r, h * (1 + (q - .5) * .3), h, pick(tints, rnd(x, z))]); };
  for (const p of v.veg) if (/haie/i.test(p.p.nature || '')) { let acc = 0; const step = rich ? 2.6 : 4.5;
    for (let i = 0; i < p.ring.length; i++) { const a = p.ring[i], b = p.ring[(i + 1) % p.ring.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (; acc < l; acc += step) { const x = a[0] + (b[0] - a[0]) * acc / l, z = a[1] + (b[1] - a[1]) * acc / l, r = rnd(t.x + x, t.z + z); if (r > .93) tree(x, z, true); else if (L.haie.length < 220 && ok(x, z, ROAD_W + 2.4)) L.haie.push([x, heightIn(t, x, z) - .15, z, r, 1.5 + r * .7, 1.8 + r * 1.1, pick(tints, r)]); } acc -= l; } }
  const G = rich ? 9 : 13;
  for (let z = G / 2; z < TILE; z += G) for (let x = G / 2; x < TILE; x += G) { const px = x + (rnd(t.x + x, t.z + z) - .5) * G, pz = z + (rnd(z, x) - .5) * G; if (inside(v.veg, px, pz) && (n < max * .6 || rnd(px, pz) > .5)) tree(px, pz); }
  for (const h of t.houses) { const r = rnd(h[0], h[1]); if (r > .55) { const a = r * 40, x = h[0] + Math.cos(a) * 12, z = h[1] + Math.sin(a) * 12; if (r > .85) tree(x, z, true); else if (ok(x, z, ROAD_W + 3.2)) L.haie.push([x, heightIn(t, x, z) - .1, z, r, 1 + r * .5, 1 + r * .6, pick(tints, r)]); } }
  for (const k in L) plant(t, k, L[k], M.leaf, true);
  // Herbes hautes au bord de la route
  const herb = [], greens = [0x6f9640, 0x7ba048, 0x648a3a, 0x94a552, 0x6c933f];
  for (const i of t.near) {
    if (t.urban.has(i) || route.dup[i] || i >= route.n - 1) continue;
    for (let k = 0; k < Q.herb; k++) {
      const r = rnd(i * 3.1, k * 7.3), q = rnd(k * 5.9, i * 1.7), d = (i + r) * STEP, p = at(d), b = at(d + 1), l = Math.hypot(b[0] - p[0], b[2] - p[2]) || 1, o = (ROAD_W + .8 + q * q * 13) * (k % 2 ? 1 : -1), x = p[0] - (b[2] - p[2]) / l * o - t.x, z = p[2] + (b[0] - p[0]) / l * o - t.z;
      if (x < 0 || z < 0 || x >= TILE || z >= TILE || closest(t.near, t.x + x, t.z + z)[0] < ROAD_W + .7) continue;
      const s = .2 + r * r * .42; herb.push([x, heightIn(t, x, z) - .03, z, rnd(r, q), s * 2.3, s, pick(greens, rnd(q, r))]);
    }
  }
  plant(t, 'herbe', herb, M.grass, false);
}

// ---------- Image ----------
let view = 0, getState = null, last = 0, lastScan = 0; const riders = new Map();
// Tuiles utiles : ce qui est devant, plus un couloir autour de la route à venir.
function scan(d0, x, z, hx, hz) {
  const c = Math.ceil(viewDist / TILE), tx = Math.floor(x / TILE), tz = Math.floor(z / TILE), want = new Map();
  const gap = (i, j, X = x, Z = z) => Math.hypot(Math.max(i * TILE - X, 0, X - (i + 1) * TILE), Math.max(j * TILE - Z, 0, Z - (j + 1) * TILE));
  const add = (i, j) => { const k = i + ',' + j; if (!want.has(k)) want.set(k, [gap(i, j), k, i, j]); };
  for (let j = tz - c; j <= tz + c; j++) for (let i = tx - c; i <= tx + c; i++) {
    const d = gap(i, j); if (d > viewDist - 20) continue; if (d < 40) { add(i, j); continue; }
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1], [.5, .5]]) { const u = (i + a) * TILE - x, v = (j + b) * TILE - z; if (u * hx + v * hz > .62 * Math.hypot(u, v)) { add(i, j); break; } }
  }
  for (let s = 0; s <= viewDist; s += 50) { const p = at(d0 + s), i = Math.floor(p[0] / TILE), j = Math.floor(p[2] / TILE); for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) if (gap(i + a, j + b, p[0], p[2]) < 70) add(i + a, j + b); }
  let busy = 0; for (const t of tiles.values()) if (!t.full && !t.failed) busy++;
  [...want.values()].filter(w => !tiles.has(w[1])).sort((a, b) => a[0] - b[0]).slice(0, Math.max(0, 6 - busy)).forEach(w => loadTile(w[1], w[2], w[3]).catch(e => console.error('[3D] tuile', e)));
  for (const [k, t] of tiles) { const [i, j] = k.split(',').map(Number), d = gap(i, j); if (d > viewDist + 150 || (!want.has(k) && d > 180) || (t.failed && performance.now() - t.failed > 20000)) dropTile(k); }
}
const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
let pv = null; // aperçu du personnage dans les réglages
function preview(st) {
  const c = st.preview.canvas, z = Math.min(1, cv.width / c.width, cv.height / c.height), w = Math.floor(c.width * z), h = Math.floor(c.height * z); if (!pv) { pv = { s: new THREE.Scene(), c: new THREE.PerspectiveCamera(30, 1, .1, 20), r: new Cyclist() }; lights(pv.s); pv.s.background = new THREE.Color('#dbe9ee'); pv.s.add(pv.r.group); }
  pv.r.set(st.preview.look, st.preview.pos); pv.r.pose(time.value * 4, time.value * 8); const a = time.value * .5 + 1; pv.c.aspect = w / h; pv.c.updateProjectionMatrix(); pv.c.position.set(Math.cos(a) * 3.6, 1.3, Math.sin(a) * 3.6); pv.c.lookAt(0, .8, 0);
  const q = renderer.getPixelRatio(); renderer.setViewport(0, 0, w / q, h / q); renderer.setScissor(0, 0, w / q, h / q); renderer.setScissorTest(true); renderer.render(pv.s, pv.c); renderer.setScissorTest(false);
  c.getContext('2d').drawImage(cv, 0, cv.height - h, w, h, 0, 0, c.width, c.height);
}
function frame(now) {
  requestAnimationFrame(frame); if (now - last < 14 || !getState || document.hidden) return; // 60 images/s au plus
  const dt = Math.min(.2, (now - last) / 1000); adapt(now - last, now); last = now; time.value += dt;
  const box = cv.getBoundingClientRect(); if (box.bottom < 0 || box.top > innerHeight || !box.width) return;
  const st = getState(), pr = Math.min(Q.dpr, devicePixelRatio || 1), size = [box.width, box.height, pr, view].join('x');
  if (frame.size !== size) { frame.size = size; renderer.setPixelRatio(pr); renderer.setSize(box.width, box.height, false); camera.aspect = box.width / box.height; camera.fov = (camera.aspect < 1.1 ? 66 : 52) + (view === 0 ? 8 : 0); camera.updateProjectionMatrix(); }
  if (st.preview) preview(st);
  if (!route) return;
  for (const r of st.riders) { // la simulation avance 4 fois par seconde : on prolonge jusqu'à l'instant de l'image
    const goal = r.dist + (st.running ? r.v * Math.min(.5, Math.max(0, (now - st.tick) / 1000)) : 0);
    let e = smoothDist.get(r.id); if (!e || Math.abs(e.d - r.dist) > 30) { e = { d: r.dist, c: e ? e.c : r.id, w: 0 }; smoothDist.set(r.id, e); }
    const v = st.running ? r.v : 0; e.d += v * dt + (goal - e.d) * Math.min(1, dt * 1.5); e.c += r.cad / 60 * 6.2832 * dt; e.w += v * dt / .335;
  }
  const me = smoothDist.get(st.riders[0].id), P = at(me.d); let mine = P; if (now - lastScan > 400) { lastScan = now; const h = at(me.d + 20), l = Math.hypot(h[0] - P[0], h[2] - P[2]) || 1; scan(me.d, P[0], P[2], (h[0] - P[0]) / l, (h[2] - P[2]) / l); }
  const seen = new Set();
  for (const r of st.riders) {
    const e = smoothDist.get(r.id); if (r !== st.riders[0] && Math.abs(e.d - me.d) > 450) continue; seen.add(r.id);
    const p = at(e.d), a = at(e.d - 1.5), b = at(e.d + 2.5), c = at(e.d + 10); X.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(); Z.set(-X.z, 0, X.x).normalize();
    const o = [p[0] + Z.x * r.side, p[1] + .01, p[2] + Z.z * r.side]; if (r === st.riders[0]) mine = o;
    const turn = Math.atan2(X.x * (c[2] - p[2]) - X.z * (c[0] - p[0]), X.x * (c[0] - p[0]) + X.z * (c[2] - p[2])), lean = Math.max(-.3, Math.min(.3, turn * r.v * r.v / 170)) + (r.cad ? Math.sin(e.c) * .012 : 0);
    Y.crossVectors(Z, X).normalize(); const y2 = Y.clone().multiplyScalar(Math.cos(lean)).addScaledVector(Z, Math.sin(lean)), z2 = Z.clone().multiplyScalar(Math.cos(lean)).addScaledVector(Y, -Math.sin(lean));
    let k = riders.get(r.id); if (!k) { k = new Cyclist(); riders.set(r.id, k); scene.add(k.group); }
    k.set(r.look, r.pos); k.pose(e.c, e.w); k.group.matrix.makeBasis(X, y2, z2).setPosition(o[0], o[1], o[2]); k.group.matrixWorldNeedsUpdate = true; k.group.visible = true;
  }
  for (const [id, k] of riders) if (!seen.has(id)) k.group.visible = false;
  const a0 = at(me.d + 13); let eye, tgt;
  for (const [id, k] of riders) { k.firstPerson(id === 0 && view === 0); if (k.spot) k.spot.visible = !sun.castShadow; }
  if (view === 0) { // au guidon : à la place des yeux
    const f = at(me.d + 3), l = Math.hypot(f[0] - P[0], f[2] - P[2]) || 1, u = (f[0] - P[0]) / l, w = (f[2] - P[2]) / l;
    eye = [mine[0] - u * .12, mine[1] + 1.62, mine[2] + -w * .12]; tgt = [a0[0] + (mine[0] - P[0]) * .6, a0[1] + .25, a0[2] + (mine[2] - P[2]) * .6];
  } else {
    const b0 = at(me.d - 5.6), f0 = at(me.d + 6); eye = me.d < 5.6 ? [2 * P[0] - f0[0], P[1], 2 * P[2] - f0[2]] : b0;
    eye = [eye[0] + (mine[0] - P[0]) * .75, Math.max(eye[1], P[1] - .5) + 2.25, eye[2] + (mine[2] - P[2]) * .75]; tgt = [a0[0], a0[1] + .95, a0[2]];
  }
  eye[1] = Math.max(eye[1], groundAt(eye[0], eye[2]) + .8); camera.position.set(...eye); camera.lookAt(...tgt);
  sky.position.copy(camera.position); sea.position.set(eye[0], .15, eye[2]); sea.visible = [...tiles.values()].some(t => t.sea);
  const g = 150 / 2048 * 8, fx = Math.round((mine[0] + (a0[0] - P[0]) * 2.6) / g) * g, fz = Math.round((mine[2] + (a0[2] - P[2]) * 2.6) / g) * g;
  sun.target.position.set(fx, mine[1], fz); sun.position.copy(SUN).multiplyScalar(200).add(sun.target.position);
  renderer.setViewport(0, 0, box.width, box.height); renderer.render(scene, camera);
  const T = [...tiles.values()]; info(!T.some(t => t.land) ? 'Chargement du décor IGN…' : T.every(t => t.failed) ? 'Décor IGN indisponible, nouvel essai en cours' : '');
}
if (renderer) setup();

window.Scene3D = {
  LOOKS, SKINS, setCourse, start(fn) { getState = fn; if (renderer) requestAnimationFrame(frame); },
  nextView() { view = (view + 1) % VIEWS.length; return VIEWS[view]; },
  setQuality(q) {
    if (q === quality) return; quality = q; Q = { ...LEVELS[q === 'belle' ? 3 : q === 'legere' ? 0 : PHONE ? 1 : 2] }; if (!renderer) return;
    applyQuality(); species(); for (const k of [...tiles.keys()]) dropTile(k);
  },
  signs: () => route ? route.signs.map(s => [s.i * STEP / 1000, MOTS[s.k].replace(/\n/g, ' ')]) : [],
  stats: () => ({ tuiles: tiles.size, completes: [...tiles.values()].filter(t => t.full).length, echecs: [...tiles.values()].filter(t => t.failed).length, distance: Q.view, nettete: +Q.dpr.toFixed(2), ombres: Q.shadow, triangles: renderer ? renderer.info.render.triangles : 0, appels: renderer ? renderer.info.render.calls : 0, attente: queue.length + active })
};
