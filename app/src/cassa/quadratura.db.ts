/**
 * Chiusure di cassa e loro conteggi nel database. La chiusura la scrive la cassa; la legge il titolare e chi l'ha fatta
 * (per sapere cosa resta da contare: l'atteso non si mostra). Il conteggio (`/conteggi/{id della chiusura}`) lo scrive
 * il titolare o chi ha chiuso, una volta sola.
 */
import { addDoc, collection, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where, type Firestore } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { conConteggio, type Conteggio, type Quadratura } from './quadratura';

export type Chiusura = Quadratura & { id: string; creatoDa?: string; creatoIl?: unknown };

/** Registra la chiusura (senza conteggio); restituisce l'id. */
export async function registraQuadratura(db: Firestore, uid: string, q: Quadratura): Promise<string> {
  return (await addDoc(collection(db, 'quadrature'), { ...q, creatoDa: uid, creatoIl: serverTimestamp() })).id;
}

export async function registraConteggio(db: Firestore, uid: string, idChiusura: string, c: Conteggio): Promise<void> {
  await setDoc(doc(db, 'conteggi', idChiusura), { ...c, creatoDa: uid, creatoIl: serverTimestamp() });
}

/**
 * Chiusure con il loro conteggio unito. Titolare: tutte (o di un evento); gli altri: solo le proprie.
 */
export function useQuadrature(db: Firestore, evento?: string, soloDi?: string): { dati: Chiusura[]; caricato: boolean } {
  const [chiusure, setChiusure] = useState<{ dati: Chiusura[]; caricato: boolean }>({ dati: [], caricato: false });
  const [conteggi, setConteggi] = useState<Map<string, Conteggio>>(new Map());
  useEffect(() => {
    const filtri = [...(evento ? [where('evento', '==', evento)] : []), ...(soloDi ? [where('creatoDa', '==', soloDi)] : [])];
    return onSnapshot(query(collection(db, 'quadrature'), ...filtri),
      (q) => setChiusure({ dati: q.docs.map((d) => ({ ...(d.data() as Quadratura), id: d.id })), caricato: true }),
      () => setChiusure((s) => ({ ...s, caricato: true })));
  }, [db, evento, soloDi]);
  useEffect(() => {
    const filtri = [...(evento ? [where('evento', '==', evento)] : []), ...(soloDi ? [where('chiusoDa', '==', soloDi)] : [])];
    return onSnapshot(query(collection(db, 'conteggi'), ...filtri),
      (q) => setConteggi(new Map(q.docs.map((d) => [d.id, d.data() as Conteggio]))),
      () => undefined);
  }, [db, evento, soloDi]);
  const dati = useMemo(() => chiusure.dati.map((q) => conConteggio(q, conteggi.get(q.id))), [chiusure.dati, conteggi]);
  return { dati, caricato: chiusure.caricato };
}

/** Chiude l'evento: nessuna cassa potrà più aprirlo (solo il titolare). */
export async function chiudiEvento(db: Firestore, id: string): Promise<void> {
  await updateDoc(doc(db, 'eventi', id), { stato: 'chiuso' });
}
