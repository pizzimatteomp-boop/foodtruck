/**
 * Regole del database (firestore.rules) provate sull'emulatore, con le persone dei tre ruoli.
 * Ogni test parte da un database pulito con: Matteo titolare, Anna cassa, Luca team,
 * Ex (cassa disattivata) e Nuovo (collegato ma mai abilitato).
 */
import { readFileSync } from 'node:fs';
import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, type Firestore,
} from 'firebase/firestore';
import { leggiProfilo } from '../../src/firebase/profilo.db';
import { preparaPersona } from '../../src/persone/persone';
import { elencaPersone, salvaPersona } from '../../src/persone/persone.db';
import { leggiPlanner } from '../../src/importazione/planner';
import { salvaImportPlanner } from '../../src/importazione/salva.db';
import { collegaArticolo, eliminaIngrediente, salvaEtichetta, salvaIngrediente, unisciIngredienti } from '../../src/ingredienti/operazioni.db';
import type { Articolo, Prodotto } from '../../src/foodcost/modello';
import { readFileSync as leggiFile } from 'node:fs';
import { leggiFatturaPA } from '../../src/fatture/fatturapa';
import { pianoFatture } from '../../src/fatture/piano';
import { salvaAcquistoManuale, salvaFatture } from '../../src/fatture/salva.db';
import { eliminaProdotto, impostaInMenu, salvaProdotto } from '../../src/prodotti/operazioni.db';
import { pubblicaMenu } from '../../src/menu/menu.db';
import { salvaFotografia, salvaSogliaRincaro } from '../../src/storico/storico.db';
import { preparaAcquistoManuale } from '../../src/fatture/manuale';
import { eliminaSpesa, modificaSpesa, salvaSpesa } from '../../src/spese/spese.db';
import { salvaCollegamento } from '../../src/spese/foglio.db';

let env: RulesTestEnvironment;

const PERSONE = {
  matteo: { ruolo: 'titolare', attivo: true, nome: 'Matteo' },
  anna: { ruolo: 'cassa', attivo: true, nome: 'Anna' },
  luca: { ruolo: 'team', attivo: true, nome: 'Luca' },
  marco: { ruolo: 'magazziniere', attivo: true, nome: 'Marco' },
  ex: { ruolo: 'cassa', attivo: false, nome: 'Ex' },
} as const;
type Chi = keyof typeof PERSONE | 'nuovo' | (string & {});

const db = (chi: Chi): Firestore => env.authenticatedContext(chi).firestore() as unknown as Firestore;
const anonimo = (): Firestore => env.unauthenticatedContext().firestore() as unknown as Firestore;

const firma = (chi: Chi) => ({ creatoDa: chi, creatoIl: serverTimestamp() });
const scontrino = (chi: Chi, extra: Record<string, unknown> = {}) => ({
  tipo: 'V', idtrx: '265328092', progressivo: 'DCW2026/6535-7349', evento: 'ev1', totale: 1.5, ambiente: 'simulatore', cassa: 'Cassa 1',
  pagamento: 'contanti', righe: [{ descrizione: 'Acqua', quantita: 1, prezzo: 1.5, aliquota: '22' }], giorno: '2026-11-07', ...firma(chi), ...extra,
});
/** Registra uno scontrino col suo id (ambiente-idtrx). */
const registra = (chi: Chi, extra: Record<string, unknown> = {}) => {
  const d = scontrino(chi, extra) as Record<string, unknown>;
  return setDoc(doc(db(chi), 'scontrini', `${String(d.ambiente)}-${String(d.idtrx)}`), d);
};
const movimento = (chi: Chi, extra: Record<string, unknown> = {}) => ({
  tipo: 'pasto_staff', prodotto: 'r1', descrizione: 'Kebab', quantita: 1, motivo: 'pranzo staff', persona: 'Luca', evento: 'ev1',
  cassa: 'Cassa 1', giorno: '2026-11-10', gruppo: 'g1', ...firma(chi), ...extra,
});

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-vegman',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(() => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const d = c.firestore();
    for (const [uid, p] of Object.entries(PERSONE)) await setDoc(doc(d, 'utenti', uid), p);
    await setDoc(doc(d, 'eventi', 'ev1'), { nome: 'Festa di Osimo', dal: '2026-11-07', al: '2026-11-08', paese: 'IT', stato: 'aperto' });
    await setDoc(doc(d, 'prodotti', 'r1'), { nome: 'Kebab', tipo: 'vendibile', gruppo: '', prezzo: 12, resa: { quantita: 1, unita: 'pz' }, ricetta: [], quotaVendite: 0 });
    await setDoc(doc(d, 'ingredienti', 'i1'), { nome: 'Ceci', categoria: 'alimentare', unita: 'g', gruppo: '', confezione: null });
    await setDoc(doc(d, 'articoli', 'art1'), { nome: 'CECI 5 KG', unita: 'PZ', categoria: null, ingrediente: null, fattore: 1 });
    await setDoc(doc(d, 'acquisti', 'a1'), { fornitore: 'X', totale: 100 });
    await setDoc(doc(d, 'scontrini', 's1'), { tipo: 'V', totale: 1.5 });
    await setDoc(doc(d, 'movimenti', 'm1'), { tipo: 'scarto' });
  });
});

describe('chi non è abilitato non entra', () => {
  it('senza accesso: niente', async () => {
    await assertFails(getDoc(doc(anonimo(), 'eventi', 'ev1')));
    await assertFails(getDoc(doc(anonimo(), 'utenti', 'matteo')));
  });

  it('collegato ma mai abilitato: niente, nemmeno il proprio profilo', async () => {
    await assertFails(getDoc(doc(db('nuovo'), 'eventi', 'ev1')));
    await assertFails(getDoc(doc(db('nuovo'), 'utenti', 'nuovo')));
    expect(await leggiProfilo(db('nuovo'), 'nuovo')).toBeNull();
  });

  it('disattivato: niente, anche se il ruolo era cassa', async () => {
    await assertFails(getDoc(doc(db('ex'), 'eventi', 'ev1')));
    await assertFails(registra('ex'));
  });

  it('non si può creare il proprio profilo da soli', async () => {
    await assertFails(setDoc(doc(db('nuovo'), 'utenti', 'nuovo'), { ruolo: 'titolare', attivo: true }));
  });

  it('collezioni non previste: chiuse anche al titolare', async () => {
    await assertFails(setDoc(doc(db('matteo'), 'segreti', 'x'), { a: 1 }));
  });
});

describe('persone e ruoli', () => {
  it('ognuno legge il proprio profilo, il titolare tutti', async () => {
    expect(await leggiProfilo(db('anna'), 'anna')).toMatchObject({ ruolo: 'cassa', attivo: true });
    await assertFails(getDoc(doc(db('anna'), 'utenti', 'luca')));
    await assertSucceeds(getDocs(collection(db('matteo'), 'utenti')));
  });

  it('solo il titolare assegna i ruoli', async () => {
    await assertSucceeds(setDoc(doc(db('matteo'), 'utenti', 'nuovo'), { ruolo: 'team', attivo: true, nome: 'Nuovo' }));
    await assertFails(updateDoc(doc(db('anna'), 'utenti', 'anna'), { ruolo: 'titolare' }));
  });

  it('ruoli inventati o campi in più: rifiutati', async () => {
    await assertFails(setDoc(doc(db('matteo'), 'utenti', 'nuovo'), { ruolo: 'admin', attivo: true }));
    await assertFails(setDoc(doc(db('matteo'), 'utenti', 'nuovo'), { ruolo: 'team', attivo: true, paga: 10 }));
  });

  it('il titolare non può chiudersi fuori da solo', async () => {
    await assertFails(updateDoc(doc(db('matteo'), 'utenti', 'matteo'), { attivo: false }));
    await assertFails(updateDoc(doc(db('matteo'), 'utenti', 'matteo'), { ruolo: 'team' }));
    await assertFails(deleteDoc(doc(db('matteo'), 'utenti', 'matteo')));
    await assertSucceeds(updateDoc(doc(db('matteo'), 'utenti', 'luca'), { attivo: false }));
  });
});

describe('eventi: solo il titolare, con i campi giusti', () => {
  const ev = { nome: 'Sagra', dal: '2026-11-10', al: '2026-11-11', luogo: 'Osimo', paese: 'IT', stato: 'aperto' };
  it('il titolare crea, modifica e chiude un evento; la cassa lo legge ma non lo tocca', async () => {
    await assertSucceeds(setDoc(doc(db('matteo'), 'eventi', 'e2'), ev));
    await assertSucceeds(updateDoc(doc(db('matteo'), 'eventi', 'e2'), { stato: 'chiuso' }));
    await assertSucceeds(getDoc(doc(db('anna'), 'eventi', 'e2')));
    await assertFails(setDoc(doc(db('anna'), 'eventi', 'e3'), ev));
  });
  it('campi sbagliati: rifiutato', async () => {
    for (const x of [{ nome: '' }, { dal: '10/11/2026' }, { al: '2026-11-09' }, { paese: 'Italia' }, { stato: 'boh' }, { extra: 1 }, { luogo: 'x'.repeat(121) }]) {
      await assertFails(setDoc(doc(db('matteo'), 'eventi', 'e4'), { ...ev, ...x }));
    }
  });
});

describe('anagrafiche, acquisti, eventi', () => {
  it('il team legge eventi e ricette ma non li modifica', async () => {
    await assertSucceeds(getDoc(doc(db('luca'), 'eventi', 'ev1')));
    await assertSucceeds(getDoc(doc(db('luca'), 'prodotti', 'r1')));
    await assertSucceeds(getDoc(doc(db('luca'), 'ingredienti', 'i1')));
    await assertFails(updateDoc(doc(db('anna'), 'prodotti', 'r1'), { nome: 'Altro' }));
    await assertFails(setDoc(doc(db('luca'), 'ingredienti', 'i2'), { nome: 'X' }));
    await assertSucceeds(updateDoc(doc(db('matteo'), 'eventi', 'ev1'), { nome: 'Festa' }));
  });

  it('fatture, articoli e prezzi d\'acquisto: solo il titolare', async () => {
    for (const c of ['acquisti', 'articoli']) {
      const id = c === 'acquisti' ? 'a1' : 'art1';
      await assertSucceeds(getDoc(doc(db('matteo'), c, id)));
      await assertFails(getDoc(doc(db('anna'), c, id)));
      await assertFails(getDoc(doc(db('luca'), c, id)));
      await assertFails(setDoc(doc(db('anna'), c, 'nuovo'), { x: 1 }));
    }
  });

  it('registro degli import: lo scrive solo il titolare, firmato, e non si cambia', async () => {
    const ref = await assertSucceeds(addDoc(collection(db('matteo'), 'importazioni'), { origine: 'planner', ...firma('matteo') }));
    await assertFails(addDoc(collection(db('matteo'), 'importazioni'), { origine: 'altro', ...firma('matteo') }));
    await assertFails(addDoc(collection(db('anna'), 'importazioni'), { origine: 'planner', ...firma('anna') }));
    await assertFails(updateDoc(doc(db('matteo'), 'importazioni', ref.id), { origine: 'fatture' }));
    await assertFails(getDoc(doc(db('luca'), 'importazioni', ref.id)));
  });
});

describe('più casse: archivio comune per l\'anti-doppioni', () => {
  it('la cassa vede gli scontrini registrati dalle altre casse dell\'evento', async () => {
    const { altreCasse } = await import('../../src/cassa/archivio.db');
    await assertSucceeds(registra('anna', { idtrx: '900', ambiente: 'agenzia', evento: 'ev-due', cassa: 'Tablet', giorno: '2026-12-17' }));
    const telefono = altreCasse(db('anna'), 'ev-due', 'Telefono', () => '2026-12-17');
    expect(await telefono.registrato('900')).toBe(true);
    expect(await telefono.registrato('901')).toBe(false);
    expect(await telefono.attive()).toBe(true);
    // la stessa cassa, un altro giorno o un altro evento: nessun'altra cassa attiva
    expect(await altreCasse(db('anna'), 'ev-due', 'Tablet', () => '2026-12-17').attive()).toBe(false);
    expect(await altreCasse(db('anna'), 'ev-due', 'Telefono', () => '2026-12-18').attive()).toBe(false);
    expect(await altreCasse(db('anna'), 'ev-altro', 'Telefono', () => '2026-12-17').attive()).toBe(false);
  });
});

describe('scontrini: si registrano e basta', () => {
  it('la cassa registra una vendita firmata, col suo id', async () => {
    await assertSucceeds(registra('anna'));
    await assertSucceeds(registra('anna', { idtrx: '1', ambiente: 'agenzia', pagamento: 'elettronico', sumup: 'TX1' }));
  });

  it('lo stesso scontrino non si registra due volte; id diverso da ambiente-idtrx rifiutato', async () => {
    await assertSucceeds(registra('anna', { idtrx: '77' }));
    await assertFails(registra('anna', { idtrx: '77' }));
    await assertFails(setDoc(doc(db('anna'), 'scontrini', 'altro'), scontrino('anna', { idtrx: '78' })));
    await assertFails(addDoc(collection(db('anna'), 'scontrini'), scontrino('anna', { idtrx: '79' })));
  });

  it('nessuno modifica o cancella uno scontrino, nemmeno il titolare', async () => {
    await assertFails(updateDoc(doc(db('matteo'), 'scontrini', 's1'), { totale: 0 }));
    await assertFails(deleteDoc(doc(db('matteo'), 'scontrini', 's1')));
    await assertFails(deleteDoc(doc(db('anna'), 'scontrini', 's1')));
  });

  it('firma obbligatoria: non a nome di altri né con l\'ora del telefono', async () => {
    await assertFails(registra('anna', { idtrx: '2', creatoDa: 'matteo' }));
    await assertFails(registra('anna', { idtrx: '3', creatoIl: new Date() }));
  });

  it('annullo e reso devono citare lo scontrino originale', async () => {
    await assertFails(registra('anna', { idtrx: '4', tipo: 'A' }));
    await assertSucceeds(registra('anna', { idtrx: '5', tipo: 'A', progressivoOriginale: 'DCW2026/6535-7349', idtrxOriginale: '265328092', pagamento: 'nessuno' }));
  });

  it('dati mancanti, campi estranei o valori sbagliati: rifiutato', async () => {
    await assertFails(registra('anna', { idtrx: '6', tipo: 'X' }));
    await assertFails(registra('anna', { idtrx: '' }));
    await assertFails(registra('anna', { idtrx: '7', totale: -1 }));
    await assertFails(registra('anna', { idtrx: '8', ambiente: 'finto' }));
    await assertFails(registra('anna', { idtrx: '9', pagamento: 'bitcoin' }));
    await assertFails(registra('anna', { idtrx: '10', giorno: '7/11/2026' }));
    await assertFails(registra('anna', { idtrx: '11', cassa: '' }));
    await assertFails(registra('anna', { idtrx: '12', righe: 'tante' }));
    await assertFails(registra('anna', { idtrx: '13', segreto: 'x' }));
    await assertFails(registra('anna', { idtrx: '14', sumup: '' }));
  });

  it('scontrino emesso dopo dal registro di emergenza: con l\'ora della vendita', async () => {
    await assertSucceeds(registra('anna', { idtrx: '40', emergenza: 1762890000000 }));
    await assertFails(registra('anna', { idtrx: '41', emergenza: 'ieri' }));
    await assertFails(registra('anna', { idtrx: '42', tipo: 'A', progressivoOriginale: 'P1', pagamento: 'nessuno', emergenza: 1762890000000 }));
  });

  it('il team non registra né legge scontrini', async () => {
    await assertFails(registra('luca', { idtrx: '15' }));
    await assertFails(getDoc(doc(db('luca'), 'scontrini', 's1')));
  });
});

describe('movimenti senza incasso', () => {
  it('pasto staff, prova e scarto registrati dalla cassa', async () => {
    for (const tipo of ['omaggio', 'pasto_staff', 'organizzatore', 'prova', 'scarto']) {
      await assertSucceeds(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { tipo })));
    }
  });

  it('persona facoltativa', async () => {
    const { persona: _p, ...senza } = movimento('anna');
    await assertSucceeds(addDoc(collection(db('anna'), 'movimenti'), senza));
  });

  it('nessun campo di incasso: se c\'è un pagamento è una vendita', async () => {
    for (const campo of ['importo', 'incasso', 'pagato', 'prezzo']) {
      await assertFails(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { [campo]: 5 })));
    }
  });

  it('solo i tipi previsti, con motivo e quantità', async () => {
    await assertFails(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { tipo: 'vendita' })));
    await assertFails(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { motivo: '' })));
    const { motivo: _m, ...senzaMotivo } = movimento('anna');
    await assertSucceeds(addDoc(collection(db('anna'), 'movimenti'), senzaMotivo));
    await assertFails(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { quantita: 0 })));
    await assertFails(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { quantita: 1.5 })));
    await assertFails(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { scontrino: 's1' })));
    await assertFails(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { giorno: '10/11/2026' })));
    await assertFails(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { persona: '' })));
    await assertFails(addDoc(collection(db('anna'), 'movimenti'), movimento('anna', { cassa: '' })));
  });

  it('non si modificano né cancellano; li vede solo il titolare', async () => {
    await assertFails(updateDoc(doc(db('matteo'), 'movimenti', 'm1'), { tipo: 'prova' }));
    await assertFails(deleteDoc(doc(db('matteo'), 'movimenti', 'm1')));
    await assertSucceeds(getDoc(doc(db('matteo'), 'movimenti', 'm1')));
    await assertFails(getDoc(doc(db('anna'), 'movimenti', 'm1')));
    await assertFails(addDoc(collection(db('luca'), 'movimenti'), movimento('luca')));
  });
});

describe('quadratura di cassa e registro', () => {
  it('la cassa registra la conta, la vede il titolare, non si cambia', async () => {
    const q = (extra: Record<string, unknown> = {}) => ({
      evento: 'ev1', cassa: 'Cassa 1', giorno: '2026-11-10', dal: 1762790400000, fondo: 100, contanti: 320, pos: 540.5,
      attesoContanti: 325, attesoPos: 540.5, scontrini: 40, annulli: 1, nota: 'manca un resto', ...firma('anna'), ...extra,
    });
    const ref = await assertSucceeds(addDoc(collection(db('anna'), 'quadrature'), q()));
    await assertSucceeds(getDoc(doc(db('anna'), 'quadrature', ref.id)));
    await assertSucceeds(getDoc(doc(db('matteo'), 'quadrature', ref.id)));
    await assertFails(updateDoc(doc(db('matteo'), 'quadrature', ref.id), { contanti: 300 }));
    await assertFails(deleteDoc(doc(db('matteo'), 'quadrature', ref.id)));
    await assertFails(addDoc(collection(db('anna'), 'quadrature'), q({ contanti: -5 })));
    await assertFails(addDoc(collection(db('anna'), 'quadrature'), q({ cassa: '' })));
    await assertFails(addDoc(collection(db('anna'), 'quadrature'), q({ scontrini: 1.5 })));
    await assertFails(addDoc(collection(db('anna'), 'quadrature'), q({ giorno: 'ieri' })));
    await assertFails(addDoc(collection(db('anna'), 'quadrature'), q({ extra: 1 })));
    await assertFails(addDoc(collection(db('luca'), 'quadrature'), { ...q(), ...firma('luca') }));
    const { pos: _pos, ...senzaPos } = q();
    await assertFails(addDoc(collection(db('anna'), 'quadrature'), senzaPos));
    // il conteggio di una chiusura che lo ha già dentro non si aggiunge
    await assertFails(setDoc(doc(db('matteo'), 'conteggi', ref.id), { evento: 'ev1', chiusoDa: 'anna', contanti: 1, pos: 0, ...firma('matteo') }));
  });

  it('chiusura in due passi: il conteggio lo aggiunge chi ha chiuso o il titolare, una volta sola', async () => {
    const q = { evento: 'ev1', cassa: 'Cassa 1', giorno: '2026-12-18', dal: 1, fondo: 100, attesoContanti: 325, attesoPos: 40, scontrini: 4, annulli: 0, ...firma('anna') };
    const a = await assertSucceeds(addDoc(collection(db('anna'), 'quadrature'), q));
    const b = await assertSucceeds(addDoc(collection(db('anna'), 'quadrature'), q));
    const m = await assertSucceeds(addDoc(collection(db('matteo'), 'quadrature'), { ...q, ...firma('matteo') }));
    // la cassa rilegge solo le sue chiusure
    await assertSucceeds(getDocs(query(collection(db('anna'), 'quadrature'), where('creatoDa', '==', 'anna'))));
    await assertFails(getDocs(collection(db('anna'), 'quadrature')));
    await assertFails(getDoc(doc(db('anna'), 'quadrature', m.id)));
    const c = (chi: string, extra: Record<string, unknown> = {}) => ({ evento: 'ev1', chiusoDa: 'anna', contanti: 320, pos: 40, nota: 'contato il giorno dopo', ...firma(chi), ...extra });
    // la cassa non conta le chiusure degli altri; campi controllati
    await assertFails(setDoc(doc(db('anna'), 'conteggi', m.id), c('anna', { chiusoDa: 'matteo' })));
    await assertFails(setDoc(doc(db('anna'), 'conteggi', a.id), c('anna', { chiusoDa: 'matteo' })));
    await assertFails(setDoc(doc(db('anna'), 'conteggi', a.id), c('anna', { evento: 'ev2' })));
    await assertFails(setDoc(doc(db('anna'), 'conteggi', a.id), c('anna', { contanti: -1 })));
    await assertFails(setDoc(doc(db('anna'), 'conteggi', a.id), c('anna', { extra: 1 })));
    await assertFails(setDoc(doc(db('anna'), 'conteggi', 'nessuna'), c('anna')));
    await assertFails(setDoc(doc(db('luca'), 'conteggi', a.id), c('luca')));
    await assertSucceeds(setDoc(doc(db('anna'), 'conteggi', a.id), c('anna')));
    // una volta sola, non si cambia né cancella
    await assertFails(setDoc(doc(db('anna'), 'conteggi', a.id), c('anna', { contanti: 325 })));
    await assertFails(setDoc(doc(db('matteo'), 'conteggi', a.id), c('matteo', { contanti: 325 })));
    await assertFails(updateDoc(doc(db('matteo'), 'conteggi', a.id), { contanti: 325 }));
    await assertFails(deleteDoc(doc(db('matteo'), 'conteggi', a.id)));
    // il titolare conta anche le chiusure della cassa
    await assertSucceeds(setDoc(doc(db('matteo'), 'conteggi', b.id), c('matteo')));
    await assertSucceeds(getDocs(query(collection(db('anna'), 'conteggi'), where('chiusoDa', '==', 'anna'))));
    await assertFails(getDocs(collection(db('anna'), 'conteggi')));
    await assertSucceeds(getDocs(collection(db('matteo'), 'conteggi')));
  });

  it('raccolte non previste: chiuse a tutti, anche al titolare', async () => {
    await assertFails(addDoc(collection(db('matteo'), 'comande'), { stato: 'aperta' }));
    await assertFails(addDoc(collection(db('luca'), 'registro'), { azione: 'x', ...firma('luca') }));
    await assertFails(getDoc(doc(db('matteo'), 'eventi', 'ev1', 'checklist', 'v1')));
  });
});

describe('gestione persone dall\'app (modulo persone.ts)', () => {
  const UID_NUOVO = 'NuovoUtente0123456789abcdef';

  it('il titolare vede tutti in ordine e abilita una persona nuova', async () => {
    const prima = await elencaPersone(db('matteo'));
    expect(prima.map((p) => p.nome)).toEqual(['Matteo', 'Anna', 'Marco', 'Luca', 'Ex']);
    const { uid, dati } = preparaPersona({ codice: UID_NUOVO, nome: 'Giulia', ruolo: 'cassa' }, 'matteo');
    await salvaPersona(db('matteo'), uid, dati);
    expect(await leggiProfilo(db(UID_NUOVO as Chi), UID_NUOVO)).toMatchObject({ ruolo: 'cassa', attivo: true, nome: 'Giulia' });
  });

  it('la cassa non può elencare né abilitare persone', async () => {
    await assertFails(elencaPersone(db('anna')));
    await assertFails(salvaPersona(db('anna'), UID_NUOVO, { ruolo: 'team', attivo: true, nome: 'X', email: '' }));
  });
});

describe('import da VegMan Planner nel database', () => {
  const backup = {
    ingredients: [{ id: 'i-pan', name: 'Panino', unit: 'pz', priceArticleId: 'a-pan', priceFactor: 15 }],
    products: [{ id: 'p-cas', name: 'Casciù', kind: 'sellable', price: 10, yieldQty: 1, recipe: [{ refType: 'ingredient', refId: 'i-pan', qty: 1 }] }],
    purchases: [{ id: 'r1', date: '2026-05-14', supplier: 'METRO', description: 'PANINI', qty: 3, unit: 'CO', unitPrice: 13.8, articleId: 'a-pan' }],
    priceArticles: [{ id: 'a-pan', name: 'PANINI', unit: 'CO' }],
  };

  it('il titolare importa; rifarlo non crea doppioni; il team vede ingredienti e prodotti ma non i prezzi', async () => {
    const r = leggiPlanner(backup);
    await salvaImportPlanner(db('matteo'), r, 'matteo');
    await salvaImportPlanner(db('matteo'), r, 'matteo');
    expect((await getDocs(collection(db('matteo'), 'acquisti'))).docs.filter((d) => d.id === 'r1')).toHaveLength(1);
    expect((await getDoc(doc(db('matteo'), 'articoli', 'a-pan'))).data()).toMatchObject({ ingrediente: 'i-pan', fattore: 15 });
    expect((await getDocs(collection(db('matteo'), 'importazioni'))).size).toBe(2);
    await assertSucceeds(getDoc(doc(db('luca'), 'prodotti', 'p-cas')));
    await assertSucceeds(getDoc(doc(db('luca'), 'ingredienti', 'i-pan')));
    await assertFails(getDoc(doc(db('luca'), 'acquisti', 'r1')));
    await assertFails(getDoc(doc(db('luca'), 'articoli', 'a-pan')));
  });

  it('la cassa non può importare', async () => {
    await assertFails(salvaImportPlanner(db('anna'), leggiPlanner(backup), 'anna'));
  });
});

describe('ingredienti e articoli: solo dati in forma corretta', () => {
  const ing = { nome: 'Tovagliolo', categoria: 'packaging', unita: 'pz', gruppo: '', confezione: 500 };
  const art = { nome: 'CECI 5 KG', unita: 'PZ', categoria: 'alimentare', ingrediente: 'i1', fattore: 5000 };

  it('il titolare crea e modifica; categoria, unità e confezione controllate', async () => {
    await assertSucceeds(setDoc(doc(db('matteo'), 'ingredienti', 'tov'), ing));
    await assertFails(setDoc(doc(db('matteo'), 'ingredienti', 'x'), { ...ing, categoria: 'non_alimentare' }));
    await assertFails(setDoc(doc(db('matteo'), 'ingredienti', 'x'), { ...ing, nome: '' }));
    await assertFails(setDoc(doc(db('matteo'), 'ingredienti', 'x'), { ...ing, confezione: 0 }));
    await assertFails(setDoc(doc(db('matteo'), 'ingredienti', 'x'), { ...ing, prezzo: 3 }));
    await assertSucceeds(deleteDoc(doc(db('matteo'), 'ingredienti', 'tov')));
  });

  it('collegamento articolo → ingrediente con conversione positiva', async () => {
    await assertSucceeds(setDoc(doc(db('matteo'), 'articoli', 'art1'), art));
    await assertSucceeds(setDoc(doc(db('matteo'), 'articoli', 'art1'), { ...art, ingrediente: null, categoria: 'non_alimentare' }));
    await assertFails(setDoc(doc(db('matteo'), 'articoli', 'art1'), { ...art, fattore: 0 }));
    await assertFails(setDoc(doc(db('matteo'), 'articoli', 'art1'), { ...art, categoria: 'altro' }));
    await assertFails(setDoc(doc(db('anna'), 'articoli', 'art1'), art));
  });
});

describe('operazioni sugli ingredienti nel database', () => {
  it('crea, collega un articolo, unisce un doppione aggiornando le ricette', async () => {
    const m = db('matteo');
    const ceci = await salvaIngrediente(m, null, { nome: 'Ceci', categoria: 'alimentare', unita: 'g', gruppo: '', confezione: null });
    const doppio = await salvaIngrediente(m, 'ceci-doppio', { nome: 'Ceci secchi', categoria: 'alimentare', unita: 'g', gruppo: '', confezione: null });
    const art: Articolo = { id: 'art-ceci', nome: 'CECI 5 KG', unita: 'PZ', categoria: null, ingrediente: null, fattore: 1 };
    await collegaArticolo(m, art, doppio, 5000, 'alimentare');
    const collegato = (await getDoc(doc(m, 'articoli', 'art-ceci'))).data() as Omit<Articolo, 'id'>;
    expect(collegato).toMatchObject({ ingrediente: 'ceci-doppio', fattore: 5000, categoria: 'alimentare' });
    const hummus: Prodotto = { id: 'hummus', nome: 'Hummus', tipo: 'vendibile', gruppo: '', prezzo: 5, resa: { quantita: 1, unita: 'pz' }, quotaVendite: 0,
      ricetta: [{ tipo: 'ingrediente', id: 'ceci-doppio', quantita: 100 }] };
    const { id: _h, ...datiHummus } = hummus;
    await setDoc(doc(m, 'prodotti', 'hummus'), datiHummus);
    await unisciIngredienti(m, 'ceci-doppio', ceci, [hummus], [{ ...art, ...collegato, id: 'art-ceci' }]);
    expect((await getDoc(doc(m, 'ingredienti', 'ceci-doppio'))).exists()).toBe(false);
    expect((await getDoc(doc(m, 'articoli', 'art-ceci'))).data()).toMatchObject({ ingrediente: ceci });
    expect((await getDoc(doc(m, 'prodotti', 'hummus'))).data()!.ricetta).toEqual([{ tipo: 'ingrediente', id: ceci, quantita: 100 }]);
  });
});

describe('fatture nel database', () => {
  const fattura = leggiFatturaPA(leggiFile('tests/fatture/fattura-inventata.xml', 'utf8'))[0]!;
  const vuoto = { fatture: new Set<string>(), acquisti: [], articoli: [] };

  it('il titolare carica: fattura, righe e articoli nuovi; la fattura non si modifica', async () => {
    const m = db('matteo');
    const p = pianoFatture([{ file: 'f.xml', fattura }], vuoto);
    await salvaFatture(m, p, 'matteo');
    expect((await getDocs(collection(m, 'acquisti'))).docs.filter((d) => d.data().origine === 'fattura')).toHaveLength(3);
    expect((await getDoc(doc(m, 'articoli', p.articoliNuovi[0]!.id))).data()).toMatchObject({ categoria: null, fornitore: fattura.fornitore.nome, codice: 'CEC5' });
    await assertFails(updateDoc(doc(m, 'fatture', p.fatture[0]!.id), { totale: 0 }));
    await assertFails(getDoc(doc(db('anna'), 'fatture', p.fatture[0]!.id)));
    await assertFails(salvaFatture(db('anna'), pianoFatture([{ file: 'f.xml', fattura: { ...fattura, numero: 'altra' } }], vuoto), 'anna'));
  });

  it('acquisto manuale: articolo collegato e riga di acquisto', async () => {
    const ing = { id: 'i1', nome: 'Ceci', categoria: 'alimentare' as const, unita: 'g', gruppo: '', confezione: null };
    const r = preparaAcquistoManuale({ data: '2026-11-01', fornitore: 'Contadino', quantita: 1000, totale: 3 }, ing, '2026-11-07');
    await salvaAcquistoManuale(db('matteo'), r.articolo, r.acquisto);
    expect((await getDoc(doc(db('matteo'), 'acquisti', r.acquisto.id))).data()).toMatchObject({ origine: 'manuale', quantita: 1000 });
    await assertFails(salvaAcquistoManuale(db('luca'), r.articolo, r.acquisto));
  });
});

describe('etichette degli ingredienti', () => {
  it('si salvano, restano quando si modificano i dati base o si rifà l\'import, e il team le legge', async () => {
    const m = db('matteo');
    const id = await salvaIngrediente(m, 'i-pan', { nome: 'Panino', categoria: 'alimentare', unita: 'pz', gruppo: '', confezione: null });
    const etichetta = { nomeEn: 'Bun', composizione: { it: 'farina di *frumento*', en: '*wheat* flour' }, allergeni: ['glutine' as const], tracce: [], pesoUnitario: 100, controllata: true };
    await salvaEtichetta(m, id, etichetta);
    await salvaIngrediente(m, id, { nome: 'Panino 100 g', categoria: 'alimentare', unita: 'pz', gruppo: 'Burger', confezione: 15 });
    await salvaImportPlanner(m, leggiPlanner({ ingredients: [{ id: 'i-pan', name: 'Panino', unit: 'pz' }], products: [] }), 'matteo');
    const d = (await getDoc(doc(m, 'ingredienti', id))).data()!;
    expect(d.etichetta).toEqual(etichetta);
    expect(d.nome).toBe('Panino');
    await assertSucceeds(getDoc(doc(db('luca'), 'ingredienti', id)));
    await assertFails(setDoc(doc(m, 'ingredienti', 'x'), { nome: 'X', categoria: 'alimentare', unita: 'g', gruppo: '', confezione: null, etichetta: { ...etichetta, prezzo: 3 } }));
  });
});

describe('prodotti e ricette nel database', () => {
  const p = { nome: 'Wrap', nomeEn: 'Wrap', tipo: 'vendibile' as const, gruppo: '', prezzo: 9.5, iva: '10' as const, resa: { quantita: 1, unita: 'pz' },
    ricetta: [{ tipo: 'ingrediente' as const, id: 'i1', quantita: 1 }], quotaVendite: 0, inMenu: true, soglia: 30 };
  it('il titolare crea, modifica, elimina; dati controllati; il team legge ma non scrive', async () => {
    const id = await salvaProdotto(db('matteo'), null, p);
    await salvaProdotto(db('matteo'), id, { ...p, prezzo: 10 });
    expect((await getDoc(doc(db('luca'), 'prodotti', id))).data()).toMatchObject({ prezzo: 10, inMenu: true });
    await assertFails(salvaProdotto(db('matteo'), 'x', { ...p, tipo: 'altro' as never }));
    await assertFails(salvaProdotto(db('matteo'), 'x', { ...p, iva: '7' as never }));
    await assertFails(salvaProdotto(db('matteo'), 'x', { ...p, costo: 3 } as never));
    await assertFails(salvaProdotto(db('luca'), id, p));
    await assertFails(salvaProdotto(db('anna'), id, p));
    await eliminaProdotto(db('matteo'), id);
    expect((await getDoc(doc(db('matteo'), 'prodotti', id))).exists()).toBe(false);
  });
});

describe('menu pubblico', () => {
  const voce = { id: 'k', nome: { it: 'Kebab', en: 'Kebab' }, gruppo: '', prezzo: 12, lista: { it: [{ testo: 'Seitan', grassetto: true }], en: [] }, allergeni: ['glutine' as const], tracce: [] };
  it('lo pubblica il titolare; lo legge chiunque, anche senza accesso; nessun altro lo scrive', async () => {
    await pubblicaMenu(db('matteo'), [voce], 'matteo');
    expect((await getDoc(doc(anonimo(), 'menu', 'pubblico'))).data()!.voci).toEqual([voce]);
    await assertSucceeds(getDoc(doc(db('nuovo'), 'menu', 'pubblico')));
    await assertFails(pubblicaMenu(db('anna'), [voce], 'anna'));
    await assertFails(setDoc(doc(anonimo(), 'menu', 'pubblico'), { voci: [] }));
    await assertFails(setDoc(doc(db('matteo'), 'menu', 'altro'), { voci: [], aggiornatoIl: serverTimestamp(), aggiornatoDa: 'matteo' }));
    await assertFails(setDoc(doc(db('matteo'), 'menu', 'pubblico'), { voci: [], aggiornatoIl: serverTimestamp(), aggiornatoDa: 'matteo', costi: 1 }));
    await assertFails(deleteDoc(doc(db('matteo'), 'menu', 'pubblico')));
  });
});

describe('storico e impostazioni', () => {
  const f = { mese: '2026-10', ingredienti: { i1: { nome: 'Ceci', unita: 'g', prezzo: 0.002, stato: 'recente' } }, prodotti: {} };
  it('fotografia: la salva il titolare una volta, poi non si cambia; gli altri non la vedono', async () => {
    await salvaFotografia(db('matteo'), f, 'matteo');
    await assertFails(salvaFotografia(db('matteo'), { ...f, prodotti: { x: { nome: 'x', prezzo: 1, costo: 0, percentuale: 0, completo: true } } }, 'matteo'));
    await assertFails(deleteDoc(doc(db('matteo'), 'storico', '2026-10')));
    await assertFails(salvaFotografia(db('matteo'), { ...f, mese: 'ottobre' }, 'matteo'));
    await assertFails(getDoc(doc(db('anna'), 'storico', '2026-10')));
    await assertFails(salvaFotografia(db('anna'), { ...f, mese: '2026-09' }, 'anna'));
  });
  it('soglia dei rincari: solo il titolare, tra 1 e 100', async () => {
    await salvaSogliaRincaro(db('matteo'), 15);
    await assertFails(salvaSogliaRincaro(db('matteo'), 0));
    await assertFails(salvaSogliaRincaro(db('anna'), 15));
  });
});

describe('eliminare un ingrediente con fonti, spunta «in menu» immediata', () => {
  it('l\'ingrediente sparisce, i suoi articoli restano scollegati; in menu si cambia da solo', async () => {
    const m = db('matteo');
    const id = await salvaIngrediente(m, 'da-togliere', { nome: 'Vecchio', categoria: 'alimentare', unita: 'g', gruppo: '', confezione: null });
    const a: Articolo = { id: 'art-vecchio', nome: 'VECCHIO 1 KG', unita: 'PZ', categoria: 'alimentare', ingrediente: id, fattore: 1000 };
    await collegaArticolo(m, a, id, 1000, 'alimentare');
    await eliminaIngrediente(m, id, [a]);
    expect((await getDoc(doc(m, 'ingredienti', id))).exists()).toBe(false);
    expect((await getDoc(doc(m, 'articoli', 'art-vecchio'))).data()).toMatchObject({ ingrediente: null, categoria: 'alimentare' });
    const p = await salvaProdotto(m, null, { nome: 'P', tipo: 'vendibile', gruppo: '', prezzo: 5, resa: { quantita: 1, unita: 'pz' }, ricetta: [], quotaVendite: 0, inMenu: false });
    await impostaInMenu(m, p, true);
    expect((await getDoc(doc(m, 'prodotti', p))).data()!.inMenu).toBe(true);
    await assertFails(impostaInMenu(db('anna'), p, false));
  });
});

describe('produzione del laboratorio e coda delle etichette', () => {
  const produzione = (chi: Chi, extra: Record<string, unknown> = {}) => ({
    prodotto: 'r1', nome: 'Mayo', quantita: 5600, unita: 'g', copie: 4, lotto: 'MAY-121126-1530', giorno: '2026-11-12', ...firma(chi), ...extra,
  });
  const etichetta = (chi: Chi, extra: Record<string, unknown> = {}) => ({
    contenuto: { prodotto: 'Mayo', data: '12/11/2026', lotto: 'MAY-121126-1530' }, copie: 4, stato: 'da_stampare', produzione: 'p1', ...firma(chi), ...extra,
  });

  it('la registrano titolare, magazziniere e team; la cassa no; la cancella solo il titolare', async () => {
    for (const chi of ['matteo', 'marco', 'luca'] as const) await assertSucceeds(addDoc(collection(db(chi), 'produzioni'), produzione(chi)));
    await assertFails(addDoc(collection(db('anna'), 'produzioni'), produzione('anna')));
    await assertFails(addDoc(collection(db('luca'), 'produzioni'), produzione('luca', { quantita: 0 })));
    await assertFails(addDoc(collection(db('luca'), 'produzioni'), produzione('luca', { copie: 1.5 })));
    await assertFails(addDoc(collection(db('luca'), 'produzioni'), produzione('luca', { prezzo: 3 })));
    const ref = await addDoc(collection(db('luca'), 'produzioni'), produzione('luca'));
    await assertFails(updateDoc(doc(db('matteo'), 'produzioni', ref.id), { quantita: 1 }));
    await assertFails(deleteDoc(doc(db('marco'), 'produzioni', ref.id)));
    await assertSucceeds(deleteDoc(doc(db('matteo'), 'produzioni', ref.id)));
  });

  it('etichette: il telefono le mette in coda, la stazione le prende e le segna stampate; il contenuto non cambia', async () => {
    const ref = await assertSucceeds(addDoc(collection(db('luca'), 'etichette'), etichetta('luca')));
    await assertFails(addDoc(collection(db('luca'), 'etichette'), etichetta('luca', { stato: 'stampata' })));
    await assertFails(addDoc(collection(db('anna'), 'etichette'), etichetta('anna')));
    // il team non fa da stazione
    await assertFails(updateDoc(doc(db('luca'), 'etichette', ref.id), { stato: 'in_stampa', stazione: 'PC' }));
    await assertFails(updateDoc(doc(db('marco'), 'etichette', ref.id), { stato: 'stampata', stampataIl: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db('marco'), 'etichette', ref.id), { stato: 'in_stampa', stazione: 'PC laboratorio' }));
    await assertFails(updateDoc(doc(db('marco'), 'etichette', ref.id), { stato: 'stampata', stampataIl: serverTimestamp(), copie: 9 }));
    await assertFails(updateDoc(doc(db('marco'), 'etichette', ref.id), { 'contenuto.prodotto': 'Altro' }));
    await assertSucceeds(updateDoc(doc(db('marco'), 'etichette', ref.id), { stato: 'stampata', stampataIl: serverTimestamp() }));
    // ristampa: torna in coda
    await assertSucceeds(updateDoc(doc(db('matteo'), 'etichette', ref.id), { stato: 'da_stampare' }));
    await assertSucceeds(getDoc(doc(db('luca'), 'etichette', ref.id)));
    await assertFails(getDoc(doc(db('anna'), 'etichette', ref.id)));
  });

  it('il magazziniere legge prodotti e ingredienti ma non acquisti né scontrini', async () => {
    await assertSucceeds(getDoc(doc(db('marco'), 'prodotti', 'r1')));
    await assertSucceeds(getDoc(doc(db('marco'), 'ingredienti', 'i1')));
    await assertFails(getDoc(doc(db('marco'), 'acquisti', 'a1')));
    await assertFails(getDoc(doc(db('marco'), 'scontrini', 's1')));
  });
});

describe('magazzino: confezioni di conta e inventari', () => {
  const inv = (chi: Chi, extra: Record<string, unknown> = {}) => ({
    giorno: '2026-11-12', righe: [{ tipo: 'ingrediente', id: 'i1', nome: 'Ceci', unita: 'g', quantita: 10300, confezioni: 2, sfuso: 300 }], ...firma(chi), ...extra,
  });
  it('confezioni: le scelgono magazziniere e titolare', async () => {
    await assertSucceeds(setDoc(doc(db('marco'), 'unitaConta', 'ingrediente-i1'), { nome: 'sacco', quantita: 5000 }));
    await assertSucceeds(setDoc(doc(db('matteo'), 'unitaConta', 'semilavorato-r1'), { nome: 'busta', quantita: 1000 }));
    await assertFails(setDoc(doc(db('luca'), 'unitaConta', 'ingrediente-i1'), { nome: 'sacco', quantita: 5000 }));
    await assertFails(setDoc(doc(db('marco'), 'unitaConta', 'prodotto-r1'), { nome: 'x', quantita: 1 }));
    await assertFails(setDoc(doc(db('marco'), 'unitaConta', 'ingrediente-i1'), { nome: 'sacco', quantita: 0 }));
    await assertSucceeds(getDoc(doc(db('marco'), 'unitaConta', 'ingrediente-i1')));
    await assertFails(getDoc(doc(db('anna'), 'unitaConta', 'ingrediente-i1')));
  });
  it('voci da contare: le sceglie solo il titolare, il magazziniere le legge', async () => {
    await assertSucceeds(setDoc(doc(db('matteo'), 'impostazioni', 'inventario'), { voci: ['ingrediente-i1', 'semilavorato-r1'] }));
    await assertFails(setDoc(doc(db('marco'), 'impostazioni', 'inventario'), { voci: [] }));
    await assertFails(setDoc(doc(db('matteo'), 'impostazioni', 'inventario'), { voci: 'tutte' }));
    await assertFails(setDoc(doc(db('matteo'), 'impostazioni', 'inventario'), { voci: [], altro: 1 }));
    await assertSucceeds(getDoc(doc(db('marco'), 'impostazioni', 'inventario')));
    await assertFails(getDoc(doc(db('anna'), 'impostazioni', 'inventario')));
  });
  it('scorte minime: solo il titolare', async () => {
    await assertSucceeds(setDoc(doc(db('matteo'), 'impostazioni', 'scorte'), { voci: { 'ingrediente-i1': 10000 } }));
    await assertSucceeds(getDoc(doc(db('matteo'), 'impostazioni', 'scorte')));
    await assertFails(setDoc(doc(db('marco'), 'impostazioni', 'scorte'), { voci: {} }));
    await assertFails(getDoc(doc(db('marco'), 'impostazioni', 'scorte')));
    await assertFails(setDoc(doc(db('matteo'), 'impostazioni', 'scorte'), { voci: [] }));
    await assertFails(setDoc(doc(db('matteo'), 'impostazioni', 'scorte'), { voci: {}, x: 1 }));
  });
  it('previsioni e piano di carico: fatturato e % solo al titolare; il carico lo leggono e spuntano magazziniere e team', async () => {
    await assertSucceeds(setDoc(doc(db('matteo'), 'impostazioni', 'previsione'), { voci: { k: { modo: '%', valore: 34.5 } }, scorta: 15 }));
    await assertFails(getDoc(doc(db('marco'), 'impostazioni', 'previsione')));
    await assertFails(setDoc(doc(db('matteo'), 'impostazioni', 'previsione'), { voci: {}, scorta: 150 }));
    await assertSucceeds(setDoc(doc(db('matteo'), 'previsioni', 'e1'), { fatturato: 3000, scorta: 15, voci: {} }));
    await assertSucceeds(setDoc(doc(db('matteo'), 'previsioni', 'e1'), { fatturato: 3000, scorta: 15, voci: {}, menu: ['k', 'p'] }));
    await assertFails(setDoc(doc(db('matteo'), 'previsioni', 'e1'), { fatturato: 3000, scorta: 15, voci: {}, menu: 'k' }));
    await assertFails(getDoc(doc(db('marco'), 'previsioni', 'e1')));
    await assertFails(setDoc(doc(db('marco'), 'previsioni', 'e1'), { fatturato: 1, scorta: 15, voci: {} }));
    const carico = { evento: 'Sagra', dal: '2026-11-20', al: '2026-11-22', righe: [{ chiave: 'ingrediente-i1', nome: 'Pane' }], caricate: [], preparato: serverTimestamp() };
    await assertFails(setDoc(doc(db('marco'), 'carichi', 'e1'), carico));
    await assertSucceeds(setDoc(doc(db('matteo'), 'carichi', 'e1'), carico));
    await assertSucceeds(getDoc(doc(db('marco'), 'carichi', 'e1')));
    await assertSucceeds(getDoc(doc(db('luca'), 'carichi', 'e1')));
    await assertFails(getDoc(doc(db('anna'), 'carichi', 'e1')));
    await assertSucceeds(updateDoc(doc(db('marco'), 'carichi', 'e1'), { caricate: ['ingrediente-i1'] }));
    await assertSucceeds(updateDoc(doc(db('luca'), 'carichi', 'e1'), { caricate: [] }));
    await assertFails(updateDoc(doc(db('marco'), 'carichi', 'e1'), { righe: [] }));
    // «🔥 Lo faccio in fiera»: chi carica sceglie i semilavorati da fare all'evento, ma non tocca le righe
    await assertSucceeds(updateDoc(doc(db('marco'), 'carichi', 'e1'), { inFiera: ['semilavorato-s1'] }));
    await assertSucceeds(updateDoc(doc(db('luca'), 'carichi', 'e1'), { inFiera: [] }));
    await assertFails(updateDoc(doc(db('marco'), 'carichi', 'e1'), { inFiera: 'semilavorato-s1' }));
    await assertFails(updateDoc(doc(db('anna'), 'carichi', 'e1'), { inFiera: ['x'] }));
    await assertFails(updateDoc(doc(db('anna'), 'carichi', 'e1'), { caricate: ['x'] }));
    await assertFails(deleteDoc(doc(db('marco'), 'carichi', 'e1')));
  });
  it('indirizzo del calendario: solo il titolare, solo Google Fogli pubblicato', async () => {
    const url = 'https://docs.google.com/spreadsheets/d/e/2PACX-x/pub?gid=1&single=true&output=csv';
    await assertSucceeds(setDoc(doc(db('matteo'), 'impostazioni', 'calendario'), { url }));
    await assertFails(setDoc(doc(db('matteo'), 'impostazioni', 'calendario'), { url: 'https://esempio.it/x.csv' }));
    await assertFails(setDoc(doc(db('marco'), 'impostazioni', 'calendario'), { url }));
    await assertFails(getDoc(doc(db('marco'), 'impostazioni', 'calendario')));
  });
  it('inventari: li registra il magazziniere, non si cambiano, li cancella solo il titolare', async () => {
    const ref = await assertSucceeds(addDoc(collection(db('marco'), 'inventari'), inv('marco')));
    await assertFails(addDoc(collection(db('luca'), 'inventari'), inv('luca')));
    await assertFails(addDoc(collection(db('marco'), 'inventari'), inv('marco', { righe: [] })));
    await assertFails(addDoc(collection(db('marco'), 'inventari'), inv('marco', { giorno: 'oggi' })));
    await assertFails(updateDoc(doc(db('marco'), 'inventari', ref.id), { nota: 'x' }));
    await assertFails(deleteDoc(doc(db('marco'), 'inventari', ref.id)));
    await assertSucceeds(getDoc(doc(db('matteo'), 'inventari', ref.id)));
    await assertSucceeds(deleteDoc(doc(db('matteo'), 'inventari', ref.id)));
  });
});

describe('eliminare un evento di prova con le sue prove', () => {
  it('scontrini del simulatore, movimenti e chiusure si cancellano solo con l\'evento «eliminando»; gli scontrini veri mai', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const d = c.firestore();
      await setDoc(doc(d, 'scontrini', 'sim1'), { tipo: 'V', totale: 1, ambiente: 'simulatore', evento: 'ev1' });
      await setDoc(doc(d, 'scontrini', 'vero1'), { tipo: 'V', totale: 1, ambiente: 'agenzia', evento: 'ev1' });
      await setDoc(doc(d, 'movimenti', 'mov1'), { tipo: 'scarto', evento: 'ev1' });
      await setDoc(doc(d, 'quadrature', 'q1'), { cassa: 'Cassa 1', evento: 'ev1' });
      await setDoc(doc(d, 'conteggi', 'q1'), { evento: 'ev1', chiusoDa: 'anna', contanti: 1, pos: 0 });
    });
    // evento normale: niente si cancella
    await assertFails(deleteDoc(doc(db('matteo'), 'scontrini', 'sim1')));
    await assertFails(deleteDoc(doc(db('matteo'), 'movimenti', 'mov1')));
    await assertFails(deleteDoc(doc(db('matteo'), 'quadrature', 'q1')));
    // solo il titolare segna l'evento «eliminando»
    await assertFails(updateDoc(doc(db('anna'), 'eventi', 'ev1'), { stato: 'eliminando' }));
    await assertSucceeds(updateDoc(doc(db('matteo'), 'eventi', 'ev1'), { stato: 'eliminando' }));
    await assertFails(updateDoc(doc(db('matteo'), 'eventi', 'ev1'), { stato: 'cancellato' }));
    // la cassa no, il titolare sì; lo scontrino VERO resta
    await assertFails(deleteDoc(doc(db('anna'), 'scontrini', 'sim1')));
    await assertFails(deleteDoc(doc(db('anna'), 'movimenti', 'mov1')));
    await assertSucceeds(deleteDoc(doc(db('matteo'), 'scontrini', 'sim1')));
    await assertSucceeds(deleteDoc(doc(db('matteo'), 'movimenti', 'mov1')));
    await assertSucceeds(deleteDoc(doc(db('matteo'), 'conteggi', 'q1')));
    await assertSucceeds(deleteDoc(doc(db('matteo'), 'quadrature', 'q1')));
    await assertFails(deleteDoc(doc(db('matteo'), 'scontrini', 'vero1')));
    await assertFails(updateDoc(doc(db('matteo'), 'scontrini', 'vero1'), { totale: 2 }));
  });
});

describe('passaggio alla definitiva: il file della prova si scrive con le regole vere', () => {
  it('il titolare copia tutto (firma e ora rifatte); due volte senza errori; la cassa non può', async () => {
    const { preparaPacchetto, scritture } = await import('../../src/trasferimento/trasferimento');
    const { giaPresenti, scriviPassaggio, data } = await import('../../src/trasferimento/trasferimento.db');
    const p = preparaPacchetto({
      raccolte: {
        ingredienti: [{ id: 'nuovoIng', nome: 'Farina', categoria: 'alimentare', unita: 'g', gruppo: '', confezione: 1000 }],
        prodotti: [{ id: 'nuovoProd', nome: 'Piadina', tipo: 'vendibile', gruppo: '', prezzo: 6, resa: { quantita: 1, unita: 'pz' }, ricetta: [], quotaVendite: 0, inMenu: true }],
        fatture: [{ id: 'fNuova', fornitore: 'X', partitaIva: '0', tipo: 'TD01', numero: '9', data: '2026-10-01', totale: 10, righe: [] }],
        storico: [{ id: '2026-10', mese: '2026-10', ingredienti: {}, prodotti: {}, creatoDa: 'vecchioUid', creatoIl: { toMillis: () => 1 } }],
        impostazioni: [{ id: 'foodcost', sogliaRincaro: 12 }],
        menu: [{ id: 'pubblico', voci: [], aggiornatoDa: 'vecchioUid', aggiornatoIl: { toMillis: () => 1 } }],
      },
      eventi: [{ id: 'natale', nome: 'Natale', dal: '2099-12-05', al: '2099-12-06', paese: 'IT', stato: 'aperto' }],
      previsioni: [{ id: 'natale', fatturato: 3000, scorta: 15, voci: {} }],
    }, '2026-11-26', 'x');
    const file = JSON.parse(JSON.stringify(p));
    const prima = scritture(file, 'matteo', await giaPresenti(db('matteo')), data);
    await assertSucceeds(scriviPassaggio(db('matteo'), prima.scritture));
    // seconda volta: fatture e storico già presenti si saltano, il resto si aggiorna
    const seconda = scritture(file, 'matteo', await giaPresenti(db('matteo')), data);
    expect(seconda.saltati).toBe(2);
    await assertSucceeds(scriviPassaggio(db('matteo'), seconda.scritture));
    expect((await getDoc(doc(db('matteo'), 'storico', '2026-10'))).data()!.creatoDa).toBe('matteo');
    expect((await getDoc(doc(db('matteo'), 'eventi', 'natale'))).data()!.nome).toBe('Natale');
    await assertFails(scriviPassaggio(db('anna'), scritture(file, 'anna', new Set(), data).scritture));
  });
});

describe('spese senza fattura (modulo spese.db.ts)', () => {
  const dati = { giorno: '2026-12-18', importo: 45.3, categoria: 'logistica', voce: 'Carburante', descrizione: 'Gasolio', pagamento: 'contanti' } as const;

  it('il titolare registra, corregge (togliendo i campi facoltativi) ed elimina; la firma resta', async () => {
    const id = await salvaSpesa(db('matteo'), 'matteo', { ...dati, persona: 'Jack', evento: 'ev1' });
    // spesa del 18/12/2026 con l'aliquota (non più usata): correggendola il campo si toglie
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'spese', id), { aliquota: 22 }));
    await assertSucceeds(modificaSpesa(db('matteo'), id, { ...dati, importo: 50, categoria: 'packaging', descrizione: 'Vaschette' }));
    const letta = (await getDoc(doc(db('matteo'), 'spese', id))).data()!;
    expect(letta).toMatchObject({ importo: 50, categoria: 'packaging', creatoDa: 'matteo' });
    expect(letta).not.toHaveProperty('persona');
    expect(letta).not.toHaveProperty('evento');
    expect(letta).not.toHaveProperty('aliquota');
    await assertFails(updateDoc(doc(db('matteo'), 'spese', id), { creatoDa: 'anna' }));
    await assertSucceeds(eliminaSpesa(db('matteo'), id));
  });

  it('cassa, magazziniere e team non registrano né leggono', async () => {
    for (const chi of ['anna', 'marco', 'luca'] as const) {
      await assertFails(salvaSpesa(db(chi), chi, dati));
      await assertFails(getDocs(collection(db(chi), 'spese')));
    }
  });

  it('dati sbagliati o firma altrui: rifiutato', async () => {
    const prova = (extra: Record<string, unknown>) => addDoc(collection(db('matteo'), 'spese'), { ...dati, ...firma('matteo'), ...extra });
    await assertSucceeds(prova({}));
    await assertFails(prova({ importo: 0 }));
    await assertFails(prova({ importo: '45' }));
    await assertFails(prova({ importo: 200000 }));
    await assertFails(prova({ categoria: 'vacanze' }));
    await assertFails(prova({ pagamento: 'assegno' }));
    await assertFails(prova({ descrizione: '' }));
    await assertFails(prova({ giorno: '18/12/2026' }));
    await assertFails(prova({ iva: 22 }));
    await assertFails(prova({ aliquota: 22 }));
    await assertFails(prova({ creatoDa: 'anna' }));
  });

  it('collegamento al foglio del piano: solo il titolare, indirizzo di Apps Script e chiave', async () => {
    const url = 'https://script.google.com/macros/s/AKfycb_x-1/exec';
    await assertSucceeds(salvaCollegamento(db('matteo'), url, 'tre parole a caso'));
    await assertSucceeds(getDoc(doc(db('matteo'), 'impostazioni', 'foglio')));
    await assertFails(getDoc(doc(db('anna'), 'impostazioni', 'foglio')));
    await assertFails(setDoc(doc(db('anna'), 'impostazioni', 'foglio'), { url, chiave: 'tre parole a caso' }));
    await assertFails(setDoc(doc(db('matteo'), 'impostazioni', 'foglio'), { url: 'https://evil.example/exec', chiave: 'tre parole a caso' }));
    await assertFails(setDoc(doc(db('matteo'), 'impostazioni', 'foglio'), { url, chiave: 'corta' }));
  });

  it('fatture con riepilogo IVA: imponibile e imposta numeri', async () => {
    const f = { fornitore: 'X', partitaIva: '1', tipo: 'TD01', numero: '9', data: '2027-01-02', totale: 12.2, righe: 1, file: 'x.xml' };
    await assertSucceeds(setDoc(doc(db('matteo'), 'fatture', 'f-iva'), { ...f, imponibile: 10, imposta: 2.2 }));
    await assertFails(setDoc(doc(db('matteo'), 'fatture', 'f-iva2'), { ...f, imponibile: '10' }));
  });
});
