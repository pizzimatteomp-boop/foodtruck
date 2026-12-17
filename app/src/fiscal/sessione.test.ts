/**
 * Dal 16/12/2026 il portale, a sessione scaduta, non risponde più 401 ma rimanda (302) alla home del
 * portale (PortaleWeb/home). Cassa e scarico fatture devono riconoscerlo come «sessione scaduta»:
 * niente emesso, nuovo accesso automatico, messaggio chiaro.
 */
import { describe, expect, it } from 'vitest';
import { conRiaccesso } from './cassaAgenzia';
import { ErroreCassetto, elencoRicevute } from './cassetto';
import { fuoriSessione, Traccia } from './portale';
import { eSessioneScaduta, ServizioDCO } from './servizio';
import { SessioneScaduta, type Risposta, type Trasporto } from './trasporto';

const HOME = 'https://portale.agenziaentrate.gov.it/PortaleWeb/home?to=FATBTB';
const rimando: Risposta = { stato: 302, tipo: '', corpo: '' };
const seguito: Risposta = { stato: 200, tipo: 'text/html;charset=UTF-8', corpo: '<html>', urlFinale: HOME };
const ok: Risposta = { stato: 200, tipo: 'application/json', corpo: { esito: true, idtrx: '7', progressivo: 'DCW2026/1-7', errori: [] } };

describe('sessione scaduta col nuovo rimando del portale', () => {
  it('riconosciuta sia come 302 sia come pagina del portale dopo il rimando', () => {
    expect(eSessioneScaduta(rimando)).toBe(true);
    expect(eSessioneScaduta(seguito)).toBe(true);
    expect(eSessioneScaduta({ ...seguito, tipo: 'application/json' })).toBe(true);
    expect(eSessioneScaduta(ok)).toBe(false);
    expect(fuoriSessione({ stato: 302, url: 'https://ivaservizi.agenziaentrate.gov.it/x' })).toBe(true);
    expect(fuoriSessione({ stato: 200, url: HOME })).toBe(true);
    expect(fuoriSessione({ stato: 200, url: 'https://ivaservizi.agenziaentrate.gov.it/cons/x' })).toBe(false);
  });

  it('cassa: lo scontrino non è considerato emesso (SessioneScaduta, non un invio in sospeso)', async () => {
    const t: Trasporto = { invia: async () => rimando };
    await expect(new ServizioDCO(t).invia({})).rejects.toBeInstanceOf(SessioneScaduta);
  });

  it('cassa: rifà l\'accesso da sola e ripete la richiesta', async () => {
    let dentro = false;
    let accessi = 0;
    const t: Trasporto = { invia: async () => (dentro ? ok : rimando) };
    const tr = conRiaccesso(t, async () => { accessi++; dentro = true; });
    expect(await new ServizioDCO(tr).invia({})).toEqual({ idtrx: '7', progressivo: 'DCW2026/1-7' });
    expect(accessi).toBe(1);
  });

  it('fatture: messaggio chiaro invece di un errore generico', async () => {
    const t = new Traccia(async (q) => ({ stato: 302, url: q.url, intestazioni: { Location: HOME }, testo: '' }));
    const e = await elencoRicevute(t, '2026-11-01', '2026-11-30').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroreCassetto);
    expect((e as Error).message).toMatch(/sessione del portale/);
  });
});

describe('controllo del collegamento (prova di due casse)', () => {
  const dati = { stato: 200, tipo: 'application/json', corpo: { identificativiFiscali: { partitaIva: '00000000000', codiceFiscale: 'X' }, altriDatiIdentificativi: { nome: 'A', cognome: 'B', indirizzo: 'Via', cap: '00100', comune: 'Roma', provincia: 'RM' } } };
  it('«valida» se la sessione regge, «riaperta» se l\'altro dispositivo l\'ha chiusa', async () => {
    const { collegaAgenzia } = await import('./cassaAgenzia');
    const { archivioInMemoria } = await import('./emissione');
    let chiusa = false;
    const t: Trasporto = { invia: async () => (chiusa ? rimando : dati) };
    const tr = conRiaccesso(t, async () => { chiusa = false; });
    const c = await collegaAgenzia(tr, archivioInMemoria());
    expect(await c.controllaSessione()).toBe('valida');
    chiusa = true; // l'altro dispositivo ha fatto l'accesso
    expect(await c.controllaSessione()).toBe('riaperta');
    expect(await c.controllaSessione()).toBe('valida');
  });
});
