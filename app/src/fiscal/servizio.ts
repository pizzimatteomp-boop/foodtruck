/**
 * Le chiamate al documento commerciale online (vedi CLAUDE.md, «Documento commerciale online»),
 * con gli errori classificati: rete, sessione scaduta, rifiuto dell'Agenzia, errore del servizio.
 */
import { leggiEsito, type DocumentoLetto } from './dco';
import { ErroreServizio, RifiutoAgenzia, SessioneScaduta, type Richiesta, type Risposta, type Trasporto } from './trasporto';

/**
 * Il portale, se la sessione è scaduta, risponde con 401/403, con la pagina di accesso (HTML) o, dal
 * 16/12/2026, con un rimando (302) alla home del portale (PortaleWeb/home): la richiesta non è stata eseguita.
 */
export function eSessioneScaduta(r: Risposta): boolean {
  return r.stato === 401 || r.stato === 403 || (r.stato >= 300 && r.stato < 400)
    || /\/sam\/UI\/Login|\/PortaleWeb\/home/i.test(r.urlFinale ?? '')
    || (r.stato === 200 && /text\/html/i.test(r.tipo));
}

export class ServizioDCO {
  constructor(private readonly t: Trasporto) {}

  private async chiama(r: Richiesta): Promise<Risposta> {
    const x = await this.t.invia(r);
    if (eSessioneScaduta(x)) throw new SessioneScaduta();
    if (x.stato >= 400 || x.stato === 0) throw new ErroreServizio(x.stato);
    return x;
  }

  async datiFiscali(): Promise<unknown> {
    return (await this.chiama({ metodo: 'GET', percorso: 'doc/documenti/dati/fiscali' })).corpo;
  }

  /** Invia vendita, annullo o reso. Esito negativo → RifiutoAgenzia (niente emesso). */
  async invia(documento: unknown): Promise<{ idtrx: string; progressivo: string }> {
    const e = leggiEsito((await this.chiama({ metodo: 'POST', percorso: 'doc/documenti/', corpo: documento })).corpo);
    if (!e.ok) throw new RifiutoAgenzia(e.errori);
    return { idtrx: e.idtrx, progressivo: e.progressivo };
  }

  async documento(idtrx: string): Promise<DocumentoLetto> {
    return (await this.chiama({ metodo: 'GET', percorso: `doc/documenti/${encodeURIComponent(idtrx)}/` })).corpo as DocumentoLetto;
  }

  /**
   * Ultima vendita confermata (null se non ce n'è nessuna o non si riconosce).
   * L'Agenzia risponde con un numero, l'idtrx (visto l'8/11/2026): lo scontrino si legge poi con documento().
   * Si accetta anche un oggetto già completo (forma del simulatore precedente).
   */
  async ultimaVendita(): Promise<DocumentoLetto | null> {
    const c = (await this.chiama({ metodo: 'GET', percorso: 'doc/documenti/ultimo/' })).corpo;
    if (c && typeof c === 'object' && 'idtrx' in c) return c as DocumentoLetto;
    const id = typeof c === 'number' ? String(c) : typeof c === 'string' ? c.trim() : '';
    if (!/^\d+$/.test(id) || /^0+$/.test(id)) return null;
    let d: DocumentoLetto;
    try { d = await this.documento(id); } catch (e) { if (e instanceof ErroreServizio && e.stato === 404) return null; throw e; }
    return { ...d, idtrx: d.idtrx ? String(d.idtrx) : id };
  }

  /** Risposta di «ultimo» così com'è (per capirne la forma). */
  async ultimoGrezzo(): Promise<unknown> {
    return (await this.chiama({ metodo: 'GET', percorso: 'doc/documenti/ultimo/' })).corpo;
  }

  async pdf(idtrx: string): Promise<Uint8Array> {
    const c = (await this.chiama({ metodo: 'GET', percorso: `doc/documenti/${encodeURIComponent(idtrx)}/stampa/?regalo=false` })).corpo;
    if (!(c instanceof Uint8Array)) throw new ErroreServizio(200);
    return c;
  }
}
