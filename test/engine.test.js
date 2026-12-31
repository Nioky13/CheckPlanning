const test = require('node:test');
const assert = require('node:assert');
const E = require('../www/engine.js');

const N = (day, lieu = 'ADS') => ({ day, code: 'N', start: '19:00', end: '07:00', hours: 12, lieu });
const J = (day, lieu = 'ADS') => ({ day, code: 'J', start: '07:00', end: '19:00', hours: 12, lieu });
const J8 = day => ({ day, code: 'J8', start: '08:00', end: '15:00', hours: 7, lieu: 'ADS' });
const agent = (id, ...shifts) => ({ id, name: `${id}, TEST`, matricule: id, shifts });
const mk = (year, month, daysInMonth, ...agents) => ({ key: `${year}-${String(month).padStart(2, '0')}`, year, month, daysInMonth, agents, manualCarryIn: {} });
const run = (a, m, ...others) => E.analyze(a, m, Object.fromEntries([m, ...others].map(x => [x.key, x])));

test('numéros de semaine ISO aux changements d\'année', () => {
  const label = (...d) => E.weekLabel(E.mondayOf(E.epochDay(...d)));
  assert.equal(label(2027, 1, 1), 'S53');
  assert.equal(label(2027, 1, 4), 'S1');
  assert.equal(label(2024, 12, 30), 'S1');
});

test('la nuit de dimanche compte 5h puis 7h', () => { // 3 janvier 2027 = dimanche
  const a = agent('A', N(3)), st = run(a, mk(2027, 1, 31, a));
  assert.deepEqual(st.weeks.slice(0, 2).map(w => w.hours), [5, 7]);
  const b = agent('B', N(31)), end = run(b, mk(2027, 1, 31, b)); // dernier dimanche du mois
  assert.equal(end.carryOut, 7);
});

test('48h passe, plus de 48h bloque', () => {
  const a = agent('A', J(4), J(5), J(6), J(7)), b = agent('B', J(4), J(5), J(6), J(7), J8(8));
  assert.ok(run(a, mk(2027, 1, 31, a)).ok);
  assert.match(run(b, mk(2027, 1, 31, b)).reasons[0], /55h en S1/);
  const c = agent('C', J(4), J(5), J(6), { ...J(7), end: '19:01' });
  assert.match(run(c, mk(2027, 1, 31, c)).reasons[0], /48h01 en S1/);
});

test('repos de 11h et double poste le même jour', () => {
  const a = agent('A', N(4), J(5)), b = agent('B', J(4), J(4, 'PARKING'));
  assert.match(run(a, mk(2027, 1, 31, a)).reasons[0], /Repos de 0h entre le 4 et le 5/);
  assert.match(run(b, mk(2027, 1, 31, b)).reasons[0], /Déjà en poste le 4/);
});

test('7 jours d\'affilée bloquent, 6 passent', () => {
  const a = agent('A', ...[7, 8, 9, 10, 11, 12].map(J8)), b = agent('B', ...[7, 8, 9, 10, 11, 12, 13].map(J8));
  assert.ok(run(a, mk(2027, 1, 31, a)).ok);
  assert.match(run(b, mk(2027, 1, 31, b)).reasons[0], /7 jours d'affilée du 7 au 13/);
});

test('les mois voisins comptent : heures, repos et série', () => { // S53 : 28 déc. 2026 → 3 janv. 2027
  const dec = agent('A', J(29), J(30), N(31)), jan = agent('A', J(1), J(2));
  const mDec = mk(2026, 12, 31, dec), mJan = mk(2027, 1, 31, jan);
  for (const st of [run(dec, mDec, mJan), run(jan, mJan, mDec)]) {
    assert.ok(st.reasons.some(r => /60h en S53/.test(r)), st.reasons.join());
    assert.ok(st.reasons.some(r => /Repos de 0h/.test(r)), st.reasons.join());
    assert.equal(st.streak.length, 5);
  }
  assert.ok(run(dec, mDec).ok, 'sans le mois suivant, rien à signaler');
});

test('signale quand le mois voisin manque pour cet agent', () => {
  const a = agent('A', J(1)), feb = mk(2027, 2, 28, a), jan = mk(2027, 1, 31, a), other = mk(2027, 1, 31, agent('B'));
  const side = (day, ...ms) => E.missingNeighbour(day, a, feb, Object.fromEntries(ms.map(m => [m.key, m])));
  assert.equal(side(1), 'précédent'); // lundi 1er : la semaine ne déborde pas, mais le repos oui
  assert.equal(side(1, jan), null);
  assert.equal(side(1, other), 'précédent', 'mois importé, agent absent');
  assert.equal(side(15), null);
  assert.equal(side(23), 'suivant');
});

test('journée coupée : la pause ne compte pas, même un dimanche à cheval sur minuit', () => {
  const a = agent('A', { ...J(4), pause: ['12:00', '14:00'] }), st = run(a, mk(2027, 1, 31, a));
  assert.equal(st.hours, 10);
  assert.ok(st.ok);
  const b = agent('B', { ...N(3), pause: ['23:00', '01:00'] });
  assert.deepEqual(run(b, mk(2027, 1, 31, b)).weeks.slice(0, 2).map(w => w.hours), [4, 6]);
});

test('un repos de 10h59 est refusé et affiché tel quel', () => {
  const a = agent('A', { ...J(4), end: '20:01' }, J(5)), b = agent('B', { ...J(4), end: '20:00' }, J(5));
  assert.match(run(a, mk(2027, 1, 31, a)).reasons[0], /Repos de 10h59/);
  assert.ok(run(b, mk(2027, 1, 31, b)).ok);
});

test('le report manuel remplace le calcul automatique', () => {
  const dec = agent('A', J(31)), jan = agent('A', J(2)), m = mk(2027, 1, 31, jan);
  assert.equal(run(jan, m, mk(2026, 12, 31, dec)).weeks[0].hours, 24);
  m.manualCarryIn = { A: 7 };
  assert.equal(run(jan, m, mk(2026, 12, 31, dec)).weeks[0].hours, 19);
});

test('échanges : nuit contre nuit, règles vérifiées des deux côtés', () => {
  const a = agent('A', N(5)), b = agent('B', N(12), J(20)), m = mk(2027, 1, 31, a, b);
  const list = E.swapsBetween(a, b, m, { [m.key]: m });
  assert.deepEqual(list.map(r => [r.sA.day, r.sB.day, r.ok]), [[5, 12, true]]);
  const c = agent('C', J(6), N(12)); // prendre la nuit du 5 le priverait de repos avant le 6
  assert.equal(E.swapsBetween(a, c, m, { [m.key]: m })[0].ok, false);
});

test('une sauvegarde invalide est refusée', () => {
  const m = mk(2027, 1, 31, agent('A', N(3)));
  assert.ok(E.validMonths({ [m.key]: m }));
  for (const bad of [null, {}, [], { x: 1 }, { '2027-02': m }, { [m.key]: { ...m, agents: [{ id: 'A' }] } }]) assert.equal(E.validMonths(bad), false);
});

test('prochaine vacation : nuit en cours, mois suivant, collègues', () => {
  const me = agent('A', N(30), J8(5)), b = agent('B', N(30)), c = agent('C', J(30));
  const jan = mk(2027, 1, 31, me, b, c), feb = mk(2027, 2, 28, agent('A', J(2)));
  const next = (...d) => E.nextShift({ [feb.key]: feb, [jan.key]: jan }, a => a.id === 'A', new Date(...d));
  const at = r => [r.month.key, r.shift.day, r.running, r.inDays];
  assert.deepEqual(at(next(2027, 0, 5, 14, 59)), ['2027-01', 5, true, 0]);
  assert.deepEqual(at(next(2027, 0, 5, 15, 0)), ['2027-01', 30, false, 25]);
  assert.deepEqual(next(2027, 0, 29, 23, 0).mates.map(a => a.id), ['B']);
  assert.deepEqual(at(next(2027, 0, 31, 6, 59)), ['2027-01', 30, true, -1]);
  assert.deepEqual(at(next(2027, 0, 31, 7, 0)), ['2027-02', 2, false, 2]);
  assert.equal(next(2027, 1, 2, 19, 0), null);
});

test('ce qui a changé entre deux versions du mois', () => {
  const old = mk(2027, 1, 31, agent('A', J(4), J(5), J(6)), agent('B', J(4)), agent('C', J(4)));
  const fresh = mk(2027, 1, 31, agent('A', J(4), J(5, 'PARKING'), N(7)), agent('B', { ...J(4), code: 'X' }), agent('D', J(4)));
  assert.deepEqual(E.monthChanges(old, fresh).map(c => [c.agent.id, c.status || c.day, c.before?.length, c.after?.length]),
    [['A', 5, 1, 1], ['A', 6, 1, 0], ['A', 7, 0, 1], ['D', 'new', undefined, undefined], ['C', 'gone', undefined, undefined]]);
  assert.deepEqual(E.monthChanges(old, old), []);
});

test('heures de paie : nuit du dernier jour partagée, dimanche, férié, dépannage', () => {
  const me = agent('A', N(10), N(14)), nov = mk(2026, 11, 30, me), oct = mk(2026, 10, 31, agent('A', N(30), N(31)));
  const t = E.payHours(me, nov, { [oct.key]: oct, [nov.key]: nov }, { '2026-10': [31] });
  assert.deepEqual(t, { hours: 31, sunday: 14, night: 24, holiday: 14, dep: 7, count: 2, shiftHours: 24 });
  const cut = agent('A', { ...J(2), pause: ['12:00', '14:00'] });
  assert.equal(E.payHours(cut, nov, {}).hours, 10);
  for (const d of [[3, 29], [5, 6], [5, 17], [12, 25]]) assert.ok(E.holidays(2027).has(E.epochDay(2027, ...d)), d.join('/'));
});

test('bulletin : brut, net et impôt (montants fictifs, 10 € de l\'heure)', () => {
  const t = { hours: 185, sunday: 10, night: 100, holiday: 5, dep: 12, count: 16, shiftHours: 192 };
  const r = E.payslip(t, { base: 1516.7 });
  assert.equal(r.gross, 1989.35);
  assert.equal(r.net, 1653.69);
  const taxed = E.payslip(t, { base: 1516.7, impot: 10 });
  assert.equal(taxed.tax, Math.round(taxed.taxable * 10) / 100);
  const end = E.payslip(t, { base: 1516.7 }, { hours: 17, exempt: 54 }); // 54h × 12,50 € = 675 € allégés
  assert.equal(end.gross, 2159.35);
  assert.equal(end.charges.at(-1).amount, -76.34);
  assert.equal(E.payslip(t, { base: 1516.7 }, null, 5).gross, 2112.67, 'complément de congés');
  assert.equal(E.payslip({ ...t, hours: 174 }, { base: 1516.7 }).gross, 1851.85, 'à 162h hors dépannage, pas encore de majoration');
});

test("panier d'heures : périodes, seuil de 35h, heures déjà payées, congés, mois manquants", () => {
  const cycle = (...d) => { const c = E.payCycle(E.epochDay(...d)); return [c.start, c.end].map(x => new Date(x * 864e5).toISOString().slice(0, 10)); };
  assert.deepEqual(cycle(2026, 11, 1), ['2026-07-06', '2026-11-01']);
  assert.deepEqual(cycle(2026, 11, 2), ['2026-11-02', '2027-02-28']);
  assert.deepEqual(cycle(2027, 3, 1), ['2027-03-01', '2027-06-27']);
  assert.deepEqual(cycle(2026, 7, 5), ['2026-03-09', '2026-07-05']);
  const work = n => agent('A', ...Array.from({ length: n }, (_, i) => J(i + 2))), all = [mk(2026, 11, 30, work(13)), mk(2026, 12, 31, work(15)), mk(2027, 1, 31, work(13)), mk(2027, 2, 28, work(12))];
  const months = Object.fromEntries(all.map(m => [m.key, m])), feb = all[3], me = feb.agents[0];
  // 53 jours × 12h = 636h ; 17 semaines = 595h ; décembre : 180h dont 18h déjà payées
  assert.equal(E.monthBaskets(me, feb, months).paid.hours, 23);
  assert.equal(E.monthBaskets(me, feb, months, { '2027-01': [2] }, { '2026-12': [7, 13] }).paid.hours, 23 - 12 + 35);
  assert.equal(E.leaveDays([20, 27], all[1]), 5, 'ni les dimanches 20 et 27, ni Noël');
  const nov1 = E.monthBaskets(all[0].agents[0], all[0], months, {}, { '2026-11': [1, 7] }); // 6 jours, tous dans la nouvelle période
  assert.deepEqual([nov1.paid.hours, nov1.filling.hours], [0 - 5, 156 - 145 + 35]);
  assert.equal(E.monthBaskets(me, feb, months).paid.exempt, 41);
  assert.equal(E.monthBaskets(me, feb, months).filling, null);
  const nov = E.monthBaskets(all[0].agents[0], all[0], months);
  assert.deepEqual([nov.paid.missing, nov.filling.hours], [[7, 8, 9, 10], 156 - 145]);
  delete months['2026-12'];
  assert.deepEqual(E.monthBaskets(me, feb, months).paid.missing, [12]);
});

test('coefficient : la grille donne le salaire de base, un montant saisi passe devant', () => {
  const t = { hours: 0, sunday: 0, night: 0, holiday: 0, dep: 0, count: 0, shiftHours: 0 }, base = p => E.payslip(t, p).gross;
  assert.equal(base({}), 1965.78);
  assert.equal(base({ coeff: '150' }), 2039.33);
  assert.equal(base({ coeff: 'AM150' }), 2234.3, "le 150 d'un agent de maîtrise n'est pas celui d'un agent");
  assert.equal(base({ coeff: '150', base: 2100 }), 2100);
  assert.equal(base({ coeff: 'inconnu' }), 1965.78);
});

test('effectif : signale les jours et les nuits à moins de 3 agents', () => {
  const s = (day, start, end) => ({ day, start, end, lieu: 'ADS' });
  const day = d => s(d, '07:00', '19:00'), night = d => s(d, '19:00', '07:00');
  const team = [[day(1), night(2)], [day(1), night(2)], [day(1), night(2)], [night(1), day(2)], [night(1), day(2)], [night(1)], [night(1)]].map(shifts => ({ shifts }));
  assert.deepEqual(E.understaffed(team, 3), [{ day: 2, J: 1, N: 0 }, { day: 3, J: 3, N: 3 }], '4 agents ne manquent pas, 2 oui, un jour vide aussi');
});
