import { describe, expect, it } from 'vitest';
import type { Acquisto } from '../foodcost/modello';
import type { DocFattura } from '../fatture/piano';
import { scontrinoAnnullo, scontrinoVendita } from '../cassa/archivio';
import { erroreHttp } from '../ui/foglioRete';
import { controllaIndirizzo, ErroreFoglio, impronta, INTESTAZIONE, INTESTAZIONE_INCASSI, leggiRisposta, preparaInvio, righeExtra, righeFatturate, righeIncassi, SCHEDA_INCASSI } from './foglio';
import type { Spesa } from './spese';

const spese: Spesa[] = [
  { id: 's2', giorno: '2027-03-02', importo: 61, categoria: 'logistica', voce: 'Carburante', descrizione: 'Gasolio', pagamento: 'anticipata', persona: 'Jack', evento: 'ev1' },
  { id: 's1', giorno: '2027-03-01', importo: 300, categoria: 'personale', voce: 'Personale (compensi team)', descrizione: 'Ele', pagamento: 'contanti' },
  { id: 's0', giorno: '2026-12-31', importo: 10, categoria: 'altro', voce: 'Imprevisti', descrizione: 'anno prima', pagamento: 'contanti' },
];
const acq = (x: Partial<Acquisto>): Acquisto => ({
  id: 'a', data: '2027-03-01', fornitore: 'Contadino Rossi', descrizione: 'Cavoli', articolo: 'man-1', quantita: 3, unita: 'kg', prezzoUnitario: 1.1,
  fattura: null, origine: 'manuale', ...x,
});
const fat = (x: Partial<DocFattura & { id: string }>): DocFattura & { id: string } => ({
  id: 'f1', fornitore: 'METRO ITALIA SPA', partitaIva: '1', tipo: 'TD01', numero: '12', data: '2027-02-10', totale: 122, righe: 1, file: 'x.xml', ...x,
});

describe('scheda «Spese extra fattura»', () => {
  it('spese dell\'anno e acquisti a mano, in ordine di data, colonne A–M; senza fattura netto = pagato (IVA non scaricabile)', () => {
    const r = righeExtra(spese, [acq({ id: 'a1' }), acq({ id: 'a2', origine: 'fattura' }), acq({ id: 'a3', data: '2026-05-01' })], '2027', () => 'Santa Sofia');
    expect(r.every((x) => x.length === INTESTAZIONE.length)).toBe(true);
    expect(r.map((x) => x[12])).toEqual(['a1', 's1', 's2']);
    expect(r[0]).toEqual(['2027-03-01', 'Materia prima', 'Materia prima', 'Cavoli', 'Contadino Rossi', 3.3, '', 0, 3.3, '', '', 'Acquisti a mano (food cost)', 'a1']);
    expect(r[2]).toEqual(['2027-03-02', 'Carburante', 'Logistica eventi', 'Gasolio', 'Jack', 61, '', 0, 61, 'Anticipata da qualcuno del team', 'Santa Sofia', 'Spese senza fattura (app)', 's2']);
  });
});

describe('scheda «Spese fatturate»', () => {
  it('netto e IVA dal riepilogo della fattura, aliquota se unica, voce lasciata al foglio', () => {
    const [r] = righeFatturate([fat({ imponibile: 100, imposta: 22 })], [], '2027');
    expect(r).toEqual(['2027-02-10', '', 'Fattura', 'Fattura n. 12', 'METRO ITALIA SPA', 122, 22, 22, 100, '', '', 'Fatture (app)', 'f1']);
  });
  it('aliquote miste: aliquota vuota', () => {
    expect(righeFatturate([fat({ totale: 117, imponibile: 100, imposta: 17 })], [], '2027')[0]![6]).toBe('');
  });
  it('fatture caricate prima (senza riepilogo): netto dalle righe salvate', () => {
    const righe = [acq({ id: 'r1', origine: 'fattura', fattura: { numero: '12', id: 'f1' }, quantita: 2, prezzoUnitario: 25 }),
      acq({ id: 'r2', origine: 'fattura', fattura: { numero: '12', id: 'f1' }, quantita: 1, prezzoUnitario: 50 })];
    expect(righeFatturate([fat({ totale: 110 })], righe, '2027')[0]!.slice(5, 12)).toEqual([110, 10, 10, 100, '', '', 'Fatture (app) · netto dalle righe']);
  });
  it('note di credito in negativo; senza dati sull\'IVA lo dice', () => {
    expect(righeFatturate([fat({ tipo: 'TD04', imponibile: 10, imposta: 2.2, totale: 12.2 })], [], '2027')[0]!.slice(2, 9))
      .toEqual(['Nota di credito', 'Nota di credito n. 12', 'METRO ITALIA SPA', -12.2, 22, -2.2, -10]);
    expect(righeFatturate([fat({ tipo: 'TD04', totale: 12.2 })], [], '2027')[0]!.slice(5, 12)).toEqual([-12.2, '', 0, -12.2, '', '', 'Fatture (app) · IVA da verificare']);
  });
  it('solo l\'anno scelto', () => {
    expect(righeFatturate([fat({ data: '2026-12-30' })], [], '2027')).toEqual([]);
  });
});

describe('invio', () => {
  it('impronta: uguale per gli stessi dati (chiave esclusa), diversa se cambia qualcosa', () => {
    const a = preparaInvio('segreto-1234', '2027', [], righeExtra(spese, [], '2027', () => ''));
    expect(impronta(a)).toBe(impronta({ ...a, chiave: 'altra' }));
    expect(impronta(a)).not.toBe(impronta(preparaInvio('segreto-1234', '2027', [], [])));
    expect(Object.keys(a.schede)).toEqual(['Spese fatturate', 'Spese extra fattura']);
  });
  it('indirizzo dell\'app web di Apps Script', () => {
    expect(controllaIndirizzo(' https://script.google.com/macros/s/AKfy_c-9/exec ')).toBe('https://script.google.com/macros/s/AKfy_c-9/exec');
    expect(() => controllaIndirizzo('https://docs.google.com/spreadsheets/d/x')).toThrow(ErroreFoglio);
    expect(() => controllaIndirizzo('https://script.google.com/macros/s/x/dev')).toThrow('/exec');
  });
  it('risposta dello script', () => {
    expect(leggiRisposta('{"ok":true,"righe":{"Spese fatturate":3}}')).toEqual({ 'Spese fatturate': 3 });
    expect(leggiRisposta('{"ok":true}')).toEqual({});
    expect(() => leggiRisposta('{"ok":false,"errore":"chiave"}')).toThrow('versione vecchia');
    expect(() => leggiRisposta('{"ok":false,"errore":"chiave","versione":3}')).toThrow('azzeraChiave');
    expect(() => leggiRisposta('{"ok":false,"errore":"anno mancante"}')).toThrow('anno mancante');
    expect(() => leggiRisposta('{"ok":false}')).toThrow('rifiutato i dati.');
    expect(() => leggiRisposta('<html>accedi</html>')).toThrow('controlla l\'indirizzo');
  });
});

describe('scheda «Incassi» (cassa senza IVA)', () => {
  const K = { prodotto: 'k', descrizione: 'Kebab', quantita: 2, centesimi: 1200, aliquota: '10' as const };
  const A = { descrizione: 'Acqua', quantita: 1, centesimi: 150, aliquota: '22' as const };
  const v = (id: string, giorno: string, o: { evento?: string; ambiente?: 'agenzia' | 'simulatore'; righe?: (typeof K | typeof A)[] } = {}) =>
    scontrinoVendita({ idtrx: id, progressivo: `P${id}`, righe: o.righe ?? [K, A], pagamento: 'contanti', ambiente: o.ambiente ?? 'agenzia', cassa: 'Furgone', giorno, evento: o.evento ?? 'ev1' });

  it('una riga per giorno ed evento, aliquote sommate, solo scontrini veri, annullati esclusi', () => {
    const sbagliato = v('3', '2027-06-13');
    const annullo = scontrinoAnnullo(sbagliato, { idtrx: '4', progressivo: 'P4', cassa: 'Furgone', giorno: '2027-06-14' });
    const scontrini = [
      v('1', '2027-06-13'), v('2', '2027-06-13', { righe: [K] }), sbagliato, annullo,
      v('5', '2027-06-13', { evento: 'ev2', righe: [A] }), v('6', '2027-06-14', { ambiente: 'simulatore' }), v('7', '2026-12-31'),
    ];
    const r = righeIncassi(scontrini, '2027', (id) => (id === 'ev1' ? 'Festival X' : 'Mercato Y'));
    // 13/6 Festival X: kebab 2×12 ×2 scontrini = 48 € (netto 4800/1,1 = 4364 cent) + acqua 1,50 (netto 150/1,22 = 123 cent)
    expect(r).toEqual([
      ['2027-06-13', 'Festival X', 49.5, 49.5 - 44.87, 44.87, 'Cassa (app)', '2027-06-13|ev1'],
      ['2027-06-13', 'Mercato Y', 1.5, 0.27, 1.23, 'Cassa (app)', '2027-06-13|ev2'],
    ].map((x) => x.map((y) => (typeof y === 'number' ? expect.closeTo(y, 2) : y))));
    expect(INTESTAZIONE_INCASSI).toHaveLength(r[0]!.length);
  });

  it('nell\'invio solo se c\'è; l\'impronta cambia con gli incassi', () => {
    expect(Object.keys(preparaInvio('k', '2027', [], []).schede)).not.toContain(SCHEDA_INCASSI);
    const i = preparaInvio('k', '2027', [], [], [['2027-06-13', 'X', 10, 0.91, 9.09, 'Cassa (app)', 'a']]);
    expect(i.schede[SCHEDA_INCASSI]).toHaveLength(1);
    expect(impronta(i)).not.toBe(impronta(preparaInvio('k', '2027', [], [], [])));
  });

  it('errori del collegamento spiegati', () => {
    expect(erroreHttp(403).message).toContain('Chiunque');
    expect(erroreHttp(401).message).toContain('Chiunque');
    expect(erroreHttp(404).message).toContain('/exec');
    expect(erroreHttp(500).message).toContain('500');
    expect(() => leggiRisposta('<!DOCTYPE html><html>Accedi</html>')).toThrow('Chiunque');
  });
});
