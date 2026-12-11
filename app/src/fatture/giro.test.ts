/**
 * Giro mensile completo, dalla prima all'ultima tappa (dati inventati): cassetto fiscale finto →
 * elenco → scarico del file firmato .p7m → lettura → piano (articolo già collegato) → prezzo
 * dell'ingrediente (media pesata 60 giorni). Poi lo stesso giro una seconda volta: niente doppioni.
 * È lo stesso percorso della pagina «Fatture» (sezione «Dal cassetto fiscale»).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { elencoRicevute, giaPresente, scaricaFattura } from '../fiscal/cassetto';
import { Traccia, type RichiestaWeb, type RispostaWeb } from '../fiscal/portale';
import { prezzoIngrediente } from '../foodcost/calcolo';
import type { Acquisto, Articolo } from '../foodcost/modello';
import { leggiFatturaPA } from './fatturapa';
import { leggiFileFatture } from './file';
import { idArticolo, pianoFatture } from './piano';

const P7M = new Uint8Array(readFileSync(resolve(__dirname, '../../tests/fatture/fattura-inventata.xml.p7m')));

/** Cassetto finto: una fattura ricevuta il 12/10/2026, gettoni obbligatori come quello vero. */
const web = async (q: RichiestaWeb): Promise<RispostaWeb> => {
  const u = new URL(q.url);
  if (u.pathname.endsWith('/tokenB2BCookie/get')) return { stato: 200, url: q.url, intestazioni: { 'x-b2bcookie': 'B', 'x-token': 'T' }, testo: '' };
  if (q.intestazioni?.['x-token'] !== 'T') return { stato: 409, url: q.url, intestazioni: {}, testo: '{}' };
  if (u.pathname.includes('/ricevute/dal/')) {
    return { stato: 200, url: q.url, intestazioni: {}, testo: JSON.stringify({ fatture: [{ idFattura: '12345678901', tipoInvio: 'FPR', numeroFattura: '1234/FD', dataFattura: '2026-10-12', pivaEmittente: '99999999999', denominazioneEmittente: 'INGROSSO INVENTATO' }] }) };
  }
  if (u.pathname.includes('/rs/fatture/file/FPR12345678901')) {
    return { stato: 200, url: q.url, intestazioni: { 'Content-Disposition': 'attachment; filename=IT99999999999_x.xml.p7m' }, testo: '', byte: P7M };
  }
  return { stato: 404, url: q.url, intestazioni: {}, testo: '' };
};

/** Le stesse tappe della pagina Fatture. */
async function giro(esistenti: { fatture: Set<string>; acquisti: Acquisto[]; articoli: Articolo[]; documenti: { partitaIva?: string; numero: string; data: string }[] }) {
  const t = new Traccia(web);
  const elenco = await elencoRicevute(t, '2026-10-01', '2026-10-31');
  const nuove = elenco.filter((f) => !giaPresente(f, esistenti.documenti));
  const lette = [];
  for (const f of nuove) {
    const file = await scaricaFattura(t, f);
    const r = await leggiFileFatture(file.nome, file.byte);
    expect(r.scartati).toEqual([]);
    for (const x of r.fatture) lette.push(...leggiFatturaPA(x.xml).map((fattura) => ({ file: x.nome, fattura })));
  }
  return { elenco, nuove, piano: pianoFatture(lette, esistenti) };
}

describe('giro mensile delle fatture: dal cassetto al prezzo dell\'ingrediente', () => {
  const fornitore = { nome: 'INGROSSO INVENTATO S.R.L. & C.', partitaIva: '99999999999', paese: 'IT' };
  // «CECI SECCHI SACCO 5 KG» collegato una volta all'ingrediente «ceci» (1 sacco = 5000 g)
  const ceci: Articolo = { id: idArticolo(fornitore as never, 'CEC5', ''), nome: 'CECI SECCHI SACCO 5 KG', unita: 'PZ', categoria: 'alimentare', ingrediente: 'ceci', fattore: 5000 };
  // acquisto a mano di settembre: 1 sacco a 12 €
  const prima: Acquisto = { id: 'manuale-1', data: '2026-09-20', fornitore: 'MERCATO', descrizione: 'ceci', articolo: ceci.id, quantita: 1, unita: 'PZ', prezzoUnitario: 12, fattura: null, origine: 'manuale' } as Acquisto;

  it('scarica, legge, collega da solo e aggiorna il prezzo (media pesata sulle quantità)', async () => {
    const { elenco, nuove, piano } = await giro({ fatture: new Set(), acquisti: [prima], articoli: [ceci], documenti: [] });
    expect(elenco).toHaveLength(1);
    expect(nuove).toHaveLength(1);
    expect(piano.fatture).toHaveLength(1);
    expect(piano.righeCollegate).toBe(1); // i ceci si collegano da soli
    expect(piano.articoliNuovi.map((a) => a.nome)).toEqual(['TOVAGLIOLI 33X33 CONF. 500 PZ', 'TRASPORTO']); // da controllare a mano
    const acquisti = [prima, ...piano.acquisti];
    const p = prezzoIngrediente('ceci', [ceci], acquisti, { finestraGiorni: 60, oggi: '2026-11-01' });
    // (1 × 12 € + 2 × 10,50 €) / (1 × 5000 g + 2 × 5000 g) = 33 € / 15 kg = 2,20 €/kg
    expect(p.stato).toBe('recente');
    expect(p.acquisti).toBe(2);
    expect(p.prezzo!.toNumber() * 1000).toBeCloseTo(2.2, 10);
    // dopo 60 giorni senza acquisti: ultimo prezzo, segnato «vecchio»
    const vecchio = prezzoIngrediente('ceci', [ceci], acquisti, { finestraGiorni: 60, oggi: '2027-01-15' });
    expect(vecchio.stato).toBe('vecchio');
    expect(vecchio.prezzo!.toNumber() * 1000).toBeCloseTo(2.1, 10);
  });

  it('il mese dopo la stessa fattura non si ricarica', async () => {
    const primo = await giro({ fatture: new Set(), acquisti: [], articoli: [ceci], documenti: [] });
    const f = primo.piano.fatture[0]!;
    const secondo = await giro({
      fatture: new Set([f.id]), acquisti: primo.piano.acquisti, articoli: [ceci],
      documenti: [{ partitaIva: f.dati.partitaIva, numero: f.dati.numero, data: f.dati.data }],
    });
    expect(secondo.nuove).toEqual([]); // riconosciuta già nell'elenco: non si scarica nemmeno
    expect(secondo.piano.acquisti).toEqual([]);
  });
});
