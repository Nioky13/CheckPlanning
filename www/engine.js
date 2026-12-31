/* Règles du planning : heures par semaine, repos, jours consécutifs. Aucun accès à l'écran. */
const MIN_TEAM = 3; // agents en poste chaque jour et chaque nuit, ADS et Parking ensemble
const MAX_WEEK = 48, MIN_REST = 11, MAX_STREAK = 6;

const pad2 = n => String(n).padStart(2, '0');
const epochDay = (y, m, d) => Date.UTC(y, m - 1, d) / 864e5;
const weekday = day => (day + 3) % 7; // 0 = lundi … 6 = dimanche
const mondayOf = day => day - weekday(day);
const monthKey = (y, m) => `${y}-${pad2(m)}`;
const dayIn = (month, d) => epochDay(month.year, month.month, d);

function weekLabel(monday) { // numéro ISO : la semaine appartient à l'année de son jeudi
  const thursday = monday + 3;
  const year = new Date(thursday * 864e5).getUTCFullYear();
  return `S${Math.floor((thursday - epochDay(year, 1, 1)) / 7) + 1}`;
}

function parseHHMM(str) {
  const [h, m] = str.split(':').map(Number);
  return h * 60 + m;
}

const isNight = s => parseHHMM(s.end) <= parseHHMM(s.start);
const minutesBetween = (a, b) => (parseHHMM(b) - parseHHMM(a) + 1440) % 1440;
const shiftSpan = s => minutesBetween(s.start, s.end) || 1440; // de la prise à la fin de poste, en minutes
const pauseLength = s => s.pause ? minutesBetween(...s.pause) : 0; // journée coupée : pause = ['12:00', '14:00']
const shiftHours = s => (shiftSpan(s) - pauseLength(s)) / 60;
const hm = h => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h${m % 60 ? pad2(m % 60) : ''}`; };
const shiftKind = s => isNight(s) ? 'N' : 'J';

function understaffed(agents, daysInMonth) { // [{ day, J, N }] : agents manquants de jour et de nuit
  const missing = (day, kind) => Math.max(0, MIN_TEAM - agents.filter(a => a.shifts.some(s => s.day === day && shiftKind(s) === kind)).length);
  return Array.from({ length: daysInMonth }, (_, i) => ({ day: i + 1, J: missing(i + 1, 'J'), N: missing(i + 1, 'N') })).filter(x => x.J || x.N);
}

function agentRole(agent) {
  const nights = agent.shifts.filter(isNight).length;
  if (nights === agent.shifts.length) return 'N';
  return nights ? 'MIX' : 'J';
}
const inTeam = (agent, team) => team === 'ALL' || agentRole(agent) === team || agentRole(agent) === 'MIX';

function neighbourMonth(months, month, delta) {
  const d = new Date(Date.UTC(month.year, month.month - 1 + delta, 1));
  return months[monthKey(d.getUTCFullYear(), d.getUTCMonth() + 1)];
}

function sameAgent(month, agent) {
  if (!month) return null;
  return month.agents.find(a => agent.matricule && a.matricule === agent.matricule)
    || month.agents.find(a => a.name.toUpperCase() === agent.name.toUpperCase()) || null;
}

/* Analyse complète d'un agent sur un mois, en tenant compte des mois voisins importés. */
function analyze(agent, month, months, shifts = agent.shifts) {
  const first = dayIn(month, 1), last = dayIn(month, month.daysInMonth);
  const manual = Number(month.manualCarryIn?.[agent.id]) || 0;

  const spans = [];
  const add = (list, m, src) => list.forEach(s => {
    const day = dayIn(m, s.day), start = day * 1440 + parseHHMM(s.start);
    spans.push({ s, src, day, start, end: start + shiftSpan(s) });
  });
  for (const [delta, src] of [[-1, 'prev'], [1, 'next']]) {
    const m = neighbourMonth(months, month, delta), a = sameAgent(m, agent);
    if (a) add(a.shifts, m, src);
  }
  add(shifts, month, 'cur');
  spans.sort((a, b) => a.start - b.start);

  // Heures par semaine : une nuit de dimanche est coupée à minuit (5h / 7h).
  const weeks = new Map();
  for (let mon = mondayOf(first); mon <= last; mon += 7) {
    weeks.set(mon, { monday: mon, label: weekLabel(mon), hours: 0, prev: 0, next: 0, sunday: 0,
      days: [0, 1, 2, 3, 4, 5, 6].map(i => mon + i - first + 1).filter(d => d >= 1 && d <= month.daysInMonth) });
  }
  let carryOut = 0;
  for (const x of spans) {
    const monday = mondayOf(x.day), midnight = (monday + 7) * 1440;
    const pauseEnd = x.s.pause ? x.start + minutesBetween(x.s.start, x.s.pause[1]) : 0;
    const pauseAfter = Math.min(pauseLength(x.s), Math.max(0, pauseEnd - midnight));
    const tail = (Math.max(0, x.end - midnight) - pauseAfter) / 60;
    for (const [mon, h] of [[monday, shiftHours(x.s) - tail], [monday + 7, tail]]) {
      const w = weeks.get(mon);
      if (!h) continue;
      if (!w) { if (x.src === 'cur') carryOut += h; continue; }
      if (x.src === 'prev' && manual) continue; // la saisie manuelle remplace le calcul
      w.hours += h;
      if (x.src !== 'cur') w[x.src] += h;
      else if (mon !== monday) w.sunday += h;
    }
  }
  if (manual) { const w = weeks.get(mondayOf(first)); w.hours += manual; w.prev = manual; }

  const label = day => {
    const d = new Date(day * 864e5);
    return day >= first && day <= last ? String(d.getUTCDate()) : `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
  };

  const reasons = [];
  const rest = {}; // jour -> { before, after } en heures
  for (let i = 1; i < spans.length; i++) {
    const a = spans[i - 1], b = spans[i];
    if (a.src !== 'cur' && b.src !== 'cur') continue;
    const h = (b.start - a.end) / 60;
    if (a.src === 'cur') (rest[a.s.day] ??= {}).after = h;
    if (b.src === 'cur') (rest[b.s.day] ??= {}).before = h;
    if (a.day === b.day) reasons.push(`Déjà en poste le ${label(b.day)}`);
    else if (h < MIN_REST) reasons.push(`Repos de ${hm(Math.max(0, h))} entre le ${label(a.day)} et le ${label(b.day)} (${MIN_REST}h minimum)`);
  }

  const runs = [];
  for (const x of spans) {
    const r = runs[runs.length - 1];
    if (r && x.day <= r.end + 1) { r.end = x.day; r.cur ||= x.src === 'cur'; }
    else runs.push({ start: x.day, end: x.day, cur: x.src === 'cur' });
  }
  let streak = { length: 0 };
  for (const r of runs) {
    const length = r.end - r.start + 1;
    if (!r.cur) continue;
    const text = `${length} jours d'affilée du ${label(r.start)} au ${label(r.end)}`;
    if (length > streak.length) streak = { length, text };
    if (length > MAX_STREAK) reasons.push(`${text} (${MAX_STREAK} maximum)`);
  }

  for (const w of weeks.values()) if (w.hours > MAX_WEEK) reasons.push(`${hm(w.hours)} en ${w.label} (${MAX_WEEK}h maximum)`);

  return {
    hours: shifts.reduce((t, s) => t + shiftHours(s), 0), count: shifts.length,
    weeks: [...weeks.values()], carryOut, rest, streak, reasons, ok: !reasons.length
  };
}

const withSwap = (agent, out, into) => [...agent.shifts.filter(s => s !== out), into];

/* Teste l'échange 1↔1 de deux vacations. Nuit contre nuit, jour contre jour. */
function checkSwap(a, sA, b, sB, month, months) {
  const resA = analyze(a, month, months, withSwap(a, sA, sB));
  const resB = analyze(b, month, months, withSwap(b, sB, sA));
  return { sA, sB, resA, resB, ok: resA.ok && resB.ok };
}

function swapsBetween(a, b, month, months, only = a.shifts) {
  const list = [];
  for (const sA of only) for (const sB of b.shifts) {
    if (sA.day !== sB.day && isNight(sA) === isNight(sB)) list.push(checkSwap(a, sA, b, sB, month, months));
  }
  return list;
}

/* À moins de 6 jours d'un bord, semaine, repos et série dépendent du mois voisin : est-il connu pour cet agent ? */
function missingNeighbour(day, agent, month, months) {
  if (day <= MAX_STREAK && !sameAgent(neighbourMonth(months, month, -1), agent)) return 'précédent';
  if (day > month.daysInMonth - MAX_STREAK && !sameAgent(neighbourMonth(months, month, 1), agent)) return 'suivant';
  return null;
}

/* Vacation en cours ou prochaine de l'agent, tous mois importés confondus, et ceux qui travaillent avec lui. */
function nextShift(months, isAgent, now = new Date()) {
  const clock = epochDay(now.getFullYear(), now.getMonth() + 1, now.getDate()) * 1440 + now.getHours() * 60 + now.getMinutes();
  let best = null;
  for (const month of Object.values(months)) {
    const agent = month.agents.find(isAgent);
    for (const shift of agent?.shifts || []) {
      const start = epochDay(month.year, month.month, shift.day) * 1440 + parseHHMM(shift.start);
      if (start + shiftSpan(shift) > clock && (!best || start < best.start)) best = { month, agent, shift, start };
    }
  }
  if (!best) return null;
  const { month, agent, shift, start } = best;
  const mates = month.agents.filter(a => a !== agent && a.shifts.some(s => s.day === shift.day && isNight(s) === isNight(shift)));
  return { month, shift, mates, running: start <= clock, inDays: Math.floor(start / 1440) - Math.floor(clock / 1440) };
}

/* Différences entre deux versions d'un mois : [{ agent, day, before, after }], ou { agent, status } s'il arrive ou disparaît. */
function monthChanges(old, fresh) {
  const list = [], on = (a, d) => a.shifts.filter(s => s.day === d);
  const same = shifts => shifts.map(s => [s.start, s.end, s.pause, s.lieu].join()).sort().join('|');
  for (const agent of fresh.agents) {
    const was = sameAgent(old, agent);
    if (!was) { list.push({ agent, status: 'new' }); continue; }
    for (let day = 1; day <= fresh.daysInMonth; day++) {
      const before = on(was, day), after = on(agent, day);
      if (same(before) !== same(after)) list.push({ agent, day, before, after });
    }
  }
  for (const agent of old.agents) if (!sameAgent(fresh, agent)) list.push({ agent, status: 'gone' });
  return list;
}

/* ---------- Paie (ONET, convention sécurité privée) : formules recoupées sur des bulletins de 2026 ---------- */
/* Minima bruts mensuels au 1er janvier 2026 (accord du 25/09/2023, +2,8 %), grille de 83-629.fr. « AM » = agent de maîtrise.
   Le 120 (1 883,85 €) est relevé au SMIC du 1er décembre 2026.
   shortcut: grille 2026 pour tous les mois, à mettre à jour quand un avenant 2027 sera étendu. */
const PAY_GRID = {
  120: 1897.35, 130: 1908.54, 140: 1965.78, 150: 2039.33, 160: 2152.09, 175: 2327.04, 190: 2502.06, 210: 2735.99, 230: 2969.36, 250: 3202.76,
  AM150: 2234.3, AM160: 2357.77, AM170: 2480.93, AM185: 2666.29, AM200: 2851.2, AM215: 3036.16, AM235: 3282.88, AM255: 3529.58, AM275: 3776.29
};
const PAY_DEFAULTS = { coeff: '140', base: 0, autre: 0, impot: 0, habillage: 0.131, entretien: 0.058, transport: 2.42, panier: 4.48, mutuelle: 21.63, conges: 24.664 };
const MONTHLY_HOURS = 151.67, OVERTIME_FROM = 162;

function holidays(year) { // jours fériés français, en numéros de jour
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  const easter = epochDay(year, Math.floor(n / 31), n % 31 + 1);
  return new Set([easter + 1, easter + 39, easter + 50, ...[[1, 1], [5, 1], [5, 8], [7, 14], [8, 15], [11, 1], [11, 11], [12, 25]].map(([mo, d]) => epochDay(year, mo, d))]);
}

/* Heures payées du 1er au dernier jour à minuit : la nuit du dernier jour est partagée avec le mois suivant. dep = { '2027-01': [jours de dépannage] } */
function payHours(agent, month, months, dep = {}, first = dayIn(month, 1), last = dayIn(month, month.daysInMonth)) {
  const from = first * 1440, to = (last + 1) * 1440, off = holidays(month.year);
  const prev = neighbourMonth(months, month, -1), before = sameAgent(prev, agent);
  const t = { hours: 0, sunday: 0, night: 0, holiday: 0, dep: 0, count: agent.shifts.length, shiftHours: agent.shifts.reduce((n, s) => n + shiftHours(s), 0) };
  const worked = [...(before?.shifts || []).filter(s => s.day === prev.daysInMonth).map(s => [s, prev]), ...agent.shifts.map(s => [s, month])];
  for (const [s, m] of worked) {
    const start = dayIn(m, s.day) * 1440 + parseHHMM(s.start), rest = s.pause ? start + minutesBetween(s.start, s.pause[0]) : 0, onCall = (dep[m.key] || []).includes(s.day);
    for (let x = Math.max(start, from); x < Math.min(start + shiftSpan(s), to); x++) {
      if (s.pause && x >= rest && x < rest + pauseLength(s)) continue;
      const day = Math.floor(x / 1440), clock = x % 1440;
      t.hours++;
      if (weekday(day) === 6) t.sunday++;
      if (clock < 360 || clock >= 1260) t.night++; // 21h–6h
      if (off.has(day)) t.holiday++;
      if (onCall) t.dep++;
    }
  }
  for (const k of ['hours', 'sunday', 'night', 'holiday', 'dep']) t[k] /= 60;
  return t;
}

const overtime = t => Math.max(0, t.hours - t.dep - OVERTIME_FROM);

/* Périodes de modulation : toujours 17 semaines (bulletins : 09/03/2026, 06/07/2026, 02/11/2026 → 28/02/2027). */
function payCycle(day) {
  const origin = epochDay(2026, 3, 9), start = origin + Math.floor((day - origin) / 119) * 119;
  return { start, end: start + 118 };
}

/* Congés du mois, [premier jour, dernier jour] : jours ouvrables (lundi–samedi, hors fériés) entre from et to. */
function leaveDays(range, month, from = dayIn(month, 1), to = dayIn(month, month.daysInMonth)) {
  if (!range) return 0;
  const off = holidays(month.year);
  let n = 0;
  for (let d = Math.max(from, dayIn(month, range[0])); d <= Math.min(to, dayIn(month, range[1])); d++) if (weekday(d) !== 6 && !off.has(d)) n++;
  return n;
}

/* Panier d'heures : heures de la période, moins 35h par semaine, moins ce qui est déjà payé dans le mois (dépannages, au-delà de 162h).
   leave = { '2027-01': [1, 7] } : un jour de congé vaut 35h / 6.
   shortcut: sur le bulletin de mars 2026, 3h du panier sont payées à 125 % ; seuil inconnu, à ajouter avec un bulletin de plus. Les mois non importés sont signalés et ne comptent pas. */
function hoursBasket(agent, cycle, until, months, dep = {}, leave = {}) {
  let days = 0;
  const r = { hours: 0, exempt: 0, end: cycle.end, missing: [] }, last = Math.min(cycle.end, until);
  for (let d = cycle.start, next; d <= last; d = next) {
    const at = new Date(d * 864e5), year = at.getUTCFullYear(), mo = at.getUTCMonth() + 1, key = monthKey(year, mo), m = months[key], a = sameAgent(m, agent);
    next = Date.UTC(year, mo, 1) / 864e5;
    if (!a) { r.missing.push(mo); continue; }
    const stop = Math.min(last, next - 1), t = payHours(a, m, months, dep, d, stop), over = t.hours - 5 * (stop - d + 1); // 35h par semaine = 5h par jour
    r.exempt += over;
    r.hours += over - t.dep - (next - 1 <= cycle.end ? overtime(payHours(a, m, months, dep)) : 0);
    days += leaveDays(leave[key], m, d, stop);
  }
  r.hours += days * 35 / 6;
  return r;
}

/* Les paniers d'un mois : celui qui est payé (sa période finit dans le mois) et celui qui se remplit. */
function monthBaskets(agent, month, months, dep, leave) {
  const last = dayIn(month, month.daysInMonth), ending = payCycle(dayIn(month, 1)), running = payCycle(last);
  return {
    paid: ending.end <= last ? hoursBasket(agent, ending, last, months, dep, leave) : null,
    filling: running.end > last ? hoursBasket(agent, running, last, months, dep, leave) : null
  };
}

function payslip(t, settings, basket, leave = 0) {
  const p = { ...PAY_DEFAULTS, ...settings }, cents = x => Math.round(x * 100 + 1e-6) / 100, sum = list => cents(list.reduce((n, x) => n + x.amount, 0));
  p.base ||= PAY_GRID[p.coeff] || PAY_GRID[PAY_DEFAULTS.coeff]; // un salaire saisi passe devant la grille
  const hour = Math.round(p.base / MONTHLY_HOURS * 1e4) / 1e4, extra = overtime(t);
  const line = (label, qty, unit, rate) => ({ label, qty, unit, amount: cents(qty * rate) });
  const gains = [
    { label: 'Salaire de base', amount: p.base },
    line('Dimanche (+10 %)', t.sunday, 'h', hour * 0.1), line('Nuit 21h–6h (+10 %)', t.night, 'h', hour * 0.1), line('Jours fériés (+100 %)', t.holiday, 'h', hour),
    line('Dépannages (125 %)', t.dep, 'h', hour * 1.25), line(`Au-delà de ${OVERTIME_FROM}h`, extra, 'h', hour), line('Majoration (+25 %)', extra, 'h', hour * 0.25),
    line("Panier d'heures", Math.max(0, basket?.hours || 0), 'h', hour),
    line('Prime habillage', t.shiftHours, 'h', p.habillage), line('Complément congés', leave, 'j', p.conges), { label: 'Autre prime', amount: p.autre }];
  const gross = sum(gains), prevoyance = cents(gross * 0.00865), csg = cents(gross * 0.9825 + p.mutuelle + prevoyance);
  // En fin de période, les heures sup de la période sont allégées de cotisations et d'impôt.
  const exempt = cents(Math.max(0, basket?.exempt || 0) * hour * 1.25), exemptCsg = cents(exempt * 0.9825), relief = cents(exempt * 0.1131);
  const after = [{ label: 'CSG/CRDS non déductible', amount: cents(cents((csg - exemptCsg) * 0.029) + cents(exemptCsg * 0.097)) }, { label: 'Allègement heures sup', amount: -relief }];
  const before = [
    { label: 'Mutuelle', amount: p.mutuelle }, { label: 'Retraite', amount: cents(cents(gross * 0.069) + cents(gross * 0.004) + cents(gross * 0.0401)) },
    { label: 'Prévoyance', amount: prevoyance }, { label: 'CSG déductible', amount: cents((csg - exemptCsg) * 0.068) }];
  const refunds = [line('Transport', t.count, 'vac.', p.transport), line('Panier', t.count, 'vac.', p.panier), line('Entretien tenue', t.shiftHours, 'h', p.entretien)];
  const charges = [...before, ...after], taxable = cents(gross - sum(before) + p.mutuelle + relief - exempt), tax = cents(taxable * p.impot / 100);
  return { gains, charges, refunds, gross, taxable, tax, net: cents(gross - sum(charges) + sum(refunds) - tax) };
}

function validMonths(obj) {
  const time = /^\d{2}:\d{2}$/;
  return !!obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length > 0
    && Object.entries(obj).every(([k, m]) => m && k === monthKey(m.year, m.month)
      && m.month >= 1 && m.month <= 12 && m.daysInMonth >= 28 && m.daysInMonth <= 31
      && (m.changes === undefined || (Array.isArray(m.changes) && m.changes.every(c => c && typeof c.name === 'string' && typeof c.text === 'string'
        && (c.day === undefined || (Number.isInteger(c.day) && c.day >= 1 && c.day <= m.daysInMonth)))))
      && Array.isArray(m.agents) && m.agents.every(a => a && typeof a.id === 'string' && typeof a.name === 'string'
        && Array.isArray(a.shifts) && a.shifts.every(s => s && Number.isInteger(s.day) && s.day >= 1 && s.day <= m.daysInMonth
          && time.test(s.start) && time.test(s.end)
          && (s.pause === undefined || (Array.isArray(s.pause) && s.pause.length === 2 && s.pause.every(t => time.test(t)))) && typeof s.code === 'string' && typeof s.lieu === 'string')));
}

if (typeof module !== 'undefined') module.exports = {
  analyze, swapsBetween, checkSwap, missingNeighbour, understaffed, nextShift, monthChanges, PAY_GRID, holidays, payHours, payCycle, leaveDays, hoursBasket, monthBaskets, payslip, validMonths, weekLabel, mondayOf, epochDay, agentRole, shiftKind, shiftHours, parseHHMM
};
