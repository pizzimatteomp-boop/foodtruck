import { describe, expect, it } from 'vitest';
import type { Prodotto } from '../foodcost/modello';
import type { VoceMagazzino } from '../magazzino/inventario';
import {
  daCaricare, daProdurre, menuIniziale, numeroPrevisione, percentualiEffettive, pezziPrevisti, pianoDiCarico, previsioneDiBase,
  quoteProdotto, stimaReale, testoManca, venditePerEvento,
} from './carico';

// Dati inventati.
const prodotto = (p: Partial<Prodotto> & Pick<Prodotto, 'id' | 'nome'>): Prodotto => ({ tipo: 'vendibile', gruppo: '', prezzo: 0, resa: { quantita: 1, unita: 'pz' }, ricetta: [], quotaVendite: 0, ...p });
const mayo = prodotto({ id: 'mayo', nome: 'Mayo', tipo: 'semilavorato', resa: { quantita: 1000, unita: 'g' }, ricetta: [{ tipo: 'ingrediente', id: 'olio', quantita: 800 }] });
const kebab = prodotto({ id: 'kebab', nome: 'Kebab', prezzo: 12, quotaVendite: 34.5, ricetta: [
  { tipo: 'ingrediente', id: 'pane', quantita: 1 }, { tipo: 'prodotto', id: 'mayo', quantita: 30 }, { tipo: 'ingrediente', id: 'vaschetta', quantita: 1 },
] } as never);
const patate = prodotto({ id: 'patate', nome: 'Patate', prezzo: 5, quotaVendite: 14.7, ricetta: [{ tipo: 'ingrediente', id: 'patate', quantita: 250 }, { tipo: 'ingrediente', id: 'vaschetta', quantita: 1 }] });
const tempeh = prodotto({ id: 'tempeh', nome: 'Tempeh', prezzo: 10, ricetta: [{ tipo: 'ingrediente', id: 'tempeh', quantita: 1 }] });
const prodotti = [mayo, kebab, patate, tempeh];
const voce = (v: Partial<VoceMagazzino> & Pick<VoceMagazzino, 'chiave' | 'nome' | 'sezione' | 'unita'>): VoceMagazzino => ({ tipo: 'ingrediente', id: v.chiave.split('-')[1]!, conta: null, ...v });
const voci = [
  voce({ chiave: 'ingrediente-pane', nome: 'Pane', sezione: 'alimentare', unita: 'pz', conta: { nome: 'buste', quantita: 50 } }),
  voce({ chiave: 'ingrediente-patate', nome: 'Patate', sezione: 'alimentare', unita: 'g', conta: { nome: 'sacchi', quantita: 5000 } }),
  voce({ chiave: 'ingrediente-tempeh', nome: 'Tempeh', sezione: 'alimentare', unita: 'pz' }),
  voce({ chiave: 'ingrediente-vaschetta', nome: 'Vaschette', sezione: 'packaging', unita: 'pz' }),
  voce({ chiave: 'semilavorato-mayo', nome: 'Mayo', sezione: 'semilavorato', unita: 'g', tipo: 'semilavorato', conta: { nome: 'buste', quantita: 1000 } }),
];

describe('previsione dell\'evento', () => {
  it('valori di base: salvati, altrimenti la quota delle vendite del prodotto (solo vendibili)', () => {
    expect(previsioneDiBase(prodotti)).toEqual({ kebab: { modo: '%', valore: 34.5 }, patate: { modo: '%', valore: 14.7 }, tempeh: { modo: '%', valore: 0 } });
    expect(previsioneDiBase(prodotti, { tempeh: { modo: 'pz', valore: 60 } }).tempeh).toEqual({ modo: 'pz', valore: 60 });
  });

  it('numeri scritti a mano', () => {
    expect(numeroPrevisione('23,5', 'x')).toBe(23.5);
    expect(numeroPrevisione('', 'x')).toBe(0);
    expect(() => numeroPrevisione('-1', 'Fatturato')).toThrow('Fatturato');
    expect(() => numeroPrevisione('120', '%', 100)).toThrow('%');
  });

  it('pezzi: % del fatturato / prezzo × scorta, arrotondati in su; pezzi fissi senza scorta', () => {
    // pesi 69 e 131 = 34,5% e 65,5% (le % fanno sempre 100)
    const prev = { kebab: { modo: '%' as const, valore: 69 }, patate: { modo: '%' as const, valore: 131 }, tempeh: { modo: 'pz' as const, valore: 60 } };
    const p = pezziPrevisti(prodotti, prev, 3000, 15);
    // kebab: 3000×34,5% = 1035 € / 12 = 86,25 × 1,15 = 99,19 → 100; patate: 1965 € / 5 = 393 × 1,15 = 451,95 → 452
    expect(p).toEqual([
      { id: 'patate', nome: 'Patate', modo: '%', pezzi: 452, incasso: 1965 },
      { id: 'kebab', nome: 'Kebab', modo: '%', pezzi: 100, incasso: 1035 },
      { id: 'tempeh', nome: 'Tempeh', modo: 'pz', pezzi: 60, incasso: 600 },
    ]);
    expect(pezziPrevisti(prodotti, prev, 0, 15).map((x) => x.id)).toEqual(['tempeh']);
    expect(pezziPrevisti([{ ...kebab, prezzo: 0 }], prev, 3000, 0)).toEqual([]);
    expect(pezziPrevisti(prodotti, { kebab: { modo: '%', valore: 0 } }, 3000, 0)).toEqual([]);
    // solo i prodotti in menu all'evento: il kebab da solo vale il 100%
    expect(pezziPrevisti(prodotti, prev, 3000, 0, ['kebab', 'tempeh']).map((x) => [x.id, x.pezzi, x.incasso])).toEqual([['kebab', 250, 3000], ['tempeh', 60, 600]]);
    expect(pezziPrevisti(prodotti, prev, 3000, 0, [])).toEqual([]);
  });

  it('prodotti in menu all\'evento e % che fanno sempre 100', () => {
    const conMenu = [mayo, { ...kebab, inMenu: true }, patate, { ...tempeh, inMenu: true }];
    expect(menuIniziale(conMenu)).toEqual(['kebab', 'tempeh']);
    expect(menuIniziale(conMenu, { voci: { patate: { modo: '%', valore: 10 }, kebab: { modo: '%', valore: 0 } } })).toEqual(['patate']);
    expect(menuIniziale(conMenu, { voci: {}, menu: ['patate', 'sparito', 'mayo'] })).toEqual(['patate']);
    const prev = { kebab: { modo: '%' as const, valore: 30 }, patate: { modo: '%' as const, valore: 10 }, tempeh: { modo: 'pz' as const, valore: 60 }, x: { modo: '%' as const, valore: 0 } };
    expect(percentualiEffettive(prev)).toEqual({ kebab: 75, patate: 25 });
    expect(percentualiEffettive(prev, ['kebab', 'tempeh'])).toEqual({ kebab: 100 });
    expect(percentualiEffettive(prev, new Set<string>())).toEqual({});
  });

  it('come cambiano le %: vendite per evento, quote e stima dagli ultimi eventi', () => {
    const v = (evento: string, idtrx: string, righe: { prodotto?: string; quantita: number; prezzo: number }[]) => ({ tipo: 'V' as const, evento, idtrx, righe });
    const scontrini = [
      v('e1', '1', [{ prodotto: 'kebab', quantita: 6, prezzo: 10 }, { prodotto: 'patate', quantita: 8, prezzo: 5 }]), // 60 + 40
      v('e2', '2', [{ prodotto: 'kebab', quantita: 15, prezzo: 10 }, { prodotto: 'tempeh', quantita: 5, prezzo: 10 }, { quantita: 1, prezzo: 99 }]), // 150 + 50
      v('e2', '3', [{ prodotto: 'patate', quantita: 100, prezzo: 5 }]),
      { tipo: 'A' as const, evento: 'e2', idtrx: '4', idtrxOriginale: '3', righe: [] },
      v('e3', '5', []),
    ];
    const eventi = [{ id: 'e2', nome: 'Fiera', dal: '2026-12-10' }, { id: 'e1', nome: 'Sagra', dal: '2026-11-01' }, { id: 'e3', nome: 'Vuoto', dal: '2026-12-12' }];
    const storia = venditePerEvento(scontrini as never, eventi);
    expect(storia).toEqual([
      { evento: 'e1', nome: 'Sagra', dal: '2026-11-01', totale: 100, incassi: { kebab: 60, patate: 40 } },
      { evento: 'e2', nome: 'Fiera', dal: '2026-12-10', totale: 200, incassi: { kebab: 150, tempeh: 50 } },
    ]);
    expect(quoteProdotto(storia, 'kebab')).toEqual([60, 75]);
    expect(quoteProdotto(storia, 'tempeh')).toEqual([null, 25]);
    // kebab: 210/300 = 70%; patate solo dove c'era: 40/100 = 40%; tempeh 50/200 = 25%
    expect(stimaReale(storia)).toEqual({ kebab: 70, patate: 40, tempeh: 25 });
    expect(stimaReale(storia, 1)).toEqual({ kebab: 75, tempeh: 25 });
    expect(stimaReale([])).toBeNull();
  });

  it('piano di carico: ricette scomposte, semilavorati pronti, confezioni in su, confronto con lo stock', () => {
    const stock = new Map<string, number | null>([['ingrediente-pane', 120], ['ingrediente-patate', 30000], ['semilavorato-mayo', 1000], ['ingrediente-vaschetta', null]]);
    const r = pianoDiCarico([{ id: 'kebab', pezzi: 100 }, { id: 'patate', pezzi: 102 }, { id: 'tempeh', pezzi: 60 }], prodotti, voci, stock);
    expect(r.map((x) => [x.nome, x.quantita, x.confezioni, x.manca])).toEqual([
      ['Pane', 100, 2, 0], ['Patate', 25500, 6, 0], ['Tempeh', 60, null, null],
      ['Mayo', 3000, 3, 2000],
      ['Vaschette', 202, null, null],
    ]);
    // l'olio della Mayo non si carica: la Mayo va pronta
    expect(r.some((x) => x.chiave === 'ingrediente-olio')).toBe(false);
    expect(daCaricare(r[1]!)).toBe('6 sacchi (25,5 kg)');
    expect(daCaricare(r[4]!)).toBe('202 pz');
    expect(testoManca(r[3]!)).toBe('da produrre: 2 buste');
    expect(testoManca(r[0]!)).toBe('');
    expect(testoManca(r[2]!)).toBe('stock non contato');
    expect(testoManca({ ...r[0]!, manca: 30, confezione: null })).toBe('da comprare: 30 pz');
  });


  it('lista di produzione: semilavorati mancanti negli eventi non finiti, meno quanto prodotto dopo il piano', () => {
    const riga = (manca: number | null) => ({ chiave: 'semilavorato-mayo', nome: 'Mayo', unita: 'g', sezione: 'semilavorato' as const, manca });
    const carichi = [
      { evento: 'Fiera B', dal: '2026-11-25', al: '2026-11-26', preparatoMs: 100, righe: [riga(1000)] },
      { evento: 'Fiera A', dal: '2026-11-20', al: '2026-11-22', preparatoMs: 100, righe: [riga(2000), { ...riga(500), chiave: 'ingrediente-olio', sezione: 'alimentare' as const }] },
      { evento: 'Passata', dal: '2026-11-01', al: '2026-11-02', preparatoMs: 100, righe: [riga(700)] },
      { evento: 'Fiera C', dal: '2026-11-28', al: '2026-11-28', preparatoMs: 100, righe: [riga(0), riga(null)] },
    ];
    const prod = [{ prodotto: 'mayo', quantita: 1500, ms: 200 }, { prodotto: 'mayo', quantita: 900, ms: 50 }, { prodotto: 'altro', quantita: 5000, ms: 300 }];
    expect(daProdurre(carichi, prod, '2026-11-13')).toEqual([
      { id: 'mayo', nome: 'Mayo', unita: 'g', evento: 'Fiera A', dal: '2026-11-20', serve: 2000, fatto: 1500, resta: 500 },
      { id: 'mayo', nome: 'Mayo', unita: 'g', evento: 'Fiera B', dal: '2026-11-25', serve: 1000, fatto: 0, resta: 1000 },
    ]);
    expect(daProdurre(carichi, [{ prodotto: 'mayo', quantita: 5000, ms: 200 }], '2026-11-13')).toEqual([]);
  });
});

describe('pezziInsieme (carico per più eventi)', () => {
  it('somma i pezzi di ogni evento con la sua previsione; segnala chi non ce l\'ha', async () => {
    const { pezziInsieme } = await import('./carico');
    const prodotti = [
      { id: 'k', nome: 'Kebab', tipo: 'vendibile', prezzo: 10, quotaVendite: 0, resa: { quantita: 1, unita: 'pz' }, ricetta: [], gruppo: '' },
      { id: 't', nome: 'Tempeh', tipo: 'vendibile', prezzo: 8, quotaVendite: 0, resa: { quantita: 1, unita: 'pz' }, ricetta: [], gruppo: '' },
    ] as never;
    const base = { k: { modo: '%', valore: 50 }, t: { modo: 'pz', valore: 60 } } as const;
    const r = pezziInsieme(prodotti, base, [
      { nome: 'Sabato', previsione: { fatturato: 1000, scorta: 0, voci: {} } },
      { nome: 'Domenica', previsione: { fatturato: 2000, scorta: 10, voci: { t: { modo: 'pz', valore: 20 } } } },
      { nome: 'Lunedì', previsione: null },
      { nome: 'Venerdì', previsione: { fatturato: 500, scorta: 0, voci: {}, menu: ['t'] } },
    ]);
    // il kebab è l'unico a % → vale il 100%. Sabato: 1000/10 = 100, tempeh 60 fissi; Domenica: 2000/10×1,1 = 220, tempeh 20;
    // Venerdì: solo tempeh in menu (60)
    const somma = (id: string) => r.pezzi.filter((p) => p.id === id).reduce((t, p) => t + p.pezzi, 0);
    expect(somma('k')).toBe(320);
    expect(somma('t')).toBe(140);
    expect(r.senza).toEqual(['Lunedì']);
  });
});

describe('id del carico unico', () => {
  it('stesso ordine del salvataggio e lettura degli eventi', async () => {
    const { idInsieme, eventiDiInsieme } = await import('./carico');
    const id = idInsieme([{ id: 'B2', dal: '2026-11-22', nome: 'Domenica' }, { id: 'A1', dal: '2026-11-21', nome: 'Sabato' }]);
    expect(id).toBe('insieme-A1-B2');
    expect(eventiDiInsieme(id)).toEqual(['A1', 'B2']);
    expect(eventiDiInsieme('A1')).toBeNull();
  });
});

describe('semilavorati fatti in fiera (🔥 nel Carico)', () => {
  // la Mayo si fa con olio (800 g per 1000 g); l'olio serve anche alle patate fritte
  const patateOlio = prodotto({ id: 'patate', nome: 'Patate', prezzo: 5, ricetta: [{ tipo: 'ingrediente', id: 'patate', quantita: 250 }, { tipo: 'ingrediente', id: 'olio', quantita: 50 }] });
  const conOlio = [mayo, kebab, patateOlio];
  const vociOlio = [...voci, voce({ chiave: 'ingrediente-olio', nome: 'Olio', sezione: 'alimentare', unita: 'g', conta: { nome: 'taniche', quantita: 10000 } })];
  const stock = new Map<string, number | null>([['ingrediente-olio', 4000]]);

  it('il piano tiene gli ingredienti di ogni semilavorato, per la sua quantità', async () => {
    const r = pianoDiCarico([{ id: 'kebab', pezzi: 100 }, { id: 'patate', pezzi: 10 }], conOlio, vociOlio, stock);
    const m = r.find((x) => x.chiave === 'semilavorato-mayo')!;
    expect(m.quantita).toBe(3000);
    expect(m.ingredienti).toEqual([expect.objectContaining({ chiave: 'ingrediente-olio', quantita: 2400 })]);
    expect(r.find((x) => x.chiave === 'ingrediente-olio')!.ingredienti).toBeUndefined();
  });

  it('scelto «in fiera»: gli ingredienti si sommano alle voci già presenti (una riga sola), manca e confezioni rifatti', async () => {
    const { caricoVisto } = await import('./carico');
    const r = pianoDiCarico([{ id: 'kebab', pezzi: 100 }, { id: 'patate', pezzi: 10 }], conOlio, vociOlio, stock);
    const senza = caricoVisto(r, []);
    expect(senza.find((x) => x.chiave === 'ingrediente-olio')).toMatchObject({ quantita: 500, manca: 0, perFiera: [] });
    const v = caricoVisto(r, ['semilavorato-mayo']);
    expect(v.filter((x) => x.chiave === 'ingrediente-olio')).toHaveLength(1);
    expect(v.find((x) => x.chiave === 'ingrediente-olio')).toMatchObject({ quantita: 2900, confezioni: 1, manca: 0, perFiera: [{ nome: 'Mayo', quantita: 2400 }] });
    expect(v.find((x) => x.chiave === 'semilavorato-mayo')).toMatchObject({ inFiera: true });
    // con meno olio in magazzino: manca sul totale
    const poco = caricoVisto(pianoDiCarico([{ id: 'kebab', pezzi: 100 }, { id: 'patate', pezzi: 10 }], conOlio, vociOlio, new Map([['ingrediente-olio', 1000]])), ['semilavorato-mayo']);
    expect(poco.find((x) => x.chiave === 'ingrediente-olio')!.manca).toBe(1900);
  });

  it('un ingrediente che c\'era solo nel semilavorato diventa una voce nuova', async () => {
    const { caricoVisto } = await import('./carico');
    const r = pianoDiCarico([{ id: 'kebab', pezzi: 100 }], conOlio, vociOlio, stock);
    expect(r.find((x) => x.chiave === 'ingrediente-olio')).toBeUndefined();
    const v = caricoVisto(r, ['semilavorato-mayo']);
    expect(v.find((x) => x.chiave === 'ingrediente-olio')).toMatchObject({ quantita: 2400, inFiera: false, perFiera: [{ nome: 'Mayo', quantita: 2400 }] });
    expect(v.find((x) => x.chiave === 'ingrediente-olio')!.ingredienti).toBeUndefined();
  });

  it('magazzino e lista di produzione: il semilavorato fatto in fiera entra dal primo giorno e non va prodotto in laboratorio', async () => {
    const { produzioniInFiera } = await import('./carico');
    const r = pianoDiCarico([{ id: 'kebab', pezzi: 100 }], conOlio, vociOlio, new Map([['semilavorato-mayo', 0]]));
    const c = { evento: 'Fiera', dal: '2026-11-20', al: '2026-11-20', preparatoMs: 0, righe: r };
    expect(produzioniInFiera([{ ...c, inFiera: ['semilavorato-mayo'] }])).toEqual([{ prodotto: 'mayo', quantita: 3000, ms: Date.parse('2026-11-20T11:00:00Z') }]);
    expect(produzioniInFiera([c])).toEqual([]);
    expect(daProdurre([c], [], '2026-11-19').map((x) => x.id)).toEqual(['mayo']);
    expect(daProdurre([{ ...c, inFiera: ['semilavorato-mayo'] }], [], '2026-11-19')).toEqual([]);
  });
});
