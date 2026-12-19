/**
 * VegMan · collegamento tra la super app e il Google Sheet «PIANO FINANZIARIO 2027».
 *
 * L'app manda le spese di un anno e questo script riscrive, solo per quell'anno, le schede
 * «Spese fatturate» e «Spese extra fattura» (colonne A–M). Le altre schede, compresa quella
 * compilata a mano, non vengono toccate.
 * Il piano somma la colonna I (Importo netto): nelle fatturate è senza IVA; nelle «Spese extra fattura»
 * è l'importo pagato per intero, perché senza fattura l'IVA non si scarica (Aliquota vuota, IVA 0).
 *
 * Come si installa (una volta, dal computer):
 *  1. Apri il foglio «PIANO FINANZIARIO 2027» → Estensioni → Apps Script.
 *  2. Cancella quello che c'è, incolla tutto questo file, scrivi una chiave tua al posto di
 *     CAMBIAMI (almeno 12 caratteri, es. tre parole a caso) e salva.
 *  3. Esegui → Distribuisci → Nuova distribuzione → tipo «App web»:
 *     «Esegui come: me», «Chi ha accesso: chiunque» → Distribuisci → autorizza col tuo account.
 *  4. Copia l'«URL dell'app web» (finisce con /exec) e incollalo nell'app VegMan, pagina Spese,
 *     riquadro «Piano finanziario (Google)», insieme alla stessa chiave.
 * Senza la chiave giusta lo script non scrive nulla.
 */
const CHIAVE = 'CAMBIAMI';
const SCHEDE = ['Spese fatturate', 'Spese extra fattura'];
const INTESTAZIONE = ['Data', 'Voce del piano', 'Categoria', 'Descrizione', 'Fornitore/Persona', 'Importo lordo', 'Aliquota', 'IVA', 'Importo netto', 'Pagamento', 'Evento', 'Fonte', 'ID'];
const COLONNE = INTESTAZIONE.length;

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const dati = JSON.parse(e.postData.contents);
    if (CHIAVE === 'CAMBIAMI' || dati.chiave !== CHIAVE) return risposta({ ok: false, errore: 'chiave' });
    const anno = String(dati.anno || '');
    if (!/^\d{4}$/.test(anno)) return risposta({ ok: false, errore: 'anno mancante' });
    const foglio = SpreadsheetApp.getActiveSpreadsheet();
    const fornitori = leggiFornitori(foglio);
    const righe = {};
    for (const nome of SCHEDE) {
      const nuove = (dati.schede && dati.schede[nome]) || [];
      if (!Array.isArray(nuove)) return risposta({ ok: false, errore: 'dati non validi' });
      righe[nome] = riscrivi(foglio, nome, anno, nuove, nome === 'Spese fatturate' ? fornitori : null);
    }
    return risposta({ ok: true, righe: righe });
  } catch (err) {
    return risposta({ ok: false, errore: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/** Prova dal browser: apre l'indirizzo /exec e deve rispondere «VegMan: collegamento attivo». */
function doGet() {
  return ContentService.createTextOutput('VegMan: collegamento attivo');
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

/** Tiene le righe degli altri anni, sostituisce quelle dell'anno inviato, ordina per data. */
function riscrivi(foglio, nome, anno, nuove, fornitori) {
  let s = foglio.getSheetByName(nome);
  if (!s) s = foglio.insertSheet(nome);
  s.getRange(1, 1, 1, COLONNE).setValues([INTESTAZIONE]).setFontWeight('bold');
  s.setFrozenRows(1);
  const vecchie = s.getLastRow() > 1 ? s.getRange(2, 1, s.getLastRow() - 1, COLONNE).getValues() : [];
  const altriAnni = vecchie.filter(function (r) {
    return r[0] instanceof Date ? String(r[0].getFullYear()) !== anno : !String(r[0]).startsWith(anno);
  });
  const arrivate = nuove.map(function (r) {
    const riga = r.slice(0, COLONNE);
    while (riga.length < COLONNE) riga.push('');
    riga[0] = data(riga[0]);
    // L'app manda l'aliquota in % (22): nel foglio è una frazione (0,22) con formato percentuale.
    if (typeof riga[6] === 'number') riga[6] = riga[6] / 100;
    if (fornitori && !riga[1]) riga[1] = voceDelFornitore(fornitori, riga[4]);
    return riga;
  });
  const tutte = altriAnni.concat(arrivate).sort(function (a, b) { return a[0] - b[0]; });
  if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, COLONNE).clearContent();
  if (tutte.length) {
    s.getRange(2, 1, tutte.length, COLONNE).setValues(tutte);
    s.getRange(2, 1, tutte.length, 1).setNumberFormat('dd/mm/yyyy');
    s.getRange(2, 6, tutte.length, 1).setNumberFormat('#,##0.00 €');
    s.getRange(2, 7, tutte.length, 1).setNumberFormat('0%');
    s.getRange(2, 8, tutte.length, 2).setNumberFormat('#,##0.00 €');
  }
  return arrivate.length;
}
