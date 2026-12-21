/**
 * Righe per il Google Sheet «PIANO FINANZIARIO 2027»: l'app riscrive le schede «Spese fatturate» e «Spese extra fattura»
 * (colonne A–M) e il piano somma l'importo netto (I) per voce (B) e mese (A).
 * Senza fattura l'IVA non si scarica: nelle «Spese extra fattura» la colonna I è l'importo pagato per intero. La scheda compilata a mano da Matteo non si tocca.
 * L'invio passa da un Apps Script legato al foglio (`app/scripts/foglio-spese.gs`).
 */
import type { Acquisto } from '../foodcost/modello';
import { eNotaDiCredito } from '../fatture/fatturapa';
import type { DocFattura } from '../fatture/piano';
import type { ScontrinoArchivio } from '../cassa/archivio';
import { netto as nettoIva } from '../resoconto/resoconto';
import { categoria, PAGAMENTI, type Spesa } from './spese';

export const INTESTAZIONE = ['Data', 'Voce del piano', 'Categoria', 'Descrizione', 'Fornitore/Persona', 'Importo lordo', 'Aliquota', 'IVA', 'Importo netto', 'Pagamento', 'Evento', 'Fonte', 'ID'] as const;
/** Una riga: data aaaa-mm-gg (l'Apps Script la scrive come data vera), importi in euro come numeri, aliquota in % o vuota. */
export type Riga = [string, string, string, string, string, number, number | '', number, number, string, string, string, string];

export const SCHEDA_FATTURATE = 'Spese fatturate';
export const SCHEDA_EXTRA = 'Spese extra fattura';
export const SCHEDA_INCASSI = 'Incassi';

/** Scheda «Incassi»: l'app scrive le colonne A–G; da I in poi le «Entrate extra» che Matteo scrive a mano. */
export const INTESTAZIONE_INCASSI = ['Data', 'Evento', 'Importo lordo', 'IVA', 'Importo netto', 'Fonte', 'ID'] as const;
export type RigaIncasso = [string, string, number, number, number, string, string];

const euro = (cent: number) => cent / 100;
const c = (v: number) => Math.round(v * 100);
const nelPeriodo = (giorno: string, anno: string) => giorno.startsWith(`${anno}-`);

/** Spese registrate nella pagina «Spese» e acquisti a mano del food cost (contadino, mercato): senza fattura. */
export function righeExtra(spese: readonly Spesa[], acquisti: readonly Acquisto[], anno: string, nomeEvento: (id: string) => string): Riga[] {
  const daSpese = spese.filter((s) => nelPeriodo(s.giorno, anno)).map((s): Riga => {
    return [
      s.giorno, s.voce, categoria(s.categoria)?.nome ?? s.categoria, s.descrizione, s.persona ?? '', s.importo, '', 0, s.importo,
      PAGAMENTI.find((p) => p.id === s.pagamento)?.nome ?? s.pagamento, s.evento ? nomeEvento(s.evento) : '', 'Spese senza fattura (app)', s.id,
    ];
  });
  const aMano = acquisti.filter((a) => a.origine === 'manuale' && nelPeriodo(a.data, anno)).map((a): Riga => {
    const tot = euro(c(a.quantita * a.prezzoUnitario));
    return [a.data, 'Materia prima', 'Materia prima', a.descrizione, a.fornitore, tot, '', 0, tot, '', '', 'Acquisti a mano (food cost)', a.id];
  });
  return [...daSpese, ...aMano].sort((x, y) => x[0].localeCompare(y[0]) || x[12].localeCompare(y[12]));
}

/**
 * Una riga per fattura ricevuta. Netto e IVA dal riepilogo IVA della fattura; per le fatture caricate prima
 * (senza riepilogo) netto = somma delle righe salvate come acquisti, IVA = totale − netto.
 * Note di credito in negativo. La voce del piano la assegna il foglio dalla scheda «Fornitori» (qui resta vuota).
 */
export function righeFatturate(fatture: readonly (DocFattura & { id: string })[], acquisti: readonly Acquisto[], anno: string): Riga[] {
  const nettoRighe = new Map<string, number>();
  for (const a of acquisti) {
    if (a.origine !== 'fattura' || !a.fattura) continue;
    nettoRighe.set(a.fattura.id, (nettoRighe.get(a.fattura.id) ?? 0) + c(a.quantita * a.prezzoUnitario));
  }
  return fatture.filter((f) => nelPeriodo(f.data, anno)).map((f): Riga => {
    const nota = eNotaDiCredito(f);
    const segno = nota ? -1 : 1;
    let netto: number, iva: number, fonte = 'Fatture (app)', ivaNota = true;
    if (typeof f.imponibile === 'number' && typeof f.imposta === 'number') {
      netto = c(f.imponibile);
      iva = c(f.imposta);
    } else if (!nota && nettoRighe.has(f.id)) {
      netto = nettoRighe.get(f.id)!;
      iva = Math.max(0, c(f.totale) - netto);
      fonte = 'Fatture (app) · netto dalle righe';
    } else {
      netto = c(f.totale);
      iva = 0;
      ivaNota = false;
      fonte = 'Fatture (app) · IVA da verificare';
    }
    const lordo = c(f.totale) || netto + iva;
    const aliquota = ivaNota && netto > 0 && iva >= 0 ? Math.round((iva / netto) * 100) : '';
    const conSegno = (cent: number) => euro(segno * cent) || 0;
    return [
      f.data, '', nota ? 'Nota di credito' : 'Fattura', `${nota ? 'Nota di credito' : 'Fattura'} n. ${f.numero}`, f.fornitore,
      conSegno(lordo), [4, 5, 10, 22, 0].includes(aliquota as number) ? aliquota : '', conSegno(iva), conSegno(netto), '', '', fonte, f.id,
    ];
  }).sort((x, y) => x[0].localeCompare(y[0]) || x[12].localeCompare(y[12]));
}

/**
 * Incassi della cassa senza IVA: una riga per giorno ed evento, con le aliquote già sommate.
 * Solo scontrini veri (Agenzia); le vendite annullate sono escluse anche se l'annullo è di un altro giorno.
 * L'IVA si toglie riga per riga dello scontrino con la sua aliquota, come nel Report.
 */
export function righeIncassi(scontrini: readonly ScontrinoArchivio[], anno: string, nomeEvento: (id: string) => string): RigaIncasso[] {
  const veri = scontrini.filter((s) => s.ambiente === 'agenzia');
  const annullati = new Set(veri.filter((s) => s.tipo === 'A' && s.idtrxOriginale).map((s) => s.idtrxOriginale!));
  const gruppi = new Map<string, { giorno: string; evento: string; lordo: number; netto: number }>();
  for (const s of veri) {
    if (s.tipo !== 'V' || annullati.has(s.idtrx) || !nelPeriodo(s.giorno, anno)) continue;
    const k = `${s.giorno}|${s.evento}`;
    const g = gruppi.get(k) ?? { giorno: s.giorno, evento: s.evento, lordo: 0, netto: 0 };
    for (const r of s.righe) {
      const lordo = Math.round(r.quantita * r.prezzo * 100);
      g.lordo += lordo;
      g.netto += nettoIva(lordo, r.aliquota);
    }
    gruppi.set(k, g);
  }
  return [...gruppi.entries()].map(([k, g]): RigaIncasso => [
    g.giorno, nomeEvento(g.evento), euro(g.lordo), euro(g.lordo - g.netto), euro(g.netto), 'Cassa (app)', k,
  ]).sort((x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1], 'it'));
}

export interface Invio { chiave: string; anno: string; schede: Record<string, (Riga | RigaIncasso)[]> }

export function preparaInvio(chiave: string, anno: string, fatturate: Riga[], extra: Riga[], incassi?: RigaIncasso[]): Invio {
  return { chiave, anno, schede: { [SCHEDA_FATTURATE]: fatturate, [SCHEDA_EXTRA]: extra, ...(incassi ? { [SCHEDA_INCASSI]: incassi } : {}) } };
}

/** Impronta del contenuto (senza la chiave), per non rimandare righe uguali. */
export function impronta(i: Invio): string {
  const t = JSON.stringify([i.anno, i.schede]);
  let h = 5381;
  for (let k = 0; k < t.length; k++) h = ((h * 33) ^ t.charCodeAt(k)) >>> 0;
  return `${t.length}-${h.toString(36)}`;
}

export class ErroreFoglio extends Error {
  override name = 'ErroreFoglio';
}

/** Indirizzo dell'Apps Script pubblicato come app web («…/exec»). */
export function controllaIndirizzo(url: string): string {
  const u = url.trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u)) {
    throw new ErroreFoglio('Indirizzo non valido: deve essere quello dell\'app web di Apps Script, che finisce con /exec.');
  }
  return u;
}

/** Risposta dell'Apps Script: {ok: true, righe: {scheda: n}} oppure {ok: false, errore}. */
export function leggiRisposta(testo: string): Record<string, number> {
  let r: unknown;
  try { r = JSON.parse(testo); } catch {
    if (/^\s*</.test(testo)) {
      throw new ErroreFoglio('Google ha risposto con una pagina invece che con i dati: controlla l\'indirizzo e, nella distribuzione dello script, «Chi ha accesso: Chiunque» (non «Chiunque con account Google»).');
    }
    throw new ErroreFoglio('Il foglio non ha risposto come previsto: controlla l\'indirizzo.');
  }
  const x = r as { ok?: boolean; errore?: string; righe?: Record<string, number>; versione?: number };
  if (!x.ok && x.errore === 'chiave') {
    throw new ErroreFoglio(x.versione
      ? 'Chiave diversa da quella che lo script ricorda: ricollega con la stessa chiave del primo invio, oppure in Apps Script esegui «azzeraChiave» e ricollega con una chiave nuova.'
      : 'Lo script distribuito è la versione vecchia: incolla quello nuovo, poi Distribuisci → Gestisci distribuzioni → ✏️ → Versione: Nuova versione → Distribuisci. Aprendo l\'indirizzo /exec nel browser deve dire «versione 3».');
  }
  if (!x.ok) throw new ErroreFoglio(`Il foglio ha rifiutato i dati${x.errore ? `: ${x.errore}` : ''}.`);
  return x.righe ?? {};
}
