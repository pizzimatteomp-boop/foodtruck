import { describe, expect, it } from 'vitest';
import type { Acquisto } from '../foodcost/modello';
import type { DocFattura } from '../fatture/piano';
import { controllaIndirizzo, ErroreFoglio, impronta, INTESTAZIONE, leggiRisposta, preparaInvio, righeExtra, righeFatturate } from './foglio';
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
    expect(() => leggiRisposta('{"ok":false,"errore":"chiave"}')).toThrow('Chiave sbagliata');
    expect(() => leggiRisposta('{"ok":false,"errore":"anno mancante"}')).toThrow('anno mancante');
    expect(() => leggiRisposta('{"ok":false}')).toThrow('rifiutato i dati.');
    expect(() => leggiRisposta('<html>accedi</html>')).toThrow('controlla l\'indirizzo');
  });
});
