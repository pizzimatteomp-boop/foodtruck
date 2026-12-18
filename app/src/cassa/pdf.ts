/**
 * PDF a striscia (larga 80 mm, alta quanto serve) del documento per il cliente: si apre ovunque
 * (WhatsApp, email, stampa). Scritto da zero, senza librerie: carattere Courier dei PDF (a larghezza
 * fissa, così le colonne restano allineate) con la codifica WinAnsi (accenti ed «€»). Modulo puro.
 */
import type { RigaImpaginata } from './documento';

export const COLONNE_PDF = 40;
const LARGHEZZA = 226.77; // 80 mm in punti
const MARGINE = 10;
const CORPO = 8.5; // 40 caratteri Courier (0,6 em) = 204 pt
const INTERLINEA = 11;

// WinAnsi: Latin-1 per quasi tutto, più alcuni segni nella zona 0x80–0x9F.
const SPECIALI: Record<string, number> = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97 };

/** Testo con soli caratteri che il PDF sa scrivere (un carattere = un byte); il resto si toglie. */
export function perPdf(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFC')) {
    const c = ch.codePointAt(0)!;
    if (SPECIALI[ch] !== undefined || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) out += ch;
  }
  return out;
}

function byte(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const c = SPECIALI[ch] ?? ch.codePointAt(0)!;
    if (c === 0x28 || c === 0x29 || c === 0x5c) out.push(0x5c); // ( ) \ vanno protetti
    out.push(c <= 0xff ? c : 0x3f);
  }
  return out;
}

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

/** Contenuto di una pagina: righe dall'alto, a partire da `cima`. */
function flussoPagina(righe: readonly RigaImpaginata[], cima: number, margine: number, corpoBase: number, interlinea: number): number[] {
  const flusso: number[] = [];
  let y = cima;
  for (const r of righe) {
    const corpo = r.grande ? corpoBase * 2 : corpoBase;
    y -= r.grande ? interlinea * 2 : interlinea;
    if (!r.testo.trim()) continue;
    flusso.push(...ascii(`BT /${r.grassetto ? 'F2' : 'F1'} ${corpo} Tf ${margine} ${(y + 2.5).toFixed(2)} Td (`), ...byte(perPdf(r.testo)), ...ascii(') Tj ET\n'));
  }
  return flusso;
}

/** PDF di una pagina con le righe già impaginate a COLONNE_PDF caratteri. */
export function pdfScontrino(righe: readonly RigaImpaginata[], titolo = 'Documento commerciale'): Uint8Array {
  const altezza = Math.ceil(MARGINE * 2 + righe.reduce((t, r) => t + (r.grande ? INTERLINEA * 2 : INTERLINEA), 0));
  return componi([{ larghezza: LARGHEZZA, altezza, flusso: flussoPagina(righe, altezza - MARGINE, MARGINE, CORPO, INTERLINEA) }], titolo);
}

// A4 verticale: Courier 8,5 pt → 96 colonne in 523 pt; 62 righe per pagina.
const A4 = { larghezza: 595.28, altezza: 841.89, margine: 36, corpo: 8.5, interlinea: 12 };

/** PDF A4 su più pagine (report). Righe di al massimo 96 caratteri. */
export function pdfA4(righe: readonly RigaImpaginata[], titolo: string): Uint8Array {
  const spazio = A4.altezza - A4.margine * 2;
  const pagine: RigaImpaginata[][] = [[]];
  let usato = 0;
  for (const r of righe) {
    const h = r.grande ? A4.interlinea * 2 : A4.interlinea;
    if (usato + h > spazio) { pagine.push([]); usato = 0; }
    pagine[pagine.length - 1]!.push(r);
    usato += h;
  }
  return componi(pagine.map((p, i) => ({
    larghezza: A4.larghezza, altezza: A4.altezza,
    flusso: [
      ...flussoPagina(p, A4.altezza - A4.margine, A4.margine, A4.corpo, A4.interlinea),
      ...(pagine.length > 1 ? flussoPagina([{ testo: `Pagina ${i + 1} di ${pagine.length}`, grassetto: false, grande: false }], A4.margine - 4, A4.margine, 7, 12) : []),
    ],
  })), titolo);
}

function componi(pagine: { larghezza: number; altezza: number; flusso: number[] }[], titolo: string): Uint8Array {
  // 1 catalogo, 2 pagine, 3–4 caratteri, 5 informazioni, poi per ogni pagina: pagina e contenuto.
  const n = pagine.length;
  const oggetti: number[][] = [
    ascii('<< /Type /Catalog /Pages 2 0 R >>'),
    ascii(`<< /Type /Pages /Kids [${pagine.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`),
    ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>'),
    ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>'),
    [...ascii('<< /Title ('), ...byte(perPdf(titolo)), ...ascii(') /Producer (VegMan) >>')],
    ...pagine.flatMap((p, i) => [
      ascii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.larghezza} ${p.altezza}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`),
      [...ascii(`<< /Length ${p.flusso.length} >>\nstream\n`), ...p.flusso, ...ascii('\nendstream')],
    ]),
  ];
  const out: number[] = ascii('%PDF-1.4\n%');
  out.push(0xe2, 0xe3, 0xcf, 0xd3, 0x0a); // segnala che il file contiene byte non ASCII
  const posizioni: number[] = [];
  oggetti.forEach((o, i) => { posizioni.push(out.length); out.push(...ascii(`${i + 1} 0 obj\n`), ...o, ...ascii('\nendobj\n')); });
  const xref = out.length;
  out.push(...ascii(`xref\n0 ${oggetti.length + 1}\n0000000000 65535 f \n`));
  for (const p of posizioni) out.push(...ascii(`${String(p).padStart(10, '0')} 00000 n \n`));
  out.push(...ascii(`trailer\n<< /Size ${oggetti.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return new Uint8Array(out);
}
