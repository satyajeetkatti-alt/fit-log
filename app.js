// Fit Log — personal fitness web app (iPhone home-screen app). Plain JS, no build step.
// Talks to Supabase directly over REST (auth, PostgREST, edge functions).
import { buildReport, SECTIONS } from './report.js';
const CFG = window.FIT_CONFIG;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r0 = (n) => Math.round(Number(n) || 0);
const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const numOrNull = (v) => (v === '' || v == null || isNaN(Number(v)) ? null : Number(v));
const ymd = (d) => d.toLocaleDateString('en-CA');
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
const MR_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const niceDay = (s) => {
  if (s === today()) return 'Today';
  if (s === addDays(today(), -1)) return 'Yesterday';
  if (s === addDays(today(), 1)) return 'Tomorrow';
  const d = new Date(s + 'T12:00:00');
  return `${MR_DAYS[d.getDay()]}, ${d.getDate()} ${d.toLocaleString('en-IN', { month: 'short' })}`;
};

const MEALS = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };
const SITES = {
  abdomen_upper_right: 'Abdomen – upper right', abdomen_upper_left: 'Abdomen – upper left',
  abdomen_lower_right: 'Abdomen – lower right', abdomen_lower_left: 'Abdomen – lower left',
  thigh_right: 'Right thigh', thigh_left: 'Left thigh',
};
const SITE_ORDER = Object.keys(SITES);
const DOSES = [2.5, 5, 7.5, 10, 12.5, 15];
const INTENSITY = { easy: 'Easy', moderate: 'Moderate', hard: 'Hard' };

// ---------- session ----------
let session = JSON.parse(localStorage.getItem('fit.session') || 'null');
const saveSession = (s) => { session = s; s ? localStorage.setItem('fit.session', JSON.stringify(s)) : localStorage.removeItem('fit.session'); };

async function authCall(path, body) {
  const res = await fetch(`${CFG.url}/auth/v1/${path}`, { method: 'POST', headers: { apikey: CFG.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.msg || j.error_description || j.message || 'Sign-in failed');
  return j;
}
async function refresh() {
  if (!session?.refresh_token) throw new Error('signed out');
  const j = await authCall('token?grant_type=refresh_token', { refresh_token: session.refresh_token });
  saveSession({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + j.expires_in * 1000, user: j.user });
}
async function token() {
  if (session && Date.now() > session.expires_at - 60_000) {
    try { await refresh(); } catch { saveSession(null); render(); throw new Error('Please sign in again'); }
  }
  return session?.access_token;
}

async function api(path, { method = 'GET', body, prefer } = {}) {
  const headers = { apikey: CFG.anonKey, Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${CFG.url}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 204) return null;
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new Error(j?.message || `Error ${res.status}`);
  return j;
}
const rpc = (name, args = {}) => api(`rpc/${name}`, { method: 'POST', body: args });
async function fn(name, body) {
  const res = await fetch(`${CFG.url}/functions/v1/${name}`, {
    method: 'POST', headers: { apikey: CFG.anonKey, Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) throw new Error(j.error || `Error ${res.status}`);
  return j;
}

// ---------- ui helpers ----------
let toastTimer;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = err ? 'err' : ''; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), err ? 5000 : 2200);
}
async function busy(btn, work) {
  const old = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> ' + (btn.dataset.busy || 'Please wait…');
  try { return await work(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; btn.innerHTML = old; }
}
function pickImages(multiple = false) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = multiple;
    inp.onchange = () => resolve([...inp.files]);
    inp.click();
  });
}
async function shrink(file, max = 1400) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return { image: c.toDataURL('image/jpeg', 0.82).split(',')[1], media_type: 'image/jpeg' };
  } finally { URL.revokeObjectURL(url); }
}
const bar = (val, target, color) => {
  const pct = target ? Math.min(100, (val / target) * 100) : 0;
  return `<div class="bar ${target && val > target ? 'over' : ''}"><i style="width:${pct}%;${color && !(target && val > target) ? `background:${color}` : ''}"></i></div>`;
};
function ring(val, target, label) {
  const R = 52, C = 2 * Math.PI * R, p = target ? Math.min(1, val / target) : 0;
  return `<div class="ring"><svg width="120" height="120"><circle cx="60" cy="60" r="${R}" stroke="#0f172a" stroke-width="12" fill="none"/>
    <circle cx="60" cy="60" r="${R}" stroke="${val > target ? 'var(--warn)' : 'var(--accent)'}" stroke-width="12" fill="none" stroke-linecap="round"
    stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - p)}"/></svg><div class="c"><b style="font-size:22px">${r0(val)}</b><span class="muted small">${label}</span></div></div>`;
}

// ---------- state ----------
let tab = localStorage.getItem('fit.tab') || 'today';
let foodDay = today();
let gymDay = today();
let profile = null;
async function loadProfile() {
  const rows = await api('profile?select=*');
  if (rows.length) profile = rows[0];
  else profile = (await api('profile', { method: 'POST', body: {}, prefer: 'return=representation' }))[0];
  return profile;
}

// ---------- router ----------
async function render() {
  const app = $('#app');
  if (!CFG.url.includes('.supabase.co') || CFG.anonKey.startsWith('YOUR')) {
    app.innerHTML = `<h1>Fit Log</h1><div class="card">Supabase URL and anon key are not set in config.js yet.</div>`;
    return;
  }
  if (!session) { $('#tabs').hidden = true; return renderLogin(); }
  $('#tabs').hidden = false;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  try {
    if (!profile) await loadProfile();
    await ({ today: renderToday, food: renderFood, body: renderBody, gym: renderGym, reports: renderReports, settings: renderSettings }[tab])(app);
  } catch (e) {
    app.innerHTML = `<div class="card">${esc(e.message)}<br><br><button class="ghost" id="retry">Try again</button></div>`;
    $('#retry').onclick = render;
  }
}
function go(t) { tab = t; localStorage.setItem('fit.tab', t); window.scrollTo(0, 0); render(); }
$$('#tabs button').forEach((b) => (b.onclick = () => go(b.dataset.tab)));

// ---------- login ----------
function renderLogin() {
  $('#app').innerHTML = `<h1>Fit Log</h1>
  <div class="card"><label>Email</label><input id="em" type="email" autocomplete="username">
  <label>Password</label><input id="pw" type="password" autocomplete="current-password">
  <div class="row" style="margin-top:14px"><button class="primary grow" id="in">Sign in</button><button class="ghost" id="up">Create account</button></div>
  <p class="muted small">Personal app. First time: use "Create account".</p></div>`;
  const creds = () => ({ email: $('#em').value.trim(), password: $('#pw').value });
  const done = (j) => {
    if (!j.access_token) return toast('Account created. Open the link in your email, then sign in.');
    saveSession({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + j.expires_in * 1000, user: j.user });
    render();
  };
  $('#in').onclick = (e) => busy(e.currentTarget, async () => done(await authCall('token?grant_type=password', creds())));
  $('#up').onclick = (e) => busy(e.currentTarget, async () => {
    if (creds().password.length < 8) throw new Error('Use a password of at least 8 characters');
    done(await authCall('signup', creds()));
  });
}

// ---------- TODAY ----------
async function renderToday(app) {
  const d = today();
  const [food, water, weights, health, doses, wo, whoopRows] = await Promise.all([
    api(`food_log?select=kcal,protein_g,carbs_g,fat_g&day=eq.${d}`),
    api(`water_log?select=ml&day=eq.${d}`),
    api('weight_log?select=day,weight_kg,source&order=day.desc&limit=8'),
    api(`health_daily?select=*&day=eq.${d}`),
    api('dose_log?select=taken_on,mg,site&order=taken_on.desc&limit=1'),
    api(`workout?select=focus,status,minutes,intensity,location&day=eq.${d}`),
    api(`whoop_daily?select=*&day=lte.${d}&order=day.desc&limit=1`),
  ]);
  const wh = whoopRows[0];
  const sum = (k) => food.reduce((s, r) => s + Number(r[k] || 0), 0);
  const kcal = sum('kcal'), pr = sum('protein_g'), ml = water.reduce((s, r) => s + r.ml, 0);
  const p = profile, h = health[0];
  const wToday = weights.find((w) => w.day === d);
  const wPrev = weights.find((w) => w.day !== d);
  const lastDose = doses[0];
  const nextDose = lastDose ? addDays(lastDose.taken_on, 7) : null;
  const doseLeft = nextDose ? daysBetween(d, nextDose) : null;
  const w = wo[0];

  app.innerHTML = `<h1>${niceDay(d)} <span class="muted" style="font-size:15px">${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span></h1>
  <div class="card"><div class="row" style="gap:16px">${ring(kcal, p.kcal_target, `/ ${p.kcal_target} kcal`)}
    <div class="grow"><div class="muted small">Protein ${r0(pr)} / ${p.protein_target_g} g</div>${bar(pr, p.protein_target_g, 'var(--protein)')}
    <div class="muted small" style="margin-top:8px">Carbs ${r0(sum('carbs_g'))} g · Fat ${r0(sum('fat_g'))} g</div>
    <div class="muted small" style="margin-top:8px">${Math.max(0, r0(p.kcal_target - kcal))} kcal left</div>
    <button class="ghost" style="margin-top:8px;padding:7px 12px" data-go="food">+ Log food</button></div></div></div>

  <div class="card"><div class="row between"><h2>💧 Water</h2><span class="muted">${(ml / 1000).toFixed(2)} / ${(p.water_target_ml / 1000).toFixed(1)} L</span></div>
    ${bar(ml, p.water_target_ml, 'var(--accent2)')}
    <div class="row" style="margin-top:10px"><button class="grow" data-water="250">+250</button><button class="grow" data-water="500">+500</button><button class="grow" data-water="1000">+1 L</button><button data-water="-250">−</button></div></div>

  <div class="grid2">
    <div class="card" data-go="body"><div class="muted small">⚖️ Weight</div>
      ${wToday ? `<div class="big">${r1(wToday.weight_kg)}<span class="muted small"> kg</span></div>${wPrev ? `<div class="small" style="color:${wToday.weight_kg <= wPrev.weight_kg ? 'var(--accent)' : 'var(--warn)'}">${wToday.weight_kg <= wPrev.weight_kg ? '▼' : '▲'} ${r1(Math.abs(wToday.weight_kg - wPrev.weight_kg))} kg</div>` : ''}`
        : `<div style="margin-top:6px">Not logged today</div><div class="muted small">Tap to add</div>`}</div>
    <div class="card" data-go="body"><div class="muted small">💉 Mounjaro</div>
      ${lastDose ? `<div style="font-weight:700;margin-top:4px">${doseLeft > 0 ? `in ${doseLeft} day${doseLeft === 1 ? '' : 's'}` : doseLeft === 0 ? 'Due today' : `${-doseLeft} day${doseLeft === -1 ? '' : 's'} late`}</div>
        <div class="muted small">Last: ${r1(lastDose.mg)} mg, ${esc(SITES[lastDose.site] || '')}</div>` : '<div style="margin-top:6px">Log a dose</div>'}</div>
  </div>

  <div class="card" data-go="gym"><div class="row between"><h2>🏋️ Today's workout</h2>${w ? statusPill(w.status) : ''}</div>
    ${w ? `<div>${esc(w.focus)}</div><div class="muted small">${INTENSITY[w.intensity]} · ${w.minutes} min · ${w.location === 'home' ? 'Home' : 'Gym'}</div>` : '<div class="muted">No plan yet, tap to create</div>'}</div>

  ${wh ? whoopCard(wh, d) : ''}

  <div class="card"><h2>❤️ Apple Health</h2>
    ${h ? `<div class="grid3"><div class="stat"><span class="muted small">Steps</span><b>${h.steps ?? '–'}</b></div>
      <div class="stat"><span class="muted small">Active kcal</span><b>${h.active_kcal != null ? r0(h.active_kcal) : '–'}</b></div>
      <div class="stat"><span class="muted small">Exercise</span><b>${h.exercise_min != null ? r0(h.exercise_min) + ' min' : '–'}</b></div></div>
      <div class="muted small" style="margin-top:6px">Last sync ${new Date(h.updated_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>`
      : '<div class="muted">No sync today yet. Set up the Shortcut in Settings.</div>'}</div>`;

  $$('[data-go]', app).forEach((el) => (el.onclick = () => go(el.dataset.go)));
  whoopAutoSync();
  $$('[data-water]', app).forEach((b) => (b.onclick = () => busy(b, async () => {
    await api('water_log', { method: 'POST', body: { day: d, ml: Number(b.dataset.water) } });
    render();
  })));
}
function statusPill(s) {
  return { planned: '<span class="pill">To do</span>', done: '<span class="pill green">Done</span>', partial: '<span class="pill amber">Partly done</span>', skipped: '<span class="pill red">Skipped</span>' }[s] || '';
}

// ---------- WHOOP ----------
const recColor = (v) => (v == null ? 'var(--muted)' : v >= 67 ? 'var(--accent)' : v >= 34 ? 'var(--warn)' : 'var(--bad)');
function whoopCard(w, d) {
  const stale = w.day !== d;
  return `<div class="card"><div class="row between"><h2>⌚ WHOOP</h2><span class="muted small">${stale ? niceDay(w.day) : 'Today'}</span></div>
    <div class="row" style="gap:14px"><div class="center" style="min-width:86px"><div class="big" style="color:${recColor(w.recovery_score)}">${w.recovery_score != null ? r0(w.recovery_score) + '%' : '–'}</div><div class="muted small">Recovery</div></div>
    <div class="grid2 grow" style="gap:6px">
      <div class="stat"><span class="muted small">HRV</span><b>${w.hrv_ms != null ? r0(w.hrv_ms) + ' ms' : '–'}</b></div>
      <div class="stat"><span class="muted small">Resting HR</span><b>${w.resting_hr ?? '–'}</b></div>
      <div class="stat"><span class="muted small">Sleep</span><b>${w.sleep_hours != null ? r1(w.sleep_hours) + ' h' : '–'}</b></div>
      <div class="stat"><span class="muted small">Strain</span><b>${w.strain != null ? r1(w.strain) : '–'}</b></div></div></div>
    ${(w.workouts || []).length ? `<div class="muted small" style="margin-top:8px">${w.workouts.map((x) => `${esc(x.sport)} ${x.minutes} min · strain ${x.strain ?? '–'}`).join(' | ')}</div>` : ''}</div>`;
}
let whoopSyncing = false;
async function whoopAutoSync() {
  if (whoopSyncing) return;
  try {
    const [st] = await rpc('whoop_status');
    if (!st?.connected) return;
    if (st.last_sync_at && Date.now() - new Date(st.last_sync_at).getTime() < 30 * 60_000) return;
    whoopSyncing = true;
    await fn('whoop', { action: 'sync', days: 3 });
    if (tab === 'today') render();
  } catch { /* shown in Settings */ } finally { whoopSyncing = false; }
}

// ---------- FOOD ----------
let draft = []; // AI / manual rows waiting to be saved
let draftMeal = null;
function defaultMeal() { const h = new Date().getHours(); return h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 19 ? 'snack' : 'dinner'; }

async function renderFood(app) {
  const [rows, recent] = await Promise.all([
    api(`food_log?select=*&day=eq.${foodDay}&order=created_at`),
    api('food_log?select=name,qty,kcal,protein_g,carbs_g,fat_g,fiber_g&order=created_at.desc&limit=120'),
  ]);
  draftMeal ||= defaultMeal();
  const sum = (k, list = rows) => list.reduce((s, r) => s + Number(r[k] || 0), 0);
  const seen = new Set(); const quick = [];
  for (const r of recent) { const k = r.name.toLowerCase(); if (!seen.has(k)) { seen.add(k); quick.push(r); } if (quick.length >= 12) break; }
  const p = profile;

  app.innerHTML = `<div class="daynav"><button id="prev">‹</button><h1 style="margin:0">${niceDay(foodDay)}</h1><button id="next" ${foodDay >= today() ? 'disabled' : ''}>›</button></div>
  <div class="card"><div class="row between"><b>${r0(sum('kcal'))} / ${p.kcal_target} kcal</b><span class="muted small">${Math.max(0, r0(p.kcal_target - sum('kcal')))} left</span></div>${bar(sum('kcal'), p.kcal_target)}
    <div class="grid3" style="margin-top:10px">
      <div><span class="muted small">Protein</span><br><b>${r0(sum('protein_g'))}</b><span class="muted small"> / ${p.protein_target_g} g</span>${bar(sum('protein_g'), p.protein_target_g, 'var(--protein)')}</div>
      <div><span class="muted small">Carbs</span><br><b>${r0(sum('carbs_g'))} g</b></div>
      <div><span class="muted small">Fat</span><br><b>${r0(sum('fat_g'))} g</b></div></div></div>

  <div class="card"><h2>+ Log food</h2>
    <div class="chips" id="meal">${Object.entries(MEALS).map(([k, v]) => `<button data-m="${k}" class="${k === draftMeal ? 'on' : ''}">${v}</button>`).join('')}</div>
    <textarea id="ftxt" style="margin-top:10px" placeholder="e.g. 2 chapati, 1 bowl dal, paneer sabzi, 1 glass buttermilk"></textarea>
    <div class="row" style="margin-top:8px"><button class="primary grow" id="ai" data-busy="AI is counting…">Count with AI</button><button class="blue" id="photo" data-busy="Photo…">📷 Photo</button><button class="ghost" id="manual">✍️</button></div>
    <div id="draft"></div>
    ${quick.length ? `<h3>Quick add (recent foods)</h3><div class="chips" id="quick">${quick.map((q, i) => `<button data-q="${i}">${esc(q.name)} <span class="muted small">${r0(q.kcal)}</span></button>`).join('')}</div>` : ''}
  </div>

  ${Object.entries(MEALS).map(([k, v]) => {
    const list = rows.filter((r) => r.meal === k);
    if (!list.length) return '';
    return `<div class="card"><div class="row between"><h2>${v}</h2><span class="muted">${r0(sum('kcal', list))} kcal</span></div>
      ${list.map((r) => `<div class="item"><div class="grow"><div>${esc(r.name)}</div><div class="muted small">${esc(r.qty || '')} · P ${r1(r.protein_g)} · C ${r1(r.carbs_g)} · F ${r1(r.fat_g)}</div></div>
        <b>${r0(r.kcal)}</b><button class="danger" data-del="${r.id}">✕</button></div>`).join('')}</div>`;
  }).join('')}`;

  $('#prev').onclick = () => { foodDay = addDays(foodDay, -1); render(); };
  $('#next').onclick = () => { foodDay = addDays(foodDay, 1); render(); };
  $$('#meal button').forEach((b) => (b.onclick = () => { draftMeal = b.dataset.m; $$('#meal button').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('#ai').onclick = (e) => busy(e.currentTarget, async () => {
    const text = $('#ftxt').value.trim();
    if (!text) throw new Error('Type what you ate');
    const r = await fn('ai', { action: 'food', text });
    draft.push(...r.items); drawDraft();
  });
  $('#photo').onclick = async (e) => {
    const [f] = await pickImages(); if (!f) return;
    busy(e.currentTarget, async () => {
      const img = await shrink(f);
      const r = await fn('ai', { action: 'food', ...img, text: $('#ftxt').value.trim() || undefined });
      draft.push(...r.items); drawDraft();
    });
  };
  $('#manual').onclick = () => { draft.push({ name: '', qty: '', kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }); drawDraft(); };
  $$('#quick button').forEach((b) => (b.onclick = () => { const q = quick[b.dataset.q]; draft.push({ ...q }); drawDraft(); }));
  $$('[data-del]', app).forEach((b) => (b.onclick = () => busy(b, async () => { await api(`food_log?id=eq.${b.dataset.del}`, { method: 'DELETE' }); render(); })));
  drawDraft();
}

function drawDraft() {
  const box = $('#draft'); if (!box) return;
  if (!draft.length) { box.innerHTML = ''; return; }
  const f = (i, k, w, type = 'number') => `<input data-i="${i}" data-k="${k}" type="${type}" ${type === 'number' ? 'inputmode="decimal" step="any"' : ''} value="${esc(draft[i][k] ?? '')}" style="${w}">`;
  box.innerHTML = `<h3>Check and save</h3>${draft.map((d, i) => `<div class="ex">
    <div class="row">${f(i, 'name', '', 'text')}<button class="danger" data-rm="${i}">✕</button></div>
    <div class="row" style="margin-top:6px">${f(i, 'qty', '', 'text')}</div>
    <div class="grid2" style="grid-template-columns:repeat(4,1fr);margin-top:6px;gap:6px">
      <div><span class="muted small">kcal</span>${f(i, 'kcal', '')}</div><div><span class="muted small">P g</span>${f(i, 'protein_g', '')}</div>
      <div><span class="muted small">C g</span>${f(i, 'carbs_g', '')}</div><div><span class="muted small">F g</span>${f(i, 'fat_g', '')}</div></div></div>`).join('')}
    <div class="row"><button class="primary grow" id="dsave">Save (${r0(draft.reduce((s, d) => s + Number(d.kcal || 0), 0))} kcal)</button><button class="ghost" id="dclear">Cancel</button></div>`;
  $$('input', box).forEach((inp) => (inp.oninput = () => { const v = inp.type === 'number' ? numOrNull(inp.value) : inp.value; draft[inp.dataset.i][inp.dataset.k] = v; }));
  $$('[data-rm]', box).forEach((b) => (b.onclick = () => { draft.splice(Number(b.dataset.rm), 1); drawDraft(); }));
  $('#dclear').onclick = () => { draft = []; drawDraft(); };
  $('#dsave').onclick = (e) => busy(e.currentTarget, async () => {
    const rows = draft.filter((d) => d.name?.trim()).map((d) => ({
      day: foodDay, meal: draftMeal, name: d.name.trim(), qty: d.qty || null,
      kcal: Number(d.kcal) || 0, protein_g: Number(d.protein_g) || 0, carbs_g: Number(d.carbs_g) || 0, fat_g: Number(d.fat_g) || 0, fiber_g: Number(d.fiber_g) || 0,
    }));
    if (!rows.length) throw new Error('Enter the food name');
    await api('food_log', { method: 'POST', body: rows });
    draft = []; toast('Saved'); render();
  });
}

// ---------- BODY: weight + Mounjaro ----------
let doseSite = null;
const METRICS = [
  ['weight_kg', 'Weight', 'kg', -1], ['body_fat_pct', 'Body fat', '%', -1], ['fat_mass_kg', 'Fat mass', 'kg', -1], ['muscle_kg', 'Skeletal muscle', 'kg', 1],
  ['bmi', 'BMI', '', -1], ['visceral_fat', 'Visceral fat', '', -1], ['subcut_fat_kg', 'Subcut. fat', 'kg', -1], ['body_water_pct', 'Body water', '%', 1],
  ['water_kg', 'Body water', 'kg', 0], ['protein_kg', 'Protein', 'kg', 1], ['mineral_kg', 'Mineral', 'kg', 0], ['bone_kg', 'Bone mass', 'kg', 0],
  ['bmr_kcal', 'BMR', 'kcal', 0], ['body_age', 'Body age', 'yrs', -1],
];
let bodyMetric = 'weight_kg';
let scaleDraft = [];
async function renderBody(app) {
  const [weights, doses] = await Promise.all([
    api('weight_log?select=*&order=day.desc&limit=1000'),
    api('dose_log?select=*&order=taken_on.desc,created_at.desc&limit=60'),
  ]);
  const order = (profile.dose_site_order && profile.dose_site_order.length ? profile.dose_site_order : SITE_ORDER).filter((s) => SITES[s]);
  const lastSite = doses[0]?.site;
  const suggested = lastSite && order.includes(lastSite) ? order[(order.indexOf(lastSite) + 1) % order.length] : order[0];
  doseSite ||= suggested;
  const lastMg = doses[0]?.mg ?? 2.5;
  const p = profile;
  const latest = weights[0];
  const start = p.start_weight_kg || weights[weights.length - 1]?.weight_kg;
  const asc = weights.slice().reverse();
  const shown = METRICS.filter(([k]) => asc.some((w) => w[k] != null));
  if (!shown.some(([k]) => k === bodyMetric)) bodyMetric = 'weight_kg';
  const cur = METRICS.find(([k]) => k === bodyMetric);
  const nextDue = doses[0] ? addDays(doses[0].taken_on, 7) : null;

  app.innerHTML = `<h1>Weight & dose</h1>
  <div class="card"><div class="row between"><h2>⚖️ Weight</h2>${latest ? `<span class="muted small">${niceDay(latest.day)}</span>` : ''}</div>
    ${latest ? `<div class="row between"><div class="big">${r1(latest.weight_kg)} <span class="muted small">kg</span></div>
      <div class="muted small" style="text-align:right">${start ? `Start ${r1(start)} → ${r1(latest.weight_kg - start)} kg` : ''}${p.goal_weight_kg ? `<br>Goal ${r1(p.goal_weight_kg)} kg (${r1(latest.weight_kg - p.goal_weight_kg)} to go)` : ''}</div></div>` : ''}
    <div class="row" style="margin-top:10px"><input id="wkg" type="number" inputmode="decimal" step="0.05" placeholder="kg" class="grow"><input id="wday" type="date" value="${today()}" style="width:150px"></div>
    <div class="row" style="margin-top:8px"><button class="primary grow" id="wsave">Save</button><button class="blue grow" id="cult" data-busy="Reading…">📷 Cult reports</button></div>
    <div class="muted small" style="margin-top:6px">You can pick many Cult screenshots at once — each one is read and listed for you to check.</div>
    <div id="scale"></div>
  </div>

  ${asc.length ? `<div class="card"><h2>📊 Body readings</h2>
    <div class="grid2" id="mgrid">${shown.map(([k, label, unit, good]) => {
      const pts = asc.filter((w) => w[k] != null);
      const first = Number(pts[0][k]), last = Number(pts[pts.length - 1][k]), diff = last - first;
      const col = Math.abs(diff) < 0.05 || !good ? 'var(--muted)' : diff * good > 0 ? 'var(--accent)' : 'var(--warn)';
      return `<div class="stat" data-m="${k}" style="cursor:pointer;${k === bodyMetric ? 'outline:2px solid var(--accent2)' : ''}">
        <div class="row between"><span class="muted small">${label}</span><span class="small" style="color:${col}">${diff > 0 ? '+' : ''}${r1(diff)}</span></div>
        <b>${k === 'bmr_kcal' ? r0(last) : r1(last)}<span class="muted small"> ${unit}</span></b>${spark(pts, k)}</div>`;
    }).join('')}</div>
    <h3>${cur[1]}${cur[2] ? ` (${cur[2]})` : ''} — all ${asc.filter((w) => w[bodyMetric] != null).length} readings</h3>
    ${chart(asc.filter((w) => w[bodyMetric] != null), bodyMetric)}
    <div style="max-height:260px;overflow:auto;margin-top:6px">${asc.slice().reverse().map((w) => `<div class="item"><div class="grow">${niceDay(w.day)} <span class="pill">${w.source === 'cult' ? 'Cult' : w.source === 'health' ? 'Health' : 'Manual'}</span>
      <div class="muted small">${METRICS.filter(([k]) => k !== 'weight_kg' && w[k] != null).map(([k, l, u]) => `${l} ${k === 'bmr_kcal' ? r0(w[k]) : r1(w[k])}${u === '%' ? '%' : ''}`).join(' · ')}</div></div>
      <b>${r1(w.weight_kg)}</b><button class="danger" data-wdel="${w.id}">✕</button></div>`).join('')}</div>
  </div>` : ''}

  <div class="card"><h2>💉 Mounjaro dose</h2>
    ${doses[0] ? `<div class="muted small" style="margin-bottom:8px">Last dose ${niceDay(doses[0].taken_on)} (${r1(doses[0].mg)} mg, ${esc(SITES[doses[0].site] || '–')}) · next due ${niceDay(nextDue)} on <b>${esc(SITES[suggested])}</b></div>` : ''}
    <label>Date</label><input id="dday" type="date" value="${nextDue && nextDue <= today() ? nextDue : today()}">
    <label>Dose (mg)</label><div class="chips" id="mg">${DOSES.map((m) => `<button data-mg="${m}" class="${m == lastMg ? 'on' : ''}">${m}</button>`).join('')}</div>
    <label>Injection site — as you see it looking down at yourself (green = next in your rotation, red = last time)</label>
    ${bodyMap(lastSite, suggested)}
    <div class="center" style="margin-top:6px"><b id="sitename">${esc(SITES[doseSite])}</b></div>
    <div class="muted small center">Rotation: ${order.map((s) => SHORT_SITE[s]).join(' → ')}</div>
    <label>Side effects / note (optional)</label><input id="dse" placeholder="e.g. nausea, low appetite">
    <button class="primary full" style="margin-top:12px" id="dsave2">Save dose</button>
    ${doses.length ? `<h3>History (${doses.length} doses)</h3>${doses.map((d, i) => `<div class="item"><div class="grow">${niceDay(d.taken_on)} · <b>${r1(d.mg)} mg</b><div class="muted small">Week ${doses.length - i} · ${esc(SITES[d.site] || '–')}${d.side_effects ? ' · ' + esc(d.side_effects) : ''}</div></div><button class="danger" data-ddel="${d.id}">✕</button></div>`).join('')}` : ''}
  </div>`;

  let mg = Number(lastMg);
  $$('#mg button').forEach((b) => (b.onclick = () => { mg = Number(b.dataset.mg); $$('#mg button').forEach((x) => x.classList.toggle('on', x === b)); }));
  $$('.zone', app).forEach((z) => (z.onclick = () => {
    doseSite = z.dataset.site; $$('.zone', app).forEach((x) => x.classList.toggle('sel', x === z)); $('#sitename').textContent = SITES[doseSite];
  }));
  $$('#mgrid [data-m]').forEach((el) => (el.onclick = () => { bodyMetric = el.dataset.m; render(); }));
  $('#dsave2').onclick = (e) => busy(e.currentTarget, async () => {
    await api('dose_log', { method: 'POST', body: { taken_on: $('#dday').value, mg, site: doseSite, side_effects: $('#dse').value.trim() || null } });
    doseSite = null; toast('Dose saved'); render();
  });
  $$('[data-ddel]', app).forEach((b) => (b.onclick = () => confirm('Delete this dose entry?') && busy(b, async () => { await api(`dose_log?id=eq.${b.dataset.ddel}`, { method: 'DELETE' }); render(); })));
  $$('[data-wdel]', app).forEach((b) => (b.onclick = () => confirm('Delete this weight entry?') && busy(b, async () => { await api(`weight_log?id=eq.${b.dataset.wdel}`, { method: 'DELETE' }); render(); })));

  const saveWeight = (row) => api('weight_log?on_conflict=user_id,day', { method: 'POST', body: row, prefer: 'resolution=merge-duplicates' });
  $('#wsave').onclick = (e) => busy(e.currentTarget, async () => {
    const kg = numOrNull($('#wkg').value);
    if (!kg || kg < 20 || kg > 300) throw new Error('Enter weight in kg');
    await saveWeight({ day: $('#wday').value, weight_kg: kg, source: 'manual' });
    toast('Saved'); render();
  });
  $('#cult').onclick = async (e) => {
    const files = await pickImages(true); if (!files.length) return;
    const btn = e.currentTarget;
    busy(btn, async () => {
      for (let i = 0; i < files.length; i++) {
        btn.innerHTML = `<span class="spinner"></span> Reading ${i + 1} of ${files.length}…`;
        try {
          const r = await fn('ai', { action: 'scale', ...(await shrink(files[i], 1800)) });
          scaleDraft.push({ ...r, day: r.date && r.date <= today() ? r.date : '', noDate: !(r.date && r.date <= today()) });
        } catch (err) { toast(`Photo ${i + 1}: ${err.message}`, true); }
      }
      scaleDraft.sort((a, b) => String(a.day).localeCompare(String(b.day)));
      drawScaleDraft(saveWeight);
    });
  };
  drawScaleDraft(saveWeight);
}

const SHORT_SITE = { abdomen_lower_right: 'LR', abdomen_lower_left: 'LL', thigh_right: 'RT', thigh_left: 'LT', abdomen_upper_right: 'UR', abdomen_upper_left: 'UL' };

function drawScaleDraft(saveWeight) {
  const box = $('#scale'); if (!box) return;
  if (!scaleDraft.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h3>Read from ${scaleDraft.length} report${scaleDraft.length > 1 ? 's' : ''} — please check</h3>${scaleDraft.map((r, i) => `<div class="ex">
    <div class="row"><input type="date" data-i="${i}" data-k="day" value="${esc(r.day)}" max="${today()}" class="grow" style="${r.noDate ? 'border-color:var(--bad)' : ''}"><button class="danger" data-rm="${i}">✕</button></div>
    ${r.noDate ? '<div class="small" style="color:var(--bad)">Date not visible on this screenshot — please enter it.</div>' : ''}
    <div class="grid2" style="grid-template-columns:repeat(4,1fr);gap:6px;margin-top:6px">${METRICS.map(([k, l]) => `<div><span class="muted small">${l}</span><input type="number" inputmode="decimal" step="any" data-i="${i}" data-k="${k}" value="${r[k] ?? ''}" style="padding:7px"></div>`).join('')}</div></div>`).join('')}
    <div class="row"><button class="primary grow" id="ssave">Save all</button><button class="ghost" id="sclear">Cancel</button></div>`;
  $$('input', box).forEach((inp) => (inp.oninput = () => { const r = scaleDraft[inp.dataset.i]; r[inp.dataset.k] = inp.dataset.k === 'day' ? inp.value : numOrNull(inp.value); if (inp.dataset.k === 'day') r.noDate = !inp.value; }));
  $$('[data-rm]', box).forEach((b) => (b.onclick = () => { scaleDraft.splice(Number(b.dataset.rm), 1); drawScaleDraft(saveWeight); }));
  $('#sclear').onclick = () => { scaleDraft = []; drawScaleDraft(saveWeight); };
  $('#ssave').onclick = (e) => busy(e.currentTarget, async () => {
    if (scaleDraft.some((r) => !r.day)) throw new Error('Every report needs a date');
    if (scaleDraft.some((r) => !r.weight_kg)) throw new Error('Every report needs a weight');
    const days = scaleDraft.map((r) => r.day);
    if (new Set(days).size !== days.length) throw new Error('Two reports have the same date — one reading per day');
    for (const r of scaleDraft) {
      const row = { day: r.day, source: 'cult' };
      for (const [k] of METRICS) row[k] = numOrNull(r[k]);
      if (row.body_fat_pct == null && row.fat_mass_kg) row.body_fat_pct = Math.round(row.fat_mass_kg / row.weight_kg * 1000) / 10;
      if (row.body_water_pct == null && row.water_kg) row.body_water_pct = Math.round(row.water_kg / row.weight_kg * 1000) / 10;
      await saveWeight(row);
    }
    toast(`${scaleDraft.length} report${scaleDraft.length > 1 ? 's' : ''} saved`); scaleDraft = []; render();
  });
}

function bodyMap(last, next) {
  const z = (site, x, y, w, h, txt) => `<rect class="zone ${site === doseSite ? 'sel' : site === last ? 'last' : site === next ? 'next' : ''}" data-site="${site}" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/><text x="${x + w / 2}" y="${y + h / 2 + 4}">${txt}</text>`;
  return `<svg class="body-map" viewBox="0 0 240 330">
    <path d="M40 10 h160 q10 0 12 12 l8 150 q0 12 -12 12 h-176 q-12 0 -12 -12 l8 -150 q2 -12 12 -12z" fill="#1e293b"/>
    <text x="120" y="26" style="fill:#94a3b8">Abdomen</text>
    ${z('abdomen_upper_left', 30, 36, 86, 62, 'Upper left')}${z('abdomen_upper_right', 124, 36, 86, 62, 'Upper right')}
    <circle cx="120" cy="108" r="5" fill="#94a3b8"/>
    ${z('abdomen_lower_left', 30, 118, 86, 62, 'Lower left')}${z('abdomen_lower_right', 124, 118, 86, 62, 'Lower right')}
    ${z('thigh_left', 34, 200, 80, 120, 'Left thigh')}${z('thigh_right', 126, 200, 80, 120, 'Right thigh')}
  </svg>`;
}

function spark(rows, key) {
  if (rows.length < 2) return '';
  const W = 120, H = 28, ys = rows.map((r) => Number(r[key]));
  const min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
  const pts = ys.map((v, i) => `${((i / (ys.length - 1)) * W).toFixed(1)},${(H - 2 - ((v - min) / span) * (H - 4)).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:28px;margin-top:4px" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="#38bdf8" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}

function chart(rows, key = 'weight_kg') {
  if (!rows.length) return '';
  const W = 520, H = 160, P = 34;
  const ys = rows.map((r) => Number(r[key]));
  const pad = Math.max(0.5, (Math.max(...ys) - Math.min(...ys)) * 0.1);
  const min = Math.min(...ys) - pad, max = Math.max(...ys) + pad;
  const t0 = new Date(rows[0].day).getTime(), t1 = Math.max(t0 + 864e5, new Date(rows[rows.length - 1].day).getTime());
  const X = (d) => P + ((new Date(d).getTime() - t0) / (t1 - t0)) * (W - P - 10);
  const Y = (v) => H - 22 - ((v - min) / (max - min)) * (H - 34);
  const fmt = (v) => (key === 'bmr_kcal' ? r0(v) : r1(v));
  const pts = rows.map((r) => `${X(r.day).toFixed(1)},${Y(r[key]).toFixed(1)}`).join(' ');
  const goal = key === 'weight_kg' && profile.goal_weight_kg && profile.goal_weight_kg > min && profile.goal_weight_kg < max;
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;margin-top:8px">
    <text x="0" y="${Y(max - pad) + 4}" fill="#94a3b8" font-size="12">${fmt(max - pad)}</text>
    <text x="0" y="${Y(min + pad) + 4}" fill="#94a3b8" font-size="12">${fmt(min + pad)}</text>
    ${goal ? `<line x1="${P}" x2="${W - 10}" y1="${Y(profile.goal_weight_kg)}" y2="${Y(profile.goal_weight_kg)}" stroke="#22c55e" stroke-dasharray="4 4"/><text x="${W - 10}" y="${Y(profile.goal_weight_kg) - 4}" fill="#22c55e" font-size="11" text-anchor="end">goal</text>` : ''}
    <polyline points="${pts}" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-linejoin="round"/>
    ${rows.map((r) => `<circle cx="${X(r.day)}" cy="${Y(r[key])}" r="3" fill="#38bdf8"/>`).join('')}
    <text x="${P}" y="${H - 4}" fill="#94a3b8" font-size="12">${niceDay(rows[0].day)}</text>
    <text x="${W - 10}" y="${H - 4}" fill="#94a3b8" font-size="12" text-anchor="end">${niceDay(rows[rows.length - 1].day)}</text></svg>`;
}

// ---------- GYM ----------
let planOpts = JSON.parse(localStorage.getItem('fit.planOpts') || '{"intensity":"moderate","minutes":45,"location":"gym"}');
let showPlanForm = false;
let equipDraft = [];
async function renderGym(app) {
  const [wo, equip, hist] = await Promise.all([
    api(`workout?select=*&day=eq.${gymDay}`),
    api('equipment?select=*&order=kind,name'),
    api(`workout?select=day,focus,status,intensity,minutes,location&day=lt.${today()}&order=day.desc&limit=10`),
  ]);
  const w = wo[0];
  const form = !w || showPlanForm;
  const rec = (await api(`whoop_daily?select=day,recovery_score,sleep_hours&day=eq.${today()}`))[0];

  app.innerHTML = `<h1>Workout</h1>
  <div class="seg" id="gday" style="margin-bottom:12px"><button data-d="${today()}" class="${gymDay === today() ? 'on' : ''}">Today</button><button data-d="${addDays(today(), 1)}" class="${gymDay !== today() ? 'on' : ''}">Tomorrow</button></div>
  ${form && rec?.recovery_score != null ? `<div class="card small">⌚ WHOOP recovery today: <b style="color:${recColor(rec.recovery_score)}">${r0(rec.recovery_score)}%</b>${rec.sleep_hours != null ? ` · sleep ${r1(rec.sleep_hours)} h` : ''}. The plan takes this into account.</div>` : ''}
  ${form ? planForm(!!w) : planView(w)}
  <div class="card"><div class="row between"><h2>🏋️ Gym equipment (${equip.filter((e) => e.active).length})</h2></div>
    <p class="muted small">Add photos of your gym's machines. AI lists the equipment, and gym plans use only this list.</p>
    <div class="row"><button class="blue grow" id="eph" data-busy="Identifying…">📷 Gym photos</button><button class="ghost" id="eadd">+ Name</button></div>
    <div id="edraft"></div>
    ${equip.map((e) => `<div class="item ${e.active ? '' : 'skip'}"><div class="grow">${esc(e.name)} <span class="pill">${esc(e.kind || '')}</span>${e.max_weight_kg ? `<span class="muted small"> · ${r1(e.max_weight_kg)} kg max</span>` : ''}</div>
      <button class="danger" data-edel="${e.id}">✕</button></div>`).join('')}
  </div>
  ${hist.length ? `<div class="card"><h2>Past sessions</h2>${hist.map((h) => `<div class="item"><div class="grow">${niceDay(h.day)} · ${esc(h.focus || '')}<div class="muted small">${INTENSITY[h.intensity]} · ${h.minutes} min · ${h.location === 'home' ? 'Home' : 'Gym'}</div></div>${statusPill(h.status)}</div>`).join('')}</div>` : ''}`;

  $$('#gday button').forEach((b) => (b.onclick = () => { gymDay = b.dataset.d; showPlanForm = false; render(); }));
  if (form) bindPlanForm(); else bindPlanView(w);

  $('#eph').onclick = async (e) => {
    const files = await pickImages(true); if (!files.length) return;
    busy(e.currentTarget, async () => {
      for (const f of files) {
        const r = await fn('ai', { action: 'equipment', ...(await shrink(f, 1600)) });
        for (const it of r.items) if (!equip.some((x) => x.name.toLowerCase() === it.name.toLowerCase()) && !equipDraft.some((x) => x.name.toLowerCase() === it.name.toLowerCase())) equipDraft.push({ ...it, keep: true });
      }
      drawEquipDraft();
    });
  };
  $('#eadd').onclick = () => { const n = prompt('Equipment name (e.g. Leg press)'); if (n?.trim()) { equipDraft.push({ name: n.trim(), kind: 'other', keep: true }); drawEquipDraft(); } };
  $$('[data-edel]', app).forEach((b) => (b.onclick = () => confirm('Remove this equipment?') && busy(b, async () => { await api(`equipment?id=eq.${b.dataset.edel}`, { method: 'DELETE' }); render(); })));
  drawEquipDraft();
}
function drawEquipDraft() {
  const box = $('#edraft'); if (!box) return;
  if (!equipDraft.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h3>New equipment found</h3>${equipDraft.map((e, i) => `<label class="item" style="margin:0;color:var(--text);font-size:15px"><input type="checkbox" data-k="${i}" ${e.keep ? 'checked' : ''} style="width:auto"> <span class="grow">${esc(e.name)} <span class="pill">${esc(e.kind)}</span></span></label>`).join('')}
    <div class="row"><button class="primary grow" id="esave">Add to list</button><button class="ghost" id="ecl">Cancel</button></div>`;
  $$('[data-k]', box).forEach((c) => (c.onchange = () => (equipDraft[c.dataset.k].keep = c.checked)));
  $('#ecl').onclick = () => { equipDraft = []; drawEquipDraft(); };
  $('#esave').onclick = (e) => busy(e.currentTarget, async () => {
    const rows = equipDraft.filter((x) => x.keep).map(({ name, kind, max_weight_kg, notes }) => ({ name, kind, max_weight_kg: max_weight_kg ?? null, notes: notes || null }));
    if (rows.length) await api('equipment', { method: 'POST', body: rows });
    equipDraft = []; toast('Equipment saved'); render();
  });
}

function planForm(hasPlan) {
  return `<div class="card"><h2>${hasPlan ? 'New plan' : `Create ${gymDay === today() ? "today's" : "tomorrow's"} plan`}</h2>
    <label>Intensity</label><div class="seg" id="pint">${Object.entries(INTENSITY).map(([k, v]) => `<button data-v="${k}" class="${planOpts.intensity === k ? 'on' : ''}">${v}</button>`).join('')}</div>
    <label>Duration</label><div class="chips" id="pmin">${[20, 30, 40, 45, 50, 60, 75, 90].map((m) => `<button data-v="${m}" class="${planOpts.minutes == m ? 'on' : ''}">${m} min</button>`).join('')}</div>
    <label>Where?</label><div class="seg" id="ploc"><button data-v="gym" class="${planOpts.location === 'gym' ? 'on' : ''}">🏋️ Gym</button><button data-v="home" class="${planOpts.location === 'home' ? 'on' : ''}">🏠 Home</button></div>
    <label>Anything to tell the coach? (optional)</label><input id="pnote" placeholder="e.g. lower back sore / 5 kg dumbbells at home / no legs today">
    <div class="row" style="margin-top:12px"><button class="primary grow" id="pgo" data-busy="AI is planning…">Create plan</button>${hasPlan ? '<button class="ghost" id="pcancel">Cancel</button>' : ''}</div></div>`;
}
function bindPlanForm() {
  const seg = (id, key, numeric) => $$(`#${id} button`).forEach((b) => (b.onclick = () => {
    planOpts[key] = numeric ? Number(b.dataset.v) : b.dataset.v; $$(`#${id} button`).forEach((x) => x.classList.toggle('on', x === b));
  }));
  seg('pint', 'intensity'); seg('pmin', 'minutes', true); seg('ploc', 'location');
  if ($('#pcancel')) $('#pcancel').onclick = () => { showPlanForm = false; render(); };
  $('#pgo').onclick = (e) => busy(e.currentTarget, async () => {
    localStorage.setItem('fit.planOpts', JSON.stringify(planOpts));
    await fn('ai', { action: 'plan', day: gymDay, ...planOpts, note: $('#pnote').value.trim() });
    showPlanForm = false; render();
  });
}

function planView(w) {
  const ex = w.plan.exercises || [];
  const res = w.results || [];
  const firstNum = (s) => parseInt(String(s).match(/\d+/)?.[0] || '', 10) || '';
  return `<div class="card"><div class="row between"><h2>${esc(w.focus || '')}</h2>${statusPill(w.status)}</div>
    <div class="muted small">${INTENSITY[w.intensity]} · ${w.minutes} min · ${w.location === 'home' ? 'Home' : 'Gym'}</div>
    ${w.plan.coach_note ? `<p class="small">💬 ${esc(w.plan.coach_note)}</p>` : ''}
    ${w.plan.warmup ? `<p class="small"><b>Warm-up:</b> ${esc(w.plan.warmup)}</p>` : ''}
    ${ex.map((e, i) => {
      const r = res[i] || {};
      const sets = Array.from({ length: e.sets || 1 }, (_, s) => r.sets?.[s] || { reps: firstNum(e.reps), weight_kg: e.weight_kg ?? '', done: false });
      return `<div class="ex ${r.skipped ? 'skip' : sets.every((s) => s.done) ? 'done' : ''}" data-ex="${i}">
        <div class="row between"><b>${i + 1}. ${esc(e.name)}</b><button class="ghost small" style="padding:4px 8px" data-skip="${i}">${r.skipped ? 'Undo' : 'Skip'}</button></div>
        <div class="muted small">${esc(e.equipment || '')} · ${e.sets} × ${esc(e.reps)}${e.weight_kg ? ` @ ${r1(e.weight_kg)} kg` : ''}${e.rest_s ? ` · rest ${e.rest_s}s` : ''}</div>
        ${e.tip ? `<div class="small" style="margin-top:4px">💡 ${esc(e.tip)}</div>` : ''}
        <div class="setrow muted small" style="margin-top:8px"><span>Set</span><span>Reps</span><span>kg</span><span></span></div>
        ${sets.map((s, si) => `<div class="setrow"><span class="muted">${si + 1}</span>
          <input type="number" inputmode="numeric" data-f="reps" value="${esc(s.reps)}"><input type="number" inputmode="decimal" step="any" data-f="weight_kg" value="${esc(s.weight_kg ?? '')}" placeholder="–">
          <button class="tick ${s.done ? 'on' : ''}" data-tick>✓</button></div>`).join('')}
      </div>`;
    }).join('')}
    ${w.plan.cooldown ? `<p class="small"><b>Cool-down:</b> ${esc(w.plan.cooldown)}</p>` : ''}
    <label>How did it feel? (the next plan uses this)</label><input id="wfb" value="${esc(w.feedback || '')}" placeholder="e.g. bench press felt easy, shoulder hurt">
    <button class="primary full" style="margin-top:10px" id="wsave">Save</button>
    <div class="row" style="margin-top:8px"><button class="ghost grow" id="wskip">Didn't train today</button><button class="ghost grow" id="wnew">New plan</button></div></div>`;
}
function bindPlanView(w) {
  const skipped = new Set((w.results || []).map((r, i) => (r?.skipped ? i : -1)).filter((i) => i >= 0));
  $$('[data-tick]').forEach((b) => (b.onclick = () => {
    b.classList.toggle('on');
    const card = b.closest('.ex');
    card.classList.toggle('done', $$('[data-tick]', card).every((x) => x.classList.contains('on')));
  }));
  $$('[data-skip]').forEach((b) => (b.onclick = () => {
    const i = Number(b.dataset.skip); const card = b.closest('.ex');
    if (skipped.has(i)) skipped.delete(i); else skipped.add(i);
    card.classList.toggle('skip', skipped.has(i)); b.textContent = skipped.has(i) ? 'Undo' : 'Skip';
  }));
  const collect = () => $$('.ex[data-ex]').map((card) => {
    const i = Number(card.dataset.ex);
    return { name: w.plan.exercises[i].name, skipped: skipped.has(i), sets: $$('.setrow:not(.muted)', card).map((row) => ({
      reps: numOrNull($('[data-f=reps]', row).value), weight_kg: numOrNull($('[data-f=weight_kg]', row).value), done: $('[data-tick]', row).classList.contains('on'),
    })) };
  });
  const save = (results, status) => api(`workout?id=eq.${w.id}`, { method: 'PATCH', body: { results, status, feedback: $('#wfb').value.trim() || null } });
  $('#wsave').onclick = (e) => busy(e.currentTarget, async () => {
    const results = collect();
    const all = results.flatMap((r) => (r.skipped ? r.sets.map(() => false) : r.sets.map((s) => s.done)));
    const status = all.length && all.every(Boolean) ? 'done' : all.some(Boolean) ? 'partial' : 'planned';
    await save(results, status); toast(status === 'done' ? 'Well done! Workout complete 💪' : 'Saved'); render();
  });
  $('#wskip').onclick = (e) => busy(e.currentTarget, async () => { await save(collect().map((r) => ({ ...r, skipped: true })), 'skipped'); toast('Logged: no workout today'); render(); });
  $('#wnew').onclick = () => { showPlanForm = true; render(); };
}

// ---------- REPORTS (PDF, From → To) ----------
let repFrom = addDays(today(), -6), repTo = today();
let repSections = { ...Object.fromEntries(Object.keys(SECTIONS).map((k) => [k, k !== 'foods'])), ...JSON.parse(localStorage.getItem('fit.repSections') || '{}') };
let repFile = null;
async function renderReports(app) {
  const t = today(), d = new Date();
  const monthStart = ymd(new Date(d.getFullYear(), d.getMonth(), 1));
  const lastMonthStart = ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), lastMonthEnd = ymd(new Date(d.getFullYear(), d.getMonth(), 0));
  const quick = [['Last 7 days', addDays(t, -6), t], ['Last 30 days', addDays(t, -29), t], ['This month', monthStart, t], ['Last month', lastMonthStart, lastMonthEnd]];
  app.innerHTML = `<h1>Reports</h1>
  <div class="card"><h2>Period</h2>
    <div class="chips" id="rq">${quick.map(([l, a, b], i) => `<button data-i="${i}" class="${a === repFrom && b === repTo ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="grid2" style="margin-top:6px"><div><label>From</label><input id="rfrom" type="date" value="${repFrom}" max="${t}"></div><div><label>To</label><input id="rto" type="date" value="${repTo}" max="${t}"></div></div></div>
  <div class="card"><h2>Include</h2>
    ${Object.entries(SECTIONS).map(([k, l]) => `<label class="item" style="margin:0;color:var(--text);font-size:15px"><input type="checkbox" data-s="${k}" ${repSections[k] ? 'checked' : ''} style="width:auto"> <span class="grow">${l}</span></label>`).join('')}
  </div>
  <button class="primary full" id="rmake" data-busy="Making PDF…">Create PDF</button>
  <div id="rout" style="margin-top:12px"></div>`;

  const clear = () => { repFile = null; $('#rout').innerHTML = ''; };
  $$('#rq button').forEach((b) => (b.onclick = () => { [, repFrom, repTo] = quick[b.dataset.i]; render(); }));
  $('#rfrom').onchange = (e) => { repFrom = e.target.value; clear(); $$('#rq button').forEach((x) => x.classList.remove('on')); };
  $('#rto').onchange = (e) => { repTo = e.target.value; clear(); $$('#rq button').forEach((x) => x.classList.remove('on')); };
  $$('[data-s]').forEach((c) => (c.onchange = () => { repSections[c.dataset.s] = c.checked; localStorage.setItem('fit.repSections', JSON.stringify(repSections)); clear(); }));
  $('#rmake').onclick = (e) => busy(e.currentTarget, async () => {
    if (!repFrom || !repTo) throw new Error('Pick both dates');
    if (repFrom > repTo) throw new Error('"From" must be before "To"');
    if (!Object.values(repSections).some(Boolean)) throw new Error('Pick at least one section');
    const blob = await buildReport({ from: repFrom, to: repTo, sections: repSections, profile, api });
    const name = `FitLog-report-${repFrom}-to-${repTo}.pdf`;
    repFile = new File([blob], name, { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const canShare = navigator.canShare && navigator.canShare({ files: [repFile] });
    $('#rout').innerHTML = `<div class="card"><b>${esc(name)}</b><div class="muted small">${(blob.size / 1024).toFixed(0)} KB</div>
      <div class="row" style="margin-top:10px">${canShare ? '<button class="blue grow" id="rshare">Share PDF</button>' : ''}<a class="btn grow" style="text-align:center;text-decoration:none" href="${url}" download="${esc(name)}">Download</a><a class="btn" style="text-decoration:none" href="${url}" target="_blank">Open</a></div></div>`;
    if ($('#rshare')) $('#rshare').onclick = () => navigator.share({ files: [repFile], title: name }).catch((err) => err.name !== 'AbortError' && toast(err.message, true));
  });
}

// ---------- SETTINGS ----------
async function renderSettings(app) {
  const p = profile;
  const f = (k, l, type = 'number', ph = '') => `<div><label>${l}</label><input data-p="${k}" type="${type}" ${type === 'number' ? 'inputmode="decimal" step="any"' : ''} value="${esc(p[k] ?? '')}" placeholder="${ph}"></div>`;
  app.innerHTML = `<h1>Settings</h1>
  <div class="card"><h2>Profile & goals</h2>
    <div class="grid2">${f('name', 'Name', 'text')}${f('height_cm', 'Height cm')}${f('start_weight_kg', 'Start weight kg')}${f('goal_weight_kg', 'Goal weight kg')}
    ${f('kcal_target', 'Daily kcal')}${f('protein_target_g', 'Protein g')}${f('water_target_ml', 'Water ml')}${f('session_minutes', 'Usual workout min')}</div>
    ${f('gym_goal', 'Training goal', 'text')}
    <div class="grid2"><div><label>Experience</label><select data-p="experience">${['beginner', 'intermediate', 'advanced'].map((x) => `<option ${p.experience === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>${f('gym_days_per_week', 'Days per week')}</div>
    ${f('injuries', 'Injuries / cautions', 'text', 'e.g. left knee')}
    <p class="muted small">Set kcal and protein targets with your doctor or dietitian.</p>
    <button class="primary full" id="psave">Save</button></div>

  <div class="card"><h2>❤️ Apple Health (Shortcut)</h2>
    <p class="small">A 6-step Shortcut on your iPhone sends today's steps and weight from Apple Health to Fit Log, and writes your Fit Log water into Health.</p>
    <div id="hguide"></div></div>

  <div class="card"><h2>⌚ WHOOP</h2><div id="whoopbox" class="muted small">Checking…</div></div>

  <div class="card"><h2>Data</h2>
    <button class="ghost full" id="export">Download all data (JSON backup)</button>
    <button class="ghost full" style="margin-top:8px" id="out">Sign out</button>
    <p class="muted small">${esc(session.user?.email || '')}</p></div>`;

  $('#psave').onclick = (e) => busy(e.currentTarget, async () => {
    const body = {};
    $$('[data-p]').forEach((i) => (body[i.dataset.p] = i.type === 'number' ? numOrNull(i.value) : i.value.trim() || null));
    for (const k of ['kcal_target', 'protein_target_g', 'water_target_ml', 'gym_days_per_week', 'session_minutes']) if (body[k] != null) body[k] = Math.round(body[k]);
    profile = (await api(`profile?user_id=eq.${p.user_id}`, { method: 'PATCH', body, prefer: 'return=representation' }))[0];
    toast('Saved');
  });
  drawHealthGuide();
  $('#export').onclick = (e) => busy(e.currentTarget, async () => {
    const out = {};
    for (const t of ['profile', 'food_log', 'weight_log', 'water_log', 'dose_log', 'equipment', 'workout', 'health_daily']) out[t] = await api(`${t}?select=*`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
    a.download = `fitlog-backup-${today()}.json`; a.click();
  });
  drawWhoopSettings();
  $('#out').onclick = () => { if (confirm('Sign out?')) { saveSession(null); profile = null; render(); } };
}

function drawHealthGuide() {
  const box = $('#hguide'); if (!box) return;
  const tok = localStorage.getItem('fit.syncToken');
  const url = `${CFG.url}/functions/v1/health-sync`;
  const cp = (label, val) => `<button class="chip-copy" data-copy="${esc(val)}">📋 ${esc(label)}</button>`;
  if (!tok) {
    box.innerHTML = `<button class="blue full" id="tok" data-busy="Creating…">Create sync token</button>
      <p class="muted small">After this, the steps to build the Shortcut appear here, with copy buttons for everything you need to paste.</p>`;
  } else {
    box.innerHTML = `<ol class="hsteps">
      <li>Open the <b>Shortcuts</b> app → <b>+</b> (new shortcut). Tap the name at the top and call it <b>Fit Log Sync</b>.</li>
      <li>Add <b>Find Health Samples</b> → Type <b>Steps</b> → Add filter: <b>Start Date</b> · <b>is today</b>.</li>
      <li>Add <b>Calculate Statistics</b> → <b>Sum</b> of Health Samples.</li>
      <li>Add <b>Find Health Samples</b> → Type <b>Weight</b> → filter <b>Start Date is today</b> → Sort by <b>Start Date</b>, <b>Latest First</b> → Limit <b>on</b>, <b>1</b>.</li>
      <li>Add <b>Get Contents of URL</b>.
        <div class="sub">• Tap the URL field, paste: ${cp('Copy URL', url)}</div>
        <div class="sub">• Tap the <b>›</b> arrow → Method <b>POST</b>.</div>
        <div class="sub">• Headers → <b>Add new header</b>: Key ${cp('x-sync-token', 'x-sync-token')} Value ${cp('Copy token', tok)}</div>
        <div class="sub">• Request Body <b>JSON</b> → Add new field → <b>Number</b>: key ${cp('steps', 'steps')} value = <b>Statistics</b> (pick it from the variable bar).</div>
        <div class="sub">• Add new field → <b>Number</b>: key ${cp('weight_kg', 'weight_kg')} value = the second <b>Health Samples</b> (the weight).</div></li>
      <li>Add <b>Get Dictionary Value</b> → Get <b>Value</b> for key ${cp('water_ml', 'water_ml')} in <b>Contents of URL</b>.<br>
        Then add <b>Log Health Sample</b> → Type <b>Water</b> → Value = <b>Dictionary Value</b>, unit <b>mL</b>.</li>
    </ol>
    <div class="ex"><b>Test it:</b> tap ▶ at the bottom. Allow Health access when asked. Then open Fit Log → Today: the Apple Health card shows your steps.
      <div class="muted small" style="margin-top:4px">If you logged no water today, the last step may show a small error. That's fine: steps and weight were already sent.</div></div>
    <div class="ex"><b>Run it every night:</b> Shortcuts → <b>Automation</b> → <b>+</b> → <b>Time of Day</b> → <b>10:30 PM</b>, Daily → <b>Run Immediately</b> → Next → <b>Fit Log Sync</b>.
      <div class="muted small" style="margin-top:4px">Run it once a day only: each run writes today's water into Health again.</div></div>
    <div class="row" style="margin-top:8px"><button class="ghost grow" id="tok" data-busy="Creating…">New token</button><a class="btn ghost grow" style="text-align:center;text-decoration:none" href="shortcut.html" target="_blank">Longer guide</a></div>`;
  }
  $$('[data-copy]', box).forEach((b) => (b.onclick = () => navigator.clipboard.writeText(b.dataset.copy).then(() => toast('Copied. Now paste it in Shortcuts'), () => toast('Copy failed. Press and hold to select', true))));
  $('#tok').onclick = (e) => busy(e.currentTarget, async () => {
    if (tok && !confirm('A new token stops the old one. You will need to paste the new token into the Shortcut header. Continue?')) return;
    const t = await rpc('new_sync_token');
    localStorage.setItem('fit.syncToken', t);
    toast('Token created'); drawHealthGuide();
  });
}

async function drawWhoopSettings() {
  const box = $('#whoopbox'); if (!box) return;
  let st;
  try { [st] = await rpc('whoop_status'); } catch (e) { box.textContent = e.message; return; }
  if (!st?.connected) {
    const [ev] = await api('whoop_event?select=ok,msg,at&order=at.desc&limit=1').catch(() => []);
    box.innerHTML = `${ev && !ev.ok ? `<div class="small" style="color:var(--bad);margin-bottom:8px">Last try (${new Date(ev.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}) failed: ${esc(ev.msg)}</div>` : ''}<p class="small" style="color:var(--text)">Connect WHOOP to bring in recovery %, HRV, resting heart rate, sleep and strain every day. The workout coach uses your recovery to set the day's effort.</p>
      <button class="blue full" id="wconnect" data-busy="Opening WHOOP…">Connect WHOOP</button>`;
    $('#wconnect').onclick = (e) => busy(e.currentTarget, async () => { const { url } = await fn('whoop', { action: 'start' }); location.href = url; });
    return;
  }
  box.innerHTML = `<div style="color:var(--text)">✅ Connected ${st.connected_at ? 'since ' + new Date(st.connected_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : ''}</div>
    <div>Last sync: ${st.last_sync_at ? new Date(st.last_sync_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never'}</div>
    ${st.last_error ? `<div style="color:var(--bad)">Last error: ${esc(st.last_error)}</div>` : ''}
    <div class="row" style="margin-top:10px"><button class="grow" id="wsync" data-busy="Syncing…">Sync now (30 days)</button><button class="ghost" id="wdisc">Disconnect</button></div>`;
  $('#wsync').onclick = (e) => busy(e.currentTarget, async () => { const r = await fn('whoop', { action: 'sync', days: 30 }); toast(`WHOOP synced: ${r.days} days`); drawWhoopSettings(); });
  $('#wdisc').onclick = (e) => confirm('Disconnect WHOOP? Data already synced stays in Fit Log.') && busy(e.currentTarget, async () => { await fn('whoop', { action: 'disconnect' }); toast('WHOOP disconnected'); drawWhoopSettings(); });
}

// ---------- start ----------
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
if (location.hash.startsWith('#whoop=')) {
  const ok = location.hash === '#whoop=ok';
  history.replaceState(null, '', location.pathname);
  setTimeout(() => toast(ok ? 'WHOOP connected ✓' : 'WHOOP was not connected', !ok), 600);
  if (ok) tab = 'today';
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !session) return;
  if (tab === 'today') render();
  else if (tab === 'settings') drawWhoopSettings();
});
render();
