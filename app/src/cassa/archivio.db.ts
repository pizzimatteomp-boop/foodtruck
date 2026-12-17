/** Archivio degli scontrini nel database (provato dalle regole sull'emulatore e dalla prova nel browser). */
import { collection, doc, getDoc, getDocFromServer, getDocs, getDocsFromServer, onSnapshot, query, serverTimestamp, setDoc, where, type Firestore } from 'firebase/firestore';
import type { AltreCasse } from '../fiscal/emissione';
import { useEffect, useState } from 'preact/hooks';
import { idScontrino, type ScontrinoArchivio } from './archivio';

/** Registra lo scontrino (anche senza rete: parte appena torna). Non si modifica né si cancella più. */
export async function registraScontrino(db: Firestore, uid: string, s: ScontrinoArchivio): Promise<void> {
  await setDoc(doc(db, 'scontrini', idScontrino(s)), { ...s, creatoDa: uid, creatoIl: serverTimestamp() });
}

/** Scontrini di un evento (tutte le casse, tutti i giorni), aggiornati dal vivo. */
export function useScontriniEvento(db: Firestore, evento: string): { dati: (ScontrinoArchivio & { id: string })[]; caricato: boolean } {
  const [stato, setStato] = useState<{ dati: (ScontrinoArchivio & { id: string })[]; caricato: boolean }>({ dati: [], caricato: false });
  useEffect(() => onSnapshot(query(collection(db, 'scontrini'), where('evento', '==', evento)),
    (q) => setStato({ dati: q.docs.map((d) => ({ ...(d.data() as ScontrinoArchivio), id: d.id })), caricato: true }),
    () => setStato((s) => ({ ...s, caricato: true }))), [db, evento]);
  return stato;
}

/**
 * Le altre casse dello stesso evento, viste dall'archivio comune (anti-doppioni con più casse).
 * Si legge dal server quando c'è rete; se non si riesce, l'errore risale e la vendita resta da verificare.
 */
export function altreCasse(db: Firestore, evento: string, questaCassa: string, giorno: () => string): AltreCasse {
  return {
    async registrato(idtrx) {
      const r = doc(db, 'scontrini', idScontrino({ ambiente: 'agenzia', idtrx }));
      return (await getDocFromServer(r).catch(() => getDoc(r))).exists();
    },
    async attive() {
      const q = query(collection(db, 'scontrini'), where('evento', '==', evento));
      const d = await getDocsFromServer(q).catch(() => getDocs(q));
      return d.docs.some((x) => { const s = x.data() as ScontrinoArchivio; return s.ambiente === 'agenzia' && s.cassa !== questaCassa && s.giorno === giorno(); });
    },
    attendi: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  };
}
