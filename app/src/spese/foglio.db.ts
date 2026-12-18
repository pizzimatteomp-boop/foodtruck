/** Collegamento al foglio del piano finanziario: indirizzo e chiave in `/impostazioni/foglio` (solo titolare). */
import { doc, onSnapshot, setDoc, type Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'preact/hooks';
import { controllaIndirizzo, ErroreFoglio } from './foglio';

export interface Collegamento { url: string; chiave: string }

/** undefined = sto leggendo; null = non collegato. */
export function useCollegamento(db: Firestore): Collegamento | null | undefined {
  const [c, setC] = useState<Collegamento | null | undefined>(undefined);
  useEffect(() => onSnapshot(doc(db, 'impostazioni', 'foglio'), (d) => setC(d.exists() ? (d.data() as Collegamento) : null), () => setC(null)), [db]);
  return c;
}

export async function salvaCollegamento(db: Firestore, url: string, chiave: string): Promise<void> {
  const k = chiave.trim();
  if (k.length < 12 || k.length > 100) throw new ErroreFoglio('La chiave deve avere da 12 a 100 caratteri (la stessa scritta nello script).');
  await setDoc(doc(db, 'impostazioni', 'foglio'), { url: controllaIndirizzo(url), chiave: k });
}
