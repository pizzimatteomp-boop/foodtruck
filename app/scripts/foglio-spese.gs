/**
 * VegMan · collegamento tra la super app e il Google Sheet «PIANO FINANZIARIO 2027».
 *
 * L'app manda spese e incassi di un anno e questo script riscrive, solo per quell'anno, le schede
 * «Spese fatturate» e «Spese extra fattura» (colonne A–M) e «Incassi» (colonne A–G: incassi della
 * cassa senza IVA, una riga per giorno ed evento). Le altre schede, compresa quella compilata a mano,
 * e le colonne da I in poi di «Incassi» («Entrate extra», scritte a mano) non vengono toccate.
 * Il piano somma la colonna I (Importo netto): nelle fatturate è senza IVA; nelle «Spese extra fattura»
 * è l'importo pagato per intero, perché senza fattura l'IVA non si scarica (Aliquota vuota, IVA 0).
 *
 * Come si installa (una volta, dal computer):
 *  1. Apri il foglio «PIANO FINANZIARIO 2027» → Estensioni → Apps Script.
 *  2. Cancella quello che c'è, incolla tutto questo file e salva (icona del dischetto).
 *     Non c'è niente da modificare: la chiave la sceglie l'app (vedi sotto).
 *  3. Distribuisci → Nuova distribuzione → tipo «App web»:
 *     «Esegui come: me», «Chi ha accesso: Chiunque» → Distribuisci → autorizza col tuo account
 *     (se Google dice «app non verificata»: Avanzate → Vai a … (non sicuro) → Consenti).
 *     Per aggiornare lo script dopo: Distribuisci → Gestisci distribuzioni → ✏️ → Versione: Nuova versione
 *     → Distribuisci (l'indirizzo resta lo stesso).
 *  4. Prova: apri l'«URL dell'app web» (finisce con /exec) nel browser. Deve dire
 *     «VegMan: collegamento attivo · versione 3». Se dice altro, la distribuzione è vecchia: rifai il punto 3.
 *  5. Incolla l'URL nell'app VegMan, pagina Spese, riquadro «Piano finanziario (Google)», con una chiave
 *     inventata (almeno 12 caratteri) e premi «Collega» e poi «Aggiorna il foglio ora».
 *     Al primo invio lo script ricorda quella chiave; dopo accetta solo quella.
 *     Per cambiarla: qui in Apps Script scegli la funzione «azzeraChiave» in alto e premi ▶ Esegui,
 *     poi ricollega l'app con la chiave nuova.
 */
const VERSIONE = 3;
const PROPRIETA_CHIAVE = 'vegman-chiave';

/** Chiave ricordata al primo invio (nelle proprietà dello script, non nel codice). */
function chiaveGiusta(inviata) {
  const p = PropertiesService.getScriptProperties();
  const salvata = p.getProperty(PROPRIETA_CHIAVE);
  if (!salvata) {
    if (typeof inviata !== 'string' || inviata.length < 12) return false;
    p.setProperty(PROPRIETA_CHIAVE, inviata);
    return true;
  }
  return inviata === salvata;
}

/** Da eseguire a mano in Apps Script per scegliere una chiave nuova. */
function azzeraChiave() {
  PropertiesService.getScriptProperties().deleteProperty(PROPRIETA_CHIAVE);
}
const SPESE = ['Data', 'Voce del piano', 'Categoria', 'Descrizione', 'Fornitore/Persona', 'Importo lordo', 'Aliquota', 'IVA', 'Importo netto', 'Pagamento', 'Evento', 'Fonte', 'ID'];
/** Per scheda: intestazione, colonne in euro (da 1), colonna dell'aliquota (0 = nessuna). */
const SCHEDE = {
  'Spese fatturate': { intestazione: SPESE, euro: [6, 8, 9], aliquota: 7 },
  'Spese extra fattura': { intestazione: SPESE, euro: [6, 8, 9], aliquota: 7 },
  'Incassi': { intestazione: ['Data', 'Evento', 'Importo lordo', 'IVA', 'Importo netto', 'Fonte', 'ID'], euro: [3, 4, 5], aliquota: 0 },
};

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const dati = JSON.parse(e.postData.contents);
    if (!chiaveGiusta(dati.chiave)) return risposta({ ok: false, errore: 'chiave', versione: VERSIONE });
    const anno = String(dati.anno || '');
    if (!/^\d{4}$/.test(anno)) return risposta({ ok: false, errore: 'anno mancante' });
    const foglio = SpreadsheetApp.getActiveSpreadsheet();
    const fornitori = leggiFornitori(foglio);
    const righe = {};
    for (const nome in SCHEDE) {
      // Una scheda che l'app non manda (app vecchia) resta com'è.
      if (!dati.schede || !(nome in dati.schede)) continue;
      const nuove = dati.schede[nome];
      if (!Array.isArray(nuove)) return risposta({ ok: false, errore: 'dati non validi' });
      righe[nome] = riscrivi(foglio, nome, anno, nuove, nome === 'Spese fatturate' ? fornitori : null);
    }
    return risposta({ ok: true, righe: righe, versione: VERSIONE });
  } catch (err) {
    return risposta({ ok: false, errore: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/** Prova dal browser: apre l'indirizzo /exec e deve rispondere «VegMan: collegamento attivo · versione 3». */
function doGet() {
  return ContentService.createTextOutput('VegMan: collegamento attivo · versione ' + VERSIONE);
}

function risposta(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Scheda «Fornitori»: colonna A = testo contenuto nel nome del fornitore, colonna B = voce del piano. */
function leggiFornitori(foglio) {
  const s = foglio.getSheetByName('Fornitori');
  if (!s || s.getLastRow() < 2) return [];
  return s.getRange(2, 1, s.getLastRow() - 1, 2).getValues()
    .filter(function (r) { return String(r[0]).trim() && String(r[1]).trim(); })
    .map(function (r) { return [String(r[0]).trim().toUpperCase(), String(r[1]).trim()]; });
}

function voceDelFornitore(fornitori, nome) {
  const n = String(nome).toUpperCase();
  for (let i = 0; i < fornitori.length; i++) if (n.indexOf(fornitori[i][0]) >= 0) return fornitori[i][1];
  return '';
}

function data(testo) {
  const p = String(testo).split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

/** Tiene le righe degli altri anni, sostituisce quelle dell'anno inviato, ordina per data. Solo le colonne della scheda. */
function riscrivi(foglio, nome, anno, nuove, fornitori) {
  const def = SCHEDE[nome];
  const COLONNE = def.intestazione.length;
  let s = foglio.getSheetByName(nome);
  if (!s) s = foglio.insertSheet(nome);
  s.getRange(1, 1, 1, COLONNE).setValues([def.intestazione]).setFontWeight('bold');
  s.setFrozenRows(1);
  const vecchie = s.getLastRow() > 1 ? s.getRange(2, 1, s.getLastRow() - 1, COLONNE).getValues() : [];
  const altriAnni = vecchie.filter(function (r) {
    if (r[0] === '' || r[0] === null) return false;
    return r[0] instanceof Date ? String(r[0].getFullYear()) !== anno : !String(r[0]).startsWith(anno);
  });
  const arrivate = nuove.map(function (r) {
    const riga = r.slice(0, COLONNE);
    while (riga.length < COLONNE) riga.push('');
    riga[0] = data(riga[0]);
    // L'app manda l'aliquota in % (22): nel foglio è una frazione (0,22) con formato percentuale.
    if (def.aliquota && typeof riga[def.aliquota - 1] === 'number') riga[def.aliquota - 1] = riga[def.aliquota - 1] / 100;
    if (fornitori && !riga[1]) riga[1] = voceDelFornitore(fornitori, riga[4]);
    return riga;
  });
  const tutte = altriAnni.concat(arrivate).sort(function (a, b) { return a[0] - b[0]; });
  if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, COLONNE).clearContent();
  if (tutte.length) {
    s.getRange(2, 1, tutte.length, COLONNE).setValues(tutte);
    s.getRange(2, 1, tutte.length, 1).setNumberFormat('dd/mm/yyyy');
    def.euro.forEach(function (c) { s.getRange(2, c, tutte.length, 1).setNumberFormat('#,##0.00 €'); });
    if (def.aliquota) s.getRange(2, def.aliquota, tutte.length, 1).setNumberFormat('0%');
  }
  return arrivate.length;
}
