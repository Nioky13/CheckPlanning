const test = require('node:test');
const assert = require('node:assert');
Object.assign(globalThis, require('../www/engine.js')); // globales partagées par les <script> de la page
const { parseOnetPdf } = require('../www/parser.js');

// Page factice : mêmes repères que le PDF ONET (période, lieu, en-tête des jours, lignes d'agents)
function page(lieu, rows, period = 'Du 01/01/2027 au 31/01/2027', missingDay) {
  const H = 595, items = [];
  const put = (str, x, y, width = str.length * 4) => items.push({ str, width, transform: [1, 0, 0, 1, x, H - y] });
  put(period, 300, 40); put('Lieu', 30, 60); put(':', 55, 60); put(lieu, 70, 60);
  put('Salarié', 30, 150); put('Total', 790, 150);
  const x = d => 130 + d * 20;
  for (let d = 1; d <= 31; d++) if (d !== missingDay) put(String(d), x(d) - 2, 165, 4);
  rows.forEach(([name, mat, shifts], i) => {
    const y = 185 + i * 40;
    put(name, 30, y); put(mat, 30, y + 10);
    for (const [d, code, ...times] of shifts) { put(code, x(d) - 2, y, 4); times.forEach((t, k) => put(t, x(d) - 9, y + 7 + k * 7, 18)); }
  });
  put('Total', 30, 185 + rows.length * 40);
  return { getViewport: () => ({ width: 842, height: H }), getTextContent: async () => ({ items }) };
}
const pdf = (...pages) => ({ numPages: pages.length, getPage: async n => pages[n - 1] });

test('lit les agents, les horaires et les lieux sur plusieurs pages', async () => {
  const m = await parseOnetPdf(pdf(
    page('ADS', [['DUPONT, ANNE', '000001', [[3, 'N', '19:00', '07:00'], [10, 'J8', '08:00', '15:00']]], ['MARTIN, PAUL', '000002', [[31, 'J', '07:00', '19:00']]]]),
    page('PARKING', [['DUPONT, ANNE', '000001', [[5, 'N', '19:00', '07:00']]]])), 'x.pdf');
  assert.equal(m.key, '2027-01');
  assert.equal(m.daysInMonth, 31);
  assert.deepEqual(m.agents.map(a => [a.name, a.matricule, a.shifts.map(s => `${s.day} ${s.code} ${s.hours} ${s.lieu}`)]), [
    ['DUPONT, ANNE', '000001', ['3 N 12 ADS', '5 N 12 PARKING', '10 J8 7 ADS']],
    ['MARTIN, PAUL', '000002', ['31 J 12 ADS']]
  ]);
});

test('refuse un PDF sans dates ou sans agents plutôt que de deviner', async () => {
  await assert.rejects(parseOnetPdf(pdf(page('ADS', [], 'sans date')), 'x.pdf'), /Dates du planning illisibles/);
  await assert.rejects(parseOnetPdf(pdf({ getViewport: () => ({ width: 1, height: 1 }), getTextContent: async () => ({ items: [] }) }), 'x.pdf'), /Aucun agent/);
});

test('refuse une période qui n\'est pas un mois complet', async () => {
  for (const p of ['Du 01/01/2027 au 15/01/2027', 'Du 28/12/2026 au 31/01/2027', 'Du 01/02/2027 au 31/02/2027']) {
    await assert.rejects(parseOnetPdf(pdf(page('ADS', [], p)), 'x.pdf'), /mois complet/);
  }
});

test('signale une page ou une case illisible, lit une journée coupée', async () => {
  const row = (...shifts) => [['DUPONT, ANNE', '000001', shifts]];
  const m = await parseOnetPdf(pdf(
    page('ADS', row([3, 'J', '07:00', '12:00', '14:00', '19:00'], [6, 'J', '07:00'], [9, 'J', '07:00', '12:00', '14:00'])),
    page('PARKING', row([4, 'N', '19:00', '07:00']), undefined, 12)), 'x.pdf');
  assert.deepEqual(m.warnings, ['DUPONT, ANNE, le 6 : horaire incomplet', 'DUPONT, ANNE, le 9 : 3 horaires, seuls les 2 premiers sont lus', 'page 2 : ligne des jours illisible']);
  const { start, end, pause, hours } = m.agents[0].shifts[0];
  assert.deepEqual([start, end, pause, hours], ['07:00', '19:00', ['12:00', '14:00'], 10]);
});
