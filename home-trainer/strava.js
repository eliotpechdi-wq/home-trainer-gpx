// Envoi direct vers Strava, sans serveur. L'identifiant, le secret et les jetons de ton application
// Strava personnelle restent dans le stockage de ce navigateur : ils ne sont jamais dans le code.
const KEY = 'ht.strava', API = 'https://www.strava.com/api/v3';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = o => localStorage.setItem(KEY, JSON.stringify(o));
const here = () => location.origin + location.pathname;

export const connected = () => !!read().refresh;
export const account = () => read().name || '';
export const clientId = () => read().id || '';
export const callbackDomain = () => location.hostname;
export function disconnect() { const { id } = read(); write(id ? { id } : {}); }

export function login(id, secret) {
  const old = read(), key = secret || old.secret;
  if (!/^\d+$/.test(id) || !key) throw new Error('Remplis l\'ID client et le secret de ton application Strava');
  const state = crypto.randomUUID(); write({ id, secret: key, state });
  location.href = 'https://www.strava.com/oauth/authorize?' + new URLSearchParams({ client_id: id, redirect_uri: here(), response_type: 'code', approval_prompt: 'auto', scope: 'read,activity:write', state });
}

async function tokens(extra) {
  const c = read(), r = await fetch(API + '/oauth/token', { method: 'POST', body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, ...extra }) });
  if (!r.ok) throw new Error(r.status === 400 || r.status === 401 ? 'Strava refuse la connexion : vérifie l\'ID et le secret, puis reconnecte-toi' : 'Strava ne répond pas (' + r.status + ')');
  const t = await r.json(), n = { id: c.id, secret: c.secret, name: c.name, access: t.access_token, refresh: t.refresh_token, exp: t.expires_at };
  if (t.athlete) n.name = [t.athlete.firstname, t.athlete.lastname].filter(Boolean).join(' ');
  write(n); return n.access;
}

// Au retour de la page d'autorisation. Renvoie true si la connexion vient d'aboutir.
export async function finishLogin() {
  const q = new URLSearchParams(location.search); if (!q.has('state') || !(q.has('code') || q.has('error'))) return false;
  history.replaceState(null, '', here()); // le code ne reste pas dans l'adresse
  const c = read(); if (!c.state || c.state !== q.get('state')) throw new Error('Retour Strava inattendu : recommence la connexion');
  delete c.state; write(c);
  if (q.has('error')) throw new Error('Connexion Strava annulée');
  if (!(q.get('scope') || '').includes('activity:write')) throw new Error('Coche l\'autorisation d\'envoyer des activités sur la page Strava');
  await tokens({ code: q.get('code'), grant_type: 'authorization_code' }); return true;
}

// Envoie un fichier TCX et attend la fin du traitement. Renvoie l'adresse de l'activité.
export async function upload(tcx, name, id) {
  const c = read(); if (!c.refresh) throw new Error('Strava n\'est pas connecté');
  const token = c.exp * 1000 - Date.now() > 300000 ? c.access : await tokens({ grant_type: 'refresh_token', refresh_token: c.refresh });
  const auth = { Authorization: 'Bearer ' + token }, f = new FormData();
  f.append('file', new Blob([tcx], { type: 'application/xml' }), id + '.tcx');
  for (const [k, v] of Object.entries({ data_type: 'tcx', sport_type: 'VirtualRide', trainer: '1', name, external_id: id })) f.append(k, v);
  const r = await fetch(API + '/uploads', { method: 'POST', headers: auth, body: f }); let u = await r.json().catch(() => ({}));
  for (let i = 0; ; i++) {
    const dup = /duplicate of.*?(\d{5,})/i.exec(u.error || ''); if (dup) return 'https://www.strava.com/activities/' + dup[1];
    if (u.activity_id) return 'https://www.strava.com/activities/' + u.activity_id;
    if (u.error || !(u.id_str || u.id)) throw new Error('Strava a refusé la sortie : ' + (u.error || u.message || r.status).toString().replace(/<[^>]*>/g, ''));
    if (i > 30) throw new Error('Strava met trop de temps à répondre : vérifie dans l\'appli Strava avant de renvoyer');
    await new Promise(k => setTimeout(k, 1500)); u = await (await fetch(API + '/uploads/' + (u.id_str || u.id), { headers: auth })).json();
  }
}
