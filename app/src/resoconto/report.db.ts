/** Dati del report per periodo (solo titolare): scontrini e movimenti dei giorni scelti, più tutti gli annulli. */
import { collection, onSnapshot, query, where, type Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'preact/hooks';
import type { ScontrinoArchivio } from '../cassa/archivio';
import type { Movimento } from '../cassa/movimenti';
import type { Periodo } from './report';

function useElenco<T>(db: Firestore, raccolta: string, filtri: () => ReturnType<typeof where>[], chiave: string): { dati: T[]; caricato: boolean } {
  const [stato, setStato] = useState<{ dati: T[]; caricato: boolean; chiave: string }>({ dati: [], caricato: false, chiave: '' });
  useEffect(() => onSnapshot(query(collection(db, raccolta), ...filtri()),
    (q) => setStato({ dati: q.docs.map((d) => d.data() as T), caricato: true, chiave }),
    () => setStato({ dati: [], caricato: true, chiave })), [db, raccolta, chiave]);
  return stato.chiave === chiave ? stato : { dati: [], caricato: false };
}

/** Solo indici a un campo (creati da soli): giorno tra dal e al; l'ambiente si filtra dopo. */
export function useDatiReport(db: Firestore, p: Periodo | null): { scontrini: ScontrinoArchivio[]; movimenti: Movimento[]; caricato: boolean } {
  const chiave = p ? `${p.dal}|${p.al}` : 'nessuno';
  const giorni = () => (p ? [where('giorno', '>=', p.dal), where('giorno', '<=', p.al)] : [where('giorno', '==', '-')]);
  const vendite = useElenco<ScontrinoArchivio>(db, 'scontrini', giorni, chiave);
  const annulli = useElenco<ScontrinoArchivio>(db, 'scontrini', () => [where('tipo', '==', 'A')], 'annulli');
  const movimenti = useElenco<Movimento>(db, 'movimenti', giorni, chiave);
  return {
    scontrini: [...vendite.dati.filter((s) => s.tipo !== 'A'), ...annulli.dati],
    movimenti: movimenti.dati,
    caricato: vendite.caricato && annulli.caricato && movimenti.caricato,
  };
}
