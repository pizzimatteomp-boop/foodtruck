import { describe, expect, it } from 'vitest';
import { scontrinoAnnullo, scontrinoVendita } from '../cassa/archivio';
import { preparaMovimenti } from '../cassa/movimenti';
import { pdfA4 } from '../cassa/pdf';
import type { Costi } from './resoconto';
import { casseDelPeriodo, COLONNE_A4, csvReport, descriviPeriodo, nomeFileReport, periodo, report, righeReport } from './report';

const K = { prodotto: 'k', descrizione: 'Kebab', quantita: 1, centesimi: 1200, aliquota: '10' as const };
const COSTI: Costi = new Map([['k', { costo: 3, completo: true, nome: 'Kebab' }]]);
const v = (id: string, giorno: string, o: Partial<{ cassa: string; evento: string; ambiente: 'simulatore' | 'agenzia'; pagamento: 'contanti' | 'elettronico'; righe: typeof K[] }> = {}) =>
  scontrinoVendita({ idtrx: id, progressivo: `P${id}`, righe: o.righe ?? [K], pagamento: o.pagamento ?? 'contanti', ambiente: o.ambiente ?? 'agenzia', cassa: o.cassa ?? 'Furgone', giorno, evento: o.evento ?? 'ev1' });

describe('report per periodo', () => {
  it('periodi: oggi, ieri, settimana dal lunedì, mese, anno, dal–al', () => {
    // 18/12/2026 è un venerdì
    expect(periodo('oggi', '2026-12-18')).toEqual({ dal: '2026-12-18', al: '2026-12-18' });
    expect(periodo('ieri', '2026-12-18')).toEqual({ dal: '2026-12-17', al: '2026-12-17' });
    expect(periodo('ieri', '2027-01-01')).toEqual({ dal: '2026-12-31', al: '2026-12-31' });
    expect(periodo('settimana', '2026-12-18')).toEqual({ dal: '2026-12-14', al: '2026-12-18' });
    expect(periodo('settimana', '2026-12-20')).toEqual({ dal: '2026-12-14', al: '2026-12-20' }); // domenica
    expect(periodo('settimana', '2026-12-14')).toEqual({ dal: '2026-12-14', al: '2026-12-14' }); // lunedì
    expect(periodo('mese', '2026-12-18')).toEqual({ dal: '2026-12-01', al: '2026-12-18' });
    expect(periodo('anno', '2026-12-18')).toEqual({ dal: '2026-01-01', al: '2026-12-18' });
    expect(periodo('scelto', '2026-12-18', { dal: '2026-11-01', al: '2026-11-30' })).toEqual({ dal: '2026-11-01', al: '2026-11-30' });
    expect(periodo('scelto', '2026-12-18', { dal: '2026-11-30', al: '2026-11-01' })).toEqual({ dal: '2026-11-01', al: '2026-11-30' });
    expect(periodo('scelto', '2026-12-18', { dal: '2026-11-05' })).toEqual({ dal: '2026-11-05', al: '2026-11-05' });
    expect(periodo('scelto', '2026-12-18', { dal: '' })).toBeNull();
    expect(periodo('scelto', '2026-12-18')).toBeNull();
    expect(descriviPeriodo({ dal: '2026-12-01', al: '2026-12-18' })).toBe('dal 01/12/2026 al 18/12/2026');
    expect(descriviPeriodo({ dal: '2026-12-18', al: '2026-12-18' })).toBe('18/12/2026');
    expect(nomeFileReport({ dal: '2026-12-01', al: '2026-12-18' }, 'pdf')).toBe('vegman-report-2026-12-01_2026-12-18.pdf');
    expect(nomeFileReport({ dal: '2026-12-18', al: '2026-12-18' }, 'csv')).toBe('vegman-report-2026-12-18.csv');
  });

  it('solo scontrini veri del periodo, filtri per evento e cassa, annulli anche di altri giorni o casse', () => {
    const a = v('1', '2026-12-05');
    const b = v('2', '2026-12-06', { cassa: 'Banco', pagamento: 'elettronico', righe: [{ ...K, quantita: 2 }, { descrizione: 'Acqua', quantita: 1, centesimi: 150, aliquota: '22' } as never] });
    const c = v('3', '2026-12-12', { evento: 'ev2' });
    const fuori = v('4', '2026-11-30');
    const prova = v('5', '2026-12-05', { ambiente: 'simulatore' });
    const annullata = v('6', '2026-12-05');
    const annullo = scontrinoAnnullo(annullata, { idtrx: '7', progressivo: 'P7', cassa: 'Banco', giorno: '2027-01-02' });
    const mov = [
      ...preparaMovimenti([K], { tipo: 'omaggio', evento: 'ev1', cassa: 'Furgone', giorno: '2026-12-05', gruppo: 'g' }),
      ...preparaMovimenti([K], { tipo: 'scarto', evento: 'ev1', cassa: 'Furgone', giorno: '2026-11-01', gruppo: 'h' }),
    ];
    const tutti = [a, b, c, fuori, prova, annullata, annullo];
    const dicembre = { dal: '2026-12-01', al: '2026-12-31' };
    const r = report(tutti, mov, COSTI, dicembre);
    expect(r).toMatchObject({ prova: false, scontrini: 3, annullati: 1, contanti: 2400, carta: 2550, incasso: 4950 });
    expect(r.perAliquota).toEqual([
      { aliquota: '10', lordo: 4800, netto: 4364, iva: 436 },
      { aliquota: '22', lordo: 150, netto: 123, iva: 27 },
    ]);
    expect(r.perEvento).toEqual([{ evento: 'ev1', incasso: 3750, scontrini: 2 }, { evento: 'ev2', incasso: 1200, scontrini: 1 }]);
    expect(r.senzaIncasso.map((m) => m.tipo)).toEqual(['omaggio']);
    expect(report(tutti, mov, COSTI, { ...dicembre, evento: 'ev1', cassa: 'Furgone' })).toMatchObject({ scontrini: 1, annullati: 1, incasso: 1200 });
    expect(report(tutti, mov, COSTI, { ...dicembre, cassa: 'Banco' }).senzaIncasso).toEqual([]);
    // senza scontrini veri: niente, e non si ripiega sulle prove
    expect(report([prova], [], COSTI, dicembre)).toMatchObject({ prova: false, scontrini: 0, incasso: 0 });
    expect(casseDelPeriodo(tutti, dicembre)).toEqual(['Banco', 'Furgone']);
    expect(casseDelPeriodo(tutti, { ...dicembre, evento: 'ev2' })).toEqual(['Furgone']);
  });

  it('CSV per Excel e PDF A4', () => {
    const r = report([v('1', '2026-12-05'), v('2', '2026-12-06', { evento: 'ev2', cassa: 'Banco; 2' })], [], COSTI, { dal: '2026-12-01', al: '2026-12-31' });
    const nome = (id: string) => (id === 'ev1' ? 'Sagra "del" porco' : 'Fiera');
    const i = { periodo: { dal: '2026-12-01', al: '2026-12-31' }, evento: 'Sagra', cassa: 'Furgone' };
    const csv = csvReport(r, i, nome);
    expect(csv.startsWith('\uFEFFReport VegMan;dal 01/12/2026 al 31/12/2026;evento Sagra · cassa Furgone\r\n')).toBe(true);
    expect(csv).toContain('\r\nIncasso;24,00\r\n');
    expect(csv).toContain('\r\n10%;24,00;21,82;2,18\r\n');
    expect(csv).toContain('\r\nKebab;2;24,00;21,82;6,00\r\n');
    expect(csv).toContain('\r\n"Sagra ""del"" porco";1;12,00\r\n');
    expect(csv).toContain('\r\n"Banco; 2";1;12,00\r\n');
    expect(csvReport(r, { periodo: i.periodo }, nome)).toContain('tutti gli eventi · tutte le casse');

    const righe = righeReport(r, i, nome);
    expect(righe.every((x) => x.testo.length <= COLONNE_A4)).toBe(true);
    expect(righe.map((x) => x.testo)).toContain('Food cost..................... ' + '27,5%'.padStart(16));
    // tante righe → più pagine
    const lunghe = Array.from({ length: 150 }, (_, n) => ({ testo: `riga ${n} €`, grassetto: false, grande: n === 0 }));
    const pdf = new TextDecoder('latin1').decode(pdfA4(lunghe, 'Report'));
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain('/Count 3');
    expect(pdf).toContain('(Pagina 3 di 3)');
    expect(new TextDecoder('latin1').decode(pdfA4(righe, 'Report'))).toContain('/Count 1');
  });
});
