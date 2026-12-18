/** Pagina «Spese» (titolare): spese senza fattura per categoria, riepilogo del mese e CSV per il piano finanziario. */
import type { Firestore } from 'firebase/firestore';
import { useMemo, useState } from 'preact/hooks';
import { oggi } from '../dati/oggi';
import { useRaccolta } from '../dati/useRaccolta.db';
import { cronologici, type Evento } from '../eventi/eventi';
import {
  ALIQUOTE, aliquotaProposta, CATEGORIE, categoria, csvSpese, delPeriodo, ErroreSpesa, scorporo, giorniDelMese, moduloDa, moduloVuoto, nomeFileSpese, PAGAMENTI, preparaSpesa, riepilogo,
  type Modulo, type Spesa,
} from '../spese/spese';
import { eliminaSpesa, modificaSpesa, salvaSpesa } from '../spese/spese.db';
import { condividiFile } from './condividi';
import { CollegamentoFoglio, FoglioAutomatico } from './FoglioPiano';
import { euro } from './formato';

type Esito = { testo: string; errore: boolean } | null;
const giornoIt = (g: string) => g.split('-').reverse().join('/');
const nomeMese = (mese: string) => new Date(`${mese}-15T12:00:00Z`).toLocaleDateString('it-IT', { month: 'long', year: 'numeric', timeZone: 'Europe/Rome' });

function messaggio(e: unknown): string {
  if (e instanceof ErroreSpesa) return e.message;
  return (e as { code?: string }).code === 'permission-denied' ? 'Operazione non permessa.' : 'Salvataggio non riuscito: riprova.';
}

export function Spese({ db, uid }: { db: Firestore; uid: string }) {
  const oggiG = oggi();
  const sp = useRaccolta<Spesa>(db, 'spese');
  const ev = useRaccolta<Evento>(db, 'eventi');
  const eventi = useMemo(() => cronologici(ev.dati).reverse(), [ev.dati]);
  const nomeEvento = (id: string) => ev.dati.find((x) => x.id === id)?.nome ?? 'Evento eliminato';
  const [m, setM] = useState<Modulo>(moduloVuoto(oggiG));
  const [inModifica, setInModifica] = useState<string | null>(null);
  const [esito, setEsito] = useState<Esito>(null);
  const [mese, setMese] = useState(oggiG.slice(0, 7));
  const periodo = /^\d{4}-\d{2}$/.test(mese) ? giorniDelMese(mese) : null;
  const delMese = useMemo(() => (periodo ? delPeriodo(sp.dati, periodo.dal, periodo.al) : []), [sp.dati, periodo?.dal]);
  const r = useMemo(() => riepilogo(delMese), [delMese]);
  const cat = categoria(m.categoria);
  const cambia = (x: Partial<Modulo>) => setM({ ...m, ...x });

  function salva(e: Event) {
    e.preventDefault();
    let dati;
    try {
      dati = preparaSpesa(m, oggiG);
    } catch (err) {
      setEsito({ testo: messaggio(err), errore: true });
      return;
    }
    // Senza rete la scrittura resta sul telefono e parte appena torna: non si aspetta il server.
    const scrittura = inModifica ? modificaSpesa(db, inModifica, dati) : salvaSpesa(db, uid, dati);
    scrittura.catch((err) => setEsito({ testo: messaggio(err), errore: true }));
    setEsito({ testo: `${inModifica ? 'Corretta' : 'Registrata'}: ${dati.descrizione}, ${euro(dati.importo)}.`, errore: false });
    setInModifica(null);
    setM({ ...moduloVuoto(oggiG), giorno: dati.giorno, pagamento: dati.pagamento });
  }

  function correggi(s: Spesa) {
    setInModifica(s.id);
    setM(moduloDa(s));
    setEsito(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function elimina(s: Spesa) {
    if (!confirm(`Eliminare «${s.descrizione}» (${euro(s.importo)})?`)) return;
    eliminaSpesa(db, s.id).catch((err) => setEsito({ testo: messaggio(err), errore: true }));
    if (inModifica === s.id) { setInModifica(null); setM(moduloVuoto(oggiG)); }
  }

  async function scarica() {
    if (!periodo) return;
    try {
      await condividiFile(csvSpese(delMese, nomeEvento), nomeFileSpese(periodo.dal, periodo.al), 'text/csv', 'Spese VegMan');
    } catch (err) {
      if (!/cancel/i.test((err as Error)?.message ?? '')) setEsito({ testo: 'File non creato: riprova.', errore: true });
    }
  }

  return (
    <section class="scheda" aria-label="Spese">
      <h1>Spese senza fattura</h1>
      <p class="nota">Scontrini, contanti, compensi, pedaggi: tutto quello che non arriva come fattura elettronica (quelle entrano dalla pagina Fatture).</p>

      <form class="nuova" aria-label={inModifica ? 'Correggi la spesa' : 'Nuova spesa'} onSubmit={salva}>
        <h2>{inModifica ? '✏️ Correggi la spesa' : '➕ Nuova spesa'}</h2>
        <label class="campo"><span>Importo (€)</span>
          <input aria-label="Importo" inputMode="decimal" placeholder="es. 12,50" value={m.importo} onInput={(x) => cambia({ importo: x.currentTarget.value })} />
        </label>
        <fieldset class="campo">
          <legend>Categoria</legend>
          <div class="scelte-spesa">
            {CATEGORIE.map((c) => (
              <button type="button" key={c.id} class={m.categoria === c.id ? 'primario' : 'secondario'} aria-pressed={m.categoria === c.id}
                onClick={() => cambia({ categoria: c.id, voce: c.voci.length === 1 ? c.voci[0]! : '', aliquota: String(aliquotaProposta(c.voci.length === 1 ? c.voci[0]! : '')) })}>{c.icona} {c.nome}</button>
            ))}
          </div>
        </fieldset>
        {cat && cat.voci.length > 1 && (
          <label class="campo"><span>Voce del piano</span>
            <select aria-label="Voce" value={m.voce} onChange={(x) => cambia({ voce: x.currentTarget.value, aliquota: String(aliquotaProposta(x.currentTarget.value)) })}>
              {!m.voce && <option value="">Scegli la voce…</option>}
              {cat.voci.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        )}
        <label class="campo"><span>IVA compresa nell'importo</span>
          <select aria-label="IVA" value={m.aliquota} onChange={(x) => cambia({ aliquota: x.currentTarget.value })}>
            {ALIQUOTE.map((a) => <option key={a} value={String(a)}>{a ? `${a}% (si toglie per il piano)` : 'Nessuna IVA'}</option>)}
          </select>
        </label>
        <label class="campo"><span>Descrizione</span>
          <input aria-label="Descrizione" maxLength={200} placeholder="es. Gasolio per Santa Sofia" value={m.descrizione} onInput={(x) => cambia({ descrizione: x.currentTarget.value })} />
        </label>
        <label class="campo"><span>Data</span>
          <input type="date" aria-label="Data" max={oggiG} value={m.giorno} onInput={(x) => cambia({ giorno: x.currentTarget.value })} />
        </label>
        <label class="campo"><span>Pagata con</span>
          <select aria-label="Pagata con" value={m.pagamento} onChange={(x) => cambia({ pagamento: x.currentTarget.value })}>
            {PAGAMENTI.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </label>
        <label class="campo"><span>{m.pagamento === 'anticipata' ? 'Chi l\'ha anticipata' : 'Persona (facoltativa)'}</span>
          <input aria-label="Persona" maxLength={80} placeholder={m.categoria === 'personale' ? 'chi è stato pagato' : 'es. Jack'} value={m.persona} onInput={(x) => cambia({ persona: x.currentTarget.value })} />
        </label>
        <label class="campo"><span>Evento (facoltativo)</span>
          <select aria-label="Evento" value={m.evento} onChange={(x) => cambia({ evento: x.currentTarget.value })}>
            <option value="">— nessuno —</option>
            {eventi.map((x) => <option key={x.id} value={x.id}>{x.nome} · {giornoIt(x.dal)}</option>)}
          </select>
        </label>
        <div class="comandi">
          <button type="submit" class="primario">{inModifica ? 'Salva la correzione' : 'Registra la spesa'}</button>
          {inModifica && <button type="button" class="secondario" onClick={() => { setInModifica(null); setM(moduloVuoto(oggiG)); }}>Annulla</button>}
        </div>
        {esito && <p class={esito.errore ? 'errore' : 'ok'} role={esito.errore ? 'alert' : 'status'}>{esito.testo}</p>}
      </form>

      <FoglioAutomatico db={db} />
      <CollegamentoFoglio db={db} />

      <h2>Riepilogo del mese</h2>
      <div class="report-filtri">
        <label class="campo"><span>Mese</span><input type="month" aria-label="Mese" value={mese} onInput={(x) => setMese(x.currentTarget.value)} /></label>
      </div>
      {!sp.caricato && <p class="nota">Carico…</p>}
      {sp.errore && <p class="errore" role="alert">{sp.errore}</p>}
      {sp.caricato && periodo && (
        <div class="resoconto">
          <div class="riquadri" aria-label="Totale del mese">
            <div><small>Pagato {nomeMese(mese)}</small><strong>{euro(r.totale)}</strong></div>
            <div><small>Netto IVA</small><strong>{euro(r.netto)}</strong></div>
            <div><small>Spese</small><strong>{r.numero}</strong></div>
          </div>
          {r.numero === 0 && <p class="nota">Nessuna spesa registrata in questo mese.</p>}
          {r.numero > 0 && <>
            <div class="comandi"><button type="button" class="secondario" onClick={() => void scarica()}>⬇ CSV (Excel)</button></div>
            <table class="tabella" aria-label="Per categoria">
              <thead><tr><th>Categoria</th><th>Pagato</th><th>Netto IVA</th></tr></thead>
              <tbody>{r.perCategoria.map((c) => (
                <tr key={c.categoria}>
                  <th scope="row">{c.icona} {c.nome}{c.voci.length > 1 && <><br /><small>{c.voci.map((v) => `${v.voce} ${euro(v.totale)}`).join(' · ')}</small></>}</th>
                  <td>{euro(c.totale)}</td><td>{euro(c.netto)}</td>
                </tr>
              ))}</tbody>
            </table>
            <h2>Spese di {nomeMese(mese)}</h2>
            <table class="tabella" aria-label="Spese del mese">
              <tbody>{delMese.map((s) => (
                <tr key={s.id}>
                  <th scope="row">{s.descrizione}<br /><small>{giornoIt(s.giorno)} · {s.voce}
                    {s.aliquota ? ` · IVA ${s.aliquota}% ${euro(scorporo(s).iva / 100)}` : ''}{s.persona ? ` · ${s.persona}` : ''}{s.evento ? ` · ${nomeEvento(s.evento)}` : ''}</small></th>
                  <td>{euro(s.importo)}</td>
                  <td class="azioni">
                    <button type="button" class="secondario" aria-label={`Correggi ${s.descrizione}`} onClick={() => correggi(s)}>✏️</button>
                    <button type="button" class="secondario" aria-label={`Elimina ${s.descrizione}`} onClick={() => elimina(s)}>🗑</button>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </>}
        </div>
      )}
    </section>
  );
}
