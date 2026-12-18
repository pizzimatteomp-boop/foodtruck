/**
 * Report per periodo (titolare, deciso con Matteo il 18/12/2026): un giorno, una settimana, un mese, un anno
 * o dal–al, con filtri per evento e cassa. Solo scontrini VERI (Agenzia), al netto degli annulli.
 * Stessi conti del resoconto dell'evento; scaricabile in PDF (A4) e CSV (per Excel). Modulo puro.
 */
import type { ScontrinoArchivio } from '../cassa/archivio';
import type { RigaImpaginata } from '../cassa/documento';
import type { Movimento } from '../cassa/movimenti';
import { resoconto, type Costi, type Resoconto } from './resoconto';

export type TipoPeriodo = 'oggi' | 'ieri' | 'settimana' | 'mese' | 'anno' | 'scelto';

export const PERIODI: { tipo: TipoPeriodo; nome: string }[] = [
  { tipo: 'oggi', nome: 'Oggi' }, { tipo: 'ieri', nome: 'Ieri' }, { tipo: 'settimana', nome: 'Questa settimana' },
  { tipo: 'mese', nome: 'Questo mese' }, { tipo: 'anno', nome: 'Quest\'anno' }, { tipo: 'scelto', nome: 'Dal… al…' },
];

export interface Periodo { dal: string; al: string }

const GIORNO = /^\d{4}-\d{2}-\d{2}$/;
const data = (g: string) => new Date(`${g}T12:00:00Z`);
const testo = (d: Date) => d.toISOString().slice(0, 10);

/** Giorni (aaaa-mm-gg) del periodo; la settimana parte dal lunedì. Per «scelto» valgono dal e al (scambiati se al contrario). */
export function periodo(tipo: TipoPeriodo, oggi: string, scelto?: Partial<Periodo>): Periodo | null {
  const d = data(oggi);
  switch (tipo) {
    case 'oggi': return { dal: oggi, al: oggi };
    case 'ieri': { d.setUTCDate(d.getUTCDate() - 1); return { dal: testo(d), al: testo(d) }; }
    case 'settimana': { d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return { dal: testo(d), al: oggi }; }
    case 'mese': return { dal: `${oggi.slice(0, 7)}-01`, al: oggi };
    case 'anno': return { dal: `${oggi.slice(0, 4)}-01-01`, al: oggi };
    case 'scelto': {
      const dal = scelto?.dal ?? '', al = scelto?.al || dal;
      if (!GIORNO.test(dal) || !GIORNO.test(al)) return null;
      return dal <= al ? { dal, al } : { dal: al, al: dal };
    }
  }
}

export const giornoIt = (g: string) => g.split('-').reverse().join('/');
export const descriviPeriodo = (p: Periodo) => (p.dal === p.al ? giornoIt(p.dal) : `dal ${giornoIt(p.dal)} al ${giornoIt(p.al)}`);

export interface Filtri extends Periodo { evento?: string; cassa?: string }

/**
 * Report dai dati letti: vendite vere del periodo (e di evento e cassa se scelti); gli annulli veri si passano tutti,
 * così una vendita annullata più tardi o da un'altra cassa resta esclusa. Movimenti senza incasso del periodo.
 */
export function report(scontrini: readonly ScontrinoArchivio[], movimenti: readonly Movimento[], costi: Costi, f: Filtri): Resoconto {
  const dentro = (x: { giorno: string; evento: string; cassa: string }) =>
    x.giorno >= f.dal && x.giorno <= f.al && (!f.evento || x.evento === f.evento) && (!f.cassa || x.cassa === f.cassa);
  const veri = scontrini.filter((s) => s.ambiente === 'agenzia' && (s.tipo === 'A' || (s.tipo === 'V' && dentro(s))));
  return resoconto(veri, movimenti.filter(dentro), costi, { soloVeri: true });
}

/** Casse che compaiono negli scontrini veri del periodo (per il filtro). */
export function casseDelPeriodo(scontrini: readonly ScontrinoArchivio[], f: Periodo & { evento?: string }): string[] {
  return [...new Set(scontrini.filter((s) => s.ambiente === 'agenzia' && s.tipo === 'V' && s.giorno >= f.dal && s.giorno <= f.al && (!f.evento || s.evento === f.evento)).map((s) => s.cassa))]
    .sort((a, b) => a.localeCompare(b, 'it'));
}

const euro = (cent: number) => (cent / 100).toFixed(2).replace('.', ',');
const aliquota = (a: string) => (/^\d+(\.\d+)?$/.test(a) ? `${a.replace('.', ',')}%` : a);

export interface Intestazione { periodo: Periodo; evento?: string; cassa?: string }
const filtriTesto = (i: Intestazione) => [i.evento ? `evento ${i.evento}` : 'tutti gli eventi', i.cassa ? `cassa ${i.cassa}` : 'tutte le casse'].join(' · ');

/** CSV per Excel in italiano: «;» come separatore, virgola decimale, importi in euro. */
export function csvReport(r: Resoconto, i: Intestazione, nomeEvento: (id: string) => string): string {
  const q = (v: string | number) => {
    const t = String(v);
    return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const righe: (string | number)[][] = [
    ['Report VegMan', descriviPeriodo(i.periodo), filtriTesto(i)],
    [],
    ['Riepilogo', 'Valore (€)'],
    ['Incasso', euro(r.incasso)], ['Contanti', euro(r.contanti)], ['Carta', euro(r.carta)],
    ['Scontrini', r.scontrini], ['Scontrino medio', euro(r.medio)], ['Annullati (esclusi)', r.annullati],
    ['Netto IVA', euro(r.netto)], ['Costo materie vendute', euro(r.costoVenduto)], ['Costo senza incasso', euro(r.costoSenzaIncasso)],
    ['Margine stimato', euro(r.margine)], ['Food cost %', r.foodCost === null ? '' : String(r.foodCost).replace('.', ',')],
    [],
    ['Aliquota IVA', 'Totale (€)', 'Imponibile (€)', 'Imposta (€)'],
    ...r.perAliquota.map((a) => [aliquota(a.aliquota), euro(a.lordo), euro(a.netto), euro(a.iva)]),
    [],
    ['Prodotto', 'Pezzi', 'Incasso (€)', 'Netto (€)', 'Costo (€)'],
    ...r.prodotti.map((p) => [p.nome, p.pezzi, euro(p.incasso), euro(p.netto), p.costo === null ? '' : euro(p.costo)]),
    [],
    ['Senza incasso', 'Pezzi', 'Costo (€)', 'Dettaglio'],
    ...r.senzaIncasso.map((m) => [m.nome, m.pezzi, euro(m.costo), m.dettaglio]),
    [],
    ['Giorno', 'Scontrini', 'Incasso (€)'],
    ...r.perGiorno.map((g) => [giornoIt(g.giorno), g.scontrini, euro(g.incasso)]),
    [],
    ['Evento', 'Scontrini', 'Incasso (€)'],
    ...r.perEvento.map((e) => [nomeEvento(e.evento), e.scontrini, euro(e.incasso)]),
    [],
    ['Cassa', 'Scontrini', 'Incasso (€)'],
    ...r.perCassa.map((c) => [c.cassa, c.scontrini, euro(c.incasso)]),
  ];
  return `\uFEFF${righe.map((x) => x.map(q).join(';')).join('\r\n')}\r\n`;
}

export const COLONNE_A4 = 90;

/** Righe del PDF A4 (Courier, colonne allineate). */
export function righeReport(r: Resoconto, i: Intestazione, nomeEvento: (id: string) => string): RigaImpaginata[] {
  const out: RigaImpaginata[] = [];
  const riga = (t = '', grassetto = false, grande = false) => out.push({ testo: t.slice(0, grande ? COLONNE_A4 / 2 : COLONNE_A4), grassetto, grande });
  const col = (nome: string, valori: string[]) => {
    const larghe = 14;
    const spazio = COLONNE_A4 - larghe * valori.length;
    return (nome.length > spazio - 1 ? `${nome.slice(0, spazio - 2)}…` : nome).padEnd(spazio) + valori.map((v) => v.padStart(larghe)).join('');
  };
  const tabella = (titolo: string, testa: string[], righe: [string, string[]][]) => {
    if (!righe.length) return;
    riga();
    riga(col(titolo, testa), true);
    riga('-'.repeat(COLONNE_A4));
    for (const [n, v] of righe) riga(col(n, v));
  };
  riga('VEGMAN · REPORT', true, true);
  riga(descriviPeriodo(i.periodo), true);
  riga(filtriTesto(i));
  riga('Solo scontrini veri (Agenzia delle Entrate), annullati esclusi.');
  riga();
  const riepilogo: [string, string][] = [
    ['Incasso', `${euro(r.incasso)} €`], ['Contanti', `${euro(r.contanti)} €`], ['Carta', `${euro(r.carta)} €`],
    ['Scontrini', String(r.scontrini)], ['Scontrino medio', `${euro(r.medio)} €`], ['Annullati (esclusi)', String(r.annullati)],
    ['Netto IVA', `${euro(r.netto)} €`], ['Costo materie vendute', `${euro(r.costoVenduto)} €`], ['Costo senza incasso', `${euro(r.costoSenzaIncasso)} €`],
    ['Margine stimato', `${euro(r.margine)} €`], ['Food cost', r.foodCost === null ? '—' : `${String(r.foodCost).replace('.', ',')}%`],
  ];
  for (const [n, v] of riepilogo) riga(`${n.padEnd(30, '.')} ${v.padStart(16)}`, n === 'Incasso' || n === 'Margine stimato');
  tabella('IVA', ['Totale', 'Imponibile', 'Imposta'], r.perAliquota.map((a) => [`Aliquota ${aliquota(a.aliquota)}`, [euro(a.lordo), euro(a.netto), euro(a.iva)]]));
  tabella('Prodotti', ['Pz', 'Incasso', 'Costo'], r.prodotti.map((p) => [p.nome, [String(p.pezzi), euro(p.incasso), p.costo === null ? '—' : euro(p.costo)]]));
  tabella('Senza incasso', ['Pz', 'Costo'], r.senzaIncasso.map((m) => [m.nome, [String(m.pezzi), euro(m.costo)]]));
  tabella('Per giorno', ['Scontrini', 'Incasso'], r.perGiorno.map((g) => [giornoIt(g.giorno), [String(g.scontrini), euro(g.incasso)]]));
  tabella('Per evento', ['Scontrini', 'Incasso'], r.perEvento.map((e) => [nomeEvento(e.evento), [String(e.scontrini), euro(e.incasso)]]));
  tabella('Per cassa', ['Scontrini', 'Incasso'], r.perCassa.map((c) => [c.cassa, [String(c.scontrini), euro(c.incasso)]]));
  riga();
  riga('Costi delle materie ai prezzi di oggi; personale, posteggio e altre spese non comprese.');
  return out;
}

/** Nome del file: vegman-report-2026-12-01_2026-12-18.pdf */
export const nomeFileReport = (p: Periodo, estensione: 'pdf' | 'csv') => `vegman-report-${p.dal === p.al ? p.dal : `${p.dal}_${p.al}`}.${estensione}`;
