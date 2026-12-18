/** Manda le righe all'Apps Script del foglio: nell'app Android con l'HTTP nativo, altrimenti fetch (text/plain: niente CORS preflight). */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { Invio } from '../spese/foglio';

export async function inviaAlFoglio(url: string, invio: Invio): Promise<string> {
  const corpo = JSON.stringify(invio);
  if (Capacitor.isNativePlatform()) {
    const r = await CapacitorHttp.post({ url, data: corpo, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, responseType: 'text', connectTimeout: 30000, readTimeout: 60000 });
    if (r.status !== 200) throw new Error(`risposta ${r.status}`);
    return typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? '');
  }
  const r = await fetch(url, { method: 'POST', body: corpo, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', cache: 'no-store' });
  if (!r.ok) throw new Error(`risposta ${r.status}`);
  return r.text();
}
