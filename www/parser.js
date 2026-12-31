/* Lecture d'un planning mensuel ONET / e-bmsoft : positions du texte -> agents et vacations. */
function fullMonth(dates) { // [jj, mm, aaaa, jj, mm, aaaa] : début et fin de la période
  const [d1, month, year, d2, m2, y2] = dates.map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (d1 !== 1 || d2 !== daysInMonth || m2 !== month || y2 !== year) throw new Error('le PDF ne couvre pas un mois complet.');
  return { year, month, daysInMonth };
}

async function parseOnetPdf(pdf, fileName) {
  let monthMeta = null;
  const agentsMap = new Map();
  const lieuxFound = new Set();
  const warnings = []; // ce qui n'a pas pu être lu : à montrer avant d'enregistrer
  const isMat = txt => /^(\d{6,}|[A-Z]\d{3,}-[A-Z0-9-]+)$/i.test(txt.trim());

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1.0 });
    const tc = await page.getTextContent();

    const items = [];
    for (const raw of tc.items) {
      const text = (raw.str || '').trim();
      if (!text) continue;
      const x0 = raw.transform[4];
      const yTop = vp.height - raw.transform[5];
      const w = raw.width || (text.length * 4.5);
      if (/\s+/.test(text) && (/(\d{2}:\d{2})/.test(text) || /^(\d{1,2}\s+)+\d{1,2}$/.test(text))) {
        const parts = text.split(/\s+/);
        const totalChars = text.length;
        let cursor = 0;
        for (const part of parts) {
          const idx = text.indexOf(part, cursor);
          const px0 = x0 + (idx / totalChars) * w;
          const pw = (part.length / totalChars) * w;
          items.push({ str: part, x: px0, x1: px0 + pw, cx: px0 + pw / 2, y: yTop, w: pw });
          cursor = idx + part.length;
        }
      } else {
        items.push({ str: text, x: x0, x1: x0 + w, cx: x0 + w / 2, y: yTop, w });
      }
    }

    const topItems = items.filter(it => it.y < 145).sort((a, b) => (Math.round(a.y / 4) - Math.round(b.y / 4)) || (a.x - b.x));
    const headerStr = topItems.map(i => i.str).join(' ');
    const mDate = headerStr.match(/Du\s+(\d{2})\/(\d{2})\/(\d{4})\s+au\s+(\d{2})\/(\d{2})\/(\d{4})/i);
    if (mDate && !monthMeta) {
      monthMeta = fullMonth(mDate.slice(1));
    } else if (!monthMeta) {
      const allDates = [...headerStr.matchAll(/(\d{2})\/(\d{2})\/(\d{4})/g)];
      if (allDates.length >= 2) {
        monthMeta = fullMonth([...allDates[0].slice(1), ...allDates[1].slice(1)]);
      }
    }

    let lieuLabel = 'ADS';
    const lieuTok = topItems.find(it => /^lieu/i.test(it.str));
    if (lieuTok) {
      const lieuLine = topItems.filter(it => Math.abs(it.y - lieuTok.y) < 6 && it.x > lieuTok.x + 10).sort((a, b) => a.x - b.x);
      const parts = [];
      for (const it of lieuLine) {
        if (/^\d{5}$/.test(it.str)) break;
        if (it.str !== ':') parts.push(it.str);
      }
      const fullLieu = parts.join(' ').toUpperCase();
      if (fullLieu.includes('PARKING')) lieuLabel = 'PARKING';
      else if (fullLieu.includes('ADS')) lieuLabel = 'ADS';
      else if (fullLieu) lieuLabel = fullLieu.slice(0, 14);
    }
    lieuxFound.add(lieuLabel);

    const hasTable = items.some(it => isMat(it.str)) && items.some(it => /^\d{2}:\d{2}$/.test(it.str));
    const salTok = items.find(it => /salari/i.test(it.str));
    if (!salTok) { if (hasTable) warnings.push(`page ${p} : tableau illisible`); continue; }
    const totTok = items.find(it => /^total$/i.test(it.str) && Math.abs(it.y - salTok.y) < 16);
    const xTotal = totTok ? totTok.x : vp.width - 75;

    const dayCands = items
      .filter(it => it.y >= salTok.y + 2 && it.y <= salTok.y + 24 && it.x > salTok.x + 70 && it.x < xTotal && /^\d{1,2}$/.test(it.str))
      .sort((a, b) => a.x - b.x);

    const colX = {};
    let expected = 1;
    for (const it of dayCands) {
      const val = parseInt(it.str, 10);
      if (val === expected) { colX[val] = it.cx; expected++; }
    }
    const daysCount = expected - 1;
    if (daysCount < 28) { if (hasTable) warnings.push(`page ${p} : ligne des jours illisible`); continue; }
    if (!monthMeta) throw new Error("Dates du planning illisibles (« Du … au … » introuvable en haut du PDF).");

    const colStep = (colX[daysCount] - colX[1]) / (daysCount - 1);
    const leftBoundary = colX[1] - colStep * 0.65;
    const yStart = salTok.y + 26;
    const botY = items
      .filter(it => it.y > yStart + 10 && ((/^total$/i.test(it.str) && it.x < leftBoundary) || (/^edit/i.test(it.str) && it.x < 110) || /^ATTENTION/i.test(it.str)))
      .map(it => it.y);
    const yEnd = botY.length ? Math.min(...botY) - 3 : vp.height - 50;
    const body = items.filter(it => it.y >= yStart && it.y <= yEnd);

    const leftItems = body.filter(it => it.x < leftBoundary).sort((a, b) => (a.y - b.y) || (a.x - b.x));
    const lines = [];
    for (const it of leftItems) {
      if (!lines.length || Math.abs(it.y - lines[lines.length - 1].y) > 4.5) lines.push({ y: it.y, items: [it] });
      else lines[lines.length - 1].items.push(it);
    }

    const agentRows = [];
    for (const ln of lines) {
      let txt = ln.items.sort((a, b) => a.x - b.x).map(i => i.str).join(' ').trim();
      if (!txt) continue;
      if (isMat(txt)) {
        if (agentRows.length && !agentRows[agentRows.length - 1].matricule && (ln.y - agentRows[agentRows.length - 1].y) < 20) {
          agentRows[agentRows.length - 1].matricule = txt;
        }
      } else {
        const extra = body.filter(it => Math.abs(it.y - ln.y) < 3 && it.x >= leftBoundary && it.x < colX[1] + 4 && !/^(N|J|J8|\d{2}:\d{2})$/.test(it.str));
        for (const ex of extra.sort((a, b) => a.x - b.x)) {
          let s = ex.str;
          if (/[A-Z]{5,}K$/.test(s)) s = s.slice(0, -1) + 'E';
          txt += ' ' + s;
        }
        agentRows.push({ name: txt.replace(/\s+/g, ' ').trim(), matricule: '', y: ln.y });
      }
    }

    for (let idx = 0; idx < agentRows.length; idx++) {
      const ar = agentRows[idx];
      const bTop = ar.y - 5;
      const bBot = (idx + 1 < agentRows.length) ? agentRows[idx + 1].y - 5 : yEnd;
      const timeToks = body.filter(it => it.y >= bTop && it.y < bBot && it.cx >= leftBoundary - 5 && it.cx <= colX[daysCount] + colStep * 0.6 && /^\d{2}:\d{2}$/.test(it.str));
      const byDay = {};
      for (const tt of timeToks) {
        let bestD = 1, bestDist = Infinity;
        for (let d = 1; d <= daysCount; d++) {
          const dist = Math.abs(colX[d] - tt.cx);
          if (dist < bestDist) { bestDist = dist; bestD = d; }
        }
        if (bestDist <= colStep * 0.6) {
          byDay[bestD] = byDay[bestD] || [];
          byDay[bestD].push(tt);
        }
      }

      const key = ar.matricule || ar.name.toUpperCase();
      if (!agentsMap.has(key)) agentsMap.set(key, { id: key, name: ar.name, matricule: ar.matricule, shifts: [] });
      const ag = agentsMap.get(key);

      for (const dStr of Object.keys(byDay)) {
        const d = parseInt(dStr, 10);
        const toks = byDay[d].sort((a, b) => a.y - b.y);
        if (toks.length >= 2) {
          const split = toks.length === 4; // journée coupée : deux plages dans la même case
          if (!split && toks.length > 2) warnings.push(`${ar.name}, le ${d} : ${toks.length} horaires, seuls les 2 premiers sont lus`);
          const shift = { day: d, start: toks[0].str, end: toks[split ? 3 : 1].str };
          if (split) shift.pause = [toks[1].str, toks[2].str];
          const { start, end } = shift, isNight = parseHHMM(end) <= parseHHMM(start), hours = shiftHours(shift);
          const codeTok = body.find(it => it.y >= bTop && it.y < toks[0].y - 1.5 && Math.abs(it.cx - colX[d]) <= colStep * 0.48 && /^[A-Z][A-Z0-9]{0,3}$/.test(it.str));
          const code = codeTok ? codeTok.str : (isNight ? 'N' : (hours <= 8 ? 'J8' : 'J'));
          if (!ag.shifts.some(x => x.day === d && x.start === start && x.lieu === lieuLabel)) {
            ag.shifts.push({ ...shift, code, hours, lieu: lieuLabel });
          }
        } else {
          warnings.push(`${ar.name}, le ${d} : horaire incomplet`);
        }
      }
    }
  }

  if (!agentsMap.size) throw new Error("Aucun agent détecté. Vérifie qu'il s'agit bien d'un planning mensuel ONET / e-bmsoft.");
  const agents = Array.from(agentsMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  agents.forEach(a => a.shifts.sort((x, y) => x.day - y.day));

  const mKey = `${monthMeta.year}-${String(monthMeta.month).padStart(2, '0')}`;
  return {
    key: mKey, year: monthMeta.year, month: monthMeta.month, daysInMonth: monthMeta.daysInMonth,
    site: `ONET SA — ${Array.from(lieuxFound).join(' & ')}`,
    importedAt: new Date().toISOString().slice(0, 10),
    sourceFile: fileName, agents, manualCarryIn: {}, warnings
  };
}

if (typeof module !== 'undefined') module.exports = { parseOnetPdf };
