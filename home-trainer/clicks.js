// Manettes Zwift Click (première version et v2) en Bluetooth web.
// Protocole non officiel, documenté par la communauté : makinolo.com/blog/2024/07/26/zwift-ride-protocol, OpenBikeControl/bikecontrol, georgduees/zwoft.
const V2 = '0000fc82-0000-1000-8000-00805f9b34fb', V1 = '00000001-19ca-4651-86e5-fa29dcdd09d1', ID = n => `0000000${n}-19ca-4651-86e5-fa29dcdd09d1`;
const RIDE_ON = [0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e];
const BITS = { left: 1, up: 2, right: 4, down: 8, a: 0x10, b: 0x20, y: 0x40, z: 0x80, minus: 0x100, plus: 0x1000 }; // bit à 0 = bouton appuyé
const wait = ms => new Promise(r => setTimeout(r, ms));

function fields(b) { // lecture minimale du format protobuf : champs entiers seulement
  const o = {}; let i = 1; const int = () => { let v = 0, m = 1; while (i < b.length) { const x = b[i++]; v += (x & 127) * m; if (x < 128) return v; m *= 128; } return null; };
  while (i < b.length) { const tag = int(); if (!tag) return o; const w = tag & 7, f = tag >> 3; if (w === 0) { const v = int(); if (v === null) return o; if (!(f in o)) o[f] = v; } else if (w === 2) { const n = int(); if (n === null) return o; i += n; } else if (w === 5) i += 4; else if (w === 1) i += 8; else return o; }
  return o;
}
export function buttons(dv) { // liste des boutons appuyés, ou null si la trame parle d'autre chose
  const b = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength); if (b[0] !== 0x37 && b[0] !== 0x23) return null; const f = fields(b);
  if (b[0] === 0x37) return f[1] === undefined && f[2] === undefined ? null : [f[1] === 0 && 'plus', f[2] === 0 && 'minus'].filter(Boolean);
  return f[1] === undefined ? null : Object.keys(BITS).filter(k => !(f[1] & BITS[k]));
}

const pods = new Map(), lastPress = {};
export const count = () => [...pods.values()].filter(p => p.on).length;

// on : { press(bouton), change(), locked(), log(texte) }
export async function add(on) {
  const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [V2] }, { services: [V1] }, { namePrefix: 'Zwift Click' }], optionalServices: [V2, V1] });
  let p = pods.get(dev.id); if (p && p.on) return dev.name;
  if (!p) { p = { dev, on: false, held: [] }; pods.set(dev.id, p); dev.addEventListener('gattserverdisconnected', () => { if (!p.on) return; p.on = false; p.held = []; on.log('Manette déconnectée'); on.change(); again(p, on); }); }
  try { await open(p, on); } catch (e) { pods.delete(dev.id); try { dev.gatt.disconnect(); } catch {} throw e; }
  return dev.name;
}
async function again(p, on) { // la manette s'endort : elle revient dès qu'on appuie sur un bouton
  for (let i = 0; i < 200 && !p.on; i++) { await wait(3000); if (p.on) return; try { await open(p, on); on.log('Manette reconnectée'); } catch { try { p.dev.gatt.disconnect(); } catch {} } }
}
async function open(p, on) {
  const srv = await Promise.race([p.dev.gatt.connect(), wait(12000).then(() => { throw new Error('la manette ne répond pas : appuie sur un bouton pour la réveiller'); })]);
  let svc, v2 = true; try { svc = await srv.getPrimaryService(V2); } catch { svc = await srv.getPrimaryService(V1); v2 = false; }
  const [data, rx, tx] = [await svc.getCharacteristic(ID(2)), await svc.getCharacteristic(ID(3)), await svc.getCharacteristic(ID(4))];
  if (p.data !== data) {
    p.data = data;
    data.addEventListener('characteristicvaluechanged', e => {
      const v = (e.target && e.target.value) || data.value, now = v && buttons(v); if (!now) return;
      for (const b of now) if (!p.held.includes(b)) { // les deux manettes v2 répètent parfois le même appui
        const t = performance.now(), l = lastPress[b]; if (l && l.p !== p && t - l.t < 180) continue; lastPress[b] = { p, t }; on.press(b);
      }
      p.held = now;
    });
    tx.addEventListener('characteristicvaluechanged', e => { const v = (e.target && e.target.value) || tx.value; if (v && v.byteLength > 1 && v.getUint8(0) === 0xff && (v.getUint8(1) === 3 || v.getUint8(1) === 5)) { on.log('Manette verrouillée par Zwift'); on.locked(); } });
  }
  await data.startNotifications(); await tx.startNotifications();
  const say = b => (rx.writeValueWithResponse ? rx.writeValueWithResponse(new Uint8Array(b)) : rx.writeValue(new Uint8Array(b)));
  if (v2) { await say([...RIDE_ON, 2, 3]); await wait(100); await say([0, 8, 0]); await wait(100); await say([0, 8, 0x10]); } else await say(RIDE_ON);
  p.on = true; on.log(`Manette connectée : ${p.dev.name || '?'} (${v2 ? 'v2' : 'v1'})`); on.change();
}
