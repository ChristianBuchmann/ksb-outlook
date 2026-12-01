import { entwurfModul } from './entwurf.js';

const API = 'https://gjbvlrztbejymrqctopj.supabase.co/functions/v1/desk';
const SITZUNG_KEY = 'desk.sitzung';
const app = document.getElementById('app');
const umzugsHinweis = app.firstElementChild;
const aktionen = new Set(['anmelden', 'anmeldung_einloesen', 'entwurf_revision_lesen', 'entwurf_revision_speichern']);
const html = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let sitzung = '';
let email = '';
let hinweis = '';
let fehler = '';
let wartet = false;
let ansicht = 0;

function entwurfId() {
  const m = location.hash.match(/^#entwurf\/([1-9]\d{0,15})$/);
  const id = Number(m?.[1]);
  return Number.isSafeInteger(id) ? id : null;
}

function sitzungLesen() {
  try { return localStorage.getItem(SITZUNG_KEY) || ''; }
  catch { return ''; }
}

function sitzungMerken(neu) {
  sitzung = neu;
  try {
    if (neu) localStorage.setItem(SITZUNG_KEY, neu);
    else localStorage.removeItem(SITZUNG_KEY);
  } catch { /* In einem eingebetteten Fenster kann der Browser die Speicherung sperren. */ }
}

async function api(aufruf, args = {}) {
  if (!entwurfId() || !aktionen.has(aufruf)) throw new Error('Zuerst einen Outlook-Entwurf im Desk öffnen.');
  const aktuelleSitzung = sitzung;
  let antwort;
  try {
    antwort = await fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-desk-sitzung': aktuelleSitzung },
      body: JSON.stringify({ aufruf, args }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error('Keine Verbindung zum Desk. Bitte erneut versuchen.');
  }
  const r = await antwort.json().catch(() => ({}));
  if (antwort.status === 401 && r.anmelden && aktuelleSitzung === sitzung) {
    sitzungMerken('');
    fehler = 'Die Sitzung ist abgelaufen. Bitte einen neuen Anmeldelink anfordern.';
    zeichnen();
  }
  if (!antwort.ok || r.ok === false) throw new Error(r.fehler || 'Der Desk konnte den Auftrag nicht lesen.');
  return r;
}

const editor = entwurfModul({ api, app, h: html });

function zeichnen() {
  const id = entwurfId();
  if (!id) {
    app.replaceChildren(umzugsHinweis);
    return;
  }
  if (sitzung) {
    editor.ansicht(id);
    return;
  }
  app.innerHTML = '<main class="inhalt entwurf-revision"><div class="anmeldung karte"><h1>Outlook-Entwurf bearbeiten</h1>'
    + '<p>Fordere einen Anmeldelink für diesen Entwurf an.</p>'
    + (fehler ? '<p class="hinweis rot" role="alert">' + html(fehler) + '</p>' : '')
    + (hinweis ? '<p class="hinweis gruen" role="status">' + html(hinweis) + '</p>' : '')
    + '<form data-entwurf-anmelden><label for="entwurf-email">E-Mail-Adresse</label>'
    + '<input id="entwurf-email" type="email" name="email" autocomplete="email" required value="' + html(email) + '">'
    + '<div class="reihe"><button class="knopf" type="submit"' + (wartet ? ' disabled' : '') + '>'
    + (wartet ? 'Anmeldelink wird angefordert …' : 'Link schicken') + '</button></div></form></div></main>';
}

async function zielOeffnen() {
  const lauf = ++ansicht;
  fehler = '';
  hinweis = '';
  wartet = false;

  if (location.hash.startsWith('#t=')) {
    const m = location.hash.match(/^#t=([A-Za-z0-9_-]{20,128})&entwurf=([1-9]\d{0,15})$/);
    const id = Number(m?.[2]);
    const gueltig = Number.isSafeInteger(id);
    history.replaceState(null, '', location.pathname + location.search + (gueltig ? '#entwurf/' + id : ''));
    if (gueltig) {
      sitzung = sitzung || sitzungLesen();
      app.innerHTML = '<main class="inhalt entwurf-revision"><p role="status">Anmeldung für den Outlook-Entwurf wird geprüft …</p></main>';
      try {
        const r = await api('anmeldung_einloesen', { token: m[1] });
        if (lauf !== ansicht) return;
        if (typeof r.sitzung !== 'string' || !r.sitzung) throw new Error('Der Desk hat keine gültige Sitzung gemeldet.');
        sitzungMerken(r.sitzung);
      } catch (e) {
        if (lauf !== ansicht) return;
        fehler = e.message;
      }
    }
  } else if (entwurfId() && !sitzung) {
    sitzung = sitzungLesen();
  }
  zeichnen();
}

app.addEventListener('submit', async ev => {
  const formular = ev.target;
  if (!formular.matches('[data-entwurf-anmelden]')) return;
  ev.preventDefault();
  const id = entwurfId();
  if (!id || wartet) return;
  const lauf = ansicht;
  email = String(new FormData(formular).get('email') || '').trim();
  fehler = '';
  hinweis = '';
  wartet = true;
  zeichnen();
  try {
    const r = await api('anmelden', { email, entwurf: id });
    if (lauf === ansicht) hinweis = r.hinweis || 'Wenn die Adresse berechtigt ist, kommt der Anmeldelink per E-Mail.';
  } catch (e) {
    if (lauf === ansicht) fehler = e.message;
  } finally {
    if (lauf === ansicht) {
      wartet = false;
      zeichnen();
    }
  }
});

window.addEventListener('hashchange', zielOeffnen);
zielOeffnen();
