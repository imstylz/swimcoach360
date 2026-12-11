/* SwimCoach 360 — application (version 1.0) */
'use strict';

const STROKES = ['Libre', 'Dos', 'Brasse', 'Papillon', 'QNI'];
const DISTS = {
  Libre: [50, 100, 200, 400, 800, 1500], Dos: [50, 100, 200], Brasse: [50, 100, 200],
  Papillon: [50, 100, 200], QNI: [100, 200, 400]
};
const EVALS = [['start', 'Départ'], ['underwater', 'Coulées'], ['turns', 'Virages'], ['technique', 'Technique'], ['pacing', 'Gestion']];
const EVAL_VALUES = [['Excellent', 'e-good'], ['Bon', 'e-ok'], ['À améliorer', 'e-bad']];
const PRIOS = ['Départ', 'Coulées', 'Virages', 'Technique', 'Fréquence de bras', 'Gestion de course', 'Arrivée', 'Respiration'];
const STORE = 'sc360';

/* ---------- État ---------- */
let S = load();
function load() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { s = {}; }
  return Object.assign({
    cfg: { url: '', key: '', coach: '', theme: 'dark' },
    swimmers: [], races: [], queue: [],
    meet: { name: '', date: today(), pool: '25' }, lastSync: null
  }, s);
}
function save() { localStorage.setItem(STORE, JSON.stringify(S)); }

const F = { swimmer: null, group: 'Tous', stroke: 'Libre', dist: 100, evals: {}, prio: '', };

/* ---------- Utilitaires ---------- */
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function today() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function uid() { return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); }
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); }

/** « 10532 » → 65.32 ; « 1:05.32 » → 65.32 ; « 28.4 » → 28.4 */
function parseTime(raw) {
  let s = String(raw || '').trim().replace(',', '.').replace(/\s/g, '');
  if (!s) return null;
  let sec;
  if (/^\d+$/.test(s)) {
    if (s.length < 3) return null;
    const cs = +s.slice(-2), ss = +s.slice(-4, -2), mm = s.length > 4 ? +s.slice(0, -4) : 0;
    if (mm > 0 && ss >= 60) return null;
    sec = mm * 60 + ss + cs / 100;
  } else if (/^\d+:\d{1,2}(\.\d{1,2})?$/.test(s)) {
    const [m, r] = s.split(':');
    if (+r >= 60) return null;
    sec = +m * 60 + +r;
  } else if (/^\d+(\.\d{1,2})?$/.test(s)) {
    sec = +s;
  } else return null;
  return sec > 0 ? Math.round(sec * 100) / 100 : null;
}
function fmt(sec) {
  if (sec == null || isNaN(sec)) return '';
  const cs = Math.round(sec * 100), m = Math.floor(cs / 6000), r = (cs % 6000) / 100;
  const rs = r.toFixed(2).padStart(5, '0');
  return m > 0 ? m + ':' + rs : r.toFixed(2);
}
function fmtDelta(d) { return (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d).toFixed(2); }
function eventName(dist, stroke) { return dist + ' m ' + stroke; }
function dateFr(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return iso || '';
  const mois = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  return (+m[3]) + ' ' + mois[+m[2] - 1] + ' ' + m[1];
}

/* ---------- Données combinées (serveur + en attente) ---------- */
function allSwimmers() {
  const list = S.swimmers.slice();
  S.queue.filter((q) => q.type === 'addSwimmer').forEach((q) => {
    if (!list.some((s) => s.id === q.payload.id)) list.push(Object.assign({ pending: true }, q.payload));
  });
  return list.filter((s) => s.active !== false).sort((a, b) => a.id.localeCompare(b.id, 'fr', { numeric: true }));
}
function allRaces() {
  const ids = new Set(S.races.map((r) => r.id));
  const pend = S.queue.filter((q) => q.type === 'addRace' && !ids.has(q.payload.id))
    .map((q) => Object.assign({ pending: true, err: q.err }, q.payload));
  return S.races.concat(pend);
}
function swimmerById(id) { return allSwimmers().find((s) => s.id === id) || S.swimmers.find((s) => s.id === id); }

/** Meilleurs temps calculés dans l'ordre chronologique (25 m et 50 m séparés). */
function pbInfo(races) {
  const sorted = races.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || 0) - (b.createdAt || 0));
  const best = {}, info = {};
  sorted.forEach((r) => {
    if (!(r.seconds > 0)) return;
    const k = r.swimmerId + '|' + r.event + '|' + r.pool;
    if (best[k] == null) info[r.id] = { first: true };
    else info[r.id] = { pb: r.seconds < best[k], delta: Math.round((r.seconds - best[k]) * 100) / 100 };
    if (best[k] == null || r.seconds < best[k]) best[k] = r.seconds;
  });
  return { info, best };
}

/* ---------- Navigation ---------- */
function go(view) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.go === view || (view === 'fiche' && b.dataset.go === 'nageurs')));
  window.scrollTo(0, 0);
  if (view === 'nageurs') renderSwimmerList();
  if (view === 'historique') renderHistory();
  if (view === 'tableau') renderDash();
  if (view === 'reglages') renderSettings();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (b) go(b.dataset.go);
});

/* ---------- Saisie ---------- */
function renderMeetBar() {
  const m = S.meet;
  $('meetBar').innerHTML = '🏁 <b>' + esc(m.name || 'Compétition à préciser') + '</b><small>' + esc(dateFr(m.date)) + ' · bassin de ' + esc(m.pool) + ' m · toucher pour modifier</small>';
}
$('meetBar').onclick = () => {
  $('meetName').value = S.meet.name; $('meetDate').value = S.meet.date;
  setSeg('poolSeg', S.meet.pool);
  $('meetEditor').classList.toggle('hidden');
};
$('poolSeg').onclick = (e) => { const b = e.target.closest('button'); if (b) setSeg('poolSeg', b.dataset.v); };
$('meetOk').onclick = () => {
  S.meet = { name: $('meetName').value.trim(), date: $('meetDate').value || today(), pool: segVal('poolSeg') || '25' };
  save(); $('meetEditor').classList.add('hidden'); renderMeetBar(); renderSplits(); renderSwInfo();
};
function setSeg(id, v) { $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(v))); }
function segVal(id) { const b = $(id).querySelector('button.on'); return b ? b.dataset.v : null; }

function renderGroups() {
  const groups = ['Tous'].concat([...new Set(allSwimmers().map((s) => s.group).filter(Boolean))].sort());
  if (!groups.includes(F.group)) F.group = 'Tous';
  $('groupChips').innerHTML = groups.map((g) => '<button type="button" data-g="' + esc(g) + '" class="' + (g === F.group ? 'on' : '') + '">' + esc(g) + '</button>').join('');
  $('groupList').innerHTML = groups.slice(1).map((g) => '<option value="' + esc(g) + '">').join('');
}
$('groupChips').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; F.group = b.dataset.g; renderGroups(); renderGrid(); };
$('swSearch').oninput = renderGrid;

function renderGrid() {
  const q = $('swSearch').value.trim().toLowerCase();
  const list = allSwimmers().filter((s) => (F.group === 'Tous' || s.group === F.group) &&
    (!q || s.id.toLowerCase().includes(q) || (s.name || '').toLowerCase().includes(q)));
  $('swGrid').innerHTML = list.length ? list.map((s) =>
    '<button type="button" data-id="' + esc(s.id) + '" class="' + (F.swimmer === s.id ? 'on' : '') + '">' + esc(s.name || s.id) + '<small>' + esc(s.id) + (s.group ? ' · ' + esc(s.group) : '') + '</small></button>').join('')
    : '<p class="hint">Aucun nageur. Ajoute-les dans l\'onglet Nageurs.</p>';
}
$('swGrid').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  F.swimmer = F.swimmer === b.dataset.id ? null : b.dataset.id;
  renderGrid(); renderSwInfo();
};

function renderEventButtons() {
  $('strokeSeg').innerHTML = STROKES.map((s) => '<button type="button" data-v="' + s + '" class="' + (s === F.stroke ? 'on' : '') + '">' + s + '</button>').join('');
  if (!DISTS[F.stroke].includes(F.dist)) F.dist = DISTS[F.stroke][0];
  $('distSeg').innerHTML = DISTS[F.stroke].map((d) => '<button type="button" data-v="' + d + '" class="' + (d === F.dist ? 'on' : '') + '">' + d + '</button>').join('');
}
$('strokeSeg').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; F.stroke = b.dataset.v; renderEventButtons(); renderSplits(); renderSwInfo(); };
$('distSeg').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; F.dist = +b.dataset.v; renderEventButtons(); renderSplits(); renderSwInfo(); };

/** Fiche éclair avant la course : MP, dernières observations, priorités. */
function renderSwInfo() {
  const box = $('swInfo');
  if (!F.swimmer) { box.classList.add('hidden'); return; }
  const s = swimmerById(F.swimmer) || { id: F.swimmer };
  const ev = eventName(F.dist, F.stroke), pool = S.meet.pool;
  const mine = allRaces().filter((r) => r.swimmerId === s.id);
  const same = mine.filter((r) => r.event === ev && r.pool === pool && r.seconds > 0);
  const best = same.length ? Math.min(...same.map((r) => r.seconds)) : null;
  const last = mine.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 2);
  const prios = countBy(mine.slice(-10).map((r) => r.priority).filter(Boolean));
  box.innerHTML = '<b>' + esc(s.name || s.id) + '</b> — ' + esc(ev) + ' (' + pool + ' m)<br>' +
    'Meilleur temps : <b>' + (best ? fmt(best) : 'aucun') + '</b>' +
    (prios.length ? '<br>Priorités : ' + prios.slice(0, 3).map((p) => esc(p[0]) + ' (' + p[1] + ')').join(', ') : '') +
    (last.length ? last.map((r) => '<div class="hint">' + esc(dateFr(r.date)) + ' · ' + esc(r.event) + ' : ' + esc(r.notes || '—') + '</div>').join('') : '');
  box.classList.remove('hidden');
}
function countBy(arr) { const m = {}; arr.forEach((x) => { m[x] = (m[x] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); }

$('timeInput').oninput = () => {
  const t = parseTime($('timeInput').value);
  $('timePreview').textContent = $('timeInput').value ? (t ? '= ' + fmt(t) : 'Format non reconnu') : 'Tape seulement les chiffres : 3245 = 32.45 · 10532 = 1:05.32';
  renderSplitTable();
};

function splitMarks() {
  if (F.dist === 50) return [25];
  const m = []; for (let d = 50; d < F.dist; d += 50) m.push(d); return m;
}
function renderSplits() {
  $('splitInputs').innerHTML = splitMarks().map((d) => '<label>' + d + ' m<input type="text" inputmode="decimal" data-split="' + d + '"></label>').join('');
  renderSplitTable();
}
$('splitInputs').oninput = renderSplitTable;
function readSplits() {
  const marks = splitMarks();
  const cum = marks.map((d) => parseTime($('splitInputs').querySelector('[data-split="' + d + '"]').value));
  const total = parseTime($('timeInput').value);
  if (!cum.some((x) => x)) return { cum: [], deltas: [], marks: [] };
  const allMarks = marks.concat([F.dist]), all = cum.concat([total]);
  const deltas = []; let prev = 0, ok = true;
  all.forEach((v) => { if (v && v > prev && ok) { deltas.push(Math.round((v - prev) * 100) / 100); prev = v; } else { deltas.push(null); ok = false; } });
  return { cum: all, deltas, marks: allMarks };
}
function renderSplitTable() {
  const sp = readSplits();
  if (!sp.cum.length) { $('splitTable').innerHTML = ''; return; }
  let html = '<table><tr><th>Distance</th><th>Cumulatif</th><th>Portion</th><th>Écart vs portion préc.</th></tr>';
  sp.marks.forEach((m, i) => {
    const d = sp.deltas[i], dp = i > 0 ? sp.deltas[i - 1] : null;
    const diff = d != null && dp != null && i > 1 ? d - dp : null;
    html += '<tr><td>' + m + ' m</td><td>' + (sp.cum[i] ? fmt(sp.cum[i]) : '—') + '</td><td>' + (d != null ? fmt(d) : '—') + '</td><td class="' + (diff > 0 ? 'delta-pos' : 'delta-neg') + '">' + (diff != null ? fmtDelta(diff) : '') + '</td></tr>';
  });
  $('splitTable').innerHTML = html + '</table><p class="hint">Le 1er écart est omis (le départ rend la 1re portion plus rapide).</p>';
}

function renderEvals() {
  $('evalRows').innerHTML = EVALS.map(([k, label]) => '<div class="evalrow"><span>' + label + '</span><div class="seg" data-eval="' + k + '">' +
    EVAL_VALUES.map(([v, c]) => '<button type="button" class="' + c + (F.evals[k] === v ? ' on' : '') + '" data-v="' + v + '">' + v + '</button>').join('') + '</div></div>').join('');
}
$('evalRows').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const k = b.parentElement.dataset.eval;
  F.evals[k] = F.evals[k] === b.dataset.v ? undefined : b.dataset.v;
  renderEvals();
};
function renderPrios() {
  $('prioChips').innerHTML = PRIOS.map((p) => '<button type="button" class="' + (F.prio === p ? 'on' : '') + '" data-v="' + p + '">' + p + '</button>').join('');
}
$('prioChips').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; F.prio = F.prio === b.dataset.v ? '' : b.dataset.v; renderPrios(); };

/* Dictée vocale (Chrome Android / ordinateur) */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, recOn = false;
$('micBtn').onclick = () => {
  if (!SR) { $('micStatus').textContent = 'Dictée non disponible dans ce navigateur : utilise le micro du clavier Android (Gboard).'; return; }
  if (recOn) { rec.stop(); return; }
  rec = new SR(); rec.lang = 'fr-CA'; rec.continuous = true; rec.interimResults = true;
  const base = $('notes').value.trim();
  let finals = '';
  rec.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      if (ev.results[i].isFinal) finals += ev.results[i][0].transcript.trim() + ' ';
      else interim += ev.results[i][0].transcript;
    }
    $('notes').value = (base ? base + ' ' : '') + finals + interim;
  };
  rec.onstart = () => { recOn = true; $('micBtn').classList.add('rec'); $('micStatus').textContent = 'J\'écoute… touche le micro pour arrêter.'; };
  rec.onend = () => { recOn = false; $('micBtn').classList.remove('rec'); $('notes').value = (base ? base + ' ' : '') + finals.trim(); $('micStatus').textContent = ''; };
  rec.onerror = (ev) => { $('micStatus').textContent = ev.error === 'network' ? 'La dictée demande Internet. Utilise le micro du clavier.' : ev.error === 'not-allowed' ? 'Autorise le micro pour ce site.' : 'Dictée interrompue (' + ev.error + ').'; };
  try { rec.start(); } catch (e) { $('micStatus').textContent = 'Impossible de démarrer la dictée.'; }
};

$('saveBtn').onclick = () => {
  const t = parseTime($('timeInput').value);
  if (!F.swimmer) return toast('Choisis un nageur');
  if (!t) return toast('Temps officiel manquant ou invalide');
  if (!S.meet.name) { toast('Indique le nom de la compétition'); $('meetBar').click(); return; }
  const sp = readSplits();
  if (recOn) rec.stop();
  const race = {
    id: uid(), createdAt: Date.now(), coach: S.cfg.coach, swimmerId: F.swimmer,
    meet: S.meet.name, date: S.meet.date, pool: S.meet.pool, event: eventName(F.dist, F.stroke),
    time: fmt(t), seconds: t,
    splits: sp.cum.map((x) => (x ? fmt(x) : '')).filter(Boolean),
    splitDeltas: sp.deltas.map((x) => (x != null ? fmt(x) : '')).filter(Boolean),
    evals: Object.fromEntries(EVALS.map(([k]) => [k, F.evals[k] || 'Non observé'])),
    priority: F.prio, notes: $('notes').value.trim(), video: $('videoUrl').value.trim()
  };
  S.queue.push({ type: 'addRace', payload: race });
  save();
  const pi = pbInfo(allRaces()).info[race.id] || {};
  toast(pi.pb ? '🏆 Nouveau meilleur temps ! Course enregistrée' : 'Course enregistrée ✓');
  F.swimmer = null; F.evals = {}; F.prio = '';
  ['timeInput', 'notes', 'videoUrl'].forEach((id) => { $(id).value = ''; });
  $('timePreview').textContent = ''; $('swSearch').value = '';
  renderGrid(); renderSwInfo(); renderSplits(); renderEvals(); renderPrios();
  window.scrollTo(0, 0);
  sync();
};

/* ---------- Nageurs ---------- */
function renderSwimmerList() {
  const races = allRaces();
  const list = allSwimmers();
  $('swList').innerHTML = list.length ? list.map((s) => {
    const n = races.filter((r) => r.swimmerId === s.id).length;
    return '<button type="button" class="swrow" data-fiche="' + esc(s.id) + '"><span><b>' + esc(s.name || s.id) + '</b><br><small>' + esc(s.id) + (s.group ? ' · ' + esc(s.group) : '') + (s.pending ? ' · en attente de synchro' : '') + '</small></span><small>' + n + ' course' + (n > 1 ? 's' : '') + ' ›</small></button>';
  }).join('') : '<p class="hint">Aucun nageur pour l\'instant.</p>';
  if (!$('newId').value) $('newId').value = nextId();
  renderGroups();
}
function nextId() {
  let max = 0; allSwimmers().forEach((s) => { const m = /^N(\d+)$/i.exec(s.id); if (m) max = Math.max(max, +m[1]); });
  return 'N' + String(max + 1).padStart(3, '0');
}
$('swList').onclick = (e) => { const b = e.target.closest('[data-fiche]'); if (b) openFiche(b.dataset.fiche); };
$('addSwBtn').onclick = () => {
  const id = $('newId').value.trim().toUpperCase(), name = $('newName').value.trim(), group = $('newGroup').value.trim();
  if (!/^[A-Z0-9-]{2,12}$/.test(id)) return toast('Identifiant : 2 à 12 lettres/chiffres');
  if (!name) return toast('Indique un nom ou des initiales');
  if (allSwimmers().some((s) => s.id === id)) return toast('Cet identifiant existe déjà');
  S.queue.push({ type: 'addSwimmer', payload: { id, name, group, active: true } });
  save();
  $('newId').value = ''; $('newName').value = '';
  toast(name + ' ajouté(e)');
  renderSwimmerList(); renderGrid(); sync();
};

/* ---------- Fiche nageur ---------- */
let ficheId = null;
function openFiche(id) { ficheId = id; go('fiche'); renderFiche(); }
function renderFiche() {
  const s = swimmerById(ficheId) || { id: ficheId };
  const all = allRaces();
  const { info } = pbInfo(all);
  const mine = all.filter((r) => r.swimmerId === s.id).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
  const keys = [...new Set(mine.map((r) => r.event + '|' + r.pool))].sort();
  let html = '<h3>' + esc(s.name || s.id) + ' <span class="hint">' + esc(s.id) + (s.group ? ' · ' + esc(s.group) : '') + '</span></h3>';
  if (!mine.length) { $('ficheBody').innerHTML = html + '<p class="hint">Aucune course enregistrée.</p>'; return; }
  html += '<div class="card"><h3>Meilleurs temps</h3><table><tr><th>Épreuve</th><th>Bassin</th><th>MP</th><th>Date</th><th>Courses</th></tr>';
  keys.forEach((k) => {
    const [ev, pool] = k.split('|');
    const rs = mine.filter((r) => r.event === ev && r.pool === pool && r.seconds > 0);
    const b = rs.reduce((a, r) => (!a || r.seconds < a.seconds ? r : a), null);
    html += '<tr><td>' + esc(ev) + '</td><td>' + esc(pool) + ' m</td><td><b>' + (b ? fmt(b.seconds) : '—') + '</b></td><td>' + (b ? esc(dateFr(b.date)) : '') + '</td><td>' + rs.length + '</td></tr>';
  });
  html += '</table></div>';
  html += '<div class="card"><h3>Progression</h3><select id="progSel">' + keys.map((k) => '<option value="' + esc(k) + '">' + esc(k.replace('|', ' — ')) + ' m</option>').join('') + '</select><div id="progChart" class="chart"></div><p class="hint">Plus haut = plus rapide. Les bassins de 25 m et 50 m sont séparés.</p></div>';
  const prios = countBy(mine.map((r) => r.priority).filter(Boolean));
  if (prios.length) html += '<div class="card"><h3>Priorités notées</h3>' + bars(prios) + '</div>';
  html += '<h2>Courses</h2>' + mine.map((r) => raceCard(r, info[r.id], true)).join('');
  $('ficheBody').innerHTML = html;
  $('progSel').onchange = () => drawProgress(mine, $('progSel').value);
  drawProgress(mine, keys.find((k) => mine.filter((r) => r.event + '|' + r.pool === k).length > 1) || keys[0]);
}
function drawProgress(races, key) {
  $('progSel').value = key;
  const [ev, pool] = key.split('|');
  const pts = races.filter((r) => r.event === ev && r.pool === pool && r.seconds > 0)
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || 0) - (b.createdAt || 0));
  const box = $('progChart');
  if (pts.length < 2) { box.innerHTML = '<p class="hint">Il faut au moins 2 courses pour tracer une progression (' + pts.length + ' pour l\'instant).</p>'; return; }
  const W = 480, H = 220, L = 62, R = 14, T = 14, B = 34;
  const ys = pts.map((p) => p.seconds), min = Math.min(...ys), max = Math.max(...ys);
  const pad = Math.max((max - min) * 0.15, 0.3), y0 = min - pad, y1 = max + pad;
  const x = (i) => L + (pts.length === 1 ? 0 : i * (W - L - R) / (pts.length - 1));
  const y = (v) => T + (v - y0) / (y1 - y0) * (H - T - B);
  let g = '';
  for (let k = 0; k <= 3; k++) {
    const v = y0 + (y1 - y0) * k / 3;
    g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="var(--line)" stroke-width="1"/><text x="' + (L - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end" font-size="14" fill="var(--muted)">' + fmt(v) + '</text>';
  }
  const path = pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.seconds).toFixed(1)).join(' ');
  const lbl = (i) => '<text x="' + x(i) + '" y="' + (H - 10) + '" text-anchor="' + (i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle') + '" font-size="14" fill="var(--muted)">' + esc(dateFr(pts[i].date)) + '</text>';
  const dots = pts.map((p, i) => '<circle cx="' + x(i) + '" cy="' + y(p.seconds) + '" r="5" fill="var(--accent)" stroke="var(--card)" stroke-width="2"/><circle data-i="' + i + '" cx="' + x(i) + '" cy="' + y(p.seconds) + '" r="18" fill="transparent"/>').join('');
  box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Progression ' + esc(ev) + ' ' + pool + ' m">' + g +
    '<path d="' + path + '" fill="none" stroke="var(--accent)" stroke-width="2"/>' + dots + lbl(0) + lbl(pts.length - 1) + '</svg><div class="tip"></div>';
  const tip = box.querySelector('.tip');
  box.querySelectorAll('circle[data-i]').forEach((c) => {
    const show = () => {
      const p = pts[+c.dataset.i], rect = box.getBoundingClientRect(), cr = c.getBoundingClientRect();
      tip.innerHTML = '<b>' + fmt(p.seconds) + '</b> · ' + esc(dateFr(p.date)) + '<br>' + esc(p.meet);
      tip.style.display = 'block';
      tip.style.left = Math.min(Math.max(cr.left - rect.left - 40, 0), rect.width - 160) + 'px';
      tip.style.top = (cr.top - rect.top - 48) + 'px';
    };
    c.addEventListener('mouseenter', show); c.addEventListener('click', show);
    c.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
  });
}
function bars(entries) {
  const max = Math.max(...entries.map((e) => e[1]));
  return entries.map(([k, v]) => '<div class="bar"><span>' + esc(k) + '</span><i style="width:' + Math.max(4, v / max * 100) + '%"></i><b>' + v + '</b></div>').join('');
}

function raceCard(r, pi, hideName) {
  pi = pi || {};
  const s = swimmerById(r.swimmerId) || { id: r.swimmerId };
  const evalTags = EVALS.map(([k, l]) => r.evals && r.evals[k] && r.evals[k] !== 'Non observé' ? '<span class="tag' + (r.evals[k] === 'À améliorer' ? ' bad' : '') + '">' + l + ' : ' + esc(r.evals[k]) + '</span>' : '').join('');
  const safeVideo = /^https:\/\//i.test(r.video || '') ? r.video : '';
  return '<div class="race"><div class="top"><span>' + (hideName ? '' : esc(s.name || s.id) + ' · ') + esc(r.event) + ' (' + esc(r.pool) + ' m)</span><span class="t">' + esc(r.time) + '</span></div>' +
    '<div class="meta">' + esc(r.meet) + ' · ' + esc(dateFr(r.date)) + (r.coach ? ' · ' + esc(r.coach) : '') + '</div>' +
    (pi.pb ? '<span class="tag pb">Nouveau MP ' + fmtDelta(pi.delta) + '</span>' : pi.first ? '<span class="tag">1re performance</span>' : pi.delta != null ? '<span class="tag">' + fmtDelta(pi.delta) + ' vs MP</span>' : '') +
    (r.pending ? '<span class="tag pend">' + (r.err ? 'Erreur : ' + esc(r.err) : 'En attente de synchro') + '</span>' : '') +
    (r.priority ? '<span class="tag">Priorité : ' + esc(r.priority) + '</span>' : '') + evalTags +
    (r.splitDeltas && r.splitDeltas.length ? '<div class="meta">Portions : ' + r.splitDeltas.map(esc).join(' | ') + '</div>' : '') +
    (r.notes ? '<p>' + esc(r.notes) + '</p>' : '') +
    (safeVideo ? '<a href="' + esc(safeVideo) + '" target="_blank" rel="noopener">▶ Voir la vidéo</a>' : '') +
    (r.pending ? ' <button type="button" class="btn danger" data-del="' + esc(r.id) + '">Supprimer (non synchronisée)</button>' : '') + '</div>';
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-del]'); if (!b) return;
  S.queue = S.queue.filter((q) => !(q.type === 'addRace' && q.payload.id === b.dataset.del));
  save(); toast('Course supprimée de l\'appareil');
  if ($('view-fiche').classList.contains('active')) renderFiche(); else renderHistory();
  updateBadge();
});

/* ---------- Historique ---------- */
function renderHistory() {
  const races = allRaces();
  const sw = $('hSwimmer').value, mt = $('hMeet').value;
  $('hSwimmer').innerHTML = '<option value="">Tous les nageurs</option>' + allSwimmers().map((s) => '<option value="' + esc(s.id) + '">' + esc(s.id + ' · ' + s.name) + '</option>').join('');
  const meets = [...new Set(races.map((r) => r.meet))].filter(Boolean);
  $('hMeet').innerHTML = '<option value="">Toutes les compétitions</option>' + meets.map((m) => '<option>' + esc(m) + '</option>').join('');
  $('hSwimmer').value = sw; $('hMeet').value = mt;
  const { info } = pbInfo(races);
  const list = races.filter((r) => (!sw || r.swimmerId === sw) && (!mt || r.meet === mt))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
  $('hList').innerHTML = list.length ? list.slice(0, 200).map((r) => raceCard(r, info[r.id])).join('') : '<p class="hint">Aucune course.</p>';
}
$('hSwimmer').onchange = renderHistory; $('hMeet').onchange = renderHistory;

/* ---------- Bilan ---------- */
function renderDash() {
  const races = allRaces(), { info } = pbInfo(races);
  const nPb = races.filter((r) => info[r.id] && info[r.id].pb).length;
  let html = '<div class="stats"><div class="stat"><b>' + allSwimmers().length + '</b><span>nageurs</span></div><div class="stat"><b>' + races.length + '</b><span>courses</span></div><div class="stat"><b>' + nPb + '</b><span>meilleurs temps</span></div></div>';
  const lastMeet = races.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
  if (lastMeet) {
    const mr = races.filter((r) => r.meet === lastMeet.meet && r.date === lastMeet.date);
    const pbs = mr.filter((r) => info[r.id] && info[r.id].pb);
    html += '<div class="card"><h3>Dernière compétition : ' + esc(lastMeet.meet) + '</h3><p class="hint">' + esc(dateFr(lastMeet.date)) + ' · ' + mr.length + ' courses · ' + pbs.length + ' meilleurs temps</p>' +
      (pbs.length ? '<table><tr><th>Nageur</th><th>Épreuve</th><th>Temps</th><th>Gain</th></tr>' + pbs.map((r) => { const s = swimmerById(r.swimmerId) || {}; return '<tr><td>' + esc(s.name || r.swimmerId) + '</td><td>' + esc(r.event) + ' (' + r.pool + ')</td><td>' + esc(r.time) + '</td><td class="delta-neg">' + fmtDelta(info[r.id].delta) + '</td></tr>'; }).join('') + '</table>' : '') + '</div>';
  }
  const prios = countBy(races.map((r) => r.priority).filter(Boolean));
  if (prios.length) html += '<div class="card"><h3>Priorités techniques (groupe)</h3>' + bars(prios) + '</div>';
  const weak = EVALS.map(([k, l]) => [l, races.filter((r) => r.evals && r.evals[k] === 'À améliorer').length]).filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]);
  if (weak.length) html += '<div class="card"><h3>Éléments « À améliorer »</h3>' + bars(weak) + '</div>';
  $('dash').innerHTML = html;
  $('aiScope').innerHTML = '<option value="">Tout le groupe</option>' + [...new Set(allSwimmers().map((s) => s.group).filter(Boolean))].map((g) => '<option value="g:' + esc(g) + '">Groupe ' + esc(g) + '</option>').join('') +
    allSwimmers().map((s) => '<option value="s:' + esc(s.id) + '">' + esc(s.id) + '</option>').join('');
}

/** Texte anonymisé : identifiants seulement, noms retirés des observations, compétitions remplacées par la date. */
function anonymize(text) {
  let t = String(text || '');
  allSwimmers().forEach((s) => {
    (s.name || '').split(/\s+/).filter((w) => w.replace(/\W/g, '').length >= 2).forEach((w) => {
      t = t.replace(new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi'), s.id);
    });
  });
  return t;
}
function buildAI() {
  const scope = $('aiScope').value, q = $('aiQuestion').value;
  let races = allRaces(), label = 'tout le groupe';
  if (scope.startsWith('s:')) { const id = scope.slice(2); races = races.filter((r) => r.swimmerId === id); label = 'le nageur ' + id; }
  if (scope.startsWith('g:')) { const g = scope.slice(2); const ids = new Set(allSwimmers().filter((s) => s.group === g).map((s) => s.id)); races = races.filter((r) => ids.has(r.swimmerId)); label = 'le groupe ' + g; }
  races.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || 0) - (b.createdAt || 0));
  const { info } = pbInfo(allRaces());
  if (q === 'recurrent') {
    const by = {}; races.forEach((r) => { (by[r.swimmerId] = by[r.swimmerId] || []).push(r); });
    races = [].concat(...Object.values(by).map((a) => a.slice(-5)));
  }
  if (q === 'meet' && races.length) { const d = races[races.length - 1].date; races = races.filter((r) => r.date === d); }
  if (!races.length) return 'Aucune course enregistrée pour cette portée.';
  const questions = {
    recurrent: 'Analyse les 5 dernières courses de chaque nageur et identifie ses problèmes techniques récurrents.',
    group: 'Quels sont les problèmes techniques les plus fréquents dans ce groupe ? Classe-les par fréquence.',
    drills: 'Propose 3 exercices d\'entraînement concrets pour la priorité technique la plus fréquente, adaptés à de jeunes nageurs de compétition.',
    meet: 'Fais le bilan de cette compétition : meilleurs temps, points forts, points à travailler, priorités pour les prochains entraînements.'
  };
  const lines = races.map((r) => {
    const pi = info[r.id] || {};
    const ev = EVALS.map(([k, l]) => l + '=' + ((r.evals && r.evals[k]) || 'Non observé')).join(', ');
    return '- ' + r.swimmerId + ' | ' + r.date + ' | ' + r.event + ' | bassin ' + r.pool + ' m | ' + r.time +
      (pi.pb ? ' (nouveau MP, ' + fmtDelta(pi.delta) + ' s)' : pi.first ? ' (1re perf.)' : pi.delta != null ? ' (' + fmtDelta(pi.delta) + ' s vs MP)' : '') +
      (r.splitDeltas && r.splitDeltas.length ? ' | portions 50 m : ' + r.splitDeltas.join(' / ') : '') +
      ' | ' + ev + (r.priority ? ' | priorité : ' + r.priority : '') + (r.notes ? ' | observations : « ' + anonymize(r.notes) + ' »' : '');
  });
  return 'Tu es un entraîneur-conseil en natation de compétition. Voici des données réelles de courses pour ' + label + ' (identifiants anonymes, temps en secondes ou min:s.cc, bassins de 25 m et 50 m à analyser séparément).\n\n' +
    'CONSIGNES : base-toi uniquement sur ces données. Sépare clairement 1) les FAITS observés dans les données et 2) tes HYPOTHÈSES ou interprétations. Si une donnée manque, dis-le au lieu de supposer.\n\n' +
    'QUESTION : ' + questions[q] + '\n\nDONNÉES (' + lines.length + ' courses) :\n' + lines.join('\n');
}
$('aiBuild').onclick = () => { $('aiOut').value = buildAI(); };
$('aiCopy').onclick = async () => {
  try { await navigator.clipboard.writeText($('aiOut').value); toast('Copié. Relis avant de coller dans l\'IA.'); }
  catch (e) { $('aiOut').select(); toast('Sélectionne et copie manuellement'); }
};

/* ---------- Synchronisation Google Sheets ---------- */
async function api(method, payload) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 25000);
  try {
    let res;
    if (method === 'GET') {
      res = await fetch(S.cfg.url + '?' + new URLSearchParams(Object.assign({ key: S.cfg.key }, payload)), { signal: ctl.signal, redirect: 'follow' });
    } else {
      // Corps en text/plain : évite la requête « preflight » que Google Apps Script refuse.
      res = await fetch(S.cfg.url, { method: 'POST', body: JSON.stringify(Object.assign({ key: S.cfg.key, coach: S.cfg.coach }, payload)), signal: ctl.signal, redirect: 'follow' });
    }
    const txt = await res.text();
    try { return JSON.parse(txt); } catch (e) { throw new Error('Réponse inattendue du script (vérifie l\'adresse et l\'accès « Tout le monde »)'); }
  } finally { clearTimeout(to); }
}
let syncing = false;
async function sync() {
  if (!S.cfg.url || syncing) { updateBadge(); return; }
  if (!navigator.onLine) { updateBadge('offline'); return; }
  syncing = true; updateBadge('busy');
  let netErr = null;
  try {
    for (const item of S.queue.slice()) {
      const body = item.type === 'addRace' ? { action: 'addRace', race: item.payload } : { action: 'addSwimmer', swimmer: item.payload };
      const r = await api('POST', body);
      if (r.ok) S.queue = S.queue.filter((q) => q !== item);
      else item.err = r.error;
      save();
    }
    const d = await api('GET', { action: 'data' });
    if (!d.ok) throw new Error(d.error);
    S.swimmers = d.swimmers;
    S.races = d.races;
    S.lastSync = Date.now(); save();
  } catch (e) { netErr = e.name === 'AbortError' ? 'Délai dépassé' : e.message; }
  syncing = false;
  updateBadge(netErr ? 'err' : null, netErr);
  refreshCurrent();
}
function updateBadge(state, msg) {
  const b = $('syncBadge'), n = S.queue.length, errs = S.queue.filter((q) => q.err).length;
  b.className = 'sync';
  if (!S.cfg.url) { b.textContent = '📱 Local' + (n ? ' · ' + n : ''); b.classList.add('pending'); b.title = 'Aucun Google Sheets configuré'; }
  else if (state === 'busy') b.textContent = '⟳ Synchro…';
  else if (state === 'offline') { b.textContent = '✈︎ Hors ligne' + (n ? ' · ' + n : ''); b.classList.add('pending'); }
  else if (state === 'err' || errs) { b.textContent = '⚠ ' + (n ? n + ' en attente' : 'Erreur'); b.classList.add('err'); b.title = msg || (S.queue.find((q) => q.err) || {}).err || ''; }
  else if (n) { b.textContent = '⟳ ' + n + ' en attente'; b.classList.add('pending'); }
  else { b.textContent = '✓ Synchronisé'; b.classList.add('ok'); }
  if ($('queueInfo')) $('queueInfo').textContent = n + ' élément(s) en attente d\'envoi.' + (S.lastSync ? ' Dernière synchro : ' + new Date(S.lastSync).toLocaleString('fr-CA') : '') + (msg ? ' · ' + msg : '') + (errs ? ' · Erreur : ' + S.queue.find((q) => q.err).err : '');
}
$('syncBadge').onclick = () => { if (!S.cfg.url) go('reglages'); else sync(); };
$('syncNow').onclick = sync;
window.addEventListener('online', sync);
window.addEventListener('offline', () => updateBadge('offline'));
setInterval(() => { if (S.queue.length) sync(); }, 60000);

function refreshCurrent() {
  renderGroups(); renderGrid(); renderSwInfo();
  const v = document.querySelector('.view.active').id.replace('view-', '');
  if (v === 'nageurs') renderSwimmerList();
  if (v === 'historique') renderHistory();
  if (v === 'tableau') renderDash();
  if (v === 'fiche') renderFiche();
}

/* ---------- Réglages ---------- */
function renderSettings() {
  $('cfgUrl').value = S.cfg.url; $('cfgKey').value = S.cfg.key; $('cfgCoach').value = S.cfg.coach;
  setSeg('themeSeg', S.cfg.theme); updateBadge();
}
$('cfgSave').onclick = async () => {
  const url = $('cfgUrl').value.trim();
  if (url && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) { $('cfgStatus').textContent = 'L\'adresse doit ressembler à https://script.google.com/macros/s/…/exec'; return; }
  S.cfg.url = url; S.cfg.key = $('cfgKey').value.trim(); S.cfg.coach = $('cfgCoach').value.trim(); save();
  if (!url) { $('cfgStatus').textContent = 'Enregistré (mode local, sans Google Sheets).'; updateBadge(); return; }
  $('cfgStatus').textContent = 'Test en cours…';
  try {
    const r = await api('GET', { action: 'ping' });
    $('cfgStatus').textContent = r.ok ? '✓ ' + r.message : '✗ ' + r.error;
    if (r.ok) sync();
  } catch (e) { $('cfgStatus').textContent = '✗ ' + (e.name === 'AbortError' ? 'Délai dépassé' : e.message); }
};
$('themeSeg').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.cfg.theme = b.dataset.v; save(); applyTheme(); setSeg('themeSeg', S.cfg.theme); };
function applyTheme() {
  document.documentElement.dataset.theme = S.cfg.theme;
  document.querySelector('meta[name=theme-color]').content = S.cfg.theme === 'light' ? '#ffffff' : '#0b1b2b';
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('expJson').onclick = () => download('swimcoach360-' + today() + '.json', JSON.stringify({ app: 'SwimCoach360', version: 1, swimmers: S.swimmers, races: S.races, queue: S.queue }, null, 1), 'application/json');
$('expCsv').onclick = () => {
  const cols = ['Date', 'Compétition', 'ID nageur', 'Nageur', 'Épreuve', 'Bassin', 'Temps', 'Secondes', 'Passages', 'Portions', 'Départ', 'Coulées', 'Virages', 'Technique', 'Gestion', 'Priorité', 'Observations', 'Vidéo', 'Entraîneur'];
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = allRaces().map((r) => { const s = swimmerById(r.swimmerId) || {}; const e = r.evals || {}; return [r.date, r.meet, r.swimmerId, s.name, r.event, r.pool, r.time, r.seconds, (r.splits || []).join(' | '), (r.splitDeltas || []).join(' | '), e.start, e.underwater, e.turns, e.technique, e.pacing, r.priority, r.notes, r.video, r.coach].map(q).join(';'); });
  download('swimcoach360-courses-' + today() + '.csv', '﻿' + cols.map(q).join(';') + '\n' + rows.join('\n'), 'text/csv');
};
$('impJson').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.app !== 'SwimCoach360') throw new Error('Fichier non reconnu');
    const known = new Set(allRaces().map((r) => r.id)), knownSw = new Set(allSwimmers().map((s) => s.id));
    let n = 0;
    (d.swimmers || []).forEach((s) => { if (!knownSw.has(s.id)) { S.queue.push({ type: 'addSwimmer', payload: s }); knownSw.add(s.id); } });
    (d.races || []).concat((d.queue || []).filter((q) => q.type === 'addRace').map((q) => q.payload)).forEach((r) => { if (!known.has(r.id)) { S.queue.push({ type: 'addRace', payload: r }); known.add(r.id); n++; } });
    save(); toast(n + ' course(s) importée(s)'); refreshCurrent(); sync();
  } catch (err) { toast('Import impossible : ' + err.message); }
  e.target.value = '';
};
$('wipe').onclick = () => {
  const n = S.queue.length;
  if (!confirm('Effacer les données de cet appareil ?' + (n ? '\n⚠ ' + n + ' élément(s) non synchronisé(s) seront perdus.' : ''))) return;
  localStorage.removeItem(STORE); S = load(); refreshCurrent(); renderSettings(); renderMeetBar(); toast('Données locales effacées');
};

/* ---------- Démarrage ---------- */
applyTheme(); renderMeetBar(); renderGroups(); renderGrid(); renderEventButtons(); renderSplits(); renderEvals(); renderPrios(); updateBadge();
$('timePreview').textContent = 'Tape seulement les chiffres : 3245 = 32.45 · 10532 = 1:05.32';
if (!S.cfg.url && !S.swimmers.length && !S.queue.length) setTimeout(() => toast('Bienvenue ! Configure le Google Sheets dans Réglages.'), 600);
sync();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
