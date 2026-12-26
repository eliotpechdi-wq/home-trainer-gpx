// Home-trainer GPX — pilote un home-trainer FTMS (Bluetooth) avec la pente d'un parcours GPX.
import * as Strava from './strava.js?v=10';
import * as Clicks from './clicks.js?v=12';
{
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
const S = Object.assign({ mass: 80, pos: '0.25', diff: 100, cap: 6, startKm: 0, demo: false, courseId: 'deauville-ld', gears: true, gearK: 0, low: 0, rider: 0, bike: 8.8, ring1: 50, ring2: 34, cogs: '11-12-13-14-15-17-19-21-24-27-30-34', wheel: 2.136, crr: 0.004, look: 'tri', cMaillot: '', cVelo: '', cPeau: '', cCasque: '', cShort: '', q3d: 'auto', stravaAuto: true, ringI: 1, bots: 2 }, store.get('ht.settings', {}));
if (!S.rider) S.rider = Math.max(30, S.mass - S.bike); // anciens réglages : poids total seulement
S.mass = S.rider + S.bike;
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
    steepest = Math.max(8, c.grade.reduce((a, b) => Math.max(a, b), 0));
    resetRide();
    $('profT').textContent = `Profil · ${fmt(c.total / 1000)} km · ${Math.round(c.up[c.n - 1])} m D+`;
    drawAll();
    if (window.Scene3D) Scene3D.setCourse(Array.from({ length: c.n }, (_, i) => posAt(c, i * STEP)), c.ele);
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
  for (const k of ['rider', 'bike', 'ring1', 'ring2', 'cogs', 'wheel', 'crr']) $(k).value = S[k];
  $('cassette').value = [...$('cassette').options].some(o => o.value === S.cogs) ? S.cogs : ''; $('pos').value = S.pos; $('diff').value = S.diff; $('cap').value = S.cap;
  $('startKm').value = S.startKm; $('demo').checked = S.demo; $('allDev').checked = !!S.allDev;
  $('gears').checked = S.gears; $('low').value = S.low; $('bots').value = S.bots;
  $('look').value = S.look; const l = myLook(); for (const k in PARTS) $(k).value = l[PARTS[k]];
  $('qual').value = S.q3d; $('stravaAuto').checked = S.stravaAuto; syncStrava(); markSkin();
  $('delCourse').hidden = !S.courseId.startsWith('imp-');
}
$('setBtn').addEventListener('click', () => { syncForm(); $('dlg').showModal(); });
$('setForm').addEventListener('submit', () => {
  const num = (id, lo, hi, def) => { const v = parseFloat($(id).value); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def; };
  S.rider = num('rider', 25, 180, 72); S.bike = num('bike', 4, 40, 8); S.mass = S.rider + S.bike;
  S.ring1 = num('ring1', 20, 60, 50); S.ring2 = num('ring2', 0, 60, 0); S.wheel = +$('wheel').value; S.crr = +$('crr').value;
  const cogs = parseTeeth($('cogs').value); if (cogs.length) S.cogs = cogs.join('-'); else toast('Cassette illisible : l\'ancienne est conservée', 5000);
  buildGears(); S.pos = $('pos').value; S.diff = num('diff', 0, 150, 100);
  S.cap = num('cap', 1, 25, 6); S.startKm = num('startKm', 0, 1000, 0); S.demo = $('demo').checked; S.allDev = $('allDev').checked;
  S.gears = $('gears').checked; S.low = num('low', -10, S.cap - 1, 0);
  const nb = +$('bots').value; if (nb !== S.bots) { S.bots = nb; resetBots(); }
  S.look = $('look').value; for (const k in PARTS) S[k] = $(k).value;
  S.q3d = $('qual').value; Scene3D.setQuality(S.q3d); S.stravaAuto = $('stravaAuto').checked;
  renderGear(); sendGrade(currentSentGrade(), true);
  saveSettings(); applyDemo();
  if (!ride.started && course) { resetRide(); drawAll(); }
  else if (ride.started) toast('Le km de départ s\'appliquera à la prochaine sortie');
});
$('cassette').addEventListener('change', e => { if (e.target.value) $('cogs').value = e.target.value; });
$('delCourse').addEventListener('click', () => {
  imported = imported.filter(c => c.id !== S.courseId); store.set('ht.courses', imported);
  $('dlg').close(); S.courseId = BUILTIN[0].id; fillCourses(); loadCourse(S.courseId);
});
$('look').addEventListener('change', e => { const l = Scene3D.LOOKS[e.target.value]; for (const k in PARTS) if (k !== 'cPeau') $(k).value = l[PARTS[k]]; }); // la peau choisie est conservée
$('cPeau').addEventListener('input', markSkin);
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
  if (!navigator.bluetooth) { toast(NO_BT, 9000); return; }
  const ready = await Promise.race([navigator.bluetooth.getAvailability ? navigator.bluetooth.getAvailability().catch(() => true) : true, wait(800).then(() => true)]);
  if (!ready) { log('Bluetooth coupé ou non autorisé'); toast(MAC ? 'Bluetooth coupé ou interdit au navigateur. Sur le Mac : Réglages Système › Confidentialité et sécurité › Bluetooth, active ton navigateur, puis relance-le.' : 'Le Bluetooth de cet appareil est coupé : active-le puis réessaie.', 12000); return; }
  let dev; const all = S.allDev || searchAll;
  try {
    log(all ? 'Recherche : tous les appareils' : 'Recherche : home-trainers');
    const opts = all ? { acceptAllDevices: true, optionalServices: [FTMS, CPS, DIS] } : { filters: [{ services: [FTMS] }, { services: [CPS] }, { namePrefix: 'VANRYSEL' }, { namePrefix: 'VAN RYSEL' }, { namePrefix: 'Van Rysel' }, { namePrefix: 'D100' }], optionalServices: [FTMS, CPS, DIS] };
    dev = await navigator.bluetooth.requestDevice(opts); searchAll = false;
  } catch (e) {
    log(`Recherche sans appareil choisi (${errText(e)})`); searchAll = true; // au prochain essai, la liste complète
    toast('Aucun home-trainer choisi. Quitte Zwift et l\'appli Van Rysel, aussi sur ton téléphone : un seul appareil peut être connecté. Pédale quelques tours, puis réessaie : tous les appareils seront affichés.', 12000); return;
  }
  log('Appareil choisi : ' + (dev.name || dev.id || '?'));
  if (!known.has(dev)) { known.add(dev); dev.addEventListener('gattserverdisconnected', () => { if (trainer && trainer.dev === dev) lost(dev); }); }
  await link(dev, false);
}
const wait = ms => new Promise(r => setTimeout(r, ms)), known = new WeakSet();
const MAC = /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2;
const NO_BT = MAC ? 'Safari et Firefox ne peuvent pas se connecter au home-trainer. Sur ton Mac, ouvre cette page dans Chrome ou Edge.' : 'Bluetooth indisponible dans ce navigateur. Utilise Chrome ou Edge, ou l\'appli Bluefy sur iPhone.';
let searchAll = false;
// Coupure en route : la sortie continue et on se reconnecte sans rien demander.
async function lost(dev) {
  log('Déconnecté'); trainer = null; $('btTrainer').classList.remove('on'); $('btTrainer').textContent = 'Reconnecter';
  $('status').textContent = 'Reconnexion…'; toast('Home-trainer déconnecté, reconnexion…');
  for (let i = 1; i <= 5 && !trainer; i++) { await wait(1500 * i); if (trainer || await link(dev, true)) return; }
  if (!trainer) { $('status').textContent = 'Home-trainer déconnecté'; toast('Reconnexion impossible : touche « Reconnecter »', 8000); }
}
async function link(dev, quiet) {
  let step = 'connexion';
  try {
    if (!quiet) $('status').textContent = 'Connexion…';
    const server = await Promise.race([dev.gatt.connect(), wait(15000).then(() => { throw new Error('pas de réponse après 15 s'); })]); log('Connecté au GATT');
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
    toast('Home-trainer connecté'); return true;
  } catch (e) {
    log(`Échec (${step}) : ${errText(e)}`); trainer = null; try { dev.gatt.disconnect(); } catch {}
    if (!quiet) { toast(`Connexion impossible (${step}) : ${errText(e)}`, 8000); $('status').textContent = 'Home-trainer non connecté'; }
    return false;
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
    const again = async n => { // la montre coupe parfois : trois nouveaux essais
      try { await listenHr(dev); toast('Cardio reconnecté'); } catch { if (n < 3) setTimeout(() => again(n + 1), 4000); else toast('Cardio déconnecté : relance la diffusion sur la montre, puis touche Cardio', 7000); }
    };
    dev.addEventListener('gattserverdisconnected', () => { live.hrBand = 0; live.hr = 0; $('btHr').classList.remove('on'); $('btHr').textContent = 'Cardio'; setTimeout(() => again(1), 1500); });
    await listenHr(dev);
  } catch (e) { if (isCancel(e)) toast('Aucun cardio choisi. Montre Garmin : active « Diffuser la fréquence cardiaque » puis réessaie.', 7000); else { log('Cardio : ' + errText(e)); toast('Cardio : ' + errText(e), 6000); } }
}
async function listenHr(dev) {
    const ch = await (await (await dev.gatt.connect()).getPrimaryService(HRS)).getCharacteristic(HRM);
    await ch.startNotifications();
    ch.addEventListener('characteristicvaluechanged', e => {
      const v = (e.target && e.target.value) || ch.value; if (!v) return; live.hr = v.getUint8(0) & 1 ? v.getUint16(1, true) : v.getUint8(1); live.hrBand = 1;
    });
    hrDev = dev; $('btHr').classList.add('on'); $('btHr').textContent = 'Cardio ✓'; log('Cardio connecté : ' + (dev.name || '?'));
}
$('btTrainer').addEventListener('click', connectTrainer);
$('btHr').addEventListener('click', connectHr);

// ---------- Manettes Zwift Click ----------
// + et − : pignons ; flèches gauche/droite ou Z/A : petit/grand plateau. B et Y doublent − et + pour rouler avec la seule manette droite.
const PRESS = { plus: () => shift(1), y: () => shift(1), up: () => shift(1), minus: () => shift(-1), b: () => shift(-1), down: () => shift(-1), left: () => shiftRing(0), z: () => shiftRing(0), right: () => shiftRing(1), a: () => shiftRing(1) };
const clickOn = {
  press: b => { if (PRESS[b]) PRESS[b](); }, log,
  change: () => { const n = Clicks.count(); $('btClick').classList.toggle('on', n > 0); $('btClick').textContent = n ? `Manettes ✓${n > 1 ? ' ' + n : ''}` : 'Manettes'; },
  locked: () => toast('Manette verrouillée par Zwift. Connecte tes deux manettes dans Zwift, ferme complètement Zwift, puis reviens ici.', 12000)
};
$('btClick').addEventListener('click', async () => {
  if (!navigator.bluetooth) { toast(NO_BT, 9000); return; }
  try { await Clicks.add(clickOn); toast(Clicks.count() < 2 ? 'Manette connectée. Si tu en as deux, touche encore « Manettes » pour la seconde.' : 'Manettes connectées', 6000); }
  catch (e) { log('Manette : ' + errText(e)); toast(isCancel(e) ? 'Aucune manette choisie. Ferme Zwift, appuie sur un bouton de la manette pour la réveiller, puis réessaie.' : 'Manette : ' + errText(e), 8000); }
});

// ---------- Vitesses virtuelles et pente ressentie ----------
// Plateaux et pignons du vélo, chacun rangé du plus facile au plus dur.
let rings = [], cogs = [], ring = 0, cog = 0;
const ratio = () => rings[ring] / cogs[cog];
const parseTeeth = t => [...new Set((String(t).match(/\d+/g) || []).map(Number).filter(n => n >= 9 && n <= 60))].sort((a, b) => a - b);
function buildGears() {
  const want = cogs.length ? ratio() : S.gearK || 2.4;
  rings = [S.ring2, S.ring1].filter(n => n >= 20).sort((a, b) => a - b); cogs = parseTeeth(S.cogs).reverse();
  ring = Math.min(S.ringI, rings.length - 1);
  cog = cogs.reduce((b, c, i) => Math.abs(rings[ring] / c - want) < Math.abs(rings[ring] / cogs[b] - want) ? i : b, 0);
}
buildGears();
// Deux calculs séparés :
// 1. la vitesse d'avancée vient des watts, de la pente réelle et du poids (stepSpeed) ;
// 2. la pente ressentie n'est qu'une sensation, toujours comprise entre S.low et S.cap.
// La difficulté suit le logarithme du couple (charge de la pente x développement) : chaque
// changement de vitesse se sent donc autant, sur le plat comme dans la pire côte du parcours.
const GEAR_SHARE = 0.6; // part de la zone réservée aux vitesses, le reste va à la pente
const load = g => 0.012 + 0.01 * Math.log1p(Math.exp(g / 100 / 0.01)); // toujours positive, presque nulle en descente
let steepest = 8; // pente la plus forte du parcours (%), au moins 8
function effort(g) { // 0 = le plus facile, 1 = le plus dur
  // Repère commun à tous les vélos : un vélo de montagne et un vélo de chrono ne se sentent pas pareil.
  const a = Math.min(0.9, rings[0] / cogs[0]), b = Math.max(5, rings[rings.length - 1] / cogs[cogs.length - 1]), q = Math.log(ratio() / a) / Math.log(b / a);
  const lo = load(-steepest), p = Math.log(load(g) / lo) / Math.log(load(steepest) / lo);
  return GEAR_SHARE * q + (1 - GEAR_SHARE) * Math.max(0, Math.min(1, p));
}
const feltGrade = g => S.low + (S.cap - S.low) * effort(g);
function shifted() { S.gearK = ratio(); S.ringI = ring; saveSettings(); renderGear(); sendGrade(currentSentGrade(), true); }
function shift(d) { // pignons : +1 = plus dur
  if (!S.gears) return;
  if (!cogs[cog + d]) { toast(d > 0 ? 'Déjà sur le plus petit pignon' : 'Déjà sur le plus grand pignon', 1500); return; }
  cog += d; shifted();
}
function shiftRing(to) {
  if (!S.gears || rings.length < 2) return;
  const n = to === undefined ? 1 - ring : to; if (n === ring) return;
  ring = n; shifted();
}
function renderGear() {
  $('gearBox').hidden = !S.gears; $('ringBtn').hidden = rings.length < 2; $('ringBtn').textContent = 'Plateau ' + rings[ring];
  $('gearN').textContent = `${rings[ring]}×${cogs[cog]}`; $('gearL').textContent = `pignon ${cog + 1}/${cogs.length} · ${fmt(ratio() * S.wheel, 2)} m`;
}
$('ringBtn').addEventListener('click', () => shiftRing());
$('gUp').addEventListener('click', () => shift(1));
$('gDn').addEventListener('click', () => shift(-1));
addEventListener('keydown', e => {
  if ($('dlg').open || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const d = { ArrowUp: 1, '+': 1, ArrowDown: -1, '-': -1 }[e.key], r = { ArrowRight: 1, ArrowLeft: 0 }[e.key];
  if (d) { e.preventDefault(); shift(d); } else if (r !== undefined) { e.preventDefault(); shiftRing(r); }
});

// ---------- Simulation ----------
const G = 9.81, RHO = 1.225;
function stepSpeed(v, power, grade, dt, m, cda, crr) {
  // Pas courts : le calcul reste juste à très basse vitesse, dans les fortes côtes à faible puissance.
  const th = Math.atan(grade / 100), R = m * G * (Math.sin(th) + crr * Math.cos(th)), n = Math.max(1, Math.ceil(dt / 0.025));
  for (let i = 0; i < n; i++) v = Math.max(0, Math.min(30, v + (power / Math.max(v, 0.3) - R - 0.5 * RHO * cda * v * v) / (m * 1.04) * dt / n));
  return v;
}
// Compagnons de route : puissance constante (W), ils roulent avec la même physique que toi.
const BOTS = [{ look: 'route', p: 170, side: 2.5 }, { look: 'grimpeur', p: 200, side: .5 }, { look: 'retro', p: 140, side: 2.7 }, { look: 'tri', p: 230, side: .3 }];
let bots = [];
function resetBots() { bots = BOTS.slice(0, S.bots).map((b, i) => ({ ...b, id: i + 1, v: 0, dist: Math.min(course ? course.total : 0, ride.dist + 4 + i * 4) })); }
// Couleurs réglables : champ du formulaire -> partie du personnage
const PARTS = { cPeau: 'peau', cMaillot: 'maillot', cShort: 'short', cCasque: 'casque', cVelo: 'velo' };
function myLook() {
  const L = Scene3D.LOOKS, o = { ...(L[S.look] || L.tri) };
  for (const k in PARTS) if (S[k]) o[PARTS[k]] = S[k];
  return o;
}
function formLook() { const o = { ...Scene3D.LOOKS[$('look').value] }; for (const k in PARTS) o[PARTS[k]] = $(k).value; return o; }
function markSkin() { for (const b of $('skins').children) b.setAttribute('aria-pressed', b.value === $('cPeau').value); }
function realGrade() { return course ? course.grade[idx(course, ride.dist)] : 0; }
function currentSentGrade() {
  const g = realGrade() * S.diff / 100;
  if (S.gears) return feltGrade(g);
  return Math.max(-S.cap, Math.min(S.cap, g));
}
function resetRide() {
  Object.assign(ride, { running: false, started: false, v: 0, elapsed: 0, samples: [], startTime: null, lastRec: 0, upDone: 0, done: false });
  ride.dist = ride.startDist = course ? Math.min(course.total - 1, S.startKm * 1000) : 0;
  $('go').textContent = 'Démarrer';
  resetBots();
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

// ---------- Fin de sortie ----------
let closing = null, sending = false; // sortie affichée dans le bilan
function saveRide() { if (ride.samples.length > 1) store.set('ht.lastRide', { courseName: course.name, samples: ride.samples, url: ride.url }); }
function stopRide() { ride.running = false; if (wakeLock) wakeLock.release().catch(() => {}); if (ride.started && !ride.done) $('go').textContent = 'Reprendre'; saveRide(); sendGrade(S.gears ? S.low : 0, true); }
function totals(a) {
  const n = a.length, hr = a.map(x => x[7]).filter(Boolean), avg = l => l.length ? l.reduce((p, q) => p + q, 0) / l.length : 0; let up = 0, low = a[0][3];
  for (const x of a) { if (x[3] > low + 1) { up += x[3] - low; low = x[3]; } else if (x[3] < low) low = x[3]; } // seuil de 1 m contre le bruit
  const t = Math.round((a[n - 1][0] - a[0][0]) / 1000), w = avg(a.map(x => x[5]));
  return { km: (a[n - 1][4] - a[0][4]) / 1000, t, w, hr: avg(hr), hrMax: Math.max(0, ...hr.slice(-20000)), up, kj: w * t / 1000 };
}
const clock = s => `${Math.floor(s / 3600)} h ${String(Math.floor(s / 60) % 60).padStart(2, '0')} min ${String(s % 60).padStart(2, '0')} s`;
function finState(msg, url) {
  $('finMsg').textContent = msg; $('finLink').hidden = !url; if (url) $('finLink').href = url;
  $('finSend').hidden = !!url; $('finSend').disabled = sending; $('finSend').textContent = sending ? 'Envoi…' : Strava.connected() ? 'Envoyer sur Strava' : 'Connecter Strava';
}
function openEnd(arrived) {
  const cur = ride.samples.length > 1, r = cur ? ride : store.get('ht.lastRide', null);
  if (!r || !r.samples || r.samples.length < 2) { toast('Aucune sortie enregistrée pour l\'instant'); return; }
  if (cur) stopRide();
  closing = { samples: r.samples, name: (cur ? course.name : r.courseName) || 'Sortie home-trainer', url: r.url, cur }; const k = totals(r.samples);
  $('finT').textContent = arrived ? 'Parcours terminé !' : cur ? 'Bilan de la sortie' : 'Dernière sortie';
  $('finStats').textContent = `${fmt(k.km)} km · ${clock(k.t)} · ${Math.round(k.up)} m D+\n${Math.round(k.w)} W de moyenne` + (k.hr ? ` · ${Math.round(k.hr)} bpm de moyenne` : ' · pas de cardio enregistré');
  $('finBack').textContent = cur && !ride.done ? 'Continuer à rouler' : 'Fermer';
  finState(r.url ? 'Déjà envoyée sur Strava.' : Strava.connected() ? '' : 'Connecte Strava pour l\'envoyer, ou télécharge le fichier.', r.url);
  if (!$('fin').open) $('fin').showModal();
  if (arrived && S.stravaAuto && Strava.connected() && !r.url) sendStrava();
}
function closeRide() { if (closing.cur && ride.started) { ride.done = true; $('go').textContent = 'Nouvelle sortie'; $('finBack').textContent = 'Fermer'; } }
async function sendStrava() {
  if (sending || !closing) return;
  if (!Strava.connected()) { $('fin').close(); syncForm(); $('dlg').showModal(); $('stravaBox').scrollIntoView(); return; }
  const c = closing; sending = true; closeRide(); finState('Envoi en cours, garde l\'appli ouverte…');
  try {
    const url = await Strava.upload(tcxOf(c.samples, c.name), c.name, 'home-trainer-' + c.samples[0][0]);
    c.url = url; if (c.cur) ride.url = url; store.set('ht.lastRide', { courseName: c.name, samples: c.samples, url });
    sending = false; finState('Sortie enregistrée sur Strava.', url);
  } catch (e) { sending = false; finState(e.name === 'TypeError' ? 'Pas de connexion Internet. La sortie est gardée ici, réessaie plus tard.' : e.message); }
}
$('end').addEventListener('click', () => openEnd(false));
$('finSend').addEventListener('click', sendStrava);
$('finFile').addEventListener('click', () => { closeRide(); saveTcx(closing.samples, closing.name); });
$('finBack').addEventListener('click', () => { $('fin').close(); if (closing.cur && !ride.done) $('go').click(); });

let lastTick = performance.now(), lastDraw = 0, lastSave = 0;
function tick() {
  const now = performance.now(), dt = Math.min(1, (now - lastTick) / 1000); lastTick = now;
  if (S.demo && !trainer) {
    live.power = ride.running ? +$('demoP').value : 0; live.lastData = now;
    live.cad = !live.power ? 0 : S.gears ? 105 - 45 * effort(realGrade() * S.diff / 100) : 85;
  }
  if (now - live.lastData > 3000) { live.power = 0; live.cad = 0; }
  if (course && ride.running && !ride.done) {
    ride.v = stepSpeed(ride.v, live.power, realGrade(), dt, S.mass, +S.pos, +S.crr);
    for (const b of bots) {
      b.v = b.dist >= course.total ? 0 : stepSpeed(b.v, b.p, course.grade[idx(course, b.dist)], dt, 78, .32, .004);
      b.dist = Math.min(course.total, b.dist + b.v * dt);
    }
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
      ride.done = true; $('go').textContent = 'Nouvelle sortie'; openEnd(true);
    }
    if (now - lastSave > 30000) { lastSave = now; store.set('ht.lastRide', { courseName: course.name, samples: ride.samples }); }
  }
  render();
  // Graphiques : seulement s'ils sont à l'écran, profil et carte toutes les 5 s
  if (now - lastDraw > 1000 && !$('scene').classList.contains('full')) { lastDraw = now; draws++; if (shown('next')) drawNext(); if (draws % 5 === 0) { if (shown('prof')) drawProfile(); if (shown('map')) drawMap(); } }
}

let draws = 0;
const shown = id => { const r = $(id).getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
const texts = {}, put = (id, v) => { v = String(v); if (texts[id] !== v) { texts[id] = v; $(id).textContent = v; } }; // n'écrit que ce qui change
function render() {
  if ($('scene').classList.contains('full')) put('hud', `${Math.round(live.power)} W   ${fmt(ride.v * 3.6)} km/h   ${live.hr || '–'} bpm   ${fmt(realGrade())} %   ${course ? fmt((course.total - ride.dist) / 1000) : 0} km`);
  put('pw', Math.round(live.power));
  put('spd', fmt(ride.v * 3.6));
  put('cad', Math.round(live.cad));
  put('hr', live.hr ? live.hr : '–');
  put('gr', fmt(realGrade()));
  put('gs', fmt(currentSentGrade()));
  const s = Math.floor(ride.elapsed), h = Math.floor(s / 3600), mi = Math.floor(s / 60) % 60, se = s % 60;
  put('tm', (h ? h + ':' + String(mi).padStart(2, '0') : mi) + ':' + String(se).padStart(2, '0'));
  put('dist', fmt((ride.dist - (ride.startDist || 0)) / 1000));
  put('rem', course ? fmt(Math.max(0, course.total - ride.dist) / 1000) : '0,0');
  put('up', Math.round(ride.upDone));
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
  const st = Math.max(2, Math.floor(c.n / w));
  for (let i = 0; i < c.n; i += st) x.lineTo(X(i), Y(c.ele[i]));
  x.lineTo(w, h - pad); x.closePath(); x.fillStyle = css('--sea'); x.fill();
  x.beginPath(); for (let i = 0; i < c.n; i += st) x[i ? 'lineTo' : 'moveTo'](X(i), Y(c.ele[i])); x.strokeStyle = css('--brown'); x.lineWidth = 1.5; x.stroke();
  const s0 = idx(c, ride.startDist || 0);
  x.beginPath(); for (let i = s0; i <= cur; i += st) x[i > s0 ? 'lineTo' : 'moveTo'](X(i), Y(c.ele[i])); x.strokeStyle = '#d6127e'; x.lineWidth = 3; x.stroke();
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
  const step = Math.max(1, Math.floor(c.pts.length / 900));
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
const footRO = new ResizeObserver(() => { document.body.style.paddingBottom = $('foot').offsetHeight + 16 + 'px'; document.body.style.setProperty('--foot', $('foot').offsetHeight + 'px'); drawAll(); });
footRO.observe(document.body); footRO.observe($('foot'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawAll);

// ---------- Export TCX ----------
function tcxOf(samples, name) {
  const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const last = samples[samples.length - 1], first = samples[0];
  const tps = samples.map(s => `<Trackpoint><Time>${iso(s[0])}</Time><Position><LatitudeDegrees>${s[1]}</LatitudeDegrees><LongitudeDegrees>${s[2]}</LongitudeDegrees></Position><AltitudeMeters>${s[3]}</AltitudeMeters><DistanceMeters>${s[4] - first[4]}</DistanceMeters>${s[7] ? `<HeartRateBpm><Value>${s[7]}</Value></HeartRateBpm>` : ''}<Cadence>${Math.min(254, s[6])}</Cadence><Extensions><ns3:TPX><ns3:Speed>${s[8]}</ns3:Speed><ns3:Watts>${s[5]}</ns3:Watts></ns3:TPX></Extensions></Trackpoint>`).join('\n');
  const esc = t => t.replace(/[<>&]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch]);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
<Activities><Activity Sport="Biking"><Id>${iso(first[0])}</Id>
<Lap StartTime="${iso(first[0])}"><TotalTimeSeconds>${Math.round((last[0] - first[0]) / 1000)}</TotalTimeSeconds><DistanceMeters>${last[4] - first[4]}</DistanceMeters><Calories>${Math.round(totals(samples).kj)}</Calories><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod>
<Track>
${tps}
</Track></Lap><Notes>${esc(name)}</Notes></Activity></Activities></TrainingCenterDatabase>`;
  return xml;
}
function saveTcx(samples, name) {
  const blob = new Blob([tcxOf(samples, name)], { type: 'application/vnd.garmin.tcx+xml' }), a = document.createElement('a'), d = new Date(samples[0][0]);
  a.href = URL.createObjectURL(blob); a.download = `home-trainer-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.tcx`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------- Démarrage ----------
$('warn').hidden = !!navigator.bluetooth; $('warn').textContent = NO_BT + ' Le mode démo reste utilisable.';
$('demoV').textContent = $('demoP').value + ' W';
const VERSION = 12;
log(`Appli version ${VERSION} chargée · Bluetooth web ${navigator.bluetooth ? 'disponible' : 'indisponible'}`);
if (window.Scene3D) {
  for (const [k, l] of Object.entries(Scene3D.LOOKS)) { const o = document.createElement('option'); o.value = k; o.textContent = l.name; $('look').append(o); }
  const NAMES = ['très claire', 'claire', 'dorée', 'hâlée', 'caramel', 'brune', 'foncée', 'très foncée'];
  Scene3D.SKINS.forEach((c, i) => { const b = document.createElement('button'); b.type = 'button'; b.value = c; b.style.background = c; b.setAttribute('aria-label', 'Peau ' + NAMES[i]); b.addEventListener('click', () => { $('cPeau').value = c; markSkin(); }); $('skins').append(b); });
  Scene3D.setQuality(S.q3d);
  Scene3D.start(() => ({ running: ride.running, tick: lastTick, preview: $('dlg').open ? { canvas: $('avatar'), look: formLook(), pos: $('pos').value } : null, riders: [
    { id: 0, dist: ride.dist, v: ride.v, cad: live.cad, side: 1.5, look: myLook(), pos: S.pos },
    ...bots.map(b => ({ id: b.id, dist: b.dist, v: b.v, cad: ride.running && b.v > .5 ? 78 + b.id * 4 : 0, side: b.side, look: Scene3D.LOOKS[b.look], pos: '0.32' }))] }));
  $('camBtn').addEventListener('click', () => { $('camBtn').textContent = 'Vue : ' + Scene3D.nextView(); });
}
// ---------- Strava et plein écran ----------
function syncStrava() {
  const on = Strava.connected(); $('stState').textContent = on ? 'Connecté' + (Strava.account() ? ' : ' + Strava.account() : '') : 'Non connecté';
  $('stSetup').hidden = on; $('stOut').hidden = !on; $('stDom').textContent = Strava.callbackDomain(); $('stId').value = Strava.clientId(); $('stKey').value = '';
}
$('stIn').addEventListener('click', () => { try { saveRide(); Strava.login($('stId').value.trim(), $('stKey').value.trim()); } catch (e) { toast(e.message, 5000); $('stState').textContent = e.message; } });
$('stOut').addEventListener('click', () => { Strava.disconnect(); syncStrava(); });
Strava.finishLogin().then(ok => { if (ok) { toast('Strava connecté'); if (store.get('ht.lastRide', null)) openEnd(false); } }).catch(e => toast(e.message, 7000));
// Vrai plein écran si le navigateur le permet ; sinon (iPhone) la vue remplit la page.
function setFull(f) {
  $('scene').classList.toggle('full', f); document.body.classList.toggle('full', f); $('fullBtn').textContent = f ? 'Quitter' : 'Plein écran'; render();
  const d = document, el = d.documentElement;
  if (f && !d.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {}); else if (!f && d.fullscreenElement) d.exitFullscreen().catch(() => {});
  if (!f) drawAll();
}
$('fullBtn').addEventListener('click', () => setFull(!document.body.classList.contains('full')));
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('full')) setFull(false); });
addEventListener('keydown', e => {
  if ($('dlg').open || $('fin').open || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  const f = document.body.classList.contains('full'); if (e.key === 'f' || e.key === 'F') setFull(!f); else if (e.key === 'Escape' && f) setFull(false);
});
renderGear(); fillCourses(); applyDemo(); loadCourse($('course').value);
setInterval(tick, 250);
}
