/* Écrans. Chaque onglet renvoie du HTML ; les boutons portent data-do="action" data-args="[…]". */
const STORAGE_KEY = 'security_planning_months_v1'; // ne pas renommer : contient les plannings déjà importés
const PREFS_KEY = 'security_planning_prefs';
const BUILD = { version: '', repo: '' }; // rempli à la compilation de l'APK
const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const DOW = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

const state = {
  months: {}, broken: {}, key: null, tab: 'day', me: null,           // me = { id, name }
  sim: null, simCount: 0,
  team: 'ALL', lieu: 'ALL', cards: false, search: '',    // Planning général
  permTeam: 'ALL', agent: null, mode: 'swap', day: null, // Permuter
  a: null, b: null, pick: null,                          // Entre 2 agents : pick = { side, day, other }
  depTeam: 'N', absent: null, extra: { code: 'N', lieu: 'ADS' }, // Dépannage ; absent = id, 'EXTRA' ou null
  pay: {},                                               // Paie : réglages par agent, jamais dans la sauvegarde partagée
  chiefs: {},                                            // noms saisis : { site, poste }
  viewDay: 1
};

const $ = id => document.getElementById(id);
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const act = (name, ...args) => `data-do="${name}" data-args="${esc(JSON.stringify(args))}"`;
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

const month = () => state.months[state.key];
const agents = () => state.sim || month().agents;
const byId = id => agents().find(a => a.id === id);
const stats = a => analyze(a, month(), state.months);
const isMe = a => !!state.me && (a.id === state.me.id || a.name === state.me.name);
const monthName = (m = month()) => `${MONTHS[m.month - 1]} ${m.year}`;
const dow = d => weekday(dayIn(month(), d));
const date = d => `${DOW[dow(d)]} ${d}`;
const weekOf = (st, d) => st.weeks.find(w => w.days.includes(d));

// "DUPONT, ANNE" -> Anne Dupont ; un nom sans virgule reste dans l'ordre du PDF
const title = s => s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, c => c.toUpperCase());
function fullName(a) {
  const [last, first] = a.name.split(',');
  return title(first ? `${first.trim()} ${last.trim()}` : last.trim());
}
function firstName(a) {
  const [last, first] = a.name.split(',');
  return title(first ? first.trim().split(/\s+/)[0] : last.trim().split(/\s+/).pop());
}
const ranges = (s, format = t => t) => (s.pause ? [[s.start, s.pause[0]], [s.pause[1], s.end]] : [[s.start, s.end]]).map(r => r.map(format).join('–')).join(' et ');
const hour = t => t.replace(/^(\d\d):(\d\d)$/, (_, h, m) => `${h}h${m === '00' ? '' : m}`);
const short = s => ranges(s, hour); // « 19h–07h »
const stack = s => `${hour(s.start)}<br>${hour(s.end)}`; // même chose sur deux lignes, pour les petites cases
const place = s => s.lieu === 'PARKING' ? 'Parking' : s.lieu;
const shiftTags = s => `<span class="badge ${isNight(s) ? 'b-night' : 'b-day'}">${isNight(s) ? '🌙' : '☀️'} ${short(s)}</span> <span class="badge ${s.lieu === 'PARKING' ? 'b-pk' : 'b-ads'}">${esc(place(s))}</span>`;
const roleBadge = a => ({ N: '<span class="badge b-night">🌙 Nuit</span>', J: '<span class="badge b-day">☀️ Jour</span>', MIX: '<span class="badge b-ads">Jour et nuit</span>' })[agentRole(a)];
const monthDays = () => Array.from({ length: month().daysInMonth }, (_, i) => i + 1);

// Encadrement : aucun nom dans l'appli, chacun les saisit sur son téléphone. S'ils figurent dans le PDF, leurs horaires s'affichent aussi.
const CHIEFS = [{ id: 'site', role: 'Chef de site', icon: '⭐' }, { id: 'poste', role: 'Chef de poste', icon: '🛡️' }];
const words = s => s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().split(/[\s,]+/).filter(Boolean);
const chiefOf = a => CHIEFS.find(c => { const w = words(state.chiefs[c.id] || ''); return w.length && w.every(x => words(a.name).includes(x)); });
const chiefBadge = a => { const c = chiefOf(a); return c ? `<span class="badge b-warn">${c.icon} ${c.role}</span>` : ''; };
const level = h => h > MAX_WEEK ? 'over' : (h >= 45 ? 'full' : '');

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state.broken, ...state.months })); return true; }
  catch { toast("Mémoire pleine : rien n'a été enregistré. Supprime un ancien mois."); return false; }
}

/* ---------- Démarrage et changement de mois ---------- */
function init() {
  const raw = localStorage.getItem(STORAGE_KEY);
  try {
    // Un mois abîmé est mis de côté : il ne bloque pas les autres et reste dans le stockage.
    for (const [k, m] of Object.entries(JSON.parse(raw) || {})) (validMonths({ [k]: m }) ? state.months : state.broken)[k] = m;
  } catch { try { localStorage.setItem(`${STORAGE_KEY}_secours`, raw); } catch { /* mémoire pleine */ } }
  try { const prefs = JSON.parse(localStorage.getItem(PREFS_KEY)); state.me = prefs?.me || null; state.pay = prefs?.pay || {}; state.chiefs = prefs?.chiefs || {}; } catch { /* préférence perdue */ }
  $('monthSelector').onchange = e => { if (leaveSim()) openMonth(e.target.value); else e.target.value = state.key; };
  $('boot').onclick = endBoot;
  playBoot();
  openMonth(bestMonth());
  const broken = Object.keys(state.broken).length;
  if (broken) toast(`${broken} mois illisible${broken > 1 ? 's' : ''} : réimporte le PDF.`);
  // L'appli reste ouverte des jours sur un téléphone : la prochaine vacation est recalculée au retour.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
  checkUpdate();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && $('next') && !$('next').contains(document.activeElement)) $('next').innerHTML = nextCard(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

async function checkUpdate() { // sans réseau, rien ne s'affiche et l'appli marche pareil
  if (!BUILD.version) return;
  try {
    const { tag_name } = await (await fetch(`https://api.github.com/repos/${BUILD.repo}/releases/latest`, { cache: 'no-store' })).json();
    const last = /^v0\.(\d+)$/.exec(tag_name)?.[1];
    if (!last || +last <= +BUILD.version.split('.')[1]) return;
    $('updateText').textContent = `Version 0.${last} disponible`;
    $('updateLink').href = `https://github.com/${BUILD.repo}/releases/download/v0.${last}/Security-Planning.apk`;
    $('updateBanner').hidden = false;
  } catch { /* pas de réseau : nouvel essai à la prochaine ouverture */ }
}

let bootTimers = [];
function playBoot() {
  const boot = $('boot'), steps = [[0, '8%', 'INITIALISATION DU SYSTÈME DE SÉCURITÉ...'], [350, '34%', 'CONTRÔLE DES RÈGLES (48H · 11H · 6J)...'], [850, '68%', 'SYNCHRONISATION ÉQUIPES JOUR & NUIT...'], [1350, '100%', 'ACCÈS AUTORISÉ ✓']];
  bootTimers.forEach(clearTimeout);
  boot.hidden = matchMedia('(prefers-reduced-motion: reduce)').matches;
  boot.classList.remove('hide');
  bootTimers = steps.map(([t, width, text]) => setTimeout(() => { $('bootBar').style.width = width; $('bootStatus').textContent = text; }, t));
  bootTimers.push(setTimeout(endBoot, 1850));
}
function endBoot() {
  bootTimers.forEach(clearTimeout);
  $('boot').classList.add('hide');
  bootTimers = [setTimeout(() => { $('boot').hidden = true; }, 450)];
}

function bestMonth() { // le mois en cours, sinon le prochain, sinon le dernier
  const keys = Object.keys(state.months).sort(), now = new Date();
  const today = monthKey(now.getFullYear(), now.getMonth() + 1);
  return keys.find(k => k >= today) || keys.pop() || null;
}

const todayIn = m => { const n = new Date(); return n.getFullYear() === m.year && n.getMonth() + 1 === m.month ? n.getDate() : null; };
const leaveSim = () => !state.sim || confirm('Abandonner les modifications non enregistrées ?');

function openMonth(key) {
  Object.assign(state, { key, sim: null, simCount: 0, day: null, pick: null, absent: null });
  const sel = $('monthSelector');
  sel.innerHTML = Object.keys(state.months).sort().reverse().map(k => `<option value="${k}">${monthName(state.months[k])}</option>`).join('') || '<option>Aucun planning</option>';
  if (key) {
    sel.value = key;
    focusAgent(month().agents.find(isMe) || month().agents[0]);
    state.viewDay = todayIn(month()) || 1;
  }
  render();
}

function focusAgent(a) { // l'agent affiché, comparé par défaut à quelqu'un de la même équipe
  const others = agents().filter(x => x !== a);
  state.agent = state.a = a?.id;
  state.b = (others.find(x => agentRole(x) === agentRole(a)) || others[0])?.id;
}

function render() {
  const open = state.tab === 'pay' && !!$('view').querySelector('details[open]');
  const focus = $('view').contains(document.activeElement) && document.activeElement.dataset; // l'écran est redessiné : on garde la place du clavier et du lecteur d'écran
  const scrolled = document.querySelector('.matrix-wrap')?.scrollLeft || 0;
  document.querySelectorAll('.nav-btn').forEach(b => { const on = JSON.parse(b.dataset.args)[0] === state.tab; b.classList.toggle('active', on); b.setAttribute('aria-current', on ? 'page' : 'false'); });
  $('simBanner').hidden = !state.sim;
  $('simText').textContent = `${plural(state.simCount, 'modification')} à enregistrer`;
  $('view').innerHTML = month()?.agents.length || state.tab === 'pdf' ? VIEWS[state.tab]() : `<div class="card" style="text-align:center"><h2>Aucun planning</h2>
    <p class="muted" style="margin:8px 0 16px">Importe le PDF du mois pour commencer.</p><button class="btn-sm" ${act('tab', 'pdf')}>📄 Importer un PDF</button></div>`;
  if (open) $('view').querySelector('details')?.setAttribute('open', '');
  if (focus) [...$('view').querySelectorAll('[data-do], [data-change]')].find(e => e.dataset.do === focus.do && e.dataset.args === focus.args && e.dataset.change === focus.change)?.focus({ preventScroll: true });
  showDay(scrolled);
}

function showDay(scrolled = 0) { // garde le jour choisi visible dans la bande de jours et dans le tableau
  const strip = document.querySelector('.day-strip'), pill = strip?.querySelector('.active');
  if (pill) strip.scrollLeft = pill.offsetLeft - strip.offsetLeft - strip.clientWidth / 2 + pill.offsetWidth / 2;
  const wrap = document.querySelector('.matrix-wrap'), col = wrap?.querySelector('thead .col-on');
  if (!col) return;
  const names = wrap.querySelector('.sticky-col').offsetWidth, left = col.offsetLeft;
  const visible = left >= scrolled + names && left + col.offsetWidth <= scrolled + wrap.clientWidth;
  wrap.scrollLeft = visible ? scrolled : left - names;
}

/* ---------- Morceaux communs ---------- */
// options : [valeur, texte, nombre, classe de couleur]
const seg = (action, current, options) => `<div class="seg-tabs" style="grid-template-columns:repeat(${options.length},1fr)">${options.map(([v, label, count, cls = '']) =>
  `<button class="seg-btn ${cls} ${v === current ? 'active' : ''}" ${act(action, v)} aria-pressed="${v === current}">${label}${count == null ? '' : ` <span class="seg-count">${count}</span>`}</button>`).join('')}</div>`;

const teamCount = t => agents().filter(a => inTeam(a, t)).length;
const teamSeg = (action, current, names) => seg(action, current, [['ALL', `👥 ${names[0]}`, teamCount('ALL')], ['N', `🌙 ${names[1]}`, teamCount('N'), 'night-tab'], ['J', `☀️ ${names[2]}`, teamCount('J'), 'day-tab']]);

const agentOptions = (selected, pool = agents()) => pool.map(a =>
  `<option value="${esc(a.id)}" ${a.id === selected ? 'selected' : ''}>${agentRole(a) === 'N' ? '🌙' : '☀️'} ${esc(a.name)}${isMe(a) ? ' (moi)' : ''}</option>`).join('');

const dayStrip = () => `<div class="day-strip">${monthDays().map(d =>
  `<button class="day-pill ${dow(d) === 6 ? 'sun' : ''} ${d === state.viewDay ? 'active' : ''}" ${act('viewDay', d)} aria-pressed="${d === state.viewDay}"><span class="day-pill-d">${DOW[dow(d)]}</span><span class="day-pill-n">${d}</span></button>`).join('')}</div>`;

const section = (cls, heading, badge, count, body, empty) => `<div class="perm-sec ${cls}">
  <div class="perm-sec-head"><span>${heading}</span><span class="badge ${badge}">${count}</span></div>
  <div class="perm-sec-body">${body || `<p class="muted">${empty}</p>`}</div></div>`;

const onDutyCard = (a, s, d) => { const w = weekOf(stats(a), d); return `<button class="cand-card scheduled ${isNight(s) ? '' : 'is-day'}" ${act('agentSheet', a.id)}>
  <span><strong>${esc(a.name)}</strong> ${chiefBadge(a)}<br>${shiftTags(s)}</span><span class="side"><strong>${w.label} : ${w.hours}h</strong></span></button>`; };

const RULES = `${MAX_WEEK}h par semaine, ${MIN_REST}h de repos, ${MAX_STREAK} jours d'affilée`;

/* ---------- Planning général : tout le monde, qui travaille quel jour ---------- */
function viewPlan() {
  return `<div id="next">${nextCard()}</div>${teamSeg('team', state.team, ['Tous', 'Nuit', 'Jour'])}
    <div class="card">
      <div class="row"><input class="search-input" type="search" placeholder="Rechercher un agent…" aria-label="Rechercher un agent" data-input="search" value="${esc(state.search)}" />
        <button class="btn-sm secondary" ${act('cards', !state.cards)}>${state.cards ? '📊 Tableau' : '🗂️ Cartes'}</button></div>
      <div class="chips" style="margin-top:8px">${[['ALL', 'ADS + Parking'], ['ADS', 'ADS seul'], ['PARKING', 'Parking seul']].map(([v, l]) => `<button class="chip ${v === state.lieu ? 'active' : ''}" ${act('lieu', v)} aria-pressed="${v === state.lieu}">${l}</button>`).join('')}</div>
    </div>
    <div id="teamList">${teamList()}</div>`;
}

const whoCard = what => `<div class="card"><div class="card-title">Qui es-tu ?</div><p class="muted" style="margin-bottom:8px">Choisis ton nom pour voir ${what} ici.</p>
    <select class="full-select" data-change="me" aria-label="Je suis"><option value="">Choisir mon nom…</option>${agentOptions()}</select></div>`;

const coeffName = c => c.replace('AM', 'AM ');
const coeffSelect = (id, coeff, change = '') => { // les coefficients se répètent entre les deux grilles : deux groupes
  const list = am => Object.entries(PAY_GRID).filter(([c]) => c.startsWith('AM') === am).map(([c, base]) => `<option value="${c}" ${c === coeff ? 'selected' : ''}>${coeffName(c)} · ${euros(base)}</option>`).join('');
  return `<label class="pay-field"><span>Coefficient (écrit en haut de ta fiche de paie)</span><select class="full-select" id="${id}" ${change}><optgroup label="Agents">${list(false)}</optgroup><optgroup label="Agents de maîtrise (AM)">${list(true)}</optgroup></select></label>`;
};

function whoSheet(id) { // la paie s'affiche pour ce nom : un seul choix par téléphone
  openSheet(`Tu es bien ${esc(fullName(byId(id)))} ?`, 'Ce nom est définitif sur ce téléphone : tu ne verras que ta propre paie.', `${coeffSelect('who-coeff', state.pay[id]?.coeff || PAY_DEFAULTS.coeff)}
    <p class="muted" style="margin-bottom:10px">Il sert à calculer ton salaire. Tu pourras le changer dans l'onglet Paie.</p><button class="btn-sm wide" ${act('iAm', id)}>C'est moi</button>`);
}

function nextCard() {
  if (!state.me) return whoCard('ta prochaine vacation');
  const n = nextShift(state.months, isMe);
  if (!n) return `<div class="card muted">Pas de vacation à venir pour ${esc(fullName(state.me))}. Importe le mois suivant.</div>`;
  const when = n.running ? 'En ce moment' : n.inDays === 0 ? "Aujourd'hui" : n.inDays === 1 ? 'Demain' : `Dans ${n.inDays} jours`;
  const day = `${DOW[weekday(dayIn(n.month, n.shift.day))]} ${n.shift.day} ${MONTHS[n.month.month - 1].toLowerCase()}`;
  return `<button class="next-card" ${act('goDay', n.month.key, n.shift.day)}><span class="next-lbl">${n.running ? 'Ta vacation' : 'Ta prochaine vacation'} · ${esc(firstName(state.me))}</span>
    <span class="next-when"><strong>${when}</strong> ${day}</span><span>${shiftTags(n.shift)}</span>
    <span class="muted">${n.mates.length ? `Avec ${n.mates.map(a => esc(fullName(a))).join(', ')}` : 'Personne d\'autre en poste avec toi'}</span></button>`;
}

const atPlace = s => state.lieu === 'ALL' || s.lieu === state.lieu;
const hoursOf = shifts => shifts.reduce((t, s) => t + shiftHours(s), 0);

function teamList() {
  const q = state.search.trim().toLowerCase();
  const list = agents().filter(a => inTeam(a, state.team) && (state.lieu === 'ALL' || a.shifts.some(atPlace))
    && `${a.name} ${fullName(a)} ${a.matricule || ''}`.toLowerCase().includes(q)).map(a => ({ a, shifts: a.shifts.filter(atPlace) }));
  if (!list.length) return '<div class="card muted" style="text-align:center">Aucun agent dans cette vue.</div>';
  return state.cards ? teamCards(list) : teamTable(list);
}

function teamTable(list) {
  const d0 = state.viewDay, days = monthDays(), on = (x, d) => x.shifts.find(s => s.day === d);
  const today = list.map(x => on(x, d0)).filter(Boolean), nights = today.filter(isNight).length;
  const row = x => {
    const now = on(x, d0);
    return `<tr class="${now ? `works ${shiftKind(now)}` : 'off'}"><th class="sticky-col" scope="row"><button ${act('agentSheet', x.a.id)}>${esc(x.a.name)}${isMe(x.a) ? ' <span class="badge b-ads">MOI</span>' : ''}</button></th>
      ${days.map(d => { const s = on(x, d); return `<td class="${s ? `cell-${shiftKind(s)} ${s.lieu === 'PARKING' ? 'cell-pk' : ''}` : ''} ${d === d0 ? 'col-on' : ''}">${s ? stack(s) : ''}</td>`; }).join('')}<td class="total">${hoursOf(x.shifts)}h</td></tr>`;
  };
  const group = (label, cls, rows) => rows.length ? `<tr class="group ${cls}"><th class="sticky-col" scope="rowgroup">${label}</th><td colspan="${days.length + 1}"></td></tr>${rows.map(row).join('')}` : '';
  const night = x => agentRole(x.a) === 'N';
  return `<div class="day-nav">
      <button class="btn-sm secondary" ${act('step', -1)} ${d0 === 1 ? 'disabled' : ''} aria-label="Jour précédent">‹</button>
      <div><strong>${date(d0)} ${monthName()}</strong><br><span class="badge b-day">☀️ ${today.length - nights} de jour</span> <span class="badge b-night">🌙 ${nights} de nuit</span></div>
      <button class="btn-sm secondary" ${act('step', 1)} ${d0 === days.length ? 'disabled' : ''} aria-label="Jour suivant">›</button></div>
    <div class="matrix-wrap"><table class="matrix"><thead><tr><th class="sticky-col">Agent</th>${days.map(d => `<th class="${d === d0 ? 'col-on' : ''} ${dow(d) === 6 ? 'sun' : ''}"><button ${act('viewDay', d)} aria-pressed="${d === d0}" aria-label="${date(d)}">${DOW[dow(d)]}<b>${d}</b></button></th>`).join('')}<th>Total</th></tr></thead>
      <tbody>${group('🌙 Équipe nuit', 'N', list.filter(night))}${group('☀️ Équipe jour', 'J', list.filter(x => !night(x)))}</tbody></table></div>
    <div class="pair-legend" style="margin-top:10px"><span><i class="ms-cell N"></i> Nuit</span><span><i class="ms-cell J"></i> Jour</span><span><i class="ms-cell pkline"></i> Parking</span><span>Touche un jour pour voir qui travaille</span></div>`;
}

function teamCards(list) {
  const total = list.reduce((t, x) => t + hoursOf(x.shifts), 0), rows = list.map(x => ({ ...x, st: stats(x.a) }));
  const atCap = x => !x.st.ok || x.st.streak.length >= MAX_STREAK || x.st.weeks.some(w => w.hours >= MAX_WEEK);
  const kpi = (v, l, color = '#fff') => `<div class="kpi"><div class="kpi-v" style="color:${color}">${v}</div><div class="kpi-l">${l}</div></div>`;
  return `<div class="kpi-grid">${kpi(list.length, 'Agents', '#7dd3fc')}${kpi(`${Math.round(total / list.length)}h`, 'Moyenne / agent', '#c7d2fe')}${kpi(rows.filter(atCap).length, 'Au plafond (48h/6j)', '#fbbf24')}</div>
    <div class="agent-grid">${rows.map(({ a, shifts, st }) => `<button class="agent-card ${isMe(a) ? 'is-me' : ''}" ${act('agentSheet', a.id)}>
      <span class="agent-top"><span><span class="agent-name">${esc(a.name)}</span> ${isMe(a) ? '<span class="badge b-ads">MOI</span>' : ''} ${chiefBadge(a)}<br>${roleBadge(a)} ${st.ok ? (st.streak.length === MAX_STREAK ? '<span class="badge b-warn">⚠️ 6j</span>' : '') : '<span class="badge b-danger">🚨 Hors règles</span>'}</span>
        <span class="agent-tot"><span class="agent-tot-h">${hoursOf(shifts)}h</span><br><span class="agent-tot-v">${plural(shifts.length, 'vacation')}</span></span></span>
      <span class="week-pills">${st.weeks.map(w => `<span class="wpill ${level(w.hours)}"><span>${w.label}</span><span>${w.hours}h</span></span>`).join('')}</span>
      <span class="mini-strip" style="grid-template-columns:repeat(${month().daysInMonth},1fr)">${monthDays().map(d => { const s = shifts.find(x => x.day === d); return `<i class="ms-cell ${s ? shiftKind(s) : ''} ${s?.lieu === 'PARKING' ? 'pk' : ''}"></i>`; }).join('')}</span></button>`).join('')}</div>`;
}

/* ---------- Permuter ---------- */
function viewPerm() {
  const pair = state.mode === 'pair', pool = agents().filter(a => !pair || inTeam(a, state.permTeam)), has = id => pool.some(a => a.id === id);
  if (!has(state.a)) state.a = pool[0]?.id;
  if (!has(state.b) || state.b === state.a) state.b = pool.find(a => a.id !== state.a)?.id;
  return seg('mode', state.mode, [['swap', '📅 Au choix'], ['pair', '🗓️ Planning entre 2 agents']])
    + (pair ? teamSeg('permTeam', state.permTeam, ["Toute l'équipe", 'Équipe Nuit', 'Équipe Jour']) + (pool.length ? viewPair(pool) : '<div class="card muted">Aucun agent dans cette équipe.</div>') : viewSwap());
}

const weekHead = () => DOW.map((d, i) => `<div class="${i === 6 ? 'sun' : ''}">${d}</div>`).join('');

// Qui peut reprendre cette vacation : les échanges conformes, et la raison pour les autres
function swapOptions(a, shift) {
  const ok = [], blocked = [];
  for (const b of agents()) {
    if (b === a) continue;
    if (b.shifts.some(s => s.day === shift.day)) { blocked.push([b, `Déjà en poste le ${date(shift.day)}`]); continue; }
    const all = swapsBetween(a, b, month(), state.months, [shift]), good = all.filter(r => r.ok);
    ok.push(...good.map(r => ({ b, sB: r.sB })));
    if (all.length && !good.length) blocked.push([b, [...new Set(all.map(r => r.resB.ok ? `Pour ${firstName(a)} : ${r.resA.reasons[0]}` : r.resB.reasons[0]))].slice(0, 2).join(' · ')]);
  }
  return { ok, blocked };
}

// Le calendrier donne la réponse : je touche la vacation à laisser, les jours à prendre s'allument en vert.
function viewSwap() {
  const a = byId(state.agent), st = stats(a), today = todayIn(month());
  const on = Object.fromEntries(a.shifts.map(s => [s.day, s])), shift = on[state.day], { ok, blocked } = shift ? swapOptions(a, shift) : { ok: [], blocked: [] };
  const cells = monthDays().map(d => {
    const s = on[d], n = ok.filter(o => o.sB.day === d).length, num = `<span class="cal-num ${d === today ? 'today' : ''}">${d}</span>`;
    if (s) return `<button class="cal-day has-shift shift-${shiftKind(s)} ${s.lieu === 'PARKING' ? 'cell-pk' : ''} ${s === shift ? 'selected' : shift ? 'dim' : ''}" ${act('pickDay', d)} aria-pressed="${s === shift}" aria-label="${date(d)}, ${short(s)}, ${esc(place(s))}">${num}<span class="cal-code">${stack(s)}</span></button>`;
    if (n) return `<button class="cal-day can-take" ${act('takeSheet', d)} aria-label="Prendre ${date(d)}, ${n} choix">${num}<span class="cal-code">${n}<br>choix</span></button>`;
    return `<div class="cal-day ${shift ? 'dim' : ''}">${num}</div>`;
  }).join('');
  const step = !shift ? '<b>1.</b> Touche la vacation que tu veux laisser.'
    : ok.length ? `<b>2.</b> Tu laisses <b>${date(shift.day)}</b>. Touche un jour <b class="ok-t">vert</b> à prendre à la place.`
    : `Aucun échange possible pour <b>${date(shift.day)}</b>. Touche une autre vacation.`;
  return `<select class="full-select" data-change="agent" aria-label="Agent">${agentOptions(a.id)}</select>
    <div class="swap-step" role="status">${step}</div>
    <div class="card"><div class="pair-cal-head">${weekHead()}</div><div class="pair-cal-grid">${'<div class="cal-day empty"></div>'.repeat(dow(1))}${cells}</div>
      <div class="pair-legend swap-legend"><span><i class="ms-cell pkline"></i> Parking</span><span><i class="ms-cell take"></i> Jour que tu peux prendre</span></div>
      ${st.ok ? '' : `<div class="alert-box danger" style="margin:10px 0 0">🚨 ${st.reasons.map(esc).join('<br>')}</div>`}</div>
    ${blocked.length ? `<details class="why-not"><summary>Pourquoi pas les autres ? (${blocked.length})</summary>${blocked.map(([b, why]) => `<div class="shift-line"><span><strong>${esc(b.name)}</strong><br><span class="why">${esc(why)}</span></span></div>`).join('')}</details>` : ''}`;
}

function takeSheet(day) {
  const a = byId(state.agent), shift = a.shifts.find(s => s.day === state.day), list = swapOptions(a, shift).ok.filter(o => o.sB.day === day);
  openSheet(`${date(shift.day)} → ${date(day)}`, `${esc(firstName(a))} laisse ${date(shift.day)} et prend ${date(day)}`, `
    ${list.map(({ b, sB }) => `<div class="cand-card valid stackd"><strong>${esc(b.name)}</strong><span>${shiftTags(sB)}</span>
      <div class="row take-btns"><button class="btn-sm grow" ${act('simSwap', a.id, shift.day, b.id, day)}>🔄 Permuter</button></div></div>`).join('')}`);
}

function viewPair(pool) {
  const m = month(), a = byId(state.a), b = byId(state.b);
  const pick = (side, key, color) => `<label><span class="pick-lbl" style="color:${color}"><span class="pair-dot dot-${side.toLowerCase()}"></span>Agent ${side}</span><select class="full-select" data-change="${key}">${agentOptions(state[key], pool)}</select></label>`;
  const head = `<div class="card"><div class="pair-pick-row">${pick('A', 'a', '#7dd3fc')}<button class="pair-swap-dir" ${act('flip')} aria-label="Inverser A et B">⇄</button>${pick('B', 'b', '#d8b4fe')}</div></div>`;
  if (!a || !b || a === b) return `${head}<div class="alert-box warn">Choisis deux agents différents.</div>`;

  const ok = swapsBetween(a, b, m, state.months).filter(r => r.ok), last = x => esc(x.name.split(',')[0].trim());
  const nameA = last(a), nameB = last(b), { side, day, other } = state.pick || {};
  const onA = Object.fromEntries(a.shifts.map(s => [s.day, s])), onB = Object.fromEntries(b.shifts.map(s => [s.day, s]));
  const matches = new Set(ok.filter(r => (side === 'A' ? r.sA : r.sB).day === day).map(r => (side === 'A' ? r.sB : r.sA).day));
  let cells = '<div class="pcell empty"></div>'.repeat(dow(1));
  for (const d of monthDays()) {
    const s = onA[d] || onB[d], who = onA[d] ? (onB[d] ? 'A+B' : 'A') : 'B', num = `<span class="pcell-top"><span class="${dow(d) === 6 ? 'sun' : ''}">${d}</span>${s?.lieu === 'PARKING' && who !== 'A+B' ? '<span class="pcell-pk">PK</span>' : ''}</span>`;
    if (!s) { cells += `<div class="pcell rest">${num}<span class="pcell-sub">—</span></div>`; continue; }
    if (who === 'A+B') { cells += `<div class="pcell is-both">${num}<span class="pcell-who">A+B</span><span></span></div>`; continue; }
    const picked = (side === who && day === d) || (side && side !== who && other === d), match = side && side !== who && matches.has(d);
    const usable = ok.some(r => (who === 'A' ? r.sA : r.sB).day === d);
    cells += `<button class="pcell is-${who.toLowerCase()} ${picked ? `picked-${who.toLowerCase()}` : match ? 'match-ok' : side ? 'match-dim' : usable ? '' : 'no-swap-avail'}" ${match ? act('pickOther', d) : act('pickPair', who, d)} aria-label="${date(d)}, ${who === 'A' ? nameA : nameB}, ${short(s)}">
      ${num}<span class="pcell-who">${match ? '↔ ' : ''}${who}</span><span class="pcell-sub">${stack(s)}</span></button>`;
  }
  const dayA = side === 'A' ? day : other, dayB = side === 'A' ? other : day;
  const action = other ? `<div class="pair-action-bar"><div class="pair-action-title"><span>✅ ${nameA} (${date(dayA)}) ↔ ${nameB} (${date(dayB)})</span><button class="btn-sm secondary" ${act('clearPick')} aria-label="Effacer le choix">✕</button></div>
      <div class="row"><button class="btn-sm grow" ${act('simSwap', a.id, dayA, b.id, dayB)}>🔄 Permuter</button></div></div>`
    : side ? `<div class="rule-note" style="margin:10px 0 0">${matches.size ? `<strong>${date(day)}</strong> : touche une case <strong class="ok-t">verte</strong> de ${side === 'A' ? nameB : nameA} (${matches.size} choix)` : `Aucun échange possible pour ${date(day)}.`}</div>` : '';
  const byDay = a.shifts.map(sA => [sA, ok.filter(r => r.sA === sA)]).filter(x => x[1].length);
  return `${head}<div class="card"><div class="card-title"><span>🗓️ ${monthName()}</span><span class="badge ${ok.length ? 'b-ok' : 'b-danger'}">${plural(ok.length, 'échange')}</span></div>
      <div class="pair-legend"><span><span class="pair-dot dot-a"></span>${nameA}</span><span><span class="pair-dot dot-b"></span>${nameB}</span><span><span class="pair-dot dot-ok"></span>Permutable</span><span><span class="pair-dot dot-both"></span>Ensemble</span></div>
      <div class="pair-cal-head">${weekHead()}</div><div class="pair-cal-grid">${cells}</div>${action}</div>
    ${byDay.length ? `<div class="card"><div class="card-title">📋 Récapitulatif des échanges</div><div class="simple-tbl-wrap"><table class="simple-tbl"><thead><tr><th>Jour de ${nameA}</th><th>Permutable avec ${nameB}</th></tr></thead><tbody>
      ${byDay.map(([sA, list]) => `<tr class="${dayA === sA.day ? 'row-active' : ''}"><td><button class="day-chip-a" ${act('pickPair', 'A', sA.day)}><strong>${date(sA.day)}</strong><span>${short(sA)}</span></button></td>
        <td><div class="swap-pills-wrap">${list.map(r => `<button class="swap-pill-b ${dayA === sA.day && dayB === r.sB.day ? 'active' : ''}" ${act('pickBoth', sA.day, r.sB.day)}>${date(r.sB.day)}${r.sB.lieu === 'PARKING' ? ' ·PK' : ''}</button>`).join('')}</div></td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
}

/* ---------- Dépannage ---------- */
function preset(code, day, lieu) {
  const [start, end] = { N: ['19:00', '07:00'], J: ['07:00', '19:00'], J8: ['08:00', '15:00'] }[code];
  const s = { day, code, start, end, lieu };
  return { ...s, hours: shiftHours(s) };
}

const depTeam = () => agents().filter(a => inTeam(a, state.depTeam));
const depOnDuty = () => depTeam().map(a => [a, a.shifts.find(s => s.day === state.viewDay && isNight(s) === (state.depTeam === 'N'))]).filter(x => x[1]);

function depNeed() { // la vacation à couvrir, et l'agent absent s'il y en a un (par défaut le premier en poste)
  const onDuty = depOnDuty();
  const [absent, shift] = state.absent === 'EXTRA' ? [] : onDuty.find(x => x[0].id === state.absent) || onDuty[0] || [];
  return absent ? { absent, shift } : { shift: preset(state.extra.code, state.viewDay, state.extra.lieu) };
}

function viewDep() {
  const d = state.viewDay, { shift, absent } = depNeed(), night = state.depTeam === 'N', free = [], blocked = [];
  for (const a of depTeam()) {
    if (a === absent) continue;
    const on = a.shifts.find(s => s.day === d);
    if (on) { blocked.push({ a, on }); continue; }
    const before = stats(a), after = analyze(a, month(), state.months, [...a.shifts, shift]);
    (after.ok ? free : blocked).push({ a, before, after });
  }
  const chip = (o, label) => { const on = Object.entries(o).every(([k, v]) => state.extra[k] === v); return `<button class="chip ${on ? 'active' : ''}" ${act('extra', o)} aria-pressed="${on}">${label}</button>`; };
  const card = (id, on, label, tags) => `<button class="absent-card ${on ? 'selected' : ''}" ${act('absent', id)} aria-pressed="${on}"><span><strong>${on && id !== 'EXTRA' ? '🤒 ' : ''}${label}</strong><br>${tags}</span><span class="badge ${on ? 'b-danger' : 'b-ads'}">${on ? (id === 'EXTRA' ? 'Actif' : 'Absent') : 'Choisir'}</span></button>`;
  const hours = x => x.before.weeks.map((w, i) => { const h = x.after.weeks[i].hours; return h === w.hours ? '' : `<div class="hours">Semaine ${w.label.slice(1)} : ${hm(w.hours)} → <strong class="${h > MAX_WEEK ? 'over' : ''}">${hm(h)}</strong></div>`; }).join('');
  const why = ({ after }) => [after.weeks.some(w => w.hours > MAX_WEEK) && `Plus de ${MAX_WEEK}h`, after.streak.length > MAX_STREAK && `Plus de ${MAX_STREAK} jours d'affilée`, Object.values(after.rest).some(r => Math.min(r.before ?? 99, r.after ?? 99) < MIN_REST) && 'Pas assez de repos'].filter(Boolean).join(' · ');
  return `${seg('depTeam', state.depTeam, [['N', '🌙 Équipe Nuit', null, 'night-tab'], ['J', '☀️ Équipe Jour', null, 'day-tab']])}
    <div class="card"><div class="card-title"><span>1. Jour de l'absence</span><span class="badge b-danger">${date(d)} ${MONTHS[month().month - 1]}</span></div>${dayStrip()}</div>
    <div class="card"><div class="card-title"><span>2. Agent absent ou besoin à couvrir</span></div><div class="absent-grid">
      ${depOnDuty().map(([a, s]) => card(a.id, a === absent, esc(a.name), shiftTags(s))).join('')}
      ${card('EXTRA', !absent, '➕ Vacation libre / Renfort', '<span class="muted">Sans retirer un agent en poste</span>')}</div>
      ${absent ? '' : `<div class="chips" style="margin-top:10px">${night ? '' : chip({ code: 'J' }, '07h–19h') + chip({ code: 'J8' }, '08h–15h')}${chip({ lieu: 'ADS' }, 'ADS')}${chip({ lieu: 'PARKING' }, 'Parking')}</div>`}</div>
    ${section('ok', '✅ Disponibles', 'b-ok', plural(free.length, 'agent'), free.map(x => `<div class="cand-card valid"><div><strong>${esc(x.a.name)}</strong><br><span class="badge b-ok">Disponible</span>${hours(x)}</div>
      <button class="btn-sm" ${act('simDep', x.a.id)}>Permuter</button></div>`).join(''), 'Personne n\'est disponible pour cette vacation.')}
    ${section('no', '⛔ Pas disponibles', 'b-danger', plural(blocked.length, 'agent'), blocked.map(x => `<div class="cand-card blocked"><div><strong>${esc(x.a.name)}</strong><br><span class="badge b-danger">Pas disponible</span>${x.on ? '' : hours(x)}<div class="muted">${x.on ? `Déjà en poste ${shiftTags(x.on)}` : why(x)}</div></div></div>`).join(''), 'Tous les agents sont disponibles.')}`;
}

/* ---------- Par jour ---------- */
function dayRoster() {
  const night = [], day = [];
  for (const a of agents()) {
    const s = a.shifts.find(x => x.day === state.viewDay);
    if (s) (isNight(s) ? night : day).push([a, s]);
  }
  return { night, day };
}

function chiefSheet(id) {
  openSheet(CHIEFS.find(c => c.id === id).role, 'Le nom reste sur ce téléphone.', `<input class="search-input" id="chief-name" maxlength="60" autocomplete="off" list="chief-list" aria-label="Prénom et nom" placeholder="Prénom et nom" value="${esc(state.chiefs[id] || '')}" />
    <datalist id="chief-list">${agents().map(a => `<option value="${esc(fullName(a))}"></option>`).join('')}</datalist><button class="btn-sm wide" ${act('saveChief', id)}>Enregistrer</button>`);
}

function missingAlert() { // tous les jours du mois où l'équipe n'est pas complète ; toucher un jour l'ouvre
  const list = understaffed(agents(), month().daysInMonth), label = x => [x.J && `${x.J} de jour`, x.N && `${x.N} de nuit`].filter(Boolean).join(', ');
  return list.length ? `<div class="alert-box danger"><strong>⚠️ Il manque des agents ${plural(list.length, 'jour')} ce mois-ci</strong>
    <div class="chips">${list.map(x => `<button class="chip ${x.day === state.viewDay ? 'active' : ''}" ${act('viewDay', x.day)}>${date(x.day)} : ${label(x)}</button>`).join('')}</div></div>` : '';
}

function teamSection(cls, heading, badge, rows, d) {
  const n = MIN_TEAM - rows.length;
  return section(cls, heading, n > 0 ? 'b-danger' : badge, n > 0 ? `${rows.length} sur ${MIN_TEAM}` : plural(rows.length, 'agent'),
    rows.map(([a, s]) => onDutyCard(a, s, d)).join('') + (n > 0 ? `<p class="why">⚠️ Il manque ${plural(n, 'agent')}</p>` : ''));
}

function viewDay() {
  const d = state.viewDay, { night, day } = dayRoster();
  const chiefs = CHIEFS.map(c => {
    const a = agents().find(x => chiefOf(x) === c), s = a?.shifts.find(x => x.day === d);
    return `<button class="chief ${c.id}" ${act('chiefSheet', c.id)}><span class="chief-role">${c.icon} ${c.role}</span>${state.chiefs[c.id] ? `<strong>${esc(state.chiefs[c.id])}</strong>` : '<span class="muted">Ajouter le nom</span>'}${a ? `<span>${s ? shiftTags(s) : '<span class="muted">Repos ce jour</span>'}</span>` : ''}</button>`;
  }).join('');
  return `${missingAlert()}<div class="card"><div class="card-title"><span>Choisir un jour</span><span class="badge b-ads">${date(d)} ${MONTHS[month().month - 1]}</span></div>${dayStrip()}</div>
    <div class="chiefs">${chiefs}</div>
    ${teamSection('busy day', '☀️ Équipe de jour', 'b-day', day, d)}
    ${teamSection('busy', '🌙 Équipe de nuit', 'b-night', night, d)}`;
}

/* ---------- Paie : seulement celle de l'agent choisi sur ce téléphone ---------- */
const euros = n => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const myPay = () => state.pay[state.me.id] || {};

function viewPay() {
  if (!state.me) return whoCard('ta paie');
  const a = agents().find(isMe), p = myPay(), m = month();
  if (!a) return `<div class="card muted">${esc(fullName(state.me))} n'est pas dans le planning de ${monthName()}. Choisis un autre mois en haut.</div>`;
  const t = payHours(a, m, state.months, p.dep), { paid, filling } = monthBaskets(a, m, state.months, p.dep, p.leave), leave = p.leave?.[m.key], off = leaveDays(leave, m), r = payslip(t, p, paid, off), days = p.dep?.[m.key] || [];
  const table = (heading, list, total, sign) => `<div class="card"><div class="card-title"><span>${heading}</span><span>${sign}${euros(total)}</span></div>
    ${list.filter(x => x.amount).map(x => `<div class="shift-line"><span>${x.label}${x.unit ? ` <span class="muted">${x.unit === 'h' ? hm(x.qty) : `${x.qty} ${x.unit}`}</span>` : ''}</span><strong>${euros(x.amount)}</strong></div>`).join('')}</div>`;
  const total = list => list.reduce((n, x) => n + x.amount, 0);
  return `<div class="next-card pay-card"><span class="next-lbl">💶 ${esc(firstName(a))} · ${monthName()}</span><span class="pay-net">${euros(r.net)}</span>
      <span>Net estimé${r.tax ? `, après ${euros(r.tax)} d'impôt` : ''}</span><span class="muted">Brut ${euros(r.gross)} · ${hm(t.hours)} travaillées · ${plural(t.count, 'vacation')}</span></div>
    ${paid ? basketCard(paid, true) : ''}${filling ? basketCard(filling, false) : ''}
    <details class="card why-not"><summary>Préciser : dépannages, congés${days.length || off ? ' ✓' : ''}</summary><p style="margin-bottom:8px">Le planning ne les indique pas. Jours faits en dépannage, payés 125 % :</p>
      <div class="chips">${a.shifts.map(s => `<button class="chip ${days.includes(s.day) ? 'active' : ''}" ${act('payDep', s.day)} aria-pressed="${days.includes(s.day)}">${date(s.day)}</button>`).join('')}</div>
      <p style="margin:12px 0 8px">Congés payés ce mois-ci${off ? ` : ${plural(off, 'jour')} (sans les dimanches et fériés)` : ', du premier au dernier jour'} :</p>
      <div class="leave-row">${[0, 1].map(i => `<select class="full-select" data-change="${i ? 'leaveTo' : 'leaveFrom'}" aria-label="${i ? 'Dernier' : 'Premier'} jour de congés"><option value="">${i ? 'Au…' : 'Du… (aucun)'}</option>${Array.from({ length: m.daysInMonth }, (_, d) => `<option value="${d + 1}" ${leave?.[i] === d + 1 ? 'selected' : ''}>${date(d + 1)}</option>`).join('')}</select>`).join('')}</div></details>
    ${table('Brut', r.gains, r.gross, '')}${table('Cotisations', r.charges, total(r.charges), '− ')}${table('Indemnités', r.refunds, total(r.refunds), '+ ')}
    <button class="btn-sm secondary wide" ${act('paySheet')}>⚙️ Ajuster (coefficient, impôt, prime…)</button>
    <div class="rule-note"><strong>C'est une estimation.</strong> Elle part du planning et ${p.base ? 'de ton salaire de base' : `du coefficient ${coeffName(p.coeff || PAY_DEFAULTS.coeff)}, au minimum de la grille 2026`}. Maladie, absences et heures de formation ne sont pas calculées. Seule ta fiche de paie fait foi.</div>`;
}

function basketCard(b, paid) {
  const [y, mo] = new Date(b.end * 864e5).toISOString().split('-'), h = `${b.hours < 0 ? '−' : '+'}${hm(Math.abs(b.hours))}`;
  return `<div class="card"><div class="card-title"><span>🧺 Panier d'heures</span><span class="badge ${b.hours > 0 ? 'b-ok' : 'b-ads'}">${h}</span></div>
    <p class="muted">${paid ? (b.hours > 0 ? 'Payé ce mois-ci, compté dans le brut.' : 'Rien à payer ce mois-ci : la période ne dépasse pas 35h par semaine.') : `Heures au-dessus de 35h par semaine, payées en ${MONTHS[mo - 1].toLowerCase()} ${y}.`}</p></div>`;
}

const PAY_FIELDS = [['impot', "Taux d'impôt à la source (%)"], ['autre', 'Autre prime brute, chaque mois (€) : ancienneté, poste…'], ['base', 'Salaire de base, si différent de la grille (€)'], ['mutuelle', 'Mutuelle (€ par mois)'],
  ['panier', 'Panier (€ par vacation)'], ['transport', 'Transport (€ par vacation)'], ['habillage', 'Habillage (€ par heure)'], ['entretien', 'Entretien tenue (€ par heure)'], ['conges', 'Complément congés payés (€ par jour)']];

function paySheet() {
  const p = { ...PAY_DEFAULTS, ...myPay() }, field = ([k, label]) => `<label class="pay-field"><span>${label}</span><input class="search-input" id="pay-${k}" inputmode="decimal" autocomplete="off" value="${p[k] ? esc(String(p[k]).replace('.', ',')) : ''}" placeholder="0" /></label>`;
  openSheet('⚙️ Ajuster', 'Facultatif : seulement si ta situation est différente', `${coeffSelect('pay-coeff', p.coeff, 'data-change="coeff"')}${PAY_FIELDS.slice(0, 2).map(field).join('')}
    <details class="why-not"><summary>Autres montants (déjà remplis)</summary>${PAY_FIELDS.slice(2).map(field).join('')}</details><button class="btn-sm wide" ${act('savePay')}>Enregistrer</button>`);
}

/* ---------- PDF, mois, réglages ---------- */
function viewPdf() {
  const keys = Object.keys(state.months).sort().reverse(), m = month();
  return `<div class="card"><div class="card-title">Importer un nouveau planning PDF</div>
      <button class="dropzone" ${act('file', 'pdfInput')}><span class="big">📄</span><strong>Appuie ici pour choisir un fichier PDF</strong><br><span class="muted">Planning ONET / e-bmsoft, lu sur ton téléphone</span></button>
      <div id="pdfStatus" role="status"></div></div>
    <input id="pdfInput" type="file" accept="application/pdf,.pdf" data-change="pdf" hidden />
    ${keys.length ? `<div class="card"><div class="card-title"><span>Mois enregistrés</span><span class="badge b-ok">${keys.length} mois</span></div>${keys.map(k => `<div class="cand-card ${k === state.key ? 'valid' : ''}"><span><strong>${monthName(state.months[k])}</strong> ${k === state.key ? '<span class="badge b-ok">Affiché</span>' : ''}<br><span class="muted">${plural(state.months[k].agents.length, 'agent')}</span>${k === state.key && m.changes?.length ? `<br><button class="btn-sm secondary" style="margin-top:6px" ${act('changesSheet')}>🔔 Ce qui a changé (${m.changes.length})</button>` : ''}</span>
      <span class="side btns">${k === state.key ? '' : `<button class="btn-sm" ${act('openMonth', k)}>Ouvrir</button>`}<button class="btn-sm danger" ${act('deleteMonth', k)} aria-label="Supprimer ${monthName(state.months[k])}">Suppr.</button></span></div>`).join('')}</div>
    ${state.me ? `<div class="card"><div class="card-title"><span>Je suis</span><span>🔒 ${esc(fullName(state.me))}</span></div><p class="muted">Un seul nom par téléphone, pour que chacun ne voie que sa paie.</p></div>` : whoCard('ta prochaine vacation et ta paie')}
    <div class="card"><div class="card-title">Report du mois précédent</div><p class="muted" style="margin-bottom:8px">Automatique si le mois précédent est importé. Sinon, indique les heures déjà faites sur la 1re semaine.</p>
      <div class="row"><select id="carryAgent" class="full-select" style="flex:2;width:auto;min-width:150px" aria-label="Agent">${m.agents.map(a => `<option value="${esc(a.id)}">${esc(a.name)}${m.manualCarryIn?.[a.id] ? ` (+${m.manualCarryIn[a.id]}h)` : ''}</option>`).join('')}</select>
      <select id="carryHours" class="month-select" aria-label="Heures"><option value="0">0h</option><option value="5">5h</option><option value="7">7h</option><option value="12">12h</option></select><button class="btn-sm" ${act('carry')}>Appliquer</button></div></div>` : ''}
    <div class="card"><div class="card-title">Sauvegarde &amp; animation</div><div class="row">
      <button class="btn-sm secondary" ${act('exportBackup')} ${keys.length ? '' : 'disabled'}>Exporter</button><button class="btn-sm secondary" ${act('file', 'jsonImport')}>Importer</button><button class="btn-sm secondary" ${act('intro')}>🛡️ Rejouer l'intro</button></div></div>
    <input id="jsonImport" type="file" accept="application/json,.json" data-change="json" hidden />
    <div class="rule-note"><strong>Règles vérifiées :</strong> ${RULES}. Une nuit de dimanche compte 5h sur la semaine qui finit et 7h sur la suivante.</div>`;
}

const VIEWS = { plan: viewPlan, perm: viewPerm, dep: viewDep, day: viewDay, pdf: viewPdf, pay: viewPay };

/* ---------- Fiches ---------- */
function openSheet(heading, sub, body) {
  $('sheet').innerHTML = `<div class="sheet-handle"></div><div class="sheet-head"><div><h2>${heading}</h2><div class="muted">${sub}</div></div><button class="btn-sm secondary" ${act('close')}>Fermer</button></div>${body}`;
  if (!$('sheet').open) $('sheet').showModal();
  $('sheet').scrollTop = 0;
}

function agentSheet(id) {
  const a = byId(id), st = stats(a), pk = hoursOf(a.shifts.filter(s => s.lieu === 'PARKING'));
  const kpi = (v, l, color) => `<div class="kpi"><div class="kpi-v" style="color:${color}">${v}h</div><div class="kpi-l">${l}</div></div>`;
  const from = w => [w.prev && `${w.prev}h du mois précédent`, w.sunday && `${w.sunday}h de la nuit de dimanche`, w.next && `${w.next}h du mois suivant`].filter(Boolean).join(', ');
  openSheet(`${esc(a.name)} ${chiefBadge(a)}`, `${roleBadge(a)} ${a.matricule ? esc(a.matricule) : ''}`, `
    <div class="kpi-grid">${kpi(st.hours, plural(st.count, 'vacation'), '#fff')}${kpi(st.hours - pk, 'ADS', '#93c5fd')}${kpi(pk, 'Parking', '#d8b4fe')}</div>
    ${st.ok ? (st.streak.length === MAX_STREAK ? `<div class="alert-box warn">⚠️ ${st.streak.text} (maximum atteint)</div>` : '') : `<div class="alert-box danger">🚨 ${st.reasons.map(esc).join('<br>')}</div>`}
    <button class="btn-sm wide" ${act('openPerm', a.id)}>🔄 Son calendrier et ses échanges</button>
    <h3>Heures par semaine (48h maximum)</h3>
    ${st.weeks.map(w => `<div class="week-row"><div class="week-line"><span>${w.label} <span class="muted">du ${w.days[0]} au ${w.days[w.days.length - 1]}</span></span><strong>${w.hours}h</strong></div>
      <div class="meter"><i class="${level(w.hours)}" style="width:${Math.min(100, w.hours / MAX_WEEK * 100)}%"></i></div>${from(w) ? `<div class="muted">dont ${from(w)}</div>` : ''}</div>`).join('')}
    ${st.carryOut ? `<div class="rule-note">+${st.carryOut}h comptées sur la première semaine du mois suivant.</div>` : ''}
    <h3>Ses jours de travail</h3>
    ${a.shifts.map(s => `<div class="shift-line"><span><strong>${date(s.day)}</strong> ${shiftTags(s)}</span><button class="btn-sm secondary" ${act('openPerm', a.id, s.day)}>Permuter</button></div>`).join('') || '<p class="muted">Aucune vacation ce mois-ci.</p>'}`);
}

function changesSheet() {
  const mine = c => c.name === state.me?.name, groups = new Map();
  for (const c of [...month().changes].sort((x, y) => mine(y) - mine(x))) groups.set(c.name, [...(groups.get(c.name) || []), c]);
  openSheet('🔔 Ce qui a changé', `${monthName()}, depuis la version précédente`, [...groups].map(([name, list]) => `<div class="cand-card stackd ${mine(list[0]) ? 'valid' : ''}"><strong>${esc(name)}${mine(list[0]) ? ' <span class="badge b-ads">MOI</span>' : ''}</strong>
    ${list.map(c => `<span>${c.day ? `<b>${date(c.day)}</b> : ` : ''}${esc(c.text)}</span>`).join('')}</div>`).join(''));
}

function changeText({ status, before, after }) {
  if (status) return status === 'new' ? 'Nouveau dans le planning' : "N'est plus dans le planning";
  const [was, now] = [before, after].map(list => list.map(s => `${short(s)} ${place(s)}`).join(' + '));
  return !was ? `+ ${now} (ajouté)` : !now ? `${was} → repos` : `${was} → ${now}`;
}

// Semaines dont le total change
/* ---------- Modifications en attente, gardées seulement avec « Enregistrer » ---------- */
function simulate(message, change) {
  state.sim ||= structuredClone(month().agents);
  change();
  state.sim.forEach(a => a.shifts.sort((x, y) => x.day - y.day));
  state.simCount++;
  Object.assign(state, { day: null, pick: null, absent: null });
  $('sheet').close();
  render();
  toast(message);
}
const take = (id, day) => { const { shifts } = byId(id); return shifts.splice(shifts.findIndex(s => s.day === day), 1)[0]; };

/* ---------- Import / export ---------- */
function loadPdfJs() {
  return new Promise((resolve, reject) => {
    if (window.pdfjsLib) return resolve();
    const s = document.createElement('script');
    s.src = './vendor/pdf.min.js';
    s.onload = () => { pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js'; resolve(); };
    s.onerror = () => reject(new Error('le lecteur PDF est absent de l\'application.'));
    document.head.append(s);
  });
}

async function importPdf(file) {
  const status = $('pdfStatus');
  status.innerHTML = '<div class="rule-note">Lecture du PDF…</div>';
  try {
    await loadPdfJs();
    // isEvalSupported: false neutralise la faille CVE-2024-4367 des PDF piégés
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
    const { warnings, ...m } = await parseOnetPdf(pdf, file.name), old = state.months[m.key];
    if (!validMonths({ [m.key]: m })) throw new Error('le planning lu est incohérent.');
    if (warnings.length && !confirm(`Lecture incomplète, des vacations peuvent manquer :\n\n${warnings.slice(0, 8).join('\n')}${warnings.length > 8 ? `\n… et ${warnings.length - 8} autres` : ''}\n\nImporter quand même ?`)) { status.innerHTML = ''; return; }
    if (old?.edited && !confirm(`${monthName(m)} contient des échanges que tu as enregistrés. Les remplacer par le PDF ?`)) { status.innerHTML = ''; return; }
    if (!leaveSim()) { status.innerHTML = ''; return; }
    const changes = old ? monthChanges(old, m).map(c => ({ name: c.agent.name, day: c.day, text: changeText(c) })) : [];
    if (old) Object.assign(m, { manualCarryIn: old.manualCarryIn || {}, changes: changes.length ? changes : old.changes });
    state.months[m.key] = m;
    if (!save()) { if (old) state.months[m.key] = old; else delete state.months[m.key]; status.innerHTML = ''; return; }
    delete state.broken[m.key];
    openMonth(m.key);
    if (changes.length) changesSheet();
    toast(old && !changes.length ? `${monthName(m)} importé : aucun changement` : `${monthName(m)} importé : ${plural(m.agents.length, 'agent')}, ${plural(m.agents.reduce((t, a) => t + a.shifts.length, 0), 'vacation')}`);
  } catch (e) {
    status.innerHTML = `<div class="alert-box danger">Import impossible : ${esc(e.message)}</div>`;
    if (!status.isConnected) toast(`Import impossible : ${e.message}`); // onglet quitté pendant la lecture
  }
}

async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { /* traité juste après */ }
  if (!validMonths(data)) return toast('Ce fichier n\'est pas une sauvegarde valide.');
  const clash = Object.keys(data).filter(k => state.months[k]);
  if (clash.length && !confirm(`Remplacer ${clash.map(k => monthName(state.months[k])).join(', ')} par la sauvegarde ?`)) return;
  if (!leaveSim()) return;
  const old = state.months;
  state.months = { ...old, ...data };
  if (!save()) { state.months = old; return; }
  openMonth(state.months[state.key] ? state.key : bestMonth());
  toast('Sauvegarde importée');
}

async function exportBackup() {
  const name = 'security-planning-sauvegarde.json', data = JSON.stringify(state.months);
  try {
    if (window.Capacitor?.isNativePlatform?.()) { // un APK ne sait pas télécharger : on passe par le partage Android
      const { Filesystem, Share } = Capacitor.Plugins;
      const { uri } = await Filesystem.writeFile({ path: name, data, directory: 'CACHE', encoding: 'utf8' });
      await Share.share({ title: name, files: [uri] });
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (e) {
    if (!/cancel/i.test(e.message)) toast(`Export impossible : ${e.message}`);
  }
}

function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ me: state.me, pay: state.pay, chiefs: state.chiefs })); return true; }
  catch { toast("Mémoire pleine : ce réglage n'a pas été enregistré."); return false; }
}

function setMe(id) {
  const a = byId(id);
  state.me = a ? { id: a.id, name: a.name } : null;
  savePrefs();
  if (a) focusAgent(a);
}

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}

/* ---------- Actions ---------- */
const set = patch => { Object.assign(state, patch); render(); };

const ACTIONS = {
  tab: tab => { set({ tab }); scrollTo(0, 0); },
  mode: mode => set({ mode, pick: null }),
  pickDay: d => set({ day: state.day === d ? null : d }),
  pickPair: (side, day) => set({ pick: state.pick?.side === side && state.pick.day === day ? null : { side, day } }),
  pickOther: other => set({ pick: { ...state.pick, other } }),
  pickBoth: (day, other) => { set({ pick: { side: 'A', day, other } }); document.querySelector('.pair-action-bar').scrollIntoView({ behavior: 'smooth', block: 'center' }); },
  clearPick: () => set({ pick: null }),
  flip: () => set({ a: state.b, b: state.a, pick: null }),
  team: team => set({ team }),
  cards: cards => set({ cards }),
  lieu: lieu => set({ lieu }),
  permTeam: t => set({ permTeam: t, pick: null }),
  step: n => ACTIONS.viewDay(state.viewDay + n),
  viewDay: viewDay => set({ viewDay, absent: null }),
  goDay: (key, day) => {
    if (key !== state.key) { if (!leaveSim()) return; openMonth(key); }
    ACTIONS.viewDay(day);
    ACTIONS.tab('day');
  },
  depTeam: t => set({ depTeam: t, absent: null, extra: { ...state.extra, code: t } }),
  absent: absent => set({ absent }),
  extra: o => set({ extra: { ...state.extra, ...o } }),
  paySheet, chiefSheet,
  saveChief: id => { state.chiefs = { ...state.chiefs, [id]: $('chief-name').value.trim() }; if (savePrefs()) $('sheet').close(); render(); },
  iAm: id => {
    if (state.me) return;
    state.pay = { ...state.pay, [id]: { ...state.pay[id], coeff: $('who-coeff').value } };
    setMe(id);
    $('sheet').close();
    set({ day: null, pick: null });
  },
  savePay: () => {
    const values = { coeff: $('pay-coeff').value };
    for (const [k, label] of PAY_FIELDS) {
      const n = Number($(`pay-${k}`).value.trim().replace(/[\s€%]/g, '').replace(',', '.'));
      if (!(n >= 0 && n <= (k === 'impot' ? 100 : 20000))) return toast(`Montant à corriger : ${label}`);
      values[k] = n;
    }
    state.pay = { ...state.pay, [state.me.id]: { ...myPay(), ...values } };
    if (savePrefs()) { $('sheet').close(); toast('Montants enregistrés'); }
    render();
  },
  payDep: day => {
    const p = myPay(), days = p.dep?.[state.key] || [];
    state.pay = { ...state.pay, [state.me.id]: { ...p, dep: { ...p.dep, [state.key]: days.includes(day) ? days.filter(d => d !== day) : [...days, day] } } };
    savePrefs();
    render();
  },
  agentSheet, changesSheet, takeSheet, exportBackup,
  close: () => $('sheet').close(),
  openPerm: (agent, day = null) => {
    $('sheet').close();
    set({ tab: 'perm', mode: 'swap', agent, day });
    scrollTo(0, 0);
  },
  simSwap: (idA, dA, idB, dB) => simulate(`Permuté : ${date(dA)} contre ${date(dB)}`, () => {
    const a = byId(idA), b = byId(idB), sA = take(idA, dA), sB = take(idB, dB);
    a.shifts.push(sB); b.shifts.push(sA);
  }),
  simDep: id => {
    const { shift, absent } = depNeed();
    simulate(`Permuté : ${firstName(byId(id))} prend ${date(shift.day)}`, () => byId(id).shifts.push(absent ? take(absent.id, shift.day) : shift));
  },
  commitSim: () => {
    const m = month(), old = { agents: m.agents, edited: m.edited };
    Object.assign(m, { agents: state.sim, edited: true });
    if (!save()) { Object.assign(m, old); return; }
    set({ sim: null, simCount: 0 });
    toast('Planning enregistré');
  },
  resetSim: () => { set({ sim: null, simCount: 0, day: null, pick: null, absent: null }); toast('Modifications annulées'); },
  file: id => $(id).click(),
  openMonth: k => { if (k !== state.key && !leaveSim()) return; if (k !== state.key) openMonth(k); ACTIONS.tab('plan'); },
  deleteMonth: k => {
    if (!leaveSim()) return;
    if (!confirm(`Supprimer ${monthName(state.months[k])} de l'appareil ?`)) return;
    delete state.months[k];
    save();
    if (k === state.key) openMonth(bestMonth()); else openMonth(state.key);
  },
  carry: () => {
    const m = month(), id = $('carryAgent').value, h = Number($('carryHours').value), old = m.manualCarryIn;
    m.manualCarryIn = { ...m.manualCarryIn, [id]: h };
    if (!h) delete m.manualCarryIn[id];
    if (save()) toast('Report enregistré'); else m.manualCarryIn = old;
    render();
  },
  intro: playBoot
};

function setLeave(from, to) { // un seul bloc de congés par mois
  const p = myPay(), leave = { ...p.leave };
  if (from) leave[state.key] = [from, Math.max(from, to || from)]; else delete leave[state.key];
  state.pay = { ...state.pay, [state.me.id]: { ...p, leave } };
  savePrefs();
  render();
}

const CHANGES = { // listes déroulantes et fichiers
  agent: v => set({ agent: v, day: null }),
  a: v => set({ a: v, pick: null }),
  b: v => set({ b: v, pick: null }),
  me: v => {
    if (!state.me && v) whoSheet(v);
    render(); // la liste revient à vide tant que ce n'est pas confirmé
  },
  coeff: () => { $('pay-base').value = ''; }, // la grille du nouveau coefficient remplace l'ancien salaire
  leaveFrom: v => setLeave(+v, myPay().leave?.[state.key]?.[1]),
  leaveTo: v => setLeave(v ? Math.min(+v, myPay().leave?.[state.key]?.[0] || +v) : 0, +v),
  pdf: (_, file) => importPdf(file),
  json: (_, file) => importBackup(file)
};

const INPUTS = { // saisie : ne redessine pas le champ en cours
  search: v => { state.search = v; $('teamList').innerHTML = teamList(); showDay(); },
};

document.addEventListener('click', e => {
  if (e.target === $('sheet')) return $('sheet').close(); // clic hors de la fiche
  const el = e.target.closest('[data-do]');
  if (!el) return;
  const { do: name, args = '[]' } = el.dataset;
  ACTIONS[name](...JSON.parse(args));
  if (!el.isConnected) [...document.querySelectorAll(`#view [data-do="${name}"]`)].find(x => x.dataset.args === args)?.focus({ preventScroll: true });
});
document.addEventListener('change', e => {
  const { change } = e.target.dataset, file = e.target.files?.[0];
  if (!change || (e.target.type === 'file' && !file)) return;
  CHANGES[change](e.target.value, file);
  if (file) e.target.value = '';
});
document.addEventListener('input', e => INPUTS[e.target.dataset.input]?.(e.target.value));

init();
