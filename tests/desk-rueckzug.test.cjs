const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { chromium, webkit } = require('playwright-core');

const hauptDesk = 'https://claude.ai/artifact/QzLjnyrS5sGSZQnie1qvCk';
const token = 'probe_ungueltiger_keine_echtdaten';
const dateien = new Map([
  ['/desk/', 'index.html'], ['/desk/desk.css', 'desk.css'],
  ['/desk/entwurf-einstieg.js', 'entwurf-einstieg.js'], ['/desk/entwurf.js', 'entwurf.js'],
  ['/desk/desk.js', 'desk.js'], ['/desk/projekte.js', 'projekte.js'],
  ['/desk/gespraech.js', 'gespraech.js']
]);

function testServer() {
  const geladen = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const datei = dateien.get(path);
    if (!datei) { res.writeHead(404).end(); return; }
    geladen.push(path);
    const mime = datei.endsWith('.html') ? 'text/html' : datei.endsWith('.css') ? 'text/css' : 'text/javascript';
    res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
    const inhalt = readFileSync(join(__dirname, '../desk', datei), 'utf8');
    if (datei !== 'entwurf-einstieg.js') { res.end(inhalt); return; }
    const lokal = inhalt.replace(/https:\/\/[a-z]+\.supabase\.co\/functions\/v1\/desk/, '/probe/desk');
    if (lokal === inhalt) { res.destroy(); return; }
    res.end(lokal);
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({
      server, geladen, adresse: 'http://127.0.0.1:' + server.address().port + '/desk/'
    }));
  });
}

function probeEntwurf(id) {
  return {
    ok: true, id, bearbeitbar: true, stand: 'GEBAUT', betreff: id === 124 ? 'Geänderte Fassung' : 'Probeentwurf ' + id,
    text: 'Nachricht der Probe', an: ['probe@example.invalid'], cc: [], anhaenge: ['test.pdf'],
    fassung: 'probe-fassung-' + id, outlook_fassung: 'probe-outlook-' + id,
    outlook_id: 'ausgang-probe-' + id, gebaut_um: '01.12.2026 14:00'
  };
}

async function sichtprobe(engine,width,adresse,rahmenUrl) {
  const b = await engine.launch(engine === chromium ? { executablePath: process.env.CHROME } : {});
  try {
    const c = await b.newContext({ viewport: { width, height: 900 }, isMobile: width < 600, hasTouch: width < 600 });
    const abrufe = [];
    let abgelaufen = false;
    const ursprung = new URL(adresse).origin;
    const testUrspruenge = new Set([ursprung,new URL(rahmenUrl).origin]);
    await c.route(url => !testUrspruenge.has(url.origin), route => route.abort());
    await c.route(url => url.origin === ursprung && url.pathname === '/probe/desk', route => {
      const antwort = options => route.fulfill(options);
      const p = route.request().postDataJSON();
      abrufe.push({ ...p, sitzung: route.request().headers()['x-desk-sitzung'] });
      if (p.aufruf === 'anmelden') return antwort({ json: { ok: true, hinweis: 'Testlink bereit.' } });
      if (p.aufruf === 'anmeldung_einloesen') return abgelaufen
        ? antwort({ status: 401, json: { ok: false, fehler: 'Link ungültig' } })
        : antwort({ json: { ok: true, sitzung: 'synthetische-sitzung' } });
      if (p.aufruf === 'entwurf_revision_lesen') return antwort({ json: probeEntwurf(p.args.id) });
      if (p.aufruf === 'entwurf_revision_speichern') return antwort({ json: { ok: true, stand: 'GEBAUT', id: 124 } });
      return antwort({ status: 403, json: { ok: false } });
    });
    const page = await c.newPage();
    page.setDefaultTimeout(7500);
    const fehler = [];
    page.on('pageerror', e => fehler.push(e.message));

    await page.goto(adresse);
    await page.getByRole('link',{ name: 'Desk Christian öffnen' }).waitFor();
    assert.equal(await page.getByRole('link').getAttribute('href'),hauptDesk);
    await page.evaluate(() => localStorage.setItem('desk.sitzung', 'synthetische-sitzung'));
    await page.goto(adresse + '#projekte');
    await page.getByRole('link',{ name: 'Desk Christian öffnen' }).waitFor();
    assert.equal(await page.locator('nav, textarea, form').count(),0);
    assert.deepEqual(abrufe,[]);

    await page.goto(adresse + '#entwurf/123');
    try { await page.getByLabel('Betreff').waitFor(); }
    catch(e) { console.error(await page.locator('#app').innerText(), abrufe, fehler); throw e; }
    assert.equal(await page.getByLabel('Betreff').inputValue(),'Probeentwurf 123');
    assert.equal(await page.locator('nav').count(),0);
    await page.getByText('test.pdf').waitFor();
    await page.getByLabel('Betreff').fill('Geänderte Fassung');
    await page.getByRole('button',{name:'Änderung speichern'}).click();
    await page.getByRole('status').getByText(/In Outlook gespeichert am/).waitFor();
    const gespeichert = abrufe.find(v => v.aufruf === 'entwurf_revision_speichern');
    assert.equal(gespeichert.args.id,123);
    assert.equal(gespeichert.args.outlook_fassung,'probe-outlook-123');
    assert.equal(gespeichert.args.betreff,'Geänderte Fassung');
    assert.equal(gespeichert.sitzung,'synthetische-sitzung');
    assert.ok(abrufe.some(v => v.aufruf==='entwurf_revision_lesen' && v.args.id===124));
    await page.evaluate(() => localStorage.removeItem('desk.sitzung'));

    await page.reload();
    await page.getByLabel('E-Mail-Adresse').waitFor();
    await page.getByLabel('E-Mail-Adresse').fill('probe@example.invalid');
    await page.getByRole('button',{name:'Link schicken'}).click();
    await page.getByText('Testlink bereit.').waitFor();
    assert.deepEqual(abrufe.find(v=>v.aufruf==='anmelden').args,{email:'probe@example.invalid',entwurf:123});

    await page.goto(adresse+'#t='+token+'&entwurf=456');
    await page.getByLabel('Betreff').waitFor();
    assert.equal(await page.getByLabel('Betreff').inputValue(),'Probeentwurf 456');
    assert.equal(new URL(page.url()).hash,'#entwurf/456');
    assert.equal(abrufe.filter(v=>v.aufruf==='anmeldung_einloesen').length,1);

    const anzahl = abrufe.length;
    await page.goto(adresse+'#t='+token);
    await page.getByRole('link',{name:'Desk Christian öffnen'}).waitFor();
    assert.equal(new URL(page.url()).hash,'');
    assert.equal(abrufe.length,anzahl);
    await page.goto(adresse+'#entwurf/9007199254740992');
    await page.getByRole('link',{name:'Desk Christian öffnen'}).waitFor();
    assert.equal(abrufe.length,anzahl);

    abgelaufen = true;
    await page.evaluate(() => localStorage.removeItem('desk.sitzung'));
    await page.reload();
    await page.goto(adresse+'#t='+token+'&entwurf=789');
    await page.getByRole('alert').getByText('Link ungültig').waitFor();
    assert.equal(new URL(page.url()).hash,'#entwurf/789');
    await page.getByLabel('E-Mail-Adresse').fill('probe@example.invalid');
    await page.getByRole('button',{name:'Link schicken'}).click();
    await page.getByText('Testlink bereit.').waitFor();
    assert.equal(abrufe.filter(v=>v.aufruf==='anmelden').at(-1).args.entwurf,789);

    assert.deepEqual(fehler,[]);
    const aktionen = new Set(abrufe.map(v=>v.aufruf));
    assert.deepEqual([...aktionen].sort(),['anmelden','anmeldung_einloesen','entwurf_revision_lesen','entwurf_revision_speichern']);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    abgelaufen = false;
    const rahmen = await c.newPage();
    rahmen.setDefaultTimeout(7500);
    rahmen.on('pageerror', e => fehler.push(e.message));
    await rahmen.goto(rahmenUrl);
    const innen = rahmen.frameLocator('iframe');
    try { await innen.getByLabel('Betreff').waitFor(); }
    catch(e) { console.error(rahmen.frames().map(f=>f.url()), abrufe.slice(-4), fehler); throw e; }
    assert.equal(await innen.getByLabel('Betreff').inputValue(), 'Probeentwurf 905');
    assert.equal(await innen.locator('nav').count(),0);
    assert.deepEqual(fehler,[]);
    await rahmen.close();

    console.log(engine.name(),width,'Desk-Link, Zielanmeldung, Revision und alter Einstieg geprüft.');
  } finally { await b.close(); }
}

(async () => {
  const { server, geladen, adresse } = await testServer();
  const rahmenServer = createServer((_req,res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<iframe title="Entwurf im Desk" src="' + adresse + '#t=' + token + '&amp;entwurf=905"></iframe>');
  });
  const rahmenUrl = await new Promise(resolve => {
    rahmenServer.listen(0,'127.0.0.1',() => resolve('http://127.0.0.1:' + rahmenServer.address().port + '/'));
  });
  try {
    for (const [engine,width] of [[chromium,1280],[webkit,390],[webkit,320]]) {
      await sichtprobe(engine,width,adresse,rahmenUrl);
    }
    assert.ok(!geladen.some(p=>['/desk/desk.js','/desk/projekte.js','/desk/gespraech.js'].includes(p)));
  } finally { rahmenServer.close(); server.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
