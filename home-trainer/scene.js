// Vue 3D : relief, photos aériennes, bâtiments, végétation et eau de l'IGN (Géoplateforme), rendu three.js.
// Repère local en mètres : x = est, y = haut, z = sud. Chaque tuile a son propre repère.
import * as THREE from './vendor/three.module.min.js';
import { Cyclist, LOOKS, SKINS } from './cyclist.js?v=10';
import { TILE, STEP, IGN, ROAD_W, Geo, heightIn, courseAt, handle, polite, rnd, lin } from './tiles.js?v=12';

const HAZE = '#cfe2ea';
const VIEWS = ['Guidon', 'Derrière']; // toujours vers l'avant : inutile de charger ce qui est derrière
const PHONE = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
// Niveaux : distance d'affichage (m), netteté, ombres, photo du sol (px), arbres par tuile, densité du feuillage
const LEVELS = [
  { view: 340, dpr: .85, shadow: 0, px: 256, trees: 40, leaf: .4 }, { view: 440, dpr: 1.1, shadow: 0, px: 256, trees: 60, leaf: .55 },
  { view: 600, dpr: 1.35, shadow: 1024, px: 512, trees: 95, leaf: .8 }, { view: 800, dpr: 1.75, shadow: 2048, px: 512, trees: 120, leaf: 1 }];
let quality = '', Q = { ...LEVELS[PHONE ? 1 : 2] }, viewDist = Q.view;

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
    leaf: wind(std({ color: new THREE.Color(1.55, 1.5, 1.3), map: texLeaf(), alphaTest: .4, side: THREE.DoubleSide })),
    water: new THREE.MeshPhongMaterial({ color: '#4d97b0', specular: '#fff6dd', shininess: 90 })
  };
  M.water.onBeforeCompile = s => {
    s.uniforms.uT = time; s.vertexShader = 'varying vec2 vW;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xz;');
    s.fragmentShader = 'varying vec2 vW;uniform float uT;\n' + s.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nvec2 q=vW;vec3 wn=vec3(cos(q.x*.9+q.y*.4+uT*1.3)*.06+cos(q.x*.23-q.y*.31+uT*.7)*.05,1.,cos(q.y*1.1-q.x*.3+uT*1.1)*.06+cos(q.y*.27+q.x*.2-uT*.6)*.05);normal=normalize((viewMatrix*vec4(normalize(wn),0.)).xyz);');
  };
  sea = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000).rotateX(-Math.PI / 2), M.water); sea.visible = false; scene.add(sea);
  const skyBake = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { uS: { value: SUN } }, vertexShader: 'varying vec2 q;void main(){q=uv;gl_Position=vec4(position.xy*2.,0.,1.);}',
    fragmentShader: `varying vec2 q;uniform vec3 uS;
      float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
      float fb(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
      void main(){float A=(q.x-.5)*6.2831853,E=q.y*1.5707963;vec3 v=vec3(cos(E)*cos(A),sin(E),cos(E)*sin(A));float y=v.y;
        vec3 c=mix(vec3(.812,.886,.918),vec3(.29,.55,.82),pow(smoothstep(0.,.62,y),.72));
        float s=max(dot(v,uS),0.);c+=vec3(1.,.86,.6)*(pow(s,9.)*.16+pow(s,700.)*.9);
        vec2 p=v.xz/(v.y+.16)*1.15;float k=fb(p*1.5),e=fb(p*1.5+uS.xz*.16);
        float a=smoothstep(.47,.74,k)*smoothstep(.015,.2,v.y);
        c=mix(c,mix(vec3(.76,.81,.87),vec3(1.,.99,.96),clamp(.62+(k-e)*5.,0.,1.)),a*.93);
        gl_FragColor=vec4(c,1.);}`
  });
  // Le ciel est calculé une seule fois dans une image, puis relu : c'était le calcul le plus lourd par pixel. Il est dessiné en dernier, seulement là où il se voit.
  const W = PHONE ? 2048 : 4096, rt = new THREE.WebGLRenderTarget(W, W / 4, { depthBuffer: false, wrapS: THREE.RepeatWrapping }), quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), skyBake), bake = new THREE.Scene(); quad.frustumCulled = false; bake.add(quad);
  renderer.setRenderTarget(rt); renderer.render(bake, camera); renderer.setRenderTarget(null); quad.geometry.dispose(); skyBake.dispose();
  sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 20), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uM: { value: rt.texture } },
    vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=(projectionMatrix*modelViewMatrix*vec4(position,1.)).xyww;}',
    fragmentShader: 'varying vec3 d;uniform sampler2D uM;void main(){vec3 v=normalize(d);gl_FragColor=vec4(texture2D(uM,vec2(atan(v.z,v.x)/6.2831853+.5,max(asin(v.y)/1.5707963,.001))).rgb,1.);}' }));
  sky.renderOrder = 9; sky.frustumCulled = false; scene.add(sky);
  applyQuality(); species(); warm();
}
// Prépare d'avance tous les programmes et textures : sinon l'image se fige la première fois qu'une maison ou un plan d'eau apparaît.
const warmMap = new THREE.DataTexture(new Uint8Array([120, 140, 90, 255]), 1, 1); warmMap.colorSpace = THREE.SRGBColorSpace; warmMap.needsUpdate = true;
let warmed = null;
function warm() {
  const g = new THREE.BufferGeometry(); for (const [k, n] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(3 * n), n));
  M.keep = M.keep || M.ground(warmMap); warmed = new THREE.Group();
  for (const m of [M.bare, M.keep, M.road, M.plain, M.verge, ...M.walls, M.roof, M.water]) { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; warmed.add(o); }
  const i = new THREE.InstancedMesh(g, M.leaf, 1); i.setColorAt(0, new THREE.Color(1, 1, 1)); i.castShadow = i.receiveShadow = true; i.frustumCulled = false; warmed.add(i); scene.add(warmed);
}
function applyQuality() {
  viewDist = Q.view; scene.fog.near = viewDist * .3; scene.fog.far = viewDist - 15; sun.castShadow = Q.shadow > 0;
  if (Q.shadow && sun.shadow.mapSize.x !== Q.shadow) { sun.shadow.mapSize.set(Q.shadow, Q.shadow); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
}
// Mode automatique : si trop d'images arrivent en retard, on réduit d'abord la netteté et la distance, puis les ombres.
let late = 0, drawnN = 0, paceAt = 0;
function adapt(ms, now) {
  if (quality !== 'auto' || ms > 250) return; if (jobs.length > 3) { late = drawnN = 0; paceAt = now; return; } // le chargement ne compte pas
  drawnN++; if (ms > Math.max(22, Math.min(period * every, 17.5) * 1.45)) late++; if (now - paceAt < 2500) return;
  const bad = drawnN > 20 && late / drawnN > .15; late = drawnN = 0; paceAt = now; if (!bad || (Q.view <= 300 && Q.dpr <= .65 && !Q.shadow)) return;
  if (Q.shadow && Q.view < 560) Q.shadow = 0; Q.view = Math.max(300, Q.view - 70); Q.dpr = Math.max(.65, Q.dpr * .85); applyQuality();
}

// ---------- Végétation ----------
let SP = null, FAR = null; // FAR : mêmes arbres, trois fois moins de feuilles, pour les tuiles éloignées
function species() { SP = kinds(Q.leaf); FAR = kinds(Q.leaf * .35); for (const t of tiles.values()) t.lod = null; }
function kinds(leaf) {
  const make = (blobs, trunkH, trunkR, cards, size, top, bottom) => {
    cards = Math.max(6, Math.round(cards * leaf)); size /= Math.pow(leaf, .42);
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
  return {
    chene: make([[0, .62, 0, .3, .27], [.17, .5, .08, .2, .17], [-.15, .52, -.1, .21, .18], [.02, .8, -.04, .2, .17]], .55, .028, 24, .13, '#8fb04a', '#3c5a26'),
    hetre: make([[0, .6, 0, .23, .36], [.08, .42, -.08, .19, .2]], .45, .022, 34, .12, '#a3bd55', '#46682a'),
    pin: make([[0, .58, 0, .24, .44, 1]], .3, .02, 64, .1, '#5f8a4a', '#28452a'),
    haie: make([[0, .45, 0, .62, .5], [.5, .4, .1, .5, .42]], 0, 0, 20, .33, '#86a548', '#39552a')
  };
}

// ---------- Parcours ----------
let route = null, gen = 0; const tiles = new Map(), smoothDist = new Map();
const at = d => courseAt(route, d);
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
      const part = pts.slice(i, i + 4000), url = IGN + 'altimetrie/1.0/calcul/alti/rest/elevation.json';
      const body = JSON.stringify({ lon: part.map(p => p[1].toFixed(6)).join('|'), lat: part.map(p => p[0].toFixed(6)).join('|'), resource: 'ign_rge_alti_wld', delimiter: '|', zonly: 'true' });
      let h = 5381; for (let k = 0; k < body.length; k++) h = (h * 33 ^ body.charCodeAt(k)) >>> 0;
      const res = await polite(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, `${url}?trace=${h}-${body.length}`); all.push(...(await res.json()).elevations);
    }
    if (all.length === pts.length && all.every(z => z > -100)) r.y = smooth(all, 3);
  } catch (e) { console.warn('[3D] profil IGN indisponible, altitude du GPX utilisée', e); }
  if (g === gen) { r.signs = findSigns(r); route = r; tell({ type: 'route', route: { ...r, signs: null } }); }
}

// ---------- Tuiles IGN ----------
// Fil séparé ; s'il n'est pas disponible, les mêmes calculs se font dans la page.
let worker = null; const local = m => handle(m, r => receive(r)), sent = [];
const tell = m => { if (worker) { sent.push(m); worker.postMessage(m); } else local(m); };
try {
  worker = new Worker(new URL('./tiles.js?v=12', import.meta.url), { type: 'module' });
  worker.onmessage = e => { sent.length = 0; sent.ok = true; receive(e.data); };
  worker.onerror = e => { if (sent.ok) return; console.warn('[3D] fil séparé indisponible', e.message || ''); worker = null; for (const m of sent.splice(0)) local(m); };
} catch (e) { worker = null; }
// Envoi progressif à la carte graphique : une pièce par image, jamais une tuile entière d'un coup.
const jobs = [], fresh = [], byId = new Map(); let nextId = 1;
function receive(m) {
  const t = byId.get(m.id); if (!t) { if (m.bmp) m.bmp.close(); return; } const job = f => jobs.push({ t, f });
  if (m.land) job(() => {
    const g = shape(m.land); g.setIndex(new THREE.BufferAttribute(m.land.i, 1)); t.h = m.h; t.sea = m.sea; if (m.failed) t.failed = performance.now();
    t.land = new THREE.Mesh(g, t.mat || M.bare); t.land.receiveShadow = true; t.group.add(t.land); show(t.land);
  });
  if (m.bmp) job(() => {
    const x = new THREE.Texture(m.bmp); x.flipY = false; x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = PHONE ? 4 : 8; x.needsUpdate = true; renderer.initTexture(x); t.mat = M.ground(x); if (t.land) t.land.material = t.mat;
  });
  if (!m.pieces) return; const old = m.full ? t.stuff : null, box = m.full ? new THREE.Group() : t.stuff;
  if (m.full) job(() => { t.group.add(box); });
  for (const d of m.pieces) job(() => { const o = piece(d); box.add(o); show(o); });
  if (m.full) job(() => { t.stuff = box; signs(t); clean(old); t.group.remove(old); t.full = true; t.lod = null; });
}
const show = o => { o.frustumCulled = false; fresh.push(o); }; // dessiné une fois même hors champ : tout est prêt avant d'entrer dans l'image
function shape(d) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(d.p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(d.n, 3)); g.setAttribute('uv', new THREE.BufferAttribute(d.u, 2)); if (d.c) g.setAttribute('color', new THREE.BufferAttribute(d.c, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(d.s[0], d.s[1], d.s[2]), d.s[3]); return g;
}
function piece(d) {
  let o; if (d.kind) { o = new THREE.InstancedMesh(FAR[d.kind], M.leaf, 0); o.instanceMatrix = new THREE.InstancedBufferAttribute(d.m, 16); o.instanceColor = new THREE.InstancedBufferAttribute(d.c, 3); o.count = d.m.length / 16; o.boundingSphere = new THREE.Sphere(new THREE.Vector3(d.s[0], d.s[1], d.s[2]), d.s[3]); o.userData.kind = d.kind; }
  else o = new THREE.Mesh(shape(d), d.mat.startsWith('wall') ? M.walls[+d.mat[4]] : M[d.mat]);
  o.castShadow = d.cast; o.receiveShadow = true; return o;
}
function runJobs(max) { while (max > 0 && jobs.length) { const j = jobs.shift(); if (tiles.get(j.t.key) !== j.t) continue; j.f(); max--; } }
function clean(g) { g.traverse(o => { if (o.isInstancedMesh) o.dispose(); else if (o.geometry) o.geometry.dispose(); }); g.clear(); }
function dropTile(k) {
  const t = tiles.get(k); if (!t) return; tiles.delete(k); byId.delete(t.id); tell({ type: 'drop', id: t.id }); clean(t.group.children.length ? t.group : t.stuff); if (t.land) t.land.geometry.dispose();
  if (t.mat) { t.mat.map.dispose(); t.mat.dispose(); } scene.remove(t.group);
}
function loadTile(key, tx, tz) {
  const t = { key, id: nextId++, x: tx * TILE, z: tz * TILE, group: new THREE.Group(), stuff: new THREE.Group() };
  t.group.position.set(t.x, 0, t.z); t.group.add(t.stuff); scene.add(t.group); tiles.set(key, t); byId.set(t.id, t);
  tell({ type: 'tile', id: t.id, x: t.x, z: t.z, px: Q.px, trees: Q.trees });
}
function groundAt(x, z) { const t = tiles.get(Math.floor(x / TILE) + ',' + Math.floor(z / TILE)); return t && t.h ? heightIn(t, x - t.x, z - t.z) : -1e9; }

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
  const d = wood.out('plain', true); if (d) t.stuff.add(piece(d));
}

// ---------- Image ----------
let infoAt = 0, view = 0, getState = null, last = 0, lastScan = 0; const riders = new Map();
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
  [...want.values()].filter(w => !tiles.has(w[1])).sort((a, b) => a[0] - b[0]).slice(0, Math.max(0, 6 - busy)).forEach(w => loadTile(w[1], w[2], w[3]));
  for (const [k, t] of tiles) { const [i, j] = k.split(',').map(Number), d = gap(i, j); if (d > viewDist + 150 || (!want.has(k) && d > 180) || (t.failed && performance.now() - t.failed > 20000)) dropTile(k);
    else if (t.full && t.lod !== (d > 150)) { t.lod = d > 150; for (const o of t.stuff.children) if (o.userData.kind) o.geometry = (t.lod ? FAR : SP)[o.userData.kind]; } }
}
const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
let pv = null; // aperçu du personnage dans les réglages
function preview(st) {
  const c = st.preview.canvas, z = Math.min(1, cv.width / c.width, cv.height / c.height), w = Math.floor(c.width * z), h = Math.floor(c.height * z); if (!pv) { pv = { s: new THREE.Scene(), c: new THREE.PerspectiveCamera(30, 1, .1, 20), r: new Cyclist() }; lights(pv.s); pv.s.background = new THREE.Color('#dbe9ee'); pv.s.add(pv.r.group); }
  pv.r.set(st.preview.look, st.preview.pos); pv.r.pose(time.value * 4, time.value * 8); const a = time.value * .5 + 1; pv.c.aspect = w / h; pv.c.updateProjectionMatrix(); pv.c.position.set(Math.cos(a) * 3.6, 1.3, Math.sin(a) * 3.6); pv.c.lookAt(0, .8, 0);
  const q = renderer.getPixelRatio(); renderer.setViewport(0, 0, w / q, h / q); renderer.setScissor(0, 0, w / q, h / q); renderer.setScissorTest(true); renderer.render(pv.s, pv.c); renderer.setScissorTest(false);
  c.getContext('2d').drawImage(cv, 0, cv.height - h, w, h, 0, 0, c.width, c.height);
}
// Taille et visibilité suivies par le navigateur, plutôt que mesurées à chaque image
const box = { width: cv.clientWidth, height: cv.clientHeight }; let onScreen = true;
new ResizeObserver(() => { box.width = cv.clientWidth; box.height = cv.clientHeight; }).observe(cv);
new IntersectionObserver(e => { onScreen = e[e.length - 1].isIntersecting; }).observe(cv);
// Cadence : une image toutes les « every » images de l'écran, toujours le même nombre (60 Hz : 1, 90 Hz : 1, 120 et 144 Hz : 2).
let period = 1000 / 60, every = 1, beat = 0, lastBeat = 0; const gaps = [];
function rhythm(now) {
  const g = now - lastBeat; lastBeat = now; if (g > 2 && g < 100) gaps.push(g);
  if (gaps.length >= 60) { gaps.sort((a, b) => a - b); period = gaps[12]; gaps.length = 0; every = Math.max(1, Math.floor(1000 / period / 58)); }
  beat = (beat + 1) % every; return beat === 0;
}
function frame(now) {
  requestAnimationFrame(frame); if (!rhythm(now) || !getState || document.hidden) return;
  const dt = Math.min(.2, (now - last) / 1000); adapt(now - last, now); last = now; time.value += dt; if (!onScreen || !box.width) return;
  const st = getState(), pr = Math.min(Q.dpr, devicePixelRatio || 1), size = [box.width, box.height, pr, view].join('x'); runJobs(st.running ? 1 : 3);
  if (frame.size !== size) { frame.size = size; renderer.setPixelRatio(pr); renderer.setSize(box.width, box.height, false); camera.aspect = box.width / box.height; camera.fov = (camera.aspect < 1.1 ? 66 : 52) + (view === 0 ? 8 : 0); camera.updateProjectionMatrix(); }
  if (st.preview) preview(st);
  if (!route) return;
  for (const r of st.riders) { // la simulation avance 4 fois par seconde : on prolonge jusqu'à l'instant de l'image
    const goal = r.dist + (st.running ? r.v * Math.min(.5, Math.max(0, (now - st.tick) / 1000)) : 0);
    let e = smoothDist.get(r.id); if (!e || Math.abs(e.d - r.dist) > 30) { e = { d: r.dist, c: e ? e.c : r.id, w: 0 }; smoothDist.set(r.id, e); }
    e.v = (e.v ?? r.v) + (r.v - (e.v ?? r.v)) * Math.min(1, dt * 5); const v = st.running ? e.v : 0; e.d += v * dt + (goal - e.d) * Math.min(1, dt * 1.5); e.c += r.cad / 60 * 6.2832 * dt; e.w += v * dt / .335;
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
  sky.position.copy(camera.position); sea.position.set(eye[0], .15, eye[2]); sea.visible = false; for (const t of tiles.values()) if (t.sea) { sea.visible = true; break; }
  const g = 150 / 2048 * 8, fx = Math.round((mine[0] + (a0[0] - P[0]) * 2.6) / g) * g, fz = Math.round((mine[2] + (a0[2] - P[2]) * 2.6) / g) * g;
  sun.target.position.set(fx, mine[1], fz); sun.position.copy(SUN).multiplyScalar(200).add(sun.target.position);
  renderer.setViewport(0, 0, box.width, box.height); renderer.render(scene, camera);
  if (fresh.length) { for (const o of fresh) o.frustumCulled = true; fresh.length = 0; } if (warmed) { scene.remove(warmed); warmed = null; }
  if (now - infoAt < 500) return; infoAt = now; const T = [...tiles.values()]; info(!T.some(t => t.land) ? 'Chargement du décor IGN…' : T.every(t => t.failed) ? 'Décor IGN indisponible, nouvel essai en cours' : '');
}
if (renderer) setup();

window.Scene3D = {
  LOOKS, SKINS, setCourse, start(fn) { getState = fn; if (renderer) requestAnimationFrame(frame); },
  nextView() { view = (view + 1) % VIEWS.length; return VIEWS[view]; },
  setQuality(q) {
    if (q === quality) return; quality = q; Q = { ...LEVELS[q === 'belle' ? 3 : q === 'legere' ? 0 : PHONE ? 1 : 2] }; if (!renderer) return;
    applyQuality(); species(); warm(); for (const k of [...tiles.keys()]) dropTile(k);
  },
  signs: () => route ? route.signs.map(s => [s.i * STEP / 1000, MOTS[s.k].replace(/\n/g, ' ')]) : [],
  stats: () => ({ tuiles: tiles.size, completes: [...tiles.values()].filter(t => t.full).length, echecs: [...tiles.values()].filter(t => t.failed).length, distance: Q.view, nettete: +Q.dpr.toFixed(2), ombres: Q.shadow, triangles: renderer ? renderer.info.render.triangles : 0, appels: renderer ? renderer.info.render.calls : 0, attente: jobs.length, toutes: every, fil: !!worker })
};
