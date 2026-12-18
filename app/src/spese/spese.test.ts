import { describe, expect, it } from 'vitest';
import {
  aliquotaProposta, CATEGORIE, csvSpese, delPeriodo, ErroreSpesa, giorniDelMese, leggiImporto, moduloDa, moduloVuoto, preparaSpesa, riepilogo, scorporo, type Spesa,
} from './spese';

const OGGI = '2026-12-18';
const modulo = (extra: Partial<ReturnType<typeof moduloVuoto>> = {}) => ({
  ...moduloVuoto(OGGI), importo: '45,30', categoria: 'logistica', voce: 'Carburante', descrizione: 'Gasolio per Santa Sofia', ...extra,
});

describe('categorie', () => {
  it('ogni voce del piano compare una volta sola', () => {
    const voci = CATEGORIE.flatMap((c) => c.voci);
    expect(new Set(voci).size).toBe(voci.length);
    expect(CATEGORIE.every((c) => c.voci.length > 0)).toBe(true);
  });
});

describe('importo scritto a mano', () => {
  it('virgola, punto delle migliaia, simbolo dell\'euro', () => {
    expect(leggiImporto('12,5')).toBe(12.5);
    expect(leggiImporto('1.234,50')).toBe(1234.5);
    expect(leggiImporto('8.5')).toBe(8.5);
    expect(leggiImporto(' 20 € ')).toBe(20);
    expect(leggiImporto('dieci')).toBeNaN();
    expect(leggiImporto('-3')).toBeNaN();
  });
});

describe('preparaSpesa', () => {
  it('spesa completa: arrotondata ai centesimi, campi vuoti tolti', () => {
    expect(preparaSpesa(modulo({ importo: '45,305' }), OGGI)).toEqual({
      giorno: OGGI, importo: 45.31, aliquota: 22, categoria: 'logistica', voce: 'Carburante', descrizione: 'Gasolio per Santa Sofia', pagamento: 'contanti',
    });
    expect(preparaSpesa(modulo({ persona: ' Jack ', evento: 'ev1', pagamento: 'anticipata' }), OGGI))
      .toMatchObject({ persona: 'Jack', evento: 'ev1', pagamento: 'anticipata' });
  });
  it('categoria con una sola voce: la voce si mette da sola', () => {
    expect(preparaSpesa(modulo({ categoria: 'packaging', voce: '' }), OGGI)).toMatchObject({ voce: 'Packaging' });
  });
  it.each([
    [{ importo: '' }, 'quanto hai speso'],
    [{ importo: '0' }, 'quanto hai speso'],
    [{ importo: '200000' }, 'troppo alto'],
    [{ categoria: '' }, 'categoria'],
    [{ voce: '' }, 'voce'],
    [{ voce: 'Utenze' }, 'Voce non prevista'],
    [{ descrizione: '  ' }, 'descrizione'],
    [{ descrizione: 'x'.repeat(201) }, 'troppo lunga'],
    [{ persona: 'x'.repeat(81) }, 'Nome troppo lungo'],
    [{ giorno: '2026-12-19' }, 'futuro'],
    [{ giorno: '18/12/2026' }, 'Data'],
    [{ pagamento: 'assegno' }, 'come hai pagato'],
    [{ aliquota: '21' }, 'IVA'],
    [{ aliquota: '' }, 'IVA'],
  ])('rifiuta %j', (extra, messaggio) => {
    expect(() => preparaSpesa(modulo(extra), OGGI)).toThrow(ErroreSpesa);
    expect(() => preparaSpesa(modulo(extra), OGGI)).toThrow(messaggio);
  });
  it('si riapre per correggere con gli stessi valori', () => {
    const d = preparaSpesa(modulo({ persona: 'Ele', evento: 'ev1' }), OGGI);
    expect(preparaSpesa(moduloDa({ ...d, id: 'x' }), OGGI)).toEqual(d);
  });
});

const spese: Spesa[] = [
  { id: '1', giorno: '2026-08-16', importo: 300, aliquota: 0, categoria: 'personale', voce: 'Personale (compensi team)', descrizione: 'Ele Santa Sofia', pagamento: 'contanti', persona: 'Elena' },
  { id: '2', giorno: '2026-08-16', importo: 58, aliquota: 22, categoria: 'logistica', voce: 'Autostrada', descrizione: 'Pedaggio; "andata"', pagamento: 'anticipata', persona: 'Jack', evento: 'ev1' },
  { id: '3', giorno: '2026-08-12', importo: 0.1, aliquota: 22, categoria: 'logistica', voce: 'Carburante', descrizione: 'a', pagamento: 'carta' },
  { id: '4', giorno: '2026-08-13', importo: 0.2, aliquota: 22, categoria: 'logistica', voce: 'Carburante', descrizione: 'b', pagamento: 'carta' },
  { id: '5', giorno: '2026-08-14', importo: 13.6, aliquota: 10, categoria: 'logistica', voce: 'Vitto', descrizione: 'Merenda', pagamento: 'contanti' },
  { id: '6', giorno: '2026-09-01', importo: 100, aliquota: 0, categoria: 'capannone', voce: 'Affitto capannone e deposito', descrizione: 'Settembre', pagamento: 'bonifico' },
  { id: '7', giorno: '2026-08-20', importo: 5, aliquota: 0, categoria: 'logistica', voce: 'Voce tolta', descrizione: 'vecchia', pagamento: 'contanti' },
];

describe('periodo e riepilogo', () => {
  it('giorni del mese, anche febbraio bisestile', () => {
    expect(giorniDelMese('2026-08')).toEqual({ dal: '2026-08-01', al: '2026-08-31' });
    expect(giorniDelMese('2028-02')).toEqual({ dal: '2028-02-01', al: '2028-02-29' });
  });
  it('solo le spese del periodo, dalla più recente', () => {
    expect(delPeriodo(spese, '2026-08-01', '2026-08-31').map((s) => s.id)).toEqual(['7', '1', '2', '5', '4', '3']);
  });
  it('totali per categoria e voce senza errori di arrotondamento, nell\'ordine delle categorie e delle voci', () => {
    const r = riepilogo(delPeriodo(spese, '2026-08-01', '2026-08-31'));
    expect(r.totale).toBe(376.9);
    expect(r.netto).toBe(365.14);
    expect(r.numero).toBe(6);
    expect(r.perCategoria.map((c) => [c.categoria, c.totale, c.numero])).toEqual([['logistica', 76.9, 5], ['personale', 300, 1]]);
    expect(r.perCategoria[0]!.voci).toEqual([
      { voce: 'Carburante', totale: 0.3 }, { voce: 'Autostrada', totale: 58 }, { voce: 'Vitto', totale: 13.6 }, { voce: 'Voce tolta', totale: 5 },
    ]);
  });
});

describe('IVA da scorporare', () => {
  it('netto arrotondato al centesimo, IVA = pagato − netto', () => {
    expect(scorporo({ importo: 100, aliquota: 22 })).toEqual({ netto: 8197, iva: 1803 });
    expect(scorporo({ importo: 13.6, aliquota: 10 })).toEqual({ netto: 1236, iva: 124 });
    expect(scorporo({ importo: 300, aliquota: 0 })).toEqual({ netto: 30000, iva: 0 });
  });
  it('aliquota proposta dalla voce', () => {
    expect(aliquotaProposta('Carburante')).toBe(22);
    expect(aliquotaProposta('Vitto')).toBe(10);
    expect(aliquotaProposta('Personale (compensi team)')).toBe(0);
    expect(aliquotaProposta('Burocrazia (PEC, SCIA, bolli)')).toBe(0);
    expect(aliquotaProposta('Materia prima')).toBe(10);
  });
});

describe('CSV', () => {
  it('una riga per spesa in ordine di data, virgola decimale, testo con ; tra virgolette, nome dell\'evento', () => {
    const csv = csvSpese(spese.slice(0, 2), (id) => (id === 'ev1' ? 'Santa Sofia' : '?'));
    expect(csv.startsWith('\uFEFFData;Categoria;Voce;Descrizione;Pagato (€);Aliquota IVA;IVA (€);Importo netto (€);Pagamento;Persona;Evento;Fonte\r\n')).toBe(true);
    const righe = csv.trim().split('\r\n');
    expect(righe[1]).toBe('16/08/2026;Personale;Personale (compensi team);Ele Santa Sofia;300,00;0%;0,00;300,00;Contanti;Elena;;Spese senza fattura (app)');
    expect(righe[2]).toBe('16/08/2026;Logistica eventi;Autostrada;"Pedaggio; ""andata""";58,00;22%;10,46;47,54;Anticipata da qualcuno del team;Jack;Santa Sofia;Spese senza fattura (app)');
  });
});
