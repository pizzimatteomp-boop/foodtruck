/** Pagina «Report» (titolare): incassi di un periodo, con filtri per evento e cassa; scarico PDF e CSV. */
import type { Firestore } from 'firebase/firestore';
import { useMemo, useState } from 'preact/hooks';
import { pdfA4 } from '../cassa/pdf';
import { oggi } from '../dati/oggi';
import { useRaccolta } from '../dati/useRaccolta.db';
import { cronologici, type Evento } from '../eventi/eventi';
import { casseDelPeriodo, csvReport, descriviPeriodo, giornoIt, nomeFileReport, PERIODI, periodo, report, righeReport, type TipoPeriodo } from '../resoconto/report';
import { useDatiReport } from '../resoconto/report.db';
import { condividiFile } from './condividi';
import { euro } from './formato';
import { FoglioAutomatico } from './FoglioPiano';
import { useCosti } from './Resoconto';

const e = (cent: number) => euro(cent / 100);

export function Report({ db }: { db: Firestore }) {
  const ev = useRaccolta<Evento>(db, 'eventi');
  const eventi = useMemo(() => cronologici(ev.dati).reverse(), [ev.dati]);
  const [tipo, setTipo] = useState<TipoPeriodo>('mese');
  const [scelto, setScelto] = useState({ dal: '', al: '' });
  const [evento, setEvento] = useState('');
  const [cassa, setCassa] = useState('');
  const [esito, setEsito] = useState('');
  const p = periodo(tipo, oggi(), scelto);
  const dati = useDatiReport(db, p);
  const { costi, caricato: costiPronti } = useCosti(db);
  const nomeEvento = (id: string) => ev.dati.find((x) => x.id === id)?.nome ?? 'Evento eliminato';
  const casse = useMemo(() => (p ? casseDelPeriodo(dati.scontrini, { ...p, ...(evento ? { evento } : {}) }) : []), [dati.scontrini, p?.dal, p?.al, evento]);
  const filtroCassa = casse.includes(cassa) ? cassa : '';
  const r = useMemo(() => (p ? report(dati.scontrini, dati.movimenti, costi, { ...p, ...(evento ? { evento } : {}), ...(filtroCassa ? { cassa: filtroCassa } : {}) }) : null),
    [dati.scontrini, dati.movimenti, costi, p?.dal, p?.al, evento, filtroCassa]);
  const intestazione = p ? { periodo: p, ...(evento ? { evento: nomeEvento(evento) } : {}), ...(filtroCassa ? { cassa: filtroCassa } : {}) } : null;

  async function scarica(formato: 'pdf' | 'csv') {
    if (!r || !p || !intestazione) return;
    setEsito('');
    try {
      if (formato === 'pdf') await condividiFile(pdfA4(righeReport(r, intestazione, nomeEvento), `Report VegMan ${descriviPeriodo(p)}`), nomeFileReport(p, 'pdf'), 'application/pdf', 'Report VegMan');
      else await condividiFile(csvReport(r, intestazione, nomeEvento), nomeFileReport(p, 'csv'), 'text/csv', 'Report VegMan');
    } catch (err) {
      if (!/cancel/i.test((err as Error)?.message ?? '')) setEsito('File non creato: riprova.');
    }
  }

  return (
    <section class="scheda" aria-label="Report">
      <FoglioAutomatico db={db} />
      <h1>Report</h1>
      <div class="report-filtri">
        <label class="campo"><span>Periodo</span>
          <select aria-label="Periodo" value={tipo} onChange={(x) => setTipo(x.currentTarget.value as TipoPeriodo)}>
            {PERIODI.map((x) => <option key={x.tipo} value={x.tipo}>{x.nome}</option>)}
          </select>
        </label>
        {tipo === 'scelto' && <>
          <label class="campo"><span>Dal</span><input type="date" aria-label="Dal" value={scelto.dal} onInput={(x) => setScelto({ ...scelto, dal: x.currentTarget.value })} /></label>
          <label class="campo"><span>Al</span><input type="date" aria-label="Al" value={scelto.al} onInput={(x) => setScelto({ ...scelto, al: x.currentTarget.value })} /></label>
        </>}
        <label class="campo"><span>Evento</span>
          <select aria-label="Evento" value={evento} onChange={(x) => setEvento(x.currentTarget.value)}>
            <option value="">Tutti gli eventi</option>
            {eventi.map((x) => <option key={x.id} value={x.id}>{x.nome} · {giornoIt(x.dal)}</option>)}
          </select>
        </label>
        <label class="campo"><span>Cassa</span>
          <select aria-label="Cassa" value={filtroCassa} onChange={(x) => setCassa(x.currentTarget.value)}>
            <option value="">Tutte le casse</option>
            {casse.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
      </div>
      {!p && <p class="nota">Scegli il primo giorno (e, se vuoi, l'ultimo).</p>}
      {p && (!dati.caricato || !costiPronti) && <p class="nota">Carico…</p>}
      {p && r && dati.caricato && costiPronti && (
        <div class="resoconto">
          <p class="nota"><strong>{descriviPeriodo(p)}</strong> · solo scontrini veri (Agenzia), annullati esclusi.</p>
          <div class="comandi">
            <button type="button" class="primario" disabled={!r.scontrini && !r.senzaIncasso.length} onClick={() => void scarica('pdf')}>⬇ PDF</button>
            <button type="button" class="secondario" disabled={!r.scontrini && !r.senzaIncasso.length} onClick={() => void scarica('csv')}>⬇ CSV (Excel)</button>
          </div>
          {esito && <p class="errore" role="alert">{esito}</p>}
          <div class="riquadri" aria-label="Incassi">
            <div><small>Incasso</small><strong>{e(r.incasso)}</strong></div>
            <div><small>Contanti</small><strong>{e(r.contanti)}</strong></div>
            <div><small>Carta</small><strong>{e(r.carta)}</strong></div>
            <div><small>Scontrini</small><strong>{r.scontrini}</strong></div>
            <div><small>Scontrino medio</small><strong>{e(r.medio)}</strong></div>
            <div><small>Margine stimato</small><strong>{e(r.margine)}</strong></div>
          </div>
          {!r.scontrini && <p class="nota">Nessuno scontrino vero in questo periodo.</p>}
          {r.scontrini > 0 && <>
            <p class="nota">Netto IVA {e(r.netto)} − materie vendute {e(r.costoVenduto)}{r.costoSenzaIncasso ? ` − senza incasso ${e(r.costoSenzaIncasso)}` : ''} = <strong>{e(r.margine)}</strong>
              {r.foodCost !== null ? ` · food cost ${r.foodCost.toString().replace('.', ',')}%` : ''}{r.annullati ? ` · ${r.annullati} annullati (esclusi)` : ''}.
              Costi delle materie ai prezzi di oggi.</p>
            {r.incompleti.length > 0 && <p class="errore" role="note">Costo incompleto: {r.incompleti.join(', ')}.</p>}
            <h2>IVA</h2>
            <table class="tabella" aria-label="IVA">
              <thead><tr><th>Aliquota</th><th>Totale</th><th>Imponibile</th><th>Imposta</th></tr></thead>
              <tbody>{r.perAliquota.map((a) => <tr key={a.aliquota}><th scope="row">{/^\d/.test(a.aliquota) ? `${a.aliquota.replace('.', ',')}%` : a.aliquota}</th><td>{e(a.lordo)}</td><td>{e(a.netto)}</td><td>{e(a.iva)}</td></tr>)}</tbody>
            </table>
            <h2>Prodotti venduti</h2>
            <table class="tabella" aria-label="Prodotti venduti">
              <thead><tr><th>Prodotto</th><th>Pz</th><th>Incasso</th><th>Costo</th></tr></thead>
              <tbody>{r.prodotti.map((x) => <tr key={x.chiave}><th scope="row">{x.nome}{x.costo !== null && !x.completo ? ' *' : ''}</th><td>{x.pezzi}</td><td>{e(x.incasso)}</td><td>{x.costo === null ? '—' : e(x.costo)}</td></tr>)}</tbody>
            </table>
          </>}
          {r.senzaIncasso.length > 0 && <>
            <h2>Senza incasso</h2>
            <table class="tabella" aria-label="Senza incasso">
              <thead><tr><th>Tipo</th><th>Pz</th><th>Costo</th></tr></thead>
              <tbody>{r.senzaIncasso.map((x) => <tr key={x.tipo}><th scope="row">{x.nome}<br /><small>{x.dettaglio}</small></th><td>{x.pezzi}</td><td>{e(x.costo)}</td></tr>)}</tbody>
            </table>
          </>}
          {r.perGiorno.length > 1 && <>
            <h2>Per giorno</h2>
            <table class="tabella" aria-label="Per giorno"><tbody>{r.perGiorno.map((x) => <tr key={x.giorno}><th scope="row">{giornoIt(x.giorno)}</th><td>{x.scontrini} scontrini</td><td>{e(x.incasso)}</td></tr>)}</tbody></table>
          </>}
          {r.perEvento.length > 1 && <>
            <h2>Per evento</h2>
            <table class="tabella" aria-label="Per evento"><tbody>{r.perEvento.map((x) => <tr key={x.evento}><th scope="row">{nomeEvento(x.evento)}</th><td>{x.scontrini} scontrini</td><td>{e(x.incasso)}</td></tr>)}</tbody></table>
          </>}
          {r.perCassa.length > 1 && <>
            <h2>Per cassa</h2>
            <table class="tabella" aria-label="Per cassa"><tbody>{r.perCassa.map((x) => <tr key={x.cassa}><th scope="row">{x.cassa}</th><td>{x.scontrini} scontrini</td><td>{e(x.incasso)}</td></tr>)}</tbody></table>
          </>}
        </div>
      )}
    </section>
  );
}
