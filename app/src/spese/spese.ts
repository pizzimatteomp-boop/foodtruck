/**
 * Spese senza fattura (scontrini, contanti, compensi, pedaggi…): si registrano a mano, una per una, con categoria e voce.
 * Le categorie seguono le voci del piano finanziario, così il riepilogo del mese entra nel piano senza ricopiarlo.
 * Le spese con fattura elettronica arrivano già dalla pagina «Fatture»: qui non si registrano (niente doppioni).
 */

export interface Categoria { id: string; nome: string; icona: string; voci: readonly string[] }

/**
 * Categorie (raggruppamento per scegliere in fretta) e voci = le voci del «PIANO FINANZIARIO 2027», testo esatto:
 * il foglio somma il netto per voce e mese. Ogni spesa ha una voce.
 */
export const CATEGORIE: readonly Categoria[] = [
  { id: 'logistica', nome: 'Logistica eventi', icona: '🚚', voci: ['Carburante', 'Autostrada', 'Parcheggio', 'Alloggio', 'Vitto', 'Noleggio furgone', 'Multe', 'Manutenzione furgone', 'Plateatici e costi evento'] },
  { id: 'personale', nome: 'Personale', icona: '👥', voci: ['Personale (compensi team)'] },
  { id: 'materia', nome: 'Materia prima', icona: '🥕', voci: ['Materia prima'] },
  { id: 'packaging', nome: 'Packaging', icona: '🥡', voci: ['Packaging'] },
  { id: 'attrezzatura', nome: 'Attrezzatura e manutenzioni', icona: '🔧', voci: ['Attrezzatura', 'Manutenzioni'] },
  { id: 'servizi', nome: 'Burocrazia e servizi', icona: '📄', voci: ['Burocrazia (PEC, SCIA, bolli)', 'Commercialista e associazione', 'Cassa e software', 'Telefono', 'Assicurazione e bollo', 'Commissioni POS e banca'] },
  { id: 'marketing', nome: 'Marketing', icona: '📣', voci: ['Pubblicità e marketing', 'Grafica e contenuti'] },
  { id: 'capannone', nome: 'Capannone', icona: '🏠', voci: ['Affitto capannone e deposito', 'Utenze', 'Allestimento capannone'] },
  { id: 'altro', nome: 'Imprevisti e altro', icona: '❓', voci: ['Imprevisti'] },
];

export const PAGAMENTI = [
  { id: 'contanti', nome: 'Contanti' },
  { id: 'carta', nome: 'Carta' },
  { id: 'bonifico', nome: 'Bonifico' },
  { id: 'anticipata', nome: 'Anticipata da qualcuno del team' },
] as const;
export type Pagamento = (typeof PAGAMENTI)[number]['id'];

/** Aliquote IVA da scorporare dal totale pagato (0 = nessuna IVA: compensi, marche da bollo…). */
export const ALIQUOTE = [0, 4, 5, 10, 22] as const;

/** Aliquota proposta per categoria e voce; si può sempre cambiare. */
export function aliquotaProposta(voce: string): number {
  if (['Alloggio', 'Vitto', 'Materia prima'].includes(voce)) return 10;
  if (['Personale (compensi team)', 'Multe', 'Burocrazia (PEC, SCIA, bolli)', 'Affitto capannone e deposito', 'Assicurazione e bollo', 'Commissioni POS e banca', 'Imprevisti'].includes(voce)) return 0;
  return 22;
}

/** Come si salva nel database (`/spese/{id}`), senza la firma. */
export interface DatiSpesa {
  giorno: string;
  /** Euro pagati, IVA compresa. */
  importo: number;
  /** IVA compresa nell'importo, da scorporare per il piano finanziario (0 = nessuna). */
  aliquota: number;
  categoria: string;
  /** Voce del piano finanziario. */
  voce: string;
  descrizione: string;
  pagamento: Pagamento;
  /** Chi l'ha anticipata o chi è stato pagato (facoltativo). */
  persona?: string;
  /** Evento collegato (facoltativo). */
  evento?: string;
}
export interface Spesa extends DatiSpesa { id: string }

export class ErroreSpesa extends Error {
  override name = 'ErroreSpesa';
}

export const MASSIMO = 100000;

export function categoria(id: string): Categoria | undefined {
  return CATEGORIE.find((c) => c.id === id);
}

/** «12,5» o «1.234,50» → 12.5 / 1234.5; NaN se non è un numero. */
export function leggiImporto(v: string): number {
  let t = v.trim().replace(/\s|€/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

export interface Modulo { giorno: string; importo: string; aliquota: string; categoria: string; voce: string; descrizione: string; pagamento: string; persona: string; evento: string }

export function moduloVuoto(oggi: string): Modulo {
  return { giorno: oggi, importo: '', aliquota: '22', categoria: '', voce: '', descrizione: '', pagamento: 'contanti', persona: '', evento: '' };
}

export function moduloDa(s: Spesa): Modulo {
  return {
    giorno: s.giorno, importo: s.importo.toFixed(2).replace('.', ','), aliquota: String(s.aliquota), categoria: s.categoria, voce: s.voce, descrizione: s.descrizione,
    pagamento: s.pagamento, persona: s.persona ?? '', evento: s.evento ?? '',
  };
}

/** Controlla il modulo e prepara i dati da salvare. */
export function preparaSpesa(m: Modulo, oggi: string): DatiSpesa {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m.giorno)) throw new ErroreSpesa('Data non valida.');
  if (m.giorno > oggi) throw new ErroreSpesa('La data non può essere nel futuro.');
  const importo = Math.round(leggiImporto(m.importo) * 100) / 100;
  if (!(importo > 0)) throw new ErroreSpesa('Scrivi quanto hai speso (es. 12,50).');
  if (importo > MASSIMO) throw new ErroreSpesa('Importo troppo alto: controlla.');
  const aliquota = Number(m.aliquota);
  if (m.aliquota === '' || !(ALIQUOTE as readonly number[]).includes(aliquota)) throw new ErroreSpesa('Scegli l\'IVA (0 se non c\'è).');
  const c = categoria(m.categoria);
  if (!c) throw new ErroreSpesa('Scegli la categoria.');
  const voce = c.voci.length === 1 ? c.voci[0]! : m.voce.trim();
  if (!voce) throw new ErroreSpesa('Scegli la voce.');
  if (!c.voci.includes(voce)) throw new ErroreSpesa('Voce non prevista per questa categoria.');
  const descrizione = m.descrizione.trim();
  if (!descrizione) throw new ErroreSpesa('Scrivi una descrizione (es. «Gasolio per Santa Sofia»).');
  if (descrizione.length > 200) throw new ErroreSpesa('Descrizione troppo lunga (massimo 200 caratteri).');
  if (!PAGAMENTI.some((p) => p.id === m.pagamento)) throw new ErroreSpesa('Scegli come hai pagato.');
  const persona = m.persona.trim();
  if (persona.length > 80) throw new ErroreSpesa('Nome troppo lungo.');
  return {
    giorno: m.giorno, importo, aliquota, categoria: c.id, voce, descrizione, pagamento: m.pagamento as Pagamento,
    ...(persona ? { persona } : {}), ...(m.evento ? { evento: m.evento } : {}),
  };
}

/** Spese di un periodo (giorni compresi), dalla più recente. */
export function delPeriodo(spese: readonly Spesa[], dal: string, al: string): Spesa[] {
  return spese.filter((s) => s.giorno >= dal && s.giorno <= al)
    .sort((a, b) => b.giorno.localeCompare(a.giorno) || a.descrizione.localeCompare(b.descrizione, 'it'));
}

/** Primo e ultimo giorno di un mese «aaaa-mm». */
export function giorniDelMese(mese: string): { dal: string; al: string } {
  const [a, m] = mese.split('-').map(Number) as [number, number];
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { dal: `${mese}-01`, al: `${mese}-${String(ultimo).padStart(2, '0')}` };
}

const cent = (euro: number) => Math.round(euro * 100);

/** Netto e IVA in centesimi: netto = pagato / (1 + aliquota), arrotondato al centesimo; IVA = pagato − netto. */
export function scorporo(s: Pick<DatiSpesa, 'importo' | 'aliquota'>): { netto: number; iva: number } {
  const lordo = cent(s.importo);
  const netto = Math.round((lordo * 100) / (100 + s.aliquota));
  return { netto, iva: lordo - netto };
}

export interface Riepilogo {
  /** Pagato (IVA compresa) e netto IVA, in euro. */
  totale: number;
  netto: number;
  numero: number;
  perCategoria: { categoria: string; nome: string; icona: string; totale: number; netto: number; numero: number; voci: { voce: string; totale: number }[] }[];
}

/** Totali per categoria e voce (in euro, sommati in centesimi), nell'ordine delle categorie. */
export function riepilogo(spese: readonly Spesa[]): Riepilogo {
  const perCategoria = CATEGORIE.map((c) => {
    const sue = spese.filter((s) => s.categoria === c.id);
    const voci = new Map<string, number>();
    for (const s of sue) voci.set(s.voce, (voci.get(s.voce) ?? 0) + cent(s.importo));
    const ordine = (v: string) => (c.voci.includes(v) ? c.voci.indexOf(v) : c.voci.length);
    return {
      categoria: c.id, nome: c.nome, icona: c.icona, numero: sue.length,
      totale: sue.reduce((t, s) => t + cent(s.importo), 0) / 100,
      netto: sue.reduce((t, s) => t + scorporo(s).netto, 0) / 100,
      voci: [...voci].sort((a, b) => ordine(a[0]) - ordine(b[0])).map(([voce, t]) => ({ voce, totale: t / 100 })),
    };
  }).filter((c) => c.numero > 0);
  return {
    totale: perCategoria.reduce((t, c) => t + cent(c.totale), 0) / 100, netto: perCategoria.reduce((t, c) => t + cent(c.netto), 0) / 100, numero: spese.length, perCategoria };
}

const it = (g: string) => g.split('-').reverse().join('/');
const euroCsv = (v: number) => v.toFixed(2).replace('.', ',');

/** CSV per Excel in italiano («;», virgola decimale), una riga per spesa, con pagato, IVA scorporata e netto. */
export function csvSpese(spese: readonly Spesa[], nomeEvento: (id: string) => string): string {
  const q = (v: string | number) => {
    const t = String(v);
    return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const righe: (string | number)[][] = [
    ['Data', 'Categoria', 'Voce', 'Descrizione', 'Pagato (€)', 'Aliquota IVA', 'IVA (€)', 'Importo netto (€)', 'Pagamento', 'Persona', 'Evento', 'Fonte'],
    ...[...spese].sort((a, b) => a.giorno.localeCompare(b.giorno)).map((s) => [
      it(s.giorno), categoria(s.categoria)?.nome ?? s.categoria, s.voce, s.descrizione, euroCsv(s.importo), `${s.aliquota}%`,
      euroCsv(scorporo(s).iva / 100), euroCsv(scorporo(s).netto / 100),
      PAGAMENTI.find((p) => p.id === s.pagamento)?.nome ?? s.pagamento, s.persona ?? '', s.evento ? nomeEvento(s.evento) : '', 'Spese senza fattura (app)',
    ]),
  ];
  return `\uFEFF${righe.map((x) => x.map(q).join(';')).join('\r\n')}\r\n`;
}

export const nomeFileSpese = (dal: string, al: string) => `vegman-spese-${dal}_${al}.csv`;
