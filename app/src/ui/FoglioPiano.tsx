/**
 * Collegamento al Google Sheet del piano finanziario: le schede «Spese fatturate», «Spese extra fattura» e «Incassi»
 * (colonne A–G, incassi della cassa senza IVA) si aggiornano da sole quando cambiano spese, fatture, acquisti o scontrini
 * (solo titolare, pagine Spese, Fatture e Report), e a mano con «Aggiorna il foglio ora».
 */
import type { Firestore } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { oggi } from '../dati/oggi';
import { useRaccolta } from '../dati/useRaccolta.db';
import type { Evento } from '../eventi/eventi';
import type { DocFattura } from '../fatture/piano';
import type { Acquisto } from '../foodcost/modello';
import { useDatiReport } from '../resoconto/report.db';
import { ErroreFoglio, impronta, leggiRisposta, preparaInvio, righeExtra, righeFatturate, righeIncassi, SCHEDA_EXTRA, SCHEDA_FATTURATE, SCHEDA_INCASSI } from '../spese/foglio';
import { salvaCollegamento, useCollegamento, type Collegamento } from '../spese/foglio.db';
import type { Spesa } from '../spese/spese';
import { inviaAlFoglio } from './foglioRete';

const MEMORIA = 'vegman-foglio-inviato';
const ATTESA_MS = 4000;
type Inviati = Record<string, { impronta: string; quando: number; righe: Record<string, number> }>;

function inviati(): Inviati {
  try { return JSON.parse(localStorage.getItem(MEMORIA) ?? '{}') as Inviati; } catch { return {}; }
}
function ricorda(anno: string, x: Inviati[string]) {
  try { localStorage.setItem(MEMORIA, JSON.stringify({ ...inviati(), [anno]: x })); } catch { /* senza memoria si rimanda la prossima volta */ }
}

function useDatiFoglio(db: Firestore, anno: string) {
  const spese = useRaccolta<Spesa>(db, 'spese');
  const fatture = useRaccolta<DocFattura & { id: string }>(db, 'fatture');
  const acquisti = useRaccolta<Acquisto>(db, 'acquisti');
  const eventi = useRaccolta<Evento>(db, 'eventi');
  const cassa = useDatiReport(db, { dal: `${anno}-01-01`, al: `${anno}-12-31` });
  const pronto = spese.caricato && fatture.caricato && acquisti.caricato && eventi.caricato && cassa.caricato && !spese.errore && !fatture.errore && !acquisti.errore;
  const nomeEvento = (id: string) => eventi.dati.find((x) => x.id === id)?.nome ?? 'Evento eliminato';
  const righe = () => ({
    fatturate: righeFatturate(fatture.dati, acquisti.dati, anno),
    extra: righeExtra(spese.dati, acquisti.dati, anno, nomeEvento),
    incassi: righeIncassi(cassa.scontrini, anno, nomeEvento),
  });
  return { pronto, righe, versione: [spese.dati, fatture.dati, acquisti.dati, eventi.dati, cassa.scontrini] };
}

async function invia(c: Collegamento, anno: string, r: ReturnType<ReturnType<typeof useDatiFoglio>['righe']>): Promise<Record<string, number>> {
  const invio = preparaInvio(c.chiave, anno, r.fatturate, r.extra, r.incassi);
  let testo: string;
  try {
    testo = await inviaAlFoglio(c.url, invio);
  } catch (err) {
    throw err instanceof ErroreFoglio ? err : new ErroreFoglio('Foglio non raggiungibile: controlla la rete e l\'indirizzo.');
  }
  const righe = leggiRisposta(testo);
  ricorda(anno, { impronta: impronta(invio), quando: Date.now(), righe });
  return righe;
}

/** Invio automatico dell'anno in corso quando i dati cambiano (non mostra nulla). */
export function FoglioAutomatico({ db }: { db: Firestore }) {
  const c = useCollegamento(db);
  const anno = oggi().slice(0, 4);
  const d = useDatiFoglio(db, anno);
  const r = useMemo(() => (d.pronto ? d.righe() : null), [d.pronto, anno, ...d.versione]);
  useEffect(() => {
    if (!c || !r) return undefined;
    if (inviati()[anno]?.impronta === impronta(preparaInvio('', anno, r.fatturate, r.extra, r.incassi))) return undefined;
    const t = setTimeout(() => { invia(c, anno, r).catch(() => { /* riprova al prossimo cambiamento o a mano */ }); }, ATTESA_MS);
    return () => clearTimeout(t);
  }, [c, r, anno]);
  return null;
}

/** Riquadro nella pagina Spese: collegamento, anno, invio a mano e ultimo esito. */
export function CollegamentoFoglio({ db }: { db: Firestore }) {
  const c = useCollegamento(db);
  const annoOggi = oggi().slice(0, 4);
  const [anno, setAnno] = useState(annoOggi);
  const d = useDatiFoglio(db, anno);
  const [modulo, setModulo] = useState({ url: '', chiave: '' });
  const [aperto, setAperto] = useState(false);
  const [esito, setEsito] = useState<{ testo: string; errore: boolean } | null>(null);
  const [invio, setInvio] = useState(false);
  const ultimo = inviati()[anno];
  const r = useMemo(() => (d.pronto ? d.righe() : null), [d.pronto, anno, ...d.versione]);
  const anni = [String(Number(annoOggi) - 1), annoOggi, String(Number(annoOggi) + 1)];

  async function collega(e: Event) {
    e.preventDefault();
    try {
      await salvaCollegamento(db, modulo.url, modulo.chiave);
      setAperto(false);
      setEsito({ testo: 'Collegamento salvato.', errore: false });
    } catch (err) {
      setEsito({ testo: err instanceof ErroreFoglio ? err.message : 'Salvataggio non riuscito: riprova.', errore: true });
    }
  }

  async function aggiorna() {
    if (!c || !r) return;
    setInvio(true);
    setEsito(null);
    try {
      const n = await invia(c, anno, r);
      setEsito({ testo: `Foglio aggiornato: ${n[SCHEDA_FATTURATE] ?? 0} fatture, ${n[SCHEDA_EXTRA] ?? 0} spese senza fattura e ${n[SCHEDA_INCASSI] ?? 0} giornate di incassi del ${anno}.`, errore: false });
    } catch (err) {
      setEsito({ testo: err instanceof ErroreFoglio ? err.message : 'Invio non riuscito: riprova.', errore: true });
    } finally {
      setInvio(false);
    }
  }

  return (
    <div class="riquadro-foglio" aria-label="Piano finanziario (Google)">
      <h2>📊 Piano finanziario (Google)</h2>
      {c === undefined && <p class="nota">Carico…</p>}
      {c === null && <p class="nota">Non ancora collegato. Le schede «{SCHEDA_FATTURATE}», «{SCHEDA_EXTRA}» e «{SCHEDA_INCASSI}» del foglio si aggiorneranno da sole quando registri una spesa, carichi fatture o emetti scontrini.</p>}
      {c && <>
        <p class="nota">Collegato. Le schede «{SCHEDA_FATTURATE}», «{SCHEDA_EXTRA}» e «{SCHEDA_INCASSI}» dell'anno in corso si aggiornano da sole.
          {ultimo ? ` Ultimo invio del ${anno}: ${new Date(ultimo.quando).toLocaleString('it-IT', { timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short' })}.` : ` Nessun invio del ${anno} da questo dispositivo.`}</p>
        <div class="report-filtri">
          <label class="campo"><span>Anno</span>
            <select aria-label="Anno da mandare" value={anno} onChange={(x) => setAnno(x.currentTarget.value)}>
              {anni.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
        </div>
        {r && <p class="nota">{r.fatturate.length} fatture, {r.extra.length} spese senza fattura e {r.incassi.length} giornate di incassi (senza IVA) nel {anno}.</p>}
        <div class="comandi">
          <button type="button" class="primario" disabled={!r || invio} onClick={() => void aggiorna()}>{invio ? 'Invio…' : '🔄 Aggiorna il foglio ora'}</button>
          <button type="button" class="secondario" onClick={() => setAperto(!aperto)}>{aperto ? 'Chiudi' : 'Cambia collegamento'}</button>
        </div>
      </>}
      {(c === null || aperto) && (
        <form class="nuova" aria-label="Collega il foglio" onSubmit={(e) => void collega(e)}>
          <label class="campo"><span>Indirizzo dell'app web (Apps Script, finisce con /exec)</span>
            <input aria-label="Indirizzo del foglio" inputMode="url" value={modulo.url} onInput={(x) => setModulo({ ...modulo, url: x.currentTarget.value })} />
          </label>
          <label class="campo"><span>Chiave (inventala tu, almeno 12 caratteri: lo script la ricorda al primo invio)</span>
            <input aria-label="Chiave del foglio" type="password" autoComplete="off" value={modulo.chiave} onInput={(x) => setModulo({ ...modulo, chiave: x.currentTarget.value })} />
          </label>
          <div class="comandi"><button type="submit" class="primario">Collega</button></div>
        </form>
      )}
      {esito && <p class={esito.errore ? 'errore' : 'ok'} role={esito.errore ? 'alert' : 'status'}>{esito.testo}</p>}
    </div>
  );
}
