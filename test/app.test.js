// Parcours complet dans un vrai navigateur : ce qui peut faire perdre des données.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const { chromium } = require('playwright-core');

const WWW = path.join(__dirname, '..', 'www');
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png' };
const KEY = 'security_planning_months_v1';

test('importer, simuler, enregistrer, relancer', { timeout: 60000 }, async t => {
  const server = http.createServer((req, res) => {
    const file = path.join(WWW, req.url === '/' ? 'index.html' : req.url);
    fs.readFile(file, (err, data) => { res.writeHead(err ? 404 : 200, { 'content-type': TYPES[file.split('.').pop()] || 'text/plain' }); res.end(data); });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' }), page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], dialogs = [];
  let accept = true;
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { dialogs.push(d.message()); return accept ? d.accept() : d.dismiss(); });

  // Fabrique un PDF disposé comme celui d'ONET
  const makePdf = async (mm, last, rows) => {
    const x = d => 130 + d * 20, days = Array.from({ length: 28 }, (_, i) => i + 1);
    const put = (s, left, top) => `<span style="position:absolute;white-space:nowrap;left:${left}px;top:${top}px">${s}</span>`;
    const html = [put(`Du 01/${mm}/2027 au ${last}/${mm}/2027`, 300, 40), put('Lieu', 30, 60), put('ADS', 70, 60), put('Salarié', 30, 150), put('Total', 760, 150),
      ...days.map(d => put(d, x(d) - 2, 164)),
      ...rows.flatMap(([name, mat, ds], i) => { const y = 190 + i * 42; return [put(name, 20, y), put(mat, 20, y + 10),
        ...ds.flatMap(d => [put('N', x(d) - 2, y), put('19:00', x(d) - 6, y + 9), put('07:00', x(d) - 6, y + 18)])]; }),
      put('Total', 20, 190 + rows.length * 42)].join('');
    const p = await context.newPage();
    await p.setContent(`<style>@page{size:842px 595px;margin:0}body{margin:0;font:6px Arial}</style>${html}`);
    const buffer = await p.pdf({ preferCSSPageSize: true });
    await p.close();
    return { name: 'planning.pdf', mimeType: 'application/pdf', buffer };
  };
  const team = [["D'ORSAY, ANNE", '000001', [10]], ['MARTIN, LEO', '000002', [18]]];
  const nav = label => page.locator('.bottom-nav button', { hasText: label }).click();
  const upload = async (file, expected) => { await nav('PDF'); await page.setInputFiles('#pdfInput', file); await page.getByText(expected).first().waitFor(); };
  const days = () => page.evaluate(([k]) => JSON.parse(localStorage[k])['2027-02'].agents.map(a => a.shifts.map(s => s.day)), [KEY]);

  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  assert.match(await page.locator('.nav-btn').first().innerText(), /Par Jour/);
  assert.match(await page.locator('.nav-btn.active').innerText(), /Par Jour/, 'écran d\'ouverture');
  await upload(await makePdf('03', 31, team), 'Mars 2027 importé');
  await upload(await makePdf('02', 28, team), 'Février 2027 importé : 2 agents, 2 vacations');

  // Un PDF partiel est refusé et ne touche pas aux mois enregistrés
  await upload(await makePdf('02', 15, team), 'ne couvre pas un mois complet');
  assert.deepEqual(await days(), [[10], [18]]);

  // Le jour choisi met en surbrillance ceux qui travaillent, avec l'horaire et sans code
  await nav('Planning');
  await page.getByRole('button', { name: 'Jeu 18' }).click();
  assert.match(await page.locator('tr.works').innerText(), /MARTIN, LEO[^]*19h\s+07h/);
  assert.equal(await page.locator('tr.works').count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), 'Jeu 18', 'la place du clavier est gardée');

  // Dépannage : disponible ou pas, et les heures de la semaine avant → après ; pas de détail des repos
  await nav('Dépannage');
  await page.getByRole('button', { name: 'Mer 10' }).click();
  const card = name => page.locator('.cand-card', { hasText: name }).innerText();
  assert.match(await card('MARTIN'), /Disponible\s+Semaine 6 : 0h → 12h/);
  assert.doesNotMatch(await page.innerText('#view'), /avant|après|Remplacer|manque/);
  assert.deepEqual(await page.locator('.cand-card button').allInnerTexts(), ['Permuter']);
  await page.getByRole('button', { name: 'Jeu 18' }).click();
  await page.getByText('Vacation libre').click();
  assert.match(await card('MARTIN'), /Pas disponible\s+Déjà en poste/);
  assert.match(await card('ANNE'), /Disponible\s+Semaine 7 : 0h → 12h/);
  await nav('Par Jour');
  assert.doesNotMatch(await page.innerText('#view'), /Partager|En repos|chef/i);
  assert.match(await page.locator('.alert-box').innerText(), /28 jours/);
  await page.locator('.alert-box').getByText('Mer 10').click();
  assert.match(await page.innerText('#view'), /Équipe de nuit\s+1 sur 3[^]*ORSAY[^]*Il manque 2 agents/);
  await page.locator('.alert-box').getByText('Jeu 18').click();

  // Permuter n'enregistre rien avant « Enregistrer » ; supprimer un autre mois prévient avant de perdre la modification
  await nav('Permuter');
  await page.locator('.cal-day.has-shift').click();
  await page.getByRole('button', { name: 'Prendre Jeu 18, 1 choix' }).click();
  assert.equal(await page.locator('#sheet .btn-wa').count(), 0, 'plus de bouton WhatsApp');
  await page.locator('#sheet').getByText('Permuter').click();
  await page.locator('#sheet').waitFor({ state: 'hidden' });
  assert.deepEqual(await days(), [[10], [18]]);
  await nav('PDF');
  accept = false;
  await page.getByLabel('Supprimer Mars 2027').click();
  assert.match(dialogs.at(-1), /non enregistrées/);
  await page.setViewportSize({ width: 390, height: 500 });
  await page.evaluate(() => scrollTo(0, 9999));
  assert.ok(await page.evaluate(() => scrollY > 100 && $('simBanner').getBoundingClientRect().top >= 0), '« Enregistrer » reste visible en défilant');
  await page.setViewportSize({ width: 1280, height: 720 });
  accept = true;
  await page.getByText('Enregistrer', { exact: true }).click();
  assert.deepEqual(await days(), [[18], [10]]);

  // Après relance l'échange est là ; un mois abîmé ne masque pas les autres et n'est pas effacé
  await page.evaluate(([k]) => { const m = JSON.parse(localStorage[k]); m['2027-03'].daysInMonth = 15; localStorage[k] = JSON.stringify(m); }, [KEY]);
  await page.reload();
  await page.getByText('1 mois illisible').waitFor();
  assert.equal(await page.inputValue('#monthSelector'), '2027-02');
  await nav('PDF');
  await page.selectOption('#carryHours', '7');
  await page.getByText('Appliquer', { exact: true }).click();
  assert.deepEqual(await page.evaluate(([k]) => Object.keys(JSON.parse(localStorage[k])).sort(), [KEY]), ['2027-02', '2027-03']);

  // Réimporter montre ce qui a changé, et la prochaine vacation suit l'agent choisi
  await upload(await makePdf('02', 28, [["D'ORSAY, ANNE", '000001', [18, 20]], ['MARTIN, LEO', '000002', [10]]]), 'Ce qui a changé');
  assert.match(await page.locator('#sheet').innerText(), /D'ORSAY, ANNE\s+Sam 20 : \+ 19h–07h ADS \(ajouté\)/);
  assert.doesNotMatch(await page.locator('#sheet').innerText(), /LEO/);
  await page.getByText('Fermer').click();
  await page.clock.setFixedTime(new Date(2027, 1, 9, 12));
  await nav('Planning');
  await page.locator('#next select').selectOption({ label: '🌙 MARTIN, LEO' });
  assert.match(await page.locator('#sheet').innerText(), /Leo Martin/);
  await page.getByText('Fermer').click();
  assert.equal(await page.locator('#next select').inputValue(), '', 'rien n\'est choisi sans confirmer');
  await page.locator('#next select').selectOption({ label: '🌙 MARTIN, LEO' });
  await page.selectOption('#who-coeff', 'AM150');
  await page.getByText("C'est moi").click();
  assert.match(await page.locator('#next').innerText(), /Demain Mer 10 février\s+🌙 19h–07h ADS/);

  // La paie s'affiche sans rien saisir, pour le seul nom choisi, et reste hors de la sauvegarde
  await nav('Paie');
  const net = () => page.innerText('.pay-net'), before = await net();
  assert.match(await page.innerText('#view'), /2.234,30[^]*AM 150/);
  await page.getByText('Préciser').click();
  await page.getByRole('button', { name: 'Mer 10' }).click();
  assert.notEqual(await net(), before);
  await page.selectOption('[data-change=leaveFrom]', '2');
  await page.selectOption('[data-change=leaveTo]', '7');
  assert.match(await page.locator('.why-not').first().innerText(), /jours/);
  await page.getByText('Ajuster').click();
  await page.selectOption('#pay-coeff', '160');
  await page.fill('#pay-impot', 'abc');
  await page.locator('#sheet').getByText('Enregistrer').click();
  assert.match(await page.innerText('#toast'), /Montant à corriger/);
  await page.fill('#pay-impot', '4,5');
  await page.locator('#sheet').getByText('Enregistrer').click();
  assert.match(await page.locator('.pay-card').innerText(), /impôt/);
  assert.doesNotMatch(await page.innerText('#view'), /mois précédent manque|Incomplet/);
  assert.match(await page.innerText('#view'), /2.152,09/);
  assert.doesNotMatch(await page.evaluate(([k]) => localStorage[k], [KEY]), /impot/);
  await page.evaluate(() => { CHANGES.me('000001'); ACTIONS.iAm?.('000001'); });
  assert.match(await page.locator('.pay-card').innerText(), /Leo/);
  await nav('PDF');
  assert.equal(await page.locator('[data-change=me]').count(), 0);

  // Un chef a son statut sans être un agent du planning : pas de vacation, une paie sur son coefficient
  await page.evaluate(() => { state.me = null; ACTIONS.tab('plan'); });
  await page.locator('#next select').selectOption({ label: '⭐ Chef de site' });
  await page.selectOption('#who-coeff', 'AM185');
  await page.getByText("C'est moi").click();
  assert.match(await page.innerText('#next'), /Je suis\s+⭐ Chef de site/);
  assert.equal(await page.locator('.badge', { hasText: 'MOI' }).count(), 0);
  await nav('Paie');
  assert.match(await page.innerText('.pay-card'), /⭐ Chef de site[^]*Brut 2.666,29/);
  assert.equal(await page.getByText('Préciser').count(), 0);
  await page.getByText('Ajuster').click();
  await page.selectOption('#pay-coeff', '140');
  await page.locator('#sheet').getByText('Enregistrer').click();
  assert.match(await page.innerText('.pay-card'), /Brut 1.965,78/);
  await page.reload();
  await nav('PDF');
  assert.match(await page.innerText('#view'), /🔒 ⭐ Chef de site/);

  // Nouvelle version : proposée seulement si elle est plus récente ; sans réseau, rien ne s'affiche
  const update = async (version, reply) => {
    await page.unroute('https://api.github.com/**');
    await page.route('https://api.github.com/**', r => reply ? r.fulfill({ json: { tag_name: reply }, headers: { 'access-control-allow-origin': '*' } }) : r.abort());
    await page.evaluate(v => { Object.assign(BUILD, { version: v, repo: 'moi/appli' }); return checkUpdate(); }, version);
    return page.locator('#updateBanner').isVisible();
  };
  assert.deepEqual([await update('0.5.9', null), await update('0.5.9', 'v0.5.9'), await update('0.5.10', 'v0.5.9'), await update('0.5.1', 'v0.5'), await update('0.5.9', 'v0.5.10<img>')], [false, false, false, false, false]);
  assert.equal(await page.locator('#sheet').isVisible(), false);
  assert.equal(await update('0.5.9', 'v0.5.10'), true);
  assert.match(await page.innerText('#updateBanner'), /Version 0\.5\.10 disponible/);
  assert.equal(await page.locator('#updateBanner a').getAttribute('href'), 'https://github.com/moi/appli/releases/download/v0.5.10/Security-Planning-0.5.10.apk');
  // Une fenêtre s'ouvre, une seule fois par lancement ; « Plus tard » laisse le bandeau
  assert.match(await page.innerText('#sheet'), /Version 0\.5\.10 disponible/);
  assert.equal(await page.locator('#sheet a').getAttribute('href'), await page.locator('#updateBanner a').getAttribute('href'));
  await page.getByText('Plus tard').click();
  assert.equal(await update('0.5.9', 'v0.5.10'), true);
  assert.equal(await page.locator('#sheet').isVisible(), false);

  // Un import raté se voit même si on a changé d'onglet
  await nav('PDF');
  await page.evaluate(() => { const done = importPdf(new File(['x'], 'x.pdf')); ACTIONS.tab('dep'); return done; });
  assert.match(await page.innerText('#toast'), /Import impossible/);
  assert.deepEqual(errors, []);
});
