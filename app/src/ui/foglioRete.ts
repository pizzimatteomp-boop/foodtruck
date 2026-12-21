/** Manda le righe all'Apps Script del foglio: nell'app Android con l'HTTP nativo, altrimenti fetch (text/plain: niente CORS preflight). */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { ErroreFoglio, type Invio } from '../spese/foglio';

/** Codice HTTP diverso da 200 → spiegazione per Matteo. */
export function erroreHttp(status: number): ErroreFoglio {
  if (status === 401 || status === 403) return new ErroreFoglio('Google non lascia entrare l\'app: nella distribuzione dello script «Chi ha accesso» deve essere «Chiunque».');
  if (status === 404) return new ErroreFoglio('Indirizzo non trovato: copia di nuovo l\'«URL dell\'app web» (finisce con /exec) da Gestisci distribuzioni.');
  return new ErroreFoglio(`Il foglio ha risposto con un errore (${status}): riprova tra poco.`);
}

export async function inviaAlFoglio(url: string, invio: Invio): Promise<string> {
  const corpo = JSON.stringify(invio);
  if (Capacitor.isNativePlatform()) {
    const r = await CapacitorHttp.post({ url, data: corpo, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, responseType: 'text', connectTimeout: 30000, readTimeout: 60000 });
    if (r.status !== 200) throw erroreHttp(r.status);
    return typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? '');
  }
  const r = await fetch(url, { method: 'POST', body: corpo, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', cache: 'no-store' });
  if (!r.ok) throw erroreHttp(r.status);
  return r.text();
}
