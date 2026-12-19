/** Spese senza fattura nel database (`/spese`, solo titolare; regole provate sull'emulatore). */
import { addDoc, collection, deleteDoc, deleteField, doc, serverTimestamp, updateDoc, type Firestore } from 'firebase/firestore';
import type { DatiSpesa } from './spese';

/** Registra una spesa nuova (anche senza rete: parte appena torna). */
export async function salvaSpesa(db: Firestore, uid: string, s: DatiSpesa): Promise<string> {
  const ref = await addDoc(collection(db, 'spese'), { ...s, creatoDa: uid, creatoIl: serverTimestamp() });
  return ref.id;
}

/** Corregge una spesa: i campi facoltativi lasciati vuoti si tolgono; la firma resta quella di chi l'ha registrata. */
export async function modificaSpesa(db: Firestore, id: string, s: DatiSpesa): Promise<void> {
  await updateDoc(doc(db, 'spese', id), {
    // aliquota: le spese registrate il 18/12/2026 l'avevano; senza fattura l'IVA non si scorpora più.
    persona: deleteField(), evento: deleteField(), aliquota: deleteField(),
    ...s,
  });
}

export async function eliminaSpesa(db: Firestore, id: string): Promise<void> {
  await deleteDoc(doc(db, 'spese', id));
}
