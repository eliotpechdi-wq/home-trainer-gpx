// Home-trainer GPX — pilote un home-trainer FTMS (Bluetooth) avec la pente d'un parcours GPX.
{
'use strict';
const $ = id => document.getElementById(id);
const fmt = (x, d = 1) => x.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const store = {
  get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
let toastT;
function toast(msg, ms = 3500) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------- Parcours ----------
const BUILTIN = [{ id: 'deauville-ld', name: 'Deauville 2027 · Longue Distance vélo (87,6 km)', url: 'courses/deauville-2027-LD-velo-90km.gpx' }];
const STEP = 10; // grille de 10 m pour altitude et pente

function haversine(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Fichier GPX illisible');
  let nodes = [...doc.getElementsByTagName('trkpt')];
  if (!nodes.length) nodes = [...doc.getElementsByTagName('rtept')];
  if (nodes.length < 2) throw new Error('Aucun point de trace dans ce GPX');
  let noEle = 0;
  const pts = nodes.map(n => {
    const e = n.getElementsByTagName('ele')[0];
    const ele = e ? parseFloat(e.textContent) : NaN;
    if (!isFinite(ele)) noEle++;
    return [+(+n.getAttribute('lat')).toFixed(6), +(+n.getAttribute('lon')).toFixed(6), isFinite(ele) ? +ele.toFixed(1) : 0];
  });
  const nm = doc.querySelector('trk > name, rte > name, metadata > name');
  return { name: nm ? nm.textContent.trim() : '', pts, noEle: noEle > nodes.length / 2 };
}

function buildCourse(name, raw) {
  const pts = [raw[0]];
  for (const p of raw.slice(1)) if (haversine(pts[pts.length - 1], p) >= 1) pts.push(p);
  const d = [0];
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + haversine(pts[i - 1], pts[i]));
  const total = d[d.length - 1];
  const n = Math.floor(total / STEP) + 1, ele = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const x = i * STEP;
    while (j < d.length - 2 && d[j + 1] < x) j++;
    const t = d[j + 1] > d[j] ? Math.min(1, Math.max(0, (x - d[j]) / (d[j + 1] - d[j]))) : 0;
    ele[i] = pts[j][2] + t * (pts[j + 1][2] - pts[j][2]);
  }
  const R = 4, sm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - R); k <= Math.min(n - 1, i + R); k++) { s += ele[k]; c++; }
    sm[i] = s / c;
  }
  const grade = new Float32Array(n), up = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
    grade[i] = b > a ? Math.max(-25, Math.min(25, (sm[b] - sm[a]) / ((b - a) * STEP) * 100)) : 0;
    if (i) up[i] = up[i - 1] + Math.max(0, sm[i] - sm[i - 1]);
  }
  let lo = Infinity, hi = -Infinity;
  for (const e of sm) { lo = Math.min(lo, e); hi = Math.max(hi, e); }
  return { name, pts, d, total, n, ele: sm, grade, up, lo, hi };
}

const idx = (c, dist) => Math.max(0, Math.min(c.n - 1, Math.round(dist / STEP)));
function posAt(c, dist) {
  let lo = 0, hi = c.d.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c.d[m] <= dist) lo = m; else hi = m; }
  const t = c.d[hi] > c.d[lo] ? Math.min(1, Math.max(0, (dist - c.d[lo]) / (c.d[hi] - c.d[lo]))) : 0;
  const a = c.pts[lo], b = c.pts[hi];
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), c.ele[idx(c, dist)]];
}

// ---------- État ----------
const S = Object.assign({ mass: 80, pos: '0.25', diff: 100, cap: 6, startKm: 0, demo: false, courseId: 'deauville-ld' }, store.get('ht.settings', {}));
let imported = store.get('ht.courses', []);
let course = null;
const live = { power: 0, cad: 0, hr: 0, trainerSpeed: null, lastData: 0, hrBand: 0 };
const ride = { running: false, started: false, dist: 0, v: 0, elapsed: 0, samples: [], startTime: null, lastRec: 0, upDone: 0, done: false };
let trainer = null, hrDev = null, wakeLock = null;

function saveSettings() { store.set('ht.settings', S); }

function fillCourses() {
  const sel = $('course');
  sel.innerHTML = '';
  for (const c of [...BUILTIN, ...imported]) {
    const o = document.createElement('option'); o.value = c.id; o.textContent = c.name; sel.append(o);
  }
  sel.value = [...BUILTIN, ...imported].some(c => c.id === S.courseId) ? S.courseId : BUILTIN[0].id;
}

async function loadCourse(id) {
  if (ride.started) { toast('Termine la sortie en cours avant de changer de parcours'); $('course').value = S.courseId; return; }
  try {
    let c;
    const b = BUILTIN.find(x => x.id === id);
    if (b) {
      const r = await fetch(b.url);
      if (!r.ok) throw new Error('Parcours introuvable');
      c = buildCourse(b.name, parseGpx(await r.text()).pts);
    } else {
      const it = imported.find(x => x.id === id);
      if (!it) throw new Error('Parcours introuvable');
      c = buildCourse(it.name, it.pts);
    }
    course = c; S.courseId = id; saveSettings();
    resetRide();
    $('profT').textContent = `Profil · ${fmt(c.total / 1000)} km · ${Math.round(c.up[c.n - 1])} m D+`;
    drawAll();
  } catch (e) { toast(e.message); }
}

$('file').addEventListener('change', async ev => {
  const f = ev.target.files[0]; ev.target.value = '';
  if (!f) return;
  try {
    const g = parseGpx(await f.text());
    if (g.noEle) toast('Ce GPX n\'a pas d\'altitude : le parcours sera plat', 5000);
    const name = (g.name || f.name.replace(/\.gpx$/i, '')).slice(0, 80);
    const id = 'imp-' + Date.now();
    const raw = buildCourse(name, g.pts).pts; // points dédoublonnés
    imported.push({ id, name, pts: raw });
    if (!store.set('ht.courses', imported)) toast('Parcours chargé, mais pas assez de place pour le garder après fermeture', 5000);
    fillCourses(); $('course').value = id;
    await loadCourse(id);
    toast(`« ${name} » importé`);
  } catch (e) { toast(e.message, 5000); }
});
$('course').addEventListener('change', e => loadCourse(e.target.value));

// ---------- Réglages ----------
function syncForm() {
  $('mass').value = S.mass; $('pos').value = S.pos; $('diff').value = S.diff; $('cap').value = S.cap;
  $('startKm').value = S.startKm; $('demo').checked = S.demo; $('allDev').checked = !!S.allDev;
  $('delCourse').hidden = !S.courseId.startsWith('imp-');
}
$('setBtn').addEventListener('click', () => { syncForm(); $('dlg').showModal(); });
$('setForm').addEventListener('submit', () => {
  const num = (id, lo, hi, def) => { const v = parseFloat($(id).value); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def; };
  S.mass = num('mass', 30, 200, 80); S.pos = $('pos').value; S.diff = num('diff', 0, 150, 100);
  S.cap = num('cap', 1, 25, 6); S.startKm = num('startKm', 0, 1000, 0); S.demo = $('demo').checked; S.allDev = $('allDev').checked;
  saveSettings(); applyDemo();
  if (!ride.started && course) { resetRide(); drawAll(); }
  else if (ride.started) toast('Le km de départ s\'appliquera à la prochaine sortie');
});
$('delCourse').addEventListener('click', () => {
  imported = imported.filter(c => c.id !== S.courseId); store.set('ht.courses', imported);
  $('dlg').close(); S.courseId = BUILTIN[0].id; fillCourses(); loadCourse(S.courseId);
});
function applyDemo() {
  $('demoRow').hidden = !S.demo;
  if (S.demo && !trainer) $('status').textContent = 'Mode démo';
}
$('demoP').addEventListener('input', e => { $('demoV').textContent = e.target.value + ' W'; });

// ---------- Bluetooth FTMS ----------
const U = n => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
const FTMS = U(0x1826), IBD = U(0x2ad2), CP = U(0x2ad9), HRS = U(0x180d), HRM = U(0x2a37), CPS = U(0x1818), DIS = U(0x180a);
const logLines = [];
function log(msg) {
  const t = new Date(), line = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')} ${msg}`;
  logLines.push(line); if (logLines.length > 40) logLines.shift();
  const el = $('log'); if (el) el.textContent = logLines.join('\n');
  console.log('[HT]', msg);
}
function errText(e) {
  if (e == null) return 'erreur inconnue';
  if (typeof e === 'string') return e;
  const parts = [e.name === 'Error' ? '' : e.name, e.message, e.code].filter(x => x !== undefined && x !== '');
  if (parts.length) return parts.join(' · ');
  try { return JSON.stringify(e) || String(e); } catch { return String(e); }
}
const isCancel = e => e && (e.name === 'NotFoundError' || /cancel|annul/i.test(String(e.message || e)));
function parseIBD(dv) {
  const f = dv.getUint16(0, true); let o = 2;
  const has = b => f & (1 << b);
  if (!has(0)) { if (o + 2 <= dv.byteLength) live.trainerSpeed = dv.getUint16(o, true) / 100; o += 2; }
  if (has(1)) o += 2;
  if (has(2)) { live.cad = dv.getUint16(o, true) / 2; o += 2; }
  if (has(3)) o += 2;
  if (has(4)) o += 3;
  if (has(5)) o += 2;
  if (has(6)) { live.power = Math.max(0, dv.getInt16(o, true)); o += 2; }
  if (has(7)) o += 2;
  if (has(8)) o += 5;
  if (has(9) && o < dv.byteLength) { const h = dv.getUint8(o); if (h && !live.hrBand) live.hr = h; o += 1; }
  live.lastData = performance.now();
}
const CP_RES = { 1: 'OK', 2: 'non supporté', 3: 'paramètre invalide', 4: 'échec', 5: 'contrôle non accordé' };

async function connectTrainer() {
  if (!navigator.bluetooth) { toast('Bluetooth web indisponible dans ce navigateur', 5000); return; }
  let step = 'recherche';
  try {
    log(S.allDev ? 'Recherche : tous les appareils' : 'Recherche : home-trainers FTMS');
    const opts = S.allDev ? { acceptAllDevices: true, optionalServices: [FTMS, CPS, DIS] } : { filters: [{ services: [FTMS] }, { namePrefix: 'VANRYSEL' }, { namePrefix: 'Van Rysel' }], optionalServices: [FTMS, CPS, DIS] };
    const dev = await navigator.bluetooth.requestDevice(opts);
    log('Appareil choisi : ' + (dev.name || dev.id || '?'));
    $('status').textContent = 'Connexion…';
    dev.addEventListener('gattserverdisconnected', () => {
      log('Déconnecté');
      trainer = null; $('btTrainer').classList.remove('on'); $('btTrainer').textContent = 'Reconnecter';
      $('status').textContent = 'Home-trainer déconnecté'; toast('Home-trainer déconnecté');
    });
    step = 'connexion'; const server = await dev.gatt.connect(); log('Connecté au GATT');
    step = 'service FTMS';
    let svc;
    try { svc = await server.getPrimaryService(FTMS); }
    catch (e) {
      let list = '';
      try { list = (await server.getPrimaryServices()).map(x => x.uuid.slice(4, 8)).join(', '); } catch {}
      throw new Error('cet appareil n\'expose pas le service home-trainer (FTMS)' + (list ? ` — services vus : ${list}` : ''));
    }
    log('Service FTMS trouvé');
    step = 'point de contrôle'; const cp = await svc.getCharacteristic(CP);
    step = 'notifications contrôle'; await cp.startNotifications();
    cp.addEventListener('characteristicvaluechanged', e => {
      const v = (e.target && e.target.value) || cp.value; if (!v) return;
      if (v.getUint8(0) === 0x80 && v.byteLength >= 3) {
        const op = v.getUint8(1), res = v.getUint8(2);
        log(`Réponse 0x${op.toString(16)} : ${CP_RES[res] || res}`);
        if (res !== 1) toast(`Home-trainer : commande 0x${op.toString(16)} ${CP_RES[res] || 'refusée'}`, 5000);
      }
    });
    step = 'données vélo'; const ibd = await svc.getCharacteristic(IBD);
    step = 'notifications données'; await ibd.startNotifications();
    ibd.addEventListener('characteristicvaluechanged', e => { const v = (e.target && e.target.value) || ibd.value; if (v) parseIBD(v); });
    log('Données reçues en continu');
    trainer = { dev, cp, q: Promise.resolve(), lastGrade: null, lastSend: 0 };
    step = 'prise de contrôle';
    await cpWrite([0x00]);           // prise de contrôle
    await cpWrite([0x07]);           // start / resume
    sendGrade(currentSentGrade(), true);
    $('btTrainer').classList.add('on'); $('btTrainer').textContent = 'Home-trainer ✓';
    $('status').textContent = 'Connecté : ' + (dev.name || 'home-trainer');
    toast('Home-trainer connecté');
  } catch (e) {
    console.error(e);
    if (step === 'recherche') {
      log(`Recherche sans appareil choisi (${errText(e)})`);
      toast('Aucun home-trainer trouvé ou choisi. Quitte Zwift et l\'appli Van Rysel (ils gardent la connexion), pédale quelques tours puis réessaie.', 9000);
    } else {
      log(`Échec (${step}) : ${errText(e)}`);
      toast(`Connexion impossible (${step}) : ${errText(e)}`, 8000);
    }
    if (!trainer) $('status').textContent = 'Home-trainer non connecté';
  }
}
function cpWrite(bytes) {
  if (!trainer) return Promise.resolve();
  const c = trainer.cp, buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  trainer.q = trainer.q.then(() => (c.writeValueWithResponse ? c.writeValueWithResponse(buf) : c.writeValue(buf))).catch(e => log(`Écriture 0x${buf[0].toString(16)} refusée : ${errText(e)}`));
  return trainer.q;
}
function sendGrade(g, force) {
  if (!trainer) return;
  const now = performance.now();
  const r = Math.round(g * 10) / 10;
  if (!force && (now - trainer.lastSend < 1000 || (r === trainer.lastGrade && now - trainer.lastSend < 5000))) return;
  trainer.lastGrade = r; trainer.lastSend = now;
  const dv = new DataView(new ArrayBuffer(7));
  dv.setUint8(0, 0x11);                                  // Set Indoor Bike Simulation Parameters
  dv.setInt16(1, 0, true);                               // vent (0,001 m/s)
  dv.setInt16(3, Math.round(r * 100), true);             // pente (0,01 %)
  dv.setUint8(5, 40);                                    // Crr 0,0040
  dv.setUint8(6, Math.min(255, Math.round(0.5 * 1.225 * +S.pos * 100))); // Cw (0,01 kg/m)
  cpWrite(new Uint8Array(dv.buffer));
}

async function connectHr() {
  if (!navigator.bluetooth) { toast('Bluetooth web indisponible dans ce navigateur', 5000); return; }
  try {
    const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [HRS] }] });
    dev.addEventListener('gattserverdisconnected', () => { live.hrBand = 0; $('btHr').classList.remove('on'); toast('Ceinture cardio déconnectée'); });
    const ch = await (await (await dev.gatt.connect()).getPrimaryService(HRS)).getCharacteristic(HRM);
    await ch.startNotifications();
    ch.addEventListener('characteristicvaluechanged', e => {
      const v = (e.target && e.target.value) || ch.value; if (!v) return; live.hr = v.getUint8(0) & 1 ? v.getUint16(1, true) : v.getUint8(1); live.hrBand = 1;
    });
    hrDev = dev; $('btHr').classList.add('on'); $('btHr').textContent = 'Cardio ✓';
  } catch (e) { if (!isCancel(e)) { log('Cardio : ' + errText(e)); toast('Cardio : ' + errText(e), 6000); } }
}
$('btTrainer').addEventListener('click', connectTrainer);
$('btHr').addEventListener('click', connectHr);

// ---------- Simulation ----------
const G = 9.81, RHO = 1.225, CRR = 0.004;
function realGrade() { return course ? course.grade[idx(course, ride.dist)] : 0; }
function currentSentGrade() {
  const g = realGrade() * S.diff / 100;
  return Math.max(-S.cap, Math.min(S.cap, g));
}
function resetRide() {
  Object.assign(ride, { running: false, started: false, v: 0, elapsed: 0, samples: [], startTime: null, lastRec: 0, upDone: 0, done: false });
  ride.dist = ride.startDist = course ? Math.min(course.total - 1, S.startKm * 1000) : 0;
  $('go').textContent = 'Démarrer';
}

async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ride.running) keepAwake(); });

$('go').addEventListener('click', () => {
  if (!course) return;
  if (ride.done) { resetRide(); }
  ride.running = !ride.running;
  if (ride.running) {
    if (!ride.started) { ride.started = true; ride.startTime = Date.now(); ride.lastRec = 0; }
    keepAwake();
    if (!trainer && !S.demo) toast('Pas de home-trainer connecté : active le mode démo ou connecte-le');
  } else if (wakeLock) { wakeLock.release().catch(() => {}); }
  $('go').textContent = ride.running ? 'Pause' : 'Reprendre';
});

$('end').addEventListener('click', () => {
  const saved = ride.samples.length ? ride : store.get('ht.lastRide', null);
  if (!saved || !saved.samples || saved.samples.length < 2) { toast('Rien à exporter pour l\'instant'); return; }
  ride.running = false;
  exportTcx(saved.samples, saved.courseName || (course && course.name) || 'Sortie home-trainer');
  if (ride.started) { ride.done = true; $('go').textContent = 'Nouvelle sortie'; }
  sendGrade(0, true);
});

let lastTick = performance.now(), lastDraw = 0, lastSave = 0;
function tick() {
  const now = performance.now(), dt = Math.min(1, (now - lastTick) / 1000); lastTick = now;
  if (S.demo && !trainer) {
    live.power = ride.running ? +$('demoP').value : 0; live.cad = live.power ? 85 : 0; live.lastData = now;
  }
  if (now - live.lastData > 3000) { live.power = 0; live.cad = 0; }
  if (course && ride.running && !ride.done) {
    const g = realGrade() / 100, th = Math.atan(g), m = S.mass, cda = +S.pos;
    const F = m * G * (Math.sin(th) + CRR * Math.cos(th)) + 0.5 * RHO * cda * ride.v * ride.v;
    const a = (live.power / Math.max(ride.v, 1) - F) / (m * 1.04);
    ride.v = Math.max(0, Math.min(30, ride.v + a * dt));
    const before = idx(course, ride.dist);
    ride.dist = Math.min(course.total, ride.dist + ride.v * dt);
    const after = idx(course, ride.dist);
    if (after > before) ride.upDone += Math.max(0, course.up[after] - course.up[before]);
    ride.elapsed += dt;
    sendGrade(currentSentGrade());
    if (ride.elapsed - ride.lastRec >= 1) {
      ride.lastRec = Math.floor(ride.elapsed);
      const p = posAt(course, ride.dist);
      ride.samples.push([ride.startTime + Math.round(ride.elapsed * 1000), +p[0].toFixed(6), +p[1].toFixed(6), +p[2].toFixed(1), Math.round(ride.dist), Math.round(live.power), Math.round(live.cad), live.hr || 0, +ride.v.toFixed(2)]);
    }
    if (ride.dist >= course.total) {
      ride.done = true; ride.running = false; $('go').textContent = 'Nouvelle sortie';
      sendGrade(0, true); toast('Parcours terminé ! Pense à exporter ta sortie.', 6000);
    }
    if (now - lastSave > 30000) { lastSave = now; store.set('ht.lastRide', { courseName: course.name, samples: ride.samples }); }
  }
  render();
  if (now - lastDraw > 1000) { lastDraw = now; drawAll(); }
}

function render() {
  $('pw').textContent = Math.round(live.power);
  $('spd').textContent = fmt(ride.v * 3.6);
  $('cad').textContent = Math.round(live.cad);
  $('hr').textContent = live.hr ? live.hr : '–';
  $('gr').textContent = fmt(realGrade());
  $('gs').textContent = fmt(currentSentGrade());
  const s = Math.floor(ride.elapsed), h = Math.floor(s / 3600), mi = Math.floor(s / 60) % 60, se = s % 60;
  $('tm').textContent = (h ? h + ':' + String(mi).padStart(2, '0') : mi) + ':' + String(se).padStart(2, '0');
  $('dist').textContent = fmt((ride.dist - (ride.startDist || 0)) / 1000);
  $('rem').textContent = course ? fmt(Math.max(0, course.total - ride.dist) / 1000) : '0,0';
  $('up').textContent = Math.round(ride.upDone);
}

// ---------- Dessins ----------
const probe = document.createElement('i'); probe.style.display = 'none'; document.body.append(probe);
const css = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
function prep(cv) {
  const r = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
  const x = cv.getContext('2d'); x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, w, h);
  return [x, w, h];
}
const gradeColor = g => g < 2 ? '#3f9c6d' : g < 5 ? '#e0b400' : g < 8 ? '#e5771e' : '#c8102e';

function drawProfile() {
  const [x, w, h] = prep($('prof')); const c = course; if (!c) return;
  const pad = 22, span = Math.max(20, c.hi - c.lo), X = i => i / (c.n - 1) * w, Y = e => h - pad - (e - c.lo) / span * (h - pad - 10);
  const cur = idx(c, ride.dist);
  x.beginPath(); x.moveTo(0, h - pad);
  for (let i = 0; i < c.n; i += 2) x.lineTo(X(i), Y(c.ele[i]));
  x.lineTo(w, h - pad); x.closePath(); x.fillStyle = css('--sea'); x.fill();
  x.beginPath(); for (let i = 0; i < c.n; i += 2) x[i ? 'lineTo' : 'moveTo'](X(i), Y(c.ele[i])); x.strokeStyle = css('--brown'); x.lineWidth = 1.5; x.stroke();
  const s0 = idx(c, ride.startDist || 0);
  x.beginPath(); for (let i = s0; i <= cur; i += 2) x[i > s0 ? 'lineTo' : 'moveTo'](X(i), Y(c.ele[i])); x.strokeStyle = '#d6127e'; x.lineWidth = 3; x.stroke();
  x.fillStyle = '#d6127e'; x.beginPath(); x.arc(X(cur), Y(c.ele[cur]), 5, 0, 7); x.fill();
  x.fillStyle = css('--mute'); x.font = '12px Overpass,sans-serif'; x.textBaseline = 'alphabetic';
  const km = c.total / 1000, stepKm = km > 60 ? 20 : km > 25 ? 10 : 5;
  for (let k = 0; k <= km; k += stepKm) { const px = k * 1000 / c.total * w; x.textAlign = k === 0 ? 'left' : px > w - 30 ? 'right' : 'center'; x.fillText(k + ' km', px, h - 6); }
  x.textAlign = 'left'; x.fillText(Math.round(c.hi) + ' m', 4, 14);
}

function drawNext() {
  const [x, w, h] = prep($('next')); const c = course; if (!c) return;
  const a = idx(c, ride.dist), b = Math.min(c.n - 1, a + 200); // 2 km
  let lo = Infinity, hi = -Infinity;
  for (let i = a; i <= b; i++) { lo = Math.min(lo, c.ele[i]); hi = Math.max(hi, c.ele[i]); }
  const span = Math.max(15, hi - lo), pad = 18, bw = w / 200;
  for (let i = a; i < b; i++) {
    const y = h - pad - (c.ele[i] - lo) / span * (h - pad - 22);
    x.fillStyle = gradeColor(c.grade[i]); x.fillRect((i - a) * bw, y, Math.ceil(bw), h - pad - y);
  }
  // pente moyenne par tranche de 500 m
  x.fillStyle = css('--ink'); x.font = '600 12px Overpass,sans-serif'; x.textAlign = 'center';
  for (let s = 0; s < 4; s++) {
    const i0 = a + s * 50, i1 = Math.min(b, i0 + 50); if (i1 - i0 < 10) break;
    const g = (c.ele[i1] - c.ele[i0]) / ((i1 - i0) * STEP) * 100;
    x.fillText(fmt(g) + ' %', (s * 50 + 25) * bw, 14);
  }
  x.fillStyle = css('--mute'); x.font = '12px Overpass,sans-serif';
  ['maintenant', '+500 m', '+1 km', '+1,5 km', '+2 km'].forEach((t, k) => { x.textAlign = k === 0 ? 'left' : k === 4 ? 'right' : 'center'; x.fillText(t, k * w / 4, h - 4); });
  let climb = 0; for (let i = a + 1; i <= b; i++) climb += Math.max(0, c.ele[i] - c.ele[i - 1]);
  $('nextT').textContent = `2 prochains km · +${Math.round(climb)} m`;
}

function drawMap() {
  const [x, w, h] = prep($('map')); const c = course; if (!c) return;
  let a = Infinity, b = -Infinity, l = Infinity, r = -Infinity;
  for (const p of c.pts) { a = Math.min(a, p[0]); b = Math.max(b, p[0]); l = Math.min(l, p[1]); r = Math.max(r, p[1]); }
  const k = Math.cos((a + b) / 2 * Math.PI / 180), pad = 14;
  const sc = Math.min((w - 2 * pad) / Math.max(1e-9, (r - l) * k), (h - 2 * pad) / Math.max(1e-9, b - a));
  const ox = (w - (r - l) * k * sc) / 2, oy = (h - (b - a) * sc) / 2;
  const P = p => [ox + (p[1] - l) * k * sc, h - oy - (p[0] - a) * sc];
  const step = Math.max(1, Math.floor(c.pts.length / 3000));
  x.lineJoin = 'round'; x.lineCap = 'round';
  x.beginPath(); c.pts.forEach((p, i) => { if (i % step === 0 || i === c.pts.length - 1) { const q = P(p); x[i ? 'lineTo' : 'moveTo'](q[0], q[1]); } });
  x.strokeStyle = css('--brown'); x.globalAlpha = .55; x.lineWidth = 3; x.stroke(); x.globalAlpha = 1;
  x.beginPath(); let started = false;
  for (let i = 0; i < c.pts.length && c.d[i] <= ride.dist; i += step) { if (c.d[i] < (ride.startDist || 0)) continue; const q = P(c.pts[i]); x[started ? 'lineTo' : 'moveTo'](q[0], q[1]); started = true; }
  const me = P(posAt(c, ride.dist));
  if (started) { x.lineTo(me[0], me[1]); x.strokeStyle = '#d6127e'; x.lineWidth = 4; x.stroke(); }
  const s = P(c.pts[0]); x.fillStyle = css('--ink'); x.fillRect(s[0] - 4, s[1] - 4, 8, 8);
  x.fillStyle = '#d6127e'; x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.arc(me[0], me[1], 7, 0, 7); x.fill(); x.stroke();
}
function drawAll() { if (!course) return; drawProfile(); drawNext(); drawMap(); }
const footRO = new ResizeObserver(() => { document.body.style.paddingBottom = $('foot').offsetHeight + 16 + 'px'; drawAll(); });
footRO.observe(document.body); footRO.observe($('foot'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawAll);

// ---------- Export TCX ----------
function exportTcx(samples, name) {
  const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const last = samples[samples.length - 1], first = samples[0];
  const tps = samples.map(s => `<Trackpoint><Time>${iso(s[0])}</Time><Position><LatitudeDegrees>${s[1]}</LatitudeDegrees><LongitudeDegrees>${s[2]}</LongitudeDegrees></Position><AltitudeMeters>${s[3]}</AltitudeMeters><DistanceMeters>${s[4]}</DistanceMeters>${s[7] ? `<HeartRateBpm><Value>${s[7]}</Value></HeartRateBpm>` : ''}<Cadence>${Math.min(254, s[6])}</Cadence><Extensions><ns3:TPX><ns3:Speed>${s[8]}</ns3:Speed><ns3:Watts>${s[5]}</ns3:Watts></ns3:TPX></Extensions></Trackpoint>`).join('\n');
  const esc = t => t.replace(/[<>&]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch]);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
<Activities><Activity Sport="Biking"><Id>${iso(first[0])}</Id>
<Lap StartTime="${iso(first[0])}"><TotalTimeSeconds>${Math.round((last[0] - first[0]) / 1000)}</TotalTimeSeconds><DistanceMeters>${last[4] - first[4]}</DistanceMeters><Calories>0</Calories><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod>
<Track>
${tps}
</Track></Lap><Notes>${esc(name)}</Notes></Activity></Activities></TrainingCenterDatabase>`;
  const blob = new Blob([xml], { type: 'application/vnd.garmin.tcx+xml' });
  const a = document.createElement('a');
  const d = new Date(first[0]);
  a.href = URL.createObjectURL(blob);
  a.download = `home-trainer-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.tcx`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  store.set('ht.lastRide', { courseName: name, samples });
  toast('Sortie exportée (.tcx) : importe-la dans Garmin Connect ou Strava', 6000);
}

// ---------- Démarrage ----------
$('warn').hidden = !!navigator.bluetooth;
$('demoV').textContent = $('demoP').value + ' W';
const VERSION = 5;
log(`Appli version ${VERSION} chargée · Bluetooth web ${navigator.bluetooth ? 'disponible' : 'indisponible'}`);
fillCourses(); applyDemo(); loadCourse($('course').value);
setInterval(tick, 250);
}
