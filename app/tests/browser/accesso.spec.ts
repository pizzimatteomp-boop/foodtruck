/**
 * Prova completa nel browser, con gli emulatori e le regole vere (firestore.rules):
 * una persona nuova entra e vede il suo codice → il titolare la abilita come cassa → lei rientra e vede il ruolo.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Locator, type Page } from '@playwright/test';

const richiedi = createRequire(import.meta.url);

const PROGETTO = 'demo-vegman';
const AUTH = `http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/${PROGETTO}`;
const FIRESTORE = `http://127.0.0.1:8080/v1/projects/${PROGETTO}/databases/(default)/documents`;
const PROPRIETARIO = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };

const MATTEO = { uid: 'matteoTitolare0001', email: 'matteo@vegman.test', nome: 'Matteo' };
const GIULIA = { uid: 'giuliaNuova0000001', email: 'giulia@vegman.test', nome: 'Giulia' };

async function creaUtenteGoogle(u: typeof MATTEO): Promise<void> {
  const r = await fetch(`${AUTH}/accounts`, {
    method: 'POST',
    headers: PROPRIETARIO,
    body: JSON.stringify({
      localId: u.uid, email: u.email, emailVerified: true, displayName: u.nome,
      providerUserInfo: [{ providerId: 'google.com', rawId: `g-${u.uid}`, email: u.email, displayName: u.nome }],
    }),
  });
  expect(r.ok, await r.text()).toBe(true);
}

// Data di prova fissa (7/11/2026): prezzi, medie e storico non cambiano col passare dei mesi.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem('vegman-oggi', '2026-11-07'));
});

test.beforeAll(async () => {
  await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROGETTO}/accounts`, { method: 'DELETE' });
  await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROGETTO}/databases/(default)/documents`, { method: 'DELETE' });
  await creaUtenteGoogle(MATTEO);
  await creaUtenteGoogle(GIULIA);
  // Il profilo del titolare si crea dalla console (una volta sola): qui lo simula l'emulatore.
  const r = await fetch(`${FIRESTORE}/utenti?documentId=${MATTEO.uid}`, {
    method: 'POST',
    headers: PROPRIETARIO,
    body: JSON.stringify({ fields: {
      ruolo: { stringValue: 'titolare' }, attivo: { booleanValue: true },
      nome: { stringValue: MATTEO.nome }, email: { stringValue: MATTEO.email },
    } }),
  });
  expect(r.ok, await r.text()).toBe(true);
});

/**
 * Entra come utente Google simulato. La finestra di Google vera non si può aprire qui (scarica codice da
 * apis.google.com): si salta solo quella, il resto (accesso, profilo, regole, schermate) è quello vero.
 */
/** Apre una pagina dal pannello della Home (sul telefono non tutte sono nel menu in basso). */
async function apri(page: Page, titolo: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: 'Home' }).click();
  await page.locator('.pannello-pagine').getByRole('link', { name: new RegExp(titolo) }).click();
}

/** Si passa tra prodotti e tastierino con «⌨» e «◀ Prodotti» (telefono e, dal 18/12/2026, anche tablet). */
async function vaiPagina(cassa: Locator, nome: 'Prodotti' | 'Tastierino'): Promise<void> {
  const tasto = nome === 'Tastierino' ? cassa.getByRole('button', { name: /^⌨/ }) : cassa.getByRole('button', { name: '◀ Prodotti' });
  if (await tasto.isVisible()) await tasto.click();
}

async function accedi(page: Page, u: typeof MATTEO): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Accedi con Google' })).toBeVisible();
  await page.evaluate((x) => (window as unknown as { vegmanProva: { accedi(v: unknown): Promise<unknown> } })
    .vegmanProva.accedi(x), { sub: `g-${u.uid}`, email: u.email, nome: u.nome });
}

test('persona nuova → abilitata dal titolare → entra con il ruolo cassa', async ({ browser }) => {
  // 1. Giulia entra: non è abilitata e vede il suo codice.
  const giulia = await (await browser.newContext()).newPage();
  await accedi(giulia, GIULIA);
  await expect(giulia.getByRole('heading', { name: 'In attesa di abilitazione' })).toBeVisible();
  await expect(giulia.locator('code')).toHaveText(GIULIA.uid);
  await expect(giulia.getByText('Ambiente di PROVA')).toBeVisible();

  // 2. Matteo entra come titolare e la abilita come cassa.
  const matteo = await (await browser.newContext()).newPage();
  await accedi(matteo, MATTEO);
  await expect(matteo.getByRole('heading', { name: 'Ciao Matteo' })).toBeVisible();
  // Home del titolare: pagine divise per argomento.
  await expect(matteo.getByRole('navigation', { name: 'Vendite' }).getByRole('link')).toHaveText([/Cassa/, /Piano eventi/, /Resoconto/, /Report/]);
  await expect(matteo.getByRole('navigation', { name: 'Laboratorio e magazzino' })).toBeVisible();
  await apri(matteo, 'Persone');
  await expect(matteo).toHaveURL(/#\/persone$/);
  const persone = matteo.getByRole('region', { name: 'Persone' });
  await expect(persone.getByText('Matteo · tu')).toBeVisible();
  await persone.getByLabel('Codice utente').fill(GIULIA.uid);
  await persone.getByLabel('Nome').fill(GIULIA.nome);
  await persone.getByLabel('Ruolo della persona nuova').selectOption('cassa');
  await persone.getByRole('button', { name: 'Abilita' }).click();
  await expect(persone.getByRole('status')).toHaveText('Giulia abilitato.');
  await expect(persone.getByLabel('Ruolo di Giulia')).toHaveValue('cassa');
  await matteo.screenshot({ path: 'test-results/pannello-persone.png', fullPage: true });

  // 3. Giulia ricarica: ora entra con il ruolo Cassa e non vede il pannello Persone.
  await giulia.reload();
  // La cassa entra direttamente nella Cassa: niente Home, niente menu, niente pagine del titolare.
  await expect(giulia.getByRole('region', { name: 'Apri la cassa' })).toBeVisible();
  await expect(giulia.getByRole('region', { name: 'Persone' })).toHaveCount(0);
  await expect(giulia.getByRole('navigation', { name: 'Menu' })).toHaveCount(0);
  await expect(giulia.getByText('Credenziali Fisconline')).toHaveCount(0);
  // Anche scrivendo l'indirizzo a mano, la cassa non entra nella pagina Persone.
  await giulia.goto('/#/persone');
  await expect(giulia.getByRole('region', { name: 'Apri la cassa' })).toBeVisible();
  await expect(giulia.getByRole('region', { name: 'Persone' })).toHaveCount(0);

  // 4. Il titolare la disattiva: al rientro torna «in attesa».
  await persone.getByRole('button', { name: 'Disattiva' }).click();
  await expect(persone.getByRole('status')).toHaveText('Giulia disattivato.');
  await giulia.reload();
  await expect(giulia.getByRole('heading', { name: 'In attesa di abilitazione' })).toBeVisible();

  // 5. Un codice sbagliato viene rifiutato con un messaggio chiaro.
  await persone.getByLabel('Codice utente').fill('sbagliato!');
  await persone.getByLabel('Nome').fill('X');
  await persone.getByLabel('Ruolo della persona nuova').selectOption('team');
  await persone.getByRole('button', { name: 'Abilita' }).click();
  await expect(persone.getByRole('status')).toContainText('Codice utente non valido');
});

test('esci riporta alla schermata di accesso', async ({ page }) => {
  await accedi(page, MATTEO);
  await expect(page.getByRole('heading', { name: 'Ciao Matteo' })).toBeVisible();
  await page.getByRole('button', { name: 'Esci' }).click();
  await expect(page.getByRole('button', { name: 'Accedi con Google' })).toBeVisible();
});

test('l\'app si apre anche senza rete dopo la prima visita', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Accedi con Google' })).toBeVisible();
  // Aspetta che il service worker abbia preso il controllo e salvato la pagina.
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Benvenuto in VegMan' })).toBeVisible();
  await context.setOffline(false);
});

test('scheda dell\'app installabile', async ({ request }) => {
  const m = await (await request.get('/manifest.webmanifest')).json();
  expect(m).toMatchObject({ name: 'VegMan', display: 'standalone', start_url: '/' });
  for (const i of m.icons) expect((await request.get(i.src)).ok()).toBe(true);
});

test('il titolare importa un backup di VegMan Planner e vede il food cost', async ({ page }) => {
  await accedi(page, MATTEO);
  await page.goto('/#/importa');
  const importa = page.getByRole('region', { name: 'Importa' });
  await importa.getByLabel('File di backup (.json)').setInputFiles('tests/browser/dati/backup-inventato.json');
  const conti = importa.getByRole('table', { name: 'Conteggi' });
  await expect(conti.getByRole('row', { name: /Ingredienti/ })).toContainText('3');
  await expect(conti.getByRole('row', { name: /Righe di fattura/ })).toContainText('4');
  // Burger: panino 6/15 = 0,40 € + 40 g di Mayo (800 g olio a 3 €/L = 2,40 € su 1000 g → 0,096 €), sale senza prezzo
  const fc = importa.getByRole('table', { name: 'Food cost' });
  await expect(fc.getByRole('row', { name: /Burger di prova/ })).toContainText('0,50 €');
  await expect(fc.getByRole('row', { name: /Burger di prova/ })).toContainText('incompleto');
  // Pane e olio: 0,40 + 0,03 = 0,43 € su 4 € = 10,8%
  await expect(fc.getByRole('row', { name: /Pane e olio/ })).toContainText('0,43 €');
  await expect(fc.getByRole('row', { name: /Pane e olio/ })).toContainText('10,8%');
  await expect(importa).toContainText('1 ingrediente su 3 non ha ancora un prezzo');
  await expect(fc.getByRole('row', { name: /Burger di prova/ })).toContainText('manca 1 prezzo');
  await importa.getByRole('button', { name: 'Importa in VegMan' }).click();
  await expect(importa.getByRole('status')).toHaveText('Import completato.');
  await importa.screenshot({ path: 'test-results/importa.png' });

  // File sbagliato: messaggio chiaro
  await importa.getByText('Oppure incolla il testo').click();
  await importa.getByLabel('Testo del backup').fill('{"ciao":1}');
  await importa.getByRole('button', { name: 'Leggi il testo' }).click();
  await expect(importa.getByRole('alert')).toContainText('non sembra un backup');
});

test('ingredienti: collegare un articolo dà il prezzo; nuovo packaging', async ({ page }) => {
  await accedi(page, MATTEO);
  await apri(page, 'Ingredienti');
  const elenco = page.getByRole('region', { name: 'Ingredienti' });
  await expect(elenco.getByRole('link', { name: /Panino/ })).toContainText('0,40 €/pz');
  await expect(elenco.getByRole('link', { name: /Olio di semi/ })).toContainText('3,00 €/kg');
  await expect(elenco.getByRole('link', { name: /Sale/ })).toContainText('senza prezzo');

  await elenco.getByRole('link', { name: /Sale/ }).click();
  const scheda = page.getByRole('region', { name: 'Scheda ingrediente' });
  await expect(scheda.getByRole('heading', { name: 'Sale' })).toBeVisible();
  await expect(scheda).toContainText('Mayo di prova');
  await scheda.getByLabel('Articolo da collegare').selectOption({ label: 'SALE FINO 1 KG' });
  await expect(scheda.getByLabel('Conversione', { exact: true })).toHaveValue('1000');
  await scheda.getByRole('button', { name: 'Collega' }).click();
  await expect(scheda.getByRole('status')).toHaveText('«SALE FINO 1 KG» collegato.');
  await expect(scheda.locator('.prezzo-grande')).toHaveText('0,80 €/kg');
  await scheda.screenshot({ path: 'test-results/scheda-ingrediente.png' });

  // Nuovo ingrediente di packaging
  await page.goto('/#/ingredienti/nuovo');
  const nuova = page.getByRole('region', { name: 'Scheda ingrediente' });
  await nuova.getByLabel('Nome').fill('Tovagliolo');
  await nuova.getByLabel('Categoria').selectOption('packaging');
  await nuova.getByLabel('Unità').fill('pz');
  await nuova.getByRole('button', { name: 'Crea ingrediente' }).click();
  await expect(nuova.getByRole('heading', { name: 'Tovagliolo' })).toBeVisible();
  await nuova.getByRole('link', { name: '← Ingredienti' }).click();
  await expect(page.getByRole('region', { name: 'Ingredienti' }).getByRole('heading', { name: /Packaging/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Ingredienti' }).getByRole('link', { name: /Tovagliolo/ })).toContainText('senza prezzo');
  await page.getByRole('region', { name: 'Ingredienti' }).screenshot({ path: 'test-results/ingredienti.png' });

  // Eliminare: bloccato con spiegazione se usato in una ricetta
  await page.getByRole('region', { name: 'Ingredienti' }).getByRole('link', { name: /Olio di semi/ }).click();
  const olio = page.getByRole('region', { name: 'Scheda ingrediente' });
  await olio.getByText('È un doppione? Unisci o elimina').click();
  await expect(olio.getByRole('note')).toContainText('Non si può eliminare perché è usato in: Mayo di prova');
  await expect(olio.getByRole('button', { name: 'Elimina ingrediente' })).toHaveCount(0);
});

test('fatture: caricare uno ZIP, classificare le righe nuove, acquisto a mano', async ({ page }) => {
  await accedi(page, MATTEO);
  await apri(page, 'Fatture');
  const fatture = page.getByRole('region', { name: 'Fatture' });
  await fatture.getByLabel('File delle fatture').setInputFiles('tests/fatture/fatture-inventate.zip');
  const anteprima = fatture.getByLabel('Anteprima del caricamento');
  await expect(anteprima).toContainText('1 fattura nuova');
  await expect(anteprima).toContainText('3 righe: 0 aggiornano subito un prezzo, 3 articoli nuovi da controllare');
  await expect(anteprima).toContainText('presente due volte nei file caricati');
  await expect(anteprima).toContainText('file di servizio del portale');
  await expect(anteprima.getByRole('table', { name: 'Fatture nuove' })).toContainText('INGROSSO INVENTATO S.R.L. & C.');
  await anteprima.getByRole('button', { name: 'Carica 1 fattura' }).click();
  await expect(anteprima.getByRole('status')).toHaveText('Fatture caricate.');

  // Righe nuove: tovaglioli → packaging collegati a «Tovagliolo» (500 pz a confezione), trasporto → non alimentare
  const tovaglioli = fatture.getByRole('listitem', { name: /Da controllare: TOVAGLIOLI/ });
  await tovaglioli.getByRole('button', { name: 'Packaging' }).click();
  await expect(tovaglioli.getByLabel('Ingrediente')).toHaveValue(/.+/);
  await expect(tovaglioli.getByLabel('Conversione')).toHaveValue('500');
  await tovaglioli.getByRole('button', { name: 'Conferma' }).click();
  await expect(tovaglioli).toHaveCount(0);
  const trasporto = fatture.getByRole('listitem', { name: /Da controllare: TRASPORTO/ });
  await trasporto.getByRole('button', { name: 'Non alimentare' }).click();
  await trasporto.getByRole('button', { name: 'Conferma' }).click();
  await expect(trasporto).toHaveCount(0);
  await expect(fatture.getByRole('listitem', { name: /Da controllare: CECI/ })).toBeVisible();

  // Acquisto senza fattura: 1 kg di sale dal contadino per 2 €
  const manuale = fatture.getByRole('form', { name: 'Acquisto senza fattura' });
  await manuale.getByLabel('Ingrediente comprato').selectOption({ label: 'Sale' });
  await manuale.getByLabel('Da chi').fill('Contadino inventato');
  await manuale.getByLabel('Quantità').fill('1000');
  await manuale.getByLabel('Totale pagato').fill('2,00');
  await manuale.getByRole('button', { name: 'Registra acquisto' }).click();
  await expect(manuale.getByRole('status')).toHaveText('Registrato: Sale da Contadino inventato.');
  await fatture.screenshot({ path: 'test-results/fatture.png' });

  // Ricaricare lo stesso file: nessun doppione
  await fatture.getByLabel('File delle fatture').setInputFiles('tests/fatture/fattura-inventata.xml.p7m');
  await expect(fatture.getByLabel('Anteprima del caricamento')).toContainText('0 fatture nuove');
  await expect(fatture.getByLabel('Anteprima del caricamento')).toContainText('già caricata');

  // Prezzi aggiornati negli ingredienti
  await apri(page, 'Ingredienti');
  const elenco = page.getByRole('region', { name: 'Ingredienti' });
  await expect(elenco.getByRole('link', { name: /Tovagliolo/ })).toContainText('0,0136 €/pz');
  // Sale: 2 kg a 0,80 € + 1 kg a 2,00 € = 3,60 € / 3 kg
  await expect(elenco.getByRole('link', { name: /Sale/ })).toContainText('1,20 €/kg');
  await expect(elenco.getByRole('link', { name: /Sale/ })).toContainText('2 fonti');
});

test('allergeni: etichette compilate a mano → lista ingredienti e tabella allergeni dei prodotti', async ({ page }) => {
  await accedi(page, MATTEO);
  const compila = async (nome: RegExp, dati: { en: string; it?: string; enComp?: string; allergeni?: string[]; peso?: string }) => {
    await page.goto('/#/ingredienti');
    await page.getByRole('region', { name: 'Ingredienti' }).getByRole('link', { name: nome }).click();
    const f = page.getByRole('form', { name: 'Etichetta e allergeni' });
    await f.getByLabel('Nome in inglese').fill(dati.en);
    if (dati.it) await f.getByLabel('Composizione in italiano').fill(dati.it);
    if (dati.enComp) await f.getByLabel('Composizione in inglese').fill(dati.enComp);
    for (const a of dati.allergeni ?? []) await f.getByRole('group', { name: 'Allergeni contenuti' }).getByLabel(a).check();
    if (dati.peso) await f.getByLabel('Peso per pezzo').fill(dati.peso);
    await f.getByLabel("Ho controllato l'etichetta").check();
    await f.getByRole('button', { name: 'Salva etichetta' }).click();
    await expect(f.getByRole('status')).toHaveText('Etichetta salvata.');
    return f;
  };
  // Panino a pezzi: senza peso per pezzo non si salva
  await page.goto('/#/ingredienti');
  await page.getByRole('region', { name: 'Ingredienti' }).getByRole('link', { name: /Panino/ }).click();
  const fp = page.getByRole('form', { name: 'Etichetta e allergeni' });
  await fp.getByLabel("Ho controllato l'etichetta").check();
  await fp.getByRole('button', { name: 'Salva etichetta' }).click();
  await expect(fp.getByRole('status')).toContainText('grammi pesa 1 pz');

  const panino = await compila(/Panino/, { en: 'Bun', it: 'farina di *frumento*, acqua, sale', enComp: '*wheat* flour, water, salt', allergeni: ['cereali contenenti glutine'], peso: '80' });
  await expect(panino).toContainText('Anteprima: farina di frumento, acqua, sale');
  await expect(panino.locator('strong', { hasText: 'frumento' })).toBeVisible();
  await panino.screenshot({ path: 'test-results/etichetta.png' });
  await compila(/Olio di semi/, { en: 'Seed oil' });
  await compila(/^Sale/, { en: 'Salt' });

  await apri(page, 'Allergeni');
  const pagina = page.getByRole('region', { name: 'Allergeni' });
  const burger = pagina.getByRole('article', { name: 'Etichetta Burger di prova' });
  // Panino 80 g, poi 40 g di Mayo (32 g di olio, 0,4 g di sale)
  await expect(burger.locator('[lang=it]')).toContainText('Ingredienti: Panino (farina di frumento, acqua, sale), Mayo di prova (Olio di semi, Sale).');
  await expect(burger.locator('[lang=it]')).toContainText('Contiene: cereali contenenti glutine.');
  await expect(burger.locator('[lang=en]')).toContainText('Ingredients: Bun (wheat flour, water, salt), Mayo di prova (Seed oil, Salt).');
  await expect(burger.locator('[lang=en] strong', { hasText: 'wheat' })).toBeVisible();
  await expect(burger).toContainText('Inglese: «Mayo di prova»: manca il nome in inglese');
  const riga = pagina.getByRole('table', { name: 'Tabella allergeni' }).getByRole('row', { name: /Burger di prova/ });
  await expect(riga.getByRole('cell', { name: 'cereali contenenti glutine' })).toHaveText('●');
  await expect(riga.getByRole('cell', { name: 'soia' })).toHaveText('');
  await pagina.screenshot({ path: 'test-results/allergeni.png' });
});

test('prodotti: nuova ricetta con costi e lista ingredienti mentre scrivi; nome inglese al semilavorato', async ({ page }) => {
  await accedi(page, MATTEO);
  await apri(page, 'Prodotti');
  const elenco = page.getByRole('region', { name: 'Prodotti' });
  await expect(elenco.getByRole('heading', { name: /In vendita/ })).toBeVisible();
  await elenco.getByRole('link', { name: '+ Nuovo' }).click();

  const scheda = page.getByRole('region', { name: 'Scheda prodotto' });
  await scheda.getByLabel('Nome', { exact: true }).fill('Wrap di prova');
  await scheda.getByLabel('Nome in inglese').fill('Test wrap');
  await scheda.getByLabel('Prezzo di vendita').fill('6');
  await scheda.getByRole('button', { name: '+ Aggiungi riga' }).click();
  await scheda.getByRole('listitem', { name: 'Riga 1' }).getByLabel('Ingrediente o semilavorato').selectOption({ label: 'Panino' });
  await scheda.getByRole('listitem', { name: 'Riga 1' }).getByLabel('Quantità').fill('1');
  await expect(scheda.getByRole('listitem', { name: 'Riga 1' })).toContainText('0,40 €');
  await scheda.getByRole('button', { name: '+ Aggiungi riga' }).click();
  await scheda.getByRole('listitem', { name: 'Riga 2' }).getByLabel('Ingrediente o semilavorato').selectOption({ label: 'Mayo di prova' });
  await scheda.getByRole('listitem', { name: 'Riga 2' }).getByLabel('Quantità').fill('30');
  await expect(scheda.getByRole('listitem', { name: 'Riga 2' })).toContainText('g');
  // Mayo: 800 g olio a 3 €/kg + 10 g sale a 1,20 €/kg = 2,412 € per 1000 g → 30 g = 0,0724 €; totale 0,4724 € su 6 € = 7,9%
  const fc = scheda.getByLabel('Food cost', { exact: true });
  await expect(fc).toContainText('0,47 €');
  await expect(fc).toContainText('7,9%');
  await expect(fc).toContainText('5,53 €');
  const lista = scheda.getByLabel('Lista ingredienti');
  await expect(lista.locator('[lang=it]')).toContainText('Ingredienti: Panino (farina di frumento, acqua, sale), Mayo di prova (Olio di semi, Sale).');
  await expect(lista).toContainText('«Mayo di prova»: manca il nome in inglese');
  await scheda.getByLabel('Soglia food cost').fill('5');
  await expect(fc.locator('.oltre')).toHaveText('7,9%');
  await scheda.getByLabel('In menu').check();
  await expect(scheda.getByText('Compare nel menu pubblico')).toBeVisible();
  await scheda.getByRole('button', { name: 'Crea prodotto' }).click();
  await expect(scheda.getByRole('heading', { name: 'Wrap di prova' })).toBeVisible();
  await scheda.screenshot({ path: 'test-results/scheda-prodotto.png' });

  // Errori chiari: riga senza quantità
  await scheda.getByRole('button', { name: '+ Aggiungi riga' }).click();
  await scheda.getByRole('button', { name: 'Salva' }).click();
  await expect(scheda.getByRole('status')).toHaveText('Riga 3: scegli l\'ingrediente.');
  await scheda.getByRole('button', { name: 'Togli la riga 3' }).click();

  // Nome inglese alla Mayo → la lista inglese del Wrap lo usa
  await page.goto('/#/prodotti');
  await page.getByRole('region', { name: 'Prodotti' }).getByRole('link', { name: /Mayo di prova/ }).click();
  const mayo = page.getByRole('region', { name: 'Scheda prodotto' });
  await expect(mayo.getByRole('button', { name: 'Semilavorato' })).toHaveAttribute('aria-pressed', 'true');
  await mayo.getByLabel('Nome in inglese').fill('Vegan mayo');
  await mayo.getByRole('button', { name: 'Salva' }).click();
  await expect(mayo.getByRole('status')).toHaveText('Salvato.');
  await expect(mayo).toContainText('Non si può eliminare: è usato in');
  await expect(mayo.getByLabel('In menu')).toHaveCount(0); // i semilavorati non vanno in menu
  await page.goto('/#/prodotti');
  const riga = page.getByRole('region', { name: 'Prodotti' }).getByRole('link', { name: /Wrap di prova/ });
  await expect(riga).toContainText('in menu');
  await expect(riga).toContainText('sopra soglia (5%)');
  await riga.click();
  await expect(page.getByRole('region', { name: 'Scheda prodotto' }).getByLabel('Lista ingredienti').locator('[lang=en]'))
    .toContainText('Ingredients: Bun (wheat flour, water, salt), Vegan mayo (Seed oil, Salt).');
  await page.goto('/#/prodotti');
  await page.getByRole('region', { name: 'Prodotti' }).screenshot({ path: 'test-results/prodotti.png' });
});

test('menu pubblico: pubblicazione, QR code leggibile, pagina aperta a tutti IT/EN, stampa', async ({ page, browser }) => {
  await accedi(page, MATTEO);
  await apri(page, 'Menu e QR');
  const gestione = page.getByRole('region', { name: 'Menu e QR' });
  await expect(gestione.getByLabel('Stato del menu')).toHaveText('Il menu non è ancora pubblicato.');
  await expect(gestione.getByRole('link', { name: /Wrap di prova/ })).toContainText('6,00 €');
  await gestione.getByRole('button', { name: 'Pubblica menu' }).click();
  await expect(gestione.getByRole('status')).toHaveText('Menu pubblicato.');
  await expect(gestione.getByRole('button', { name: 'Menu già aggiornato' })).toBeDisabled();
  await expect(gestione.getByLabel('Stato del menu')).toContainText('È aggiornato.');

  // Il QR code sullo schermo si legge e porta al menu pubblico
  await page.addScriptTag({ path: richiedi.resolve('jsqr/dist/jsQR.js') });
  const letto = await page.evaluate(async () => {
    const svg = document.querySelector('.qr svg')!.outerHTML;
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: 400, height: 400 });
    const x = c.getContext('2d')!;
    x.drawImage(img, 0, 0, 400, 400);
    const d = x.getImageData(0, 0, 400, 400);
    return (window as unknown as { jsQR: (a: Uint8ClampedArray, w: number, h: number) => { data: string } | null }).jsQR(d.data, 400, 400)?.data;
  });
  expect(letto).toBe('http://127.0.0.1:5174/#/menu');

  // Un cliente qualsiasi, senza accesso
  const cliente = await (await browser.newContext({ locale: 'it-IT' })).newPage();
  await cliente.goto('/#/menu');
  const wrap = cliente.getByRole('article', { name: 'Wrap di prova' });
  await expect(wrap).toContainText('6,00 €');
  await expect(wrap).toContainText('Ingredienti: Panino (farina di frumento, acqua, sale), Mayo di prova (Olio di semi, Sale).');
  await expect(wrap).toContainText('Contiene: cereali contenenti glutine.');
  await expect(wrap.locator('strong', { hasText: 'frumento' })).toBeVisible();
  await expect(cliente.getByText('costo')).toHaveCount(0);
  await cliente.screenshot({ path: 'test-results/menu-pubblico.png', fullPage: true });
  await cliente.getByRole('link', { name: 'EN' }).click();
  const en = cliente.getByRole('article', { name: 'Test wrap' });
  await expect(en).toContainText('Ingredients: Bun (wheat flour, water, salt), Vegan mayo (Seed oil, Salt).');
  await expect(en).toContainText('Contains: cereals containing gluten.');

  // Versione da stampare
  await gestione.getByRole('link', { name: 'Versione da stampare' }).click();
  const cartello = page.getByRole('table', { name: 'Cartello allergeni' });
  await expect(cartello.getByRole('row', { name: /Wrap di prova/ }).getByRole('cell', { name: 'cereali contenenti glutine' })).toHaveText('●');
  await page.emulateMedia({ media: 'print' });
  await page.screenshot({ path: 'test-results/stampa.png', fullPage: true });
  await page.emulateMedia({ media: 'screen' });

  // Una modifica al prodotto: il menu pubblicato resta com'era finché non si ripubblica
  await page.goto('/#/prodotti');
  await page.getByRole('region', { name: 'Prodotti' }).getByRole('link', { name: /Wrap di prova/ }).click();
  const scheda = page.getByRole('region', { name: 'Scheda prodotto' });
  await scheda.getByLabel('Prezzo di vendita').fill('6,50');
  await scheda.getByRole('button', { name: 'Salva' }).click();
  await expect(scheda.getByRole('status')).toHaveText('Salvato.');
  await page.goto('/#/pubblica');
  await expect(page.getByRole('region', { name: 'Menu e QR' }).getByLabel('Stato del menu')).toContainText('Ci sono modifiche non ancora pubblicate.');
  await cliente.reload();
  await expect(cliente.getByRole('article', { name: 'Test wrap' })).toContainText('6,00 €');
});

test('storico, grafici e avvisi: fotografia di ottobre, rincari, soglie', async ({ page }) => {
  await accedi(page, MATTEO);
  await apri(page, 'Avvisi');
  const avvisi = page.getByRole('region', { name: 'Avvisi' });
  // La fotografia di ottobre si salva da sola al primo accesso di novembre
  await expect(avvisi.getByLabel('Fotografie salvate')).toHaveText('Salvate: ottobre 2026.');
  const fc = avvisi.getByRole('list', { name: 'Avvisi food cost' });
  await expect(fc).toContainText('Wrap di prova: food cost 7,3% (soglia 5%)');
  // Sale: 0,80 €/kg a fine ottobre → (2 kg a 0,80 + 1 kg a 2,00) / 3 kg = 1,20 €/kg oggi
  await expect(fc).toContainText('Sale: +50% rispetto alla fine del mese scorso');
  const daFare = avvisi.getByRole('list', { name: 'Da fare' });
  await expect(daFare).toContainText('1 articolo delle fatture da controllare');
  await expect(daFare).toContainText('Menu: ci sono modifiche non ancora pubblicate');
  await avvisi.screenshot({ path: 'test-results/avvisi.png' });

  // Soglia dei rincari al 60%: l'avviso del sale sparisce
  await avvisi.getByLabel('Soglia rincaro').fill('60');
  await avvisi.getByRole('button', { name: 'Salva' }).click();
  await expect(avvisi.getByRole('status')).toHaveText('Soglia salvata.');
  await expect(fc).not.toContainText('Sale');

  // Grafico del prezzo del sale: ottobre 0,80 €/kg, novembre 2,00 €/kg (+150% su 1 mese)
  await fc.getByRole('link', { name: /Wrap di prova/ }).click();
  const andamentoFc = page.getByLabel('Andamento del food cost');
  await expect(andamentoFc.getByRole('img', { name: 'Food cost di Wrap di prova mese per mese' })).toBeVisible();
  await andamentoFc.getByText('Vedi i numeri').click();
  await expect(andamentoFc.getByRole('table')).toContainText('ott 26');
  await expect(andamentoFc.getByRole('table')).toContainText('7,3%');
  await page.goto('/#/ingredienti');
  await page.getByRole('region', { name: 'Ingredienti' }).getByRole('link', { name: /^Sale/ }).click();
  const andamento = page.getByLabel('Andamento del prezzo');
  await expect(andamento.getByRole('img', { name: 'Prezzo di Sale mese per mese' })).toBeVisible();
  await expect(andamento).toContainText('su 1 mese+150%');
  await andamento.getByText('Vedi i numeri').click();
  const numeri = andamento.getByRole('table');
  await expect(numeri.getByRole('row', { name: /ott 26/ })).toContainText('0,80 €');
  await expect(numeri.getByRole('row', { name: /nov 26/ })).toContainText('2,00 €');
  await andamento.screenshot({ path: 'test-results/andamento-prezzo.png' });
});

test('cassa come Billy: quantità con ×, importo libero, contanti; importo digitato e carta (simulatore)', async ({ page }) => {
  await accedi(page, MATTEO);
  // in cassa compaiono solo i prodotti «In menu»: si accendono Burger e Pane e olio (Wrap lo è già)
  for (const nome of ['Burger di prova', 'Pane e olio']) {
    await page.goto('/#/prodotti');
    await page.getByRole('region', { name: 'Prodotti' }).getByRole('link', { name: new RegExp(nome) }).click();
    const scheda = page.getByRole('region', { name: 'Scheda prodotto' });
    await scheda.getByLabel('In menu').check();
    await expect(scheda.getByRole('status')).toHaveText('Aggiunto al menu.');
  }
  await page.goto('/#/');
  await page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: /Cassa$/ }).click();
  // apertura: nessun evento → il titolare lo crea e apre la cassa
  const apri = page.getByRole('region', { name: 'Apri la cassa' });
  await expect(apri).toContainText('Nessun evento aperto');
  await apri.getByLabel('Nome dell\'evento').fill('Sagra di prova');
  await apri.getByLabel('Luogo').fill('Osimo');
  await apri.getByRole('button', { name: 'Crea e apri la cassa' }).click();
  const cassa = page.getByRole('region', { name: 'Cassa', exact: true });
  await expect(cassa).toContainText('📍 Sagra di prova · 07/11 · Osimo · Cassa 1');
  await expect(cassa.getByRole('note')).toContainText('SIMULATORE');
  // tutto ciò che non serve a vendere sta nel menu ☰ della cassa
  const menu = cassa.getByRole('dialog', { name: 'Menu della cassa' });
  const apriMenu = async () => { if (!(await menu.isVisible())) await cassa.getByRole('button', { name: 'Menu della cassa' }).click(); };
  const chiudiMenu = () => menu.getByRole('button', { name: 'Torna alla cassa' }).click();
  const tastierino = cassa.getByRole('group', { name: 'Tastierino' });
  const prodotti = cassa.getByRole('group', { name: 'Prodotti' });
  // 3 × Pane e olio
  await vaiPagina(cassa, 'Tastierino');
  await tastierino.getByRole('button', { name: '3', exact: true }).click();
  await tastierino.getByRole('button', { name: 'Per (quantità)' }).click();
  await vaiPagina(cassa, 'Prodotti');
  await prodotti.getByRole('button', { name: /^Pane e olio/ }).click();
  const righe = cassa.getByRole('list', { name: 'Righe dello scontrino' });
  await expect(righe).toContainText('3 pz × 4,00 €');
  // riga a importo libero: 4,50 € «Speciale» IVA 10%
  await vaiPagina(cassa, 'Tastierino');
  for (const k of ['4', '.', '5']) await tastierino.getByRole('button', { name: k, exact: true }).click();
  await cassa.getByLabel('Descrizione').fill('Speciale');
  await tastierino.getByRole('button', { name: '+ importo' }).click();
  await expect(righe).toContainText('Speciale');
  await expect(cassa.getByLabel('Totale')).toContainText('Totale (4 pz)');
  await expect(cassa.getByLabel('Totale')).toContainText('16,50 €');
  await cassa.screenshot({ path: 'test-results/cassa.png' });
  await cassa.getByRole('button', { name: 'CONT', exact: true }).click();
  await expect(cassa.getByRole('status')).toContainText(/DCW2026\/9999-\d+ · 16,50 € · contanti/);
  await expect(righe).toContainText('Tocca i prodotti');
  // invio: PDF a striscia come Billy (nel browser senza condivisione si scarica)
  const scarico = page.waitForEvent('download');
  await cassa.getByRole('button', { name: /Invia scontrino DCW2026\/9999-/ }).click();
  const file = await scarico;
  expect(file.suggestedFilename()).toMatch(/^VegMan-DCW2026-9999-\d+\.pdf$/);
  await file.saveAs('test-results/scontrino.pdf');
  const { readFile } = await import('node:fs/promises');
  const pdf = (await readFile('test-results/scontrino.pdf')).toString('latin1');
  expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  expect(pdf).toMatch(/\(TOTALE COMPLESSIVO +16\.50\)/);
  expect(pdf).toContain('Pane e olio');
  expect(pdf).toContain('PROVA - NON \xc8 UN DOCUMENTO FISCALE');
  // importo digitato e subito carta, senza righe (come Billy)
  await vaiPagina(cassa, 'Tastierino');
  await tastierino.getByRole('button', { name: '5', exact: true }).click();
  await cassa.getByRole('button', { name: 'ELET', exact: true }).click();
  await expect(cassa.getByRole('status')).toContainText('5,00 € · carta');
  // vuoto: messaggio
  await cassa.getByRole('button', { name: 'CONT', exact: true }).click();
  await expect(cassa.getByRole('alert')).toContainText('vuoto');
  // archivio: scontrini di oggi con totali; annullo del primo
  await apriMenu();
  await cassa.getByText(/^Scontrini dell'evento · 2 · 21,50 €/).click();
  const oggi = cassa.getByRole('list', { name: 'Scontrini dell\'evento' });
  await expect(oggi.getByRole('listitem')).toHaveCount(2);
  await expect(cassa.getByText('Contanti 16,50 € · Carta 5,00 €')).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await oggi.getByRole('listitem').filter({ hasText: '16,50 €' }).getByRole('button', { name: 'Annulla' }).click();
  await expect(cassa.getByRole('status')).toContainText('Annullato');
  await expect(cassa.getByText(/^Scontrini dell'evento · 1 · 5,00 €/)).toBeVisible();
  await expect(oggi.getByRole('listitem')).toHaveCount(3);
  await expect(oggi).toContainText('Annullo di DCW2026/9999-');
  await expect(oggi.getByRole('button', { name: '📤 Invia' })).toHaveCount(3);
  await chiudiMenu();
  // C4 · omaggio: movimento interno, niente scontrino né Agenzia
  await vaiPagina(cassa, 'Prodotti');
  await prodotti.getByRole('button', { name: /^Pane e olio/ }).click();
  await cassa.getByRole('button', { name: 'Senza incasso' }).click();
  const senza = cassa.getByRole('group', { name: 'Senza incasso' });
  await expect(senza.getByLabel('Omaggio')).toBeChecked();
  // il motivo è facoltativo: bastano due tocchi
  await senza.getByRole('button', { name: 'Registra' }).click();
  await expect(cassa.getByRole('status')).toContainText('Omaggio: 1 pz registrati (nessuno scontrino)');
  await expect(cassa.getByRole('button', { name: 'Non riscosso' })).toHaveCount(0);
  // pasto staff: niente scontrino, niente importo
  await prodotti.getByRole('button', { name: /^Pane e olio/ }).click();
  await cassa.getByRole('button', { name: 'Senza incasso' }).click();
  await senza.getByLabel('Pasto staff').check();
  await senza.getByLabel('Motivo').fill('pranzo');
  await senza.getByLabel('Persona').fill('Luca');
  await senza.getByRole('button', { name: 'Registra' }).click();
  await expect(cassa.getByRole('status')).toContainText('Pasto staff: 1 pz registrati (nessuno scontrino)');
  // una riga a importo libero non è un prodotto: rifiutata
  await vaiPagina(cassa, 'Tastierino');
  await tastierino.getByRole('button', { name: '2', exact: true }).click();
  await tastierino.getByRole('button', { name: '+ importo' }).click();
  await cassa.getByRole('button', { name: 'Senza incasso' }).click();
  await senza.getByLabel('Scarto').check();
  await senza.getByLabel('Motivo').fill('caduto');
  await senza.getByRole('button', { name: 'Registra' }).click();
  await expect(cassa.getByRole('alert')).toContainText('solo prodotti');
  await righe.getByRole('button', { name: /^Togli uno/ }).click();
  await apriMenu();
  await expect(cassa.getByText(/^Scontrini dell'evento · 1 · 5,00 €/)).toBeVisible();
  await cassa.getByText(/^Senza incasso dell'evento · 2 pz/).click();
  await expect(cassa.getByText('Omaggio: 1× Pane e olio')).toBeVisible();
  await expect(cassa.getByText('Pasto staff: 1× Pane e olio')).toBeVisible();
  await expect(cassa.getByRole('list', { name: 'Movimenti senza incasso' })).toContainText('pranzo · Luca');
  await cassa.screenshot({ path: 'test-results/cassa-senza-incasso.png' });
  // C7 · senza rete: la vendita va nel registro di emergenza, la cassa non si chiude, poi si emette
  await cassa.getByLabel('Prova senza rete (simulatore)').check();
  await chiudiMenu();
  await vaiPagina(cassa, 'Prodotti');
  await prodotti.getByRole('button', { name: /^Pane e olio/ }).click();
  await cassa.getByRole('button', { name: 'CONT', exact: true }).click();
  await expect(cassa.getByRole('status')).toContainText('vendita di 4,00 € annotata nel registro di emergenza (n. 1)');
  await expect(righe).toContainText('Tocca i prodotti');
  // l'avviso resta in vista anche col menu chiuso
  await expect(cassa).toContainText('📒 1 vendita senza scontrino');
  await apriMenu();
  const registro = cassa.getByRole('group', { name: 'Registro di emergenza' });
  await expect(registro).toContainText('1 da emettere · 4,00 €');
  await expect(registro).toContainText('1× Pane e olio · Rete assente · DA EMETTERE');
  await apriMenu();
  await cassa.getByRole('button', { name: 'Chiudi cassa' }).click();
  await cassa.getByRole('form', { name: 'Chiusura cassa' }).getByRole('button', { name: 'Registra chiusura' }).click();
  await expect(cassa.getByRole('form', { name: 'Chiusura cassa' }).getByRole('alert')).toContainText('Prima emetti la vendita del registro di emergenza');
  await apriMenu();
  await cassa.getByRole('button', { name: 'Chiudi cassa' }).click();
  await registro.getByRole('button', { name: 'Emetti ora' }).click();
  await expect(cassa.getByRole('alert')).toContainText('Ancora senza rete');
  await cassa.screenshot({ path: 'test-results/cassa-emergenza.png' });
  await cassa.getByLabel('Prova senza rete (simulatore)').uncheck();
  await registro.getByRole('button', { name: 'Emetti ora' }).click();
  await expect(cassa.getByRole('status')).toContainText('Registro di emergenza: 1 scontrino emesso');
  await expect(registro).toContainText('tutto emesso');
  await expect(registro).toContainText(/emesso DCW2026\/9999-\d+/);
  // Stampante Bluetooth scelta in passato (qui finta: nel browser di prova non c'è Bluetooth) e comande attive
  await page.evaluate(() => localStorage.setItem('vegman-stampante', JSON.stringify({ id: 'x', nome: 'Stampante finta', servizio: 's', caratteristica: 'c', senzaRisposta: false })));
  // cambia: si torna all'apertura, l'evento creato è proposto
  await apriMenu();
  await cassa.getByRole('button', { name: 'Cambia' }).click();
  await expect(apri.getByLabel('Evento', { exact: true })).toContainText('Sagra di prova');
  // le impostazioni del telefono stanno in un riquadro chiuso; nel browser niente credenziali né chiave SumUp
  await apri.getByText('⚙ Impostazioni di questo telefono').click();
  await expect(apri.getByRole('group', { name: 'Stampante' })).toContainText('Stampante finta');
  await expect(apri.getByLabel('Password Fisconline')).toHaveCount(0);
  await apri.getByLabel('Nome di questa cassa').fill('Furgone');
  await apri.getByLabel('Fondo cassa (contanti all\'inizio)').fill('50');
  await apri.getByRole('button', { name: 'Apri cassa' }).click();
  await expect(cassa).toContainText('· Furgone');
  // comande per la cucina: interruttore nella testata della cassa, si cambia durante il servizio
  const comande = cassa.getByRole('button', { name: 'Stampa le comande per la cucina' });
  await expect(comande).toHaveAttribute('aria-pressed', 'false');
  await expect(cassa.getByLabel('Nome per la comanda')).toHaveCount(0);
  await comande.click();
  await expect(comande).toHaveAttribute('aria-pressed', 'true');
  await expect(comande).toHaveText('🖨 ON');
  await expect(cassa.getByLabel('Nome per la comanda')).toBeVisible();
  await expect(cassa).toContainText('· Furgone · fondo 50,00 €');
  // riaprendo la stessa cassa il fondo scritto prima è proposto e si può correggere
  await apriMenu();
  await cassa.getByRole('button', { name: 'Cambia' }).click();
  await expect(apri.getByLabel('Fondo cassa (contanti all\'inizio)')).toHaveValue('50,00');
  await expect(apri).toContainText('Questa cassa è già aperta su questo evento');
  await apri.getByLabel('Fondo cassa (contanti all\'inizio)').fill('60');
  await apri.getByRole('button', { name: 'Apri cassa' }).click();
  await expect(cassa).toContainText('fondo 60,00 €');
  await apriMenu();
  await cassa.getByRole('button', { name: 'Cambia' }).click();
  await apri.getByLabel('Fondo cassa (contanti all\'inizio)').fill('50');
  await apri.getByRole('button', { name: 'Apri cassa' }).click();
  await expect(cassa).toContainText('fondo 50,00 €');
  await cassa.getByLabel('Nome per la comanda').fill('Giulia');
  // C6 · chiusura: vendita 4 € in contanti, nel cassetto se ne contano 50 (fondo) → mancano 4 €
  await vaiPagina(cassa, 'Prodotti');
  await prodotti.getByRole('button', { name: /^Pane e olio/ }).click();
  await cassa.getByRole('button', { name: 'CONT', exact: true }).click();
  await expect(cassa.getByRole('status')).toContainText('4,00 € · contanti · comanda 1 (Giulia)');
  await expect(cassa.getByLabel('Nome per la comanda')).toHaveValue('');
  // la stampa non riesce (niente Bluetooth): la vendita resta valida e lo si dice
  await expect(cassa.getByRole('alert')).toContainText('Comanda 1 non stampata');
  await expect(cassa.getByRole('button', { name: '🖨 Stampa' })).toBeVisible();
  await prodotti.getByRole('button', { name: /^Pane e olio/ }).click();
  await apriMenu();
  await cassa.getByRole('button', { name: 'Chiudi cassa' }).click();
  const chiusura = cassa.getByRole('form', { name: 'Chiusura cassa' });
  await expect(chiusura).toContainText('fondo 50,00 €');
  await chiusura.getByRole('button', { name: 'Registra chiusura' }).click();
  await expect(chiusura.getByRole('alert')).toContainText('svuota lo scontrino');
  await chiudiMenu();
  await righe.getByRole('button', { name: /^Togli uno/ }).click();
  await apriMenu();
  await cassa.getByRole('button', { name: 'Chiudi cassa' }).click();
  // chiusura in due passi: prima si chiude (senza contare)…
  await chiusura.getByLabel('Nota').fill('resto sbagliato?');
  page.once('dialog', (d) => void d.accept());
  await chiusura.getByRole('button', { name: 'Registra chiusura' }).click();
  await expect(apri.getByRole('status').first()).toContainText('Cassa chiusa ✅ Ora conta contanti e carta');
  // …poi si conta, anche più tardi: la chiusura resta «da contare» (anche negli Avvisi)
  const daContare = page.getByRole('region', { name: 'Casse da contare' });
  await expect(daContare).toContainText('Casse da contare · 1');
  await page.goto('/#/avvisi');
  await expect(page.getByRole('list', { name: 'Da fare' })).toContainText(/🧮 Cassa da contare: Sagra di prova · Furgone · chiusa il \d\d\/\d\d\/2026/);
  await page.goto('/#/vendi');
  const conta = daContare.getByRole('form', { name: 'Conta Furgone' });
  await conta.getByLabel('Contanti contati (fondo compreso)').fill('50');
  await conta.getByLabel('Carta (POS): totale del lettore').fill('abc');
  await conta.getByRole('button', { name: 'Registra conteggio' }).click();
  await expect(conta.getByRole('alert')).toContainText('Carta (POS): scrivi un importo');
  await conta.getByLabel('Carta (POS): totale del lettore').fill('');
  await conta.getByLabel('Nota del conteggio').fill('contato a casa');
  page.once('dialog', (d) => void d.accept());
  await conta.getByRole('button', { name: 'Registra conteggio' }).click();
  await expect(daContare.getByRole('status')).toContainText('«Furgone» contata. Differenze: contanti −4,00 €, carta 0,00 €.');
  await expect(daContare).not.toContainText('Casse da contare · 1');
  // il titolare vede il confronto nella cassa e tra gli avvisi
  await apri.getByLabel('Nome di questa cassa').fill('Furgone');
  await apri.getByRole('button', { name: 'Apri cassa' }).click();
  await apriMenu();
  await cassa.getByText(/^Chiusure dell'evento · 1 · ⚠ 1 non quadrano/).click();
  const chiusure = cassa.getByRole('list', { name: 'Chiusure dell\'evento' });
  await expect(chiusure).toContainText('Contanti: contati 50,00 € · attesi 54,00 € (fondo 50,00 €) · ⚠ −4,00 €');
  await expect(chiusure).toContainText('Carta: 0,00 € · attesa 0,00 € ✅');
  await expect(chiusure).toContainText('Nota: resto sbagliato?');
  await expect(chiusure).toContainText('Nota del conteggio: contato a casa');
  await cassa.screenshot({ path: 'test-results/cassa-chiusura.png' });
  await page.goto('/#/avvisi');
  await expect(page.getByRole('list', { name: 'Da fare' })).toContainText(/Quadratura Sagra di prova · Furgone · \d\d\/\d\d\/2026: contanti −4,00 €/);
  // chiusura dell'evento: non si può più aprire
  await page.goto('/#/vendi');
  page.once('dialog', (d) => void d.accept());
  await apriMenu();
  await cassa.getByText(/^Chiusure dell'evento/).click();
  await cassa.getByRole('button', { name: 'Chiudi l\'evento' }).click();
  await expect(apri).toContainText('Nessun evento aperto');
  // resoconto dell'evento (anche chiuso): incassi al netto dell'annullo, prodotti, senza incasso
  await page.goto('/#/resoconto');
  const res = page.getByRole('region', { name: 'Resoconto' });
  await expect(res.getByLabel('Evento del resoconto')).toContainText('Sagra di prova');
  await expect(res).toContainText('Solo scontrini di prova');
  await expect(res.getByLabel('Incassi')).toContainText('Incasso13,00 €');
  await expect(res.getByLabel('Incassi')).toContainText('Contanti8,00 €');
  await expect(res.getByLabel('Incassi')).toContainText('Scontrini3');
  await expect(res.getByRole('table', { name: 'Prodotti venduti' }).getByRole('row', { name: /Pane e olio/ })).toContainText('8,00 €');
  await expect(res.getByRole('table', { name: 'Prodotti venduti' })).toContainText('Importi liberi');
  await expect(res.getByRole('table', { name: 'Senza incasso' })).toContainText('Omaggio');
  await expect(res).toContainText('1 annullati (esclusi)');
  await res.screenshot({ path: 'test-results/resoconto.png' });
  // report per periodo: solo scontrini veri (qui solo prove → nessuno), senza incasso del giorno, scarico CSV e PDF
  await page.goto('/#/report');
  const rep = page.getByRole('region', { name: 'Report' });
  await rep.getByLabel('Periodo').selectOption('oggi');
  await expect(rep).toContainText('07/11/2026 · solo scontrini veri');
  await expect(rep).toContainText('Nessuno scontrino vero in questo periodo.');
  await expect(rep.getByLabel('Incassi')).toContainText('Incasso0,00 €');
  await expect(rep.getByRole('table', { name: 'Senza incasso' })).toContainText('Omaggio');
  const csv = page.waitForEvent('download');
  await rep.getByRole('button', { name: '⬇ CSV (Excel)' }).click();
  expect((await csv).suggestedFilename()).toBe('vegman-report-2026-11-07.csv');
  const pdfReport = page.waitForEvent('download');
  await rep.getByRole('button', { name: '⬇ PDF' }).click();
  expect((await pdfReport).suggestedFilename()).toBe('vegman-report-2026-11-07.pdf');
  await rep.getByLabel('Periodo').selectOption('scelto');
  await expect(rep).toContainText('Scegli il primo giorno');
  await rep.getByLabel('Dal', { exact: true }).fill('2026-10-01');
  await expect(rep).toContainText('01/10/2026 · solo scontrini veri');
  await rep.getByLabel('Al', { exact: true }).fill('2026-10-31');
  await expect(rep).toContainText('dal 01/10/2026 al 31/10/2026');
  await expect(rep.getByRole('table', { name: 'Senza incasso' })).toHaveCount(0);
  await rep.screenshot({ path: 'test-results/report.png' });
});

test('produzione dal telefono → etichetta stampata da sola dalla stazione sul computer', async ({ browser }) => {
  // computer della stampante: stazione aperta, la stampa del browser è contata (con --kiosk-printing parte da sola)
  const pc = await (await browser.newContext()).newPage();
  await pc.addInitScript(() => { (window as unknown as { stampe: number }).stampe = 0; window.print = () => { (window as unknown as { stampe: number }).stampe++; }; });
  await accedi(pc, MATTEO);
  await pc.goto('/#/stazione');
  const stazione = pc.getByRole('region', { name: 'Stazione etichette' });
  await expect(stazione.getByRole('status')).toContainText('In attesa');
  await stazione.getByLabel('Misura etichetta').fill('100x50');
  // telefono del laboratorio
  const tel = await (await browser.newContext({ viewport: { width: 360, height: 760 } })).newPage();
  await accedi(tel, MATTEO);
  await tel.goto('/#/produzione');
  const prod = tel.getByRole('region', { name: 'Produzione' });
  // solo i semilavorati (i prodotti finiti non si producono in laboratorio)
  await prod.getByLabel('Cerca prodotto').fill('pane');
  await expect(prod).toContainText('Nessun semilavorato con questo nome');
  await prod.getByLabel('Cerca prodotto').fill('mayo');
  await prod.getByRole('button', { name: /Mayo di prova/ }).click();
  const form = prod.getByRole('form', { name: 'Nuova produzione' });
  await form.getByLabel(/Quantità prodotta/).fill('0');
  await form.getByLabel('Etichette').fill('3');
  await form.getByRole('button', { name: 'Registra e stampa' }).click();
  await expect(prod.getByRole('alert')).toContainText('quanto hai prodotto');
  await form.getByLabel(/Quantità prodotta/).fill('1200');
  await form.getByLabel('Nota').fill('cassetta 1');
  await expect(form.getByLabel('Anteprima etichetta')).toContainText('Mayo di prova');
  await expect(form.getByLabel('Anteprima etichetta')).toContainText('cassetta 1');
  await tel.screenshot({ path: 'test-results/produzione.png' });
  await form.getByRole('button', { name: 'Registra e stampa' }).click();
  await expect(prod.getByRole('status')).toContainText(/Mayo di prova · .+ · lotto MAY-\d{6}-\d{4} · 3 etichette alla stampante/);
  // la stazione la stampa da sola e il telefono lo vede
  await expect(stazione.getByRole('status')).toContainText('Stampate 3 × Mayo di prova');
  expect(await pc.evaluate(() => (window as unknown as { stampe: number }).stampe)).toBe(1);
  await expect(prod.getByRole('list', { name: 'Ultime etichette' })).toContainText('✅ stampata');
  // ristampa dal telefono: un'altra stampa
  await prod.getByRole('button', { name: 'Ristampa 1' }).first().click();
  await expect.poll(() => pc.evaluate(() => (window as unknown as { stampe: number }).stampe)).toBe(2);
  await stazione.screenshot({ path: 'test-results/stazione.png' });
});

test('inventario: confezioni con + e −, sfuso, conta che resta nel telefono, registrazione', async ({ browser }) => {
  test.setTimeout(90_000);
  const tel = await (await browser.newContext({ viewport: { width: 360, height: 760 } })).newPage();
  await accedi(tel, MATTEO);
  await tel.goto('/#/inventario');
  const inv = tel.getByRole('region', { name: 'Inventario' });
  const voci = inv.getByRole('list', { name: 'Voci da contare' });
  const prima = voci.getByRole('listitem').first();
  const nome = (await prima.locator('strong').first().textContent())!.trim();
  // confezione impostata da chi conta
  await prima.getByRole('button', { name: 'imposta' }).click();
  await prima.getByLabel(`Nome confezione di ${nome}`).fill('sacco');
  await prima.getByLabel(`Quantità confezione di ${nome}`).fill('5000');
  await prima.getByRole('button', { name: 'Salva' }).click();
  await expect(prima).toContainText('sacco da');
  await prima.getByRole('button', { name: 'Una in più' }).click();
  await prima.getByRole('button', { name: 'Una in più' }).click();
  await prima.getByLabel(`Sfuso di ${nome}`).fill('300');
  await expect(prima).toContainText('✓');
  await expect(prima).toContainText('= ');
  // semilavorati: niente prodotti finiti
  await inv.getByRole('tab', { name: 'Semilavorati' }).click();
  await expect(voci).not.toContainText('Pane e olio');
  await voci.getByRole('listitem', { name: 'Mayo di prova' }).getByLabel('Sfuso di Mayo di prova').fill('800');
  await expect(inv).toContainText('Contate 2 voci');
  // «Fine inventario» resta sopra il menu in basso (anche col menu più alto per la barra di Android)
  await tel.addStyleTag({ content: '.menu { padding-bottom: 48px !important; }' });
  await tel.waitForTimeout(200);
  const fineBox = (await inv.getByRole('button', { name: /Fine inventario/ }).boundingBox())!;
  const menuBox = (await tel.getByRole('navigation', { name: 'Menu' }).boundingBox())!;
  expect(fineBox.y + fineBox.height).toBeLessThanOrEqual(menuBox.y + 1);
  await tel.screenshot({ path: 'test-results/inventario-fine.png' });
  // la conta resta nel telefono anche ricaricando
  await tel.reload();
  await expect(inv).toContainText('Contate 2 voci');
  tel.once('dialog', (d) => void d.accept());
  await inv.getByLabel('Nota dell\'inventario').fill('dopo la fiera');
  await inv.getByRole('button', { name: 'Fine inventario (2)' }).click();
  await expect(inv.getByRole('status')).toContainText('Inventario registrato: 2 voci');
  await expect(inv).toContainText('Contate 0 voci');
  await expect(inv.getByRole('list', { name: 'Inventari registrati' })).toContainText('2 voci · dopo la fiera');
  await tel.screenshot({ path: 'test-results/inventario.png' });
  // magazzino (titolare): primo inventario = punto di partenza; al secondo si vedono le differenze
  await tel.goto('/#/magazzino');
  const mag = tel.getByRole('region', { name: 'Magazzino' });
  await expect(mag.getByRole('table', { name: 'Stock teorico' })).toContainText('Mayo di prova');
  await expect(mag).toContainText('serve un inventario precedente');
  await tel.goto('/#/inventario');
  await inv.getByRole('tab', { name: 'Semilavorati' }).click();
  await voci.getByRole('listitem', { name: 'Mayo di prova' }).getByLabel('Sfuso di Mayo di prova').fill('500');
  tel.once('dialog', (d) => void d.accept());
  await inv.getByRole('button', { name: 'Fine inventario (1)' }).click();
  await expect(inv.getByRole('status')).toContainText('Inventario registrato: 1 voci');
  await tel.goto('/#/magazzino');
  await expect(mag.getByRole('table', { name: 'Differenze dell\'inventario' }).getByRole('row', { name: /Mayo di prova/ })).toContainText(/−300.*\(-37,5%\)/);
  await mag.screenshot({ path: 'test-results/magazzino.png' });
  // scorte minime: Mayo sotto la soglia → «da produrre» in Magazzino e negli Avvisi
  await mag.getByText(/^Scorte minime · 0 impostate/).click();
  await mag.getByLabel('Cerca nelle scorte').fill('mayo');
  await mag.getByLabel('Scorta minima di Mayo di prova').fill('1000');
  await mag.getByLabel('Scorta minima di Mayo di prova').press('Tab');
  await expect(mag.getByRole('status')).toContainText('Mayo di prova: minimo 1 kg');
  await expect(mag.getByRole('list', { name: 'Sotto scorta' })).toContainText('Mayo di prova da produrre: ne hai 500 g, minimo 1 kg');
  await expect(mag).toContainText('Scorte minime · 1 impostate');
  await tel.goto('/#/avvisi');
  await expect(tel.getByRole('list', { name: 'Da fare' })).toContainText('Mayo di prova da produrre');
  await expect(tel.getByRole('list', { name: 'Da fare' })).toContainText(/Inventario del .*: Mayo di prova −300 g rispetto all'atteso \(−37,5%\)/);
  await tel.goto('/#/magazzino');
  // piano eventi: fatturato previsto, % e pezzi fissi → pezzi e piano di carico
  await tel.goto('/#/eventi');
  const piano = tel.getByRole('region', { name: 'Piano eventi' });
  await piano.getByLabel('Nome del nuovo evento').fill('Fiera del carico');
  await piano.getByRole('button', { name: 'Crea evento' }).click();
  await expect(piano.getByLabel('Evento da pianificare')).toContainText('Fiera del carico');
  await piano.getByLabel('Fatturato previsto').fill('1000');
  await expect(piano.getByLabel('Scorta in più')).toHaveValue('15');
  const prodottiPrev = piano.getByRole('list', { name: 'Prodotti della previsione' });
  for (const n of await prodottiPrev.getByRole('textbox').all()) await n.fill('');
  await piano.getByLabel('Previsione di Pane e olio').fill('50');
  await piano.getByLabel('Modo di Wrap di prova').selectOption('pz');
  await piano.getByLabel('Previsione di Wrap di prova').fill('20');
  // le % fanno sempre 100: Pane e olio è l'unico a % → 100%; poi Burger con lo stesso peso → 50% e 50%
  await expect(piano.getByLabel('Quota di Pane e olio', { exact: true })).toHaveText('= 100%');
  await piano.getByLabel('Previsione di Burger di prova').fill('50');
  await expect(piano.getByLabel('Quota di Pane e olio', { exact: true })).toHaveText('= 50%');
  // il Burger non c'è a questo evento: si toglie dal menu e Pane e olio torna al 100%
  await piano.getByLabel('Burger di prova in menu').uncheck();
  await expect(prodottiPrev).not.toContainText('Burger di prova');
  await expect(piano.getByLabel('Quota di Pane e olio', { exact: true })).toHaveText('= 100%');
  await piano.getByText(/^Non in menu a questo evento · \d/).click();
  await expect(piano.getByRole('list', { name: 'Prodotti non in menu' })).toContainText('Burger di prova');
  // Pane e olio: 1000 € × 100% / 4 € = 250 × 1,15 = 287,5 → 288; Wrap 20 fissi
  const pezziPrev = piano.getByRole('table', { name: 'Pezzi previsti' });
  await expect(pezziPrev.getByRole('row', { name: /Pane e olio/ })).toContainText('288');
  await expect(pezziPrev.getByRole('row', { name: /Wrap di prova/ })).toContainText('20 (fissi)');
  await expect(pezziPrev).not.toContainText('Burger');
  // come cambiano le %: dalle vendite (di prova) degli eventi passati
  await piano.getByText('📈 Come cambiano le % (evento per evento)').click();
  await expect(piano.getByRole('img', { name: 'Quota di Pane e olio evento per evento' })).toBeVisible();
  await piano.getByRole('button', { name: 'Salva e prepara il piano di carico' }).click();
  await expect(piano.getByRole('status')).toContainText('Piano di carico pronto');
  await tel.screenshot({ path: 'test-results/piano-eventi.png', fullPage: true });
  // evento creato per sbaglio: si corregge e si elimina (senza scontrini si può)
  await piano.getByText('＋ Nuovo evento').click();
  await piano.getByLabel('Nome del nuovo evento').fill('Evento sbaglaito');
  await piano.getByRole('button', { name: 'Crea evento' }).click();
  await expect(piano.getByLabel('Evento da pianificare')).toContainText('Evento sbaglaito');
  await piano.getByText('✏️ Correggi o elimina questo evento').click();
  await piano.getByLabel('Nome dell\'evento').fill('Evento sbagliato');
  await piano.getByLabel('Luogo dell\'evento').fill('Ancona');
  await piano.getByRole('button', { name: 'Salva le correzioni' }).click();
  await expect(piano.getByLabel('Evento da pianificare')).toContainText(/Evento sbagliato · \d{2}\/\d{2} · Ancona/);
  await piano.getByRole('button', { name: 'Elimina evento' }).click();
  await piano.getByRole('button', { name: 'Sì, elimina' }).click();
  await expect(piano.getByLabel('Evento da pianificare')).not.toContainText('Evento sbagliato');
  await expect(piano.getByLabel('Evento da pianificare')).toContainText('Fiera del carico');
  // calendario Google (scheda «App» pubblicata come CSV, qui finta): aggiunge solo gli eventi nuovi
  await tel.route('https://docs.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/csv', body:
    'Evento,Dal,Al,Luogo per la mappa,Fatturato previsto 2027,Incasso nel calendario 2026 (€)\r\nFiera Prova Uno,13/02/2027,14/02/2027,Forlì (FC),,"3.196 €"\r\nFiera Prova Due,17/04/2027,18/04/2027,San Marino (RSM),5000,\r\nSenza date,,,,,' }));
  await piano.getByLabel('Indirizzo del calendario').fill('https://esempio.it/x.csv');
  await piano.getByRole('button', { name: 'Collega il calendario' }).click();
  await expect(piano.getByRole('alert')).toContainText('pubblicata come CSV');
  await piano.getByLabel('Indirizzo del calendario').fill('https://docs.google.com/spreadsheets/d/e/2PACX-prova/pub?gid=1&single=true&output=csv');
  await piano.getByRole('button', { name: 'Collega il calendario' }).click();
  await piano.getByRole('button', { name: 'Leggi il calendario' }).click();
  await expect(piano.getByLabel('Lettura del calendario')).toContainText('2 eventi nuovi · 1 righe saltate');
  const nuoviCal = piano.getByRole('list', { name: 'Eventi nuovi dal calendario' });
  await expect(nuoviCal).toContainText('Fiera Prova Uno');
  await expect(nuoviCal).toContainText('3.196,00 € previsti');
  await expect(nuoviCal).toContainText('San Marino (RSM) · SM · 5.000,00 € previsti');
  await piano.getByRole('button', { name: 'Aggiungi 2 eventi' }).click();
  await expect(piano.getByRole('status').filter({ hasText: 'Aggiunti' })).toContainText('Aggiunti 2 eventi dal calendario');
  await piano.getByLabel('Evento da pianificare').selectOption({ label: 'Fiera Prova Uno · 13/02–14/02 · Forlì (FC)' });
  await expect(piano.getByLabel('Fatturato previsto')).toHaveValue('3196');
  await piano.getByRole('button', { name: 'Leggi il calendario' }).click();
  await expect(piano.getByLabel('Lettura del calendario')).toContainText('Nessun evento nuovo · 2 già nell\'app');
  // carico: lo vede chi carica il furgone, con le spunte
  await tel.goto('/#/carico');
  const carico = tel.getByRole('region', { name: 'Carico' });
  await expect(carico).toContainText('Fiera del carico');
  await expect(carico).not.toContainText('1000');
  await expect(carico.getByLabel('Avanzamento')).toContainText('Caricate 0 di');
  await carico.getByRole('checkbox').first().check();
  await expect(carico.getByLabel('Avanzamento')).toContainText('Caricate 1 di');
  // 🔥 la Mayo si fa in fiera: si apre la tendina, i suoi ingredienti si sommano (olio) o si aggiungono (sale)
  const avanzamentoPrima = await carico.getByLabel('Avanzamento').textContent();
  const semi = carico.getByRole('list', { name: 'Semilavorati (pronti)' });
  await semi.getByRole('listitem').filter({ hasText: 'Mayo di prova' }).getByRole('button', { name: '🔥 Lo faccio in fiera' }).click();
  const mayoFiera = carico.getByRole('listitem', { name: 'Mayo di prova in fiera' });
  await expect(mayoFiera).toContainText('si fa in fiera');
  await expect(mayoFiera.getByRole('list', { name: 'Ingredienti per Mayo di prova' })).toContainText('Olio di semi');
  const cibo = carico.getByRole('list', { name: 'Cibo' });
  await expect(cibo.getByRole('listitem').filter({ hasText: 'Olio di semi' })).toHaveCount(1);
  await expect(cibo.getByRole('listitem').filter({ hasText: 'Olio di semi' })).toContainText('per Mayo di prova');
  // l'olio era già spuntato: ora ne serve di più, quindi torna da caricare
  await expect(cibo.getByRole('listitem').filter({ hasText: 'Olio di semi' }).getByRole('checkbox')).not.toBeChecked();
  await expect(cibo.getByRole('listitem').filter({ hasText: 'Sale' })).toContainText('per Mayo di prova');
  await expect(carico).not.toContainText('In magazzino non basta: Mayo');
  await tel.screenshot({ path: 'test-results/carico-fiera.png', fullPage: true });
  // la scelta è salvata (vale per tutti i telefoni): ricaricando resta; «Lo porto pronto» torna com'era
  await tel.reload();
  await expect(carico.getByRole('listitem', { name: 'Mayo di prova in fiera' })).toBeVisible();
  await carico.getByRole('listitem', { name: 'Mayo di prova in fiera' }).getByRole('button', { name: 'Lo porto pronto' }).click();
  await expect(carico.getByRole('listitem', { name: 'Mayo di prova in fiera' })).toHaveCount(0);
  await expect(cibo.getByRole('listitem').filter({ hasText: 'Sale' })).toHaveCount(0);
  expect(avanzamentoPrima).toContain('Caricate 1 di 3');
  await expect(carico.getByLabel('Avanzamento')).toContainText('Caricate 0 di 3');
  await carico.getByRole('checkbox').first().check();
  await tel.screenshot({ path: 'test-results/carico.png', fullPage: true });
  // in stampa il carico si vede (prima una regola delle etichette lasciava i fogli bianchi), senza menu né pulsanti
  await tel.emulateMedia({ media: 'print' });
  // foglio compatto: tabella su due colonne al posto delle schede del telefono
  await expect(tel.locator('.carico-stampa')).toBeVisible();
  await expect(tel.locator('.carico-stampa')).toContainText('CARICO · Fiera del carico');
  await expect(tel.locator('.carico-stampa table').first()).toContainText('Cibo');
  await expect(carico.getByRole('checkbox').first()).toBeHidden();
  await expect(tel.getByRole('navigation', { name: 'Menu' })).toBeHidden();
  await expect(carico.getByRole('button', { name: '🖨 Stampa' })).toBeHidden();
  await tel.pdf({ path: 'test-results/carico.pdf', format: 'A4' }).catch(() => undefined);
  await tel.emulateMedia({ media: 'screen' });
  // lista di produzione: la Mayo che manca al piano compare in Produzione, già compilata; prodotta, sparisce
  await tel.goto('/#/produzione');
  const prodLab = tel.getByRole('region', { name: 'Produzione' });
  const daFare = prodLab.getByRole('list', { name: 'Da produrre' });
  await expect(daFare).toContainText('Mayo di prova · 100 g');
  await expect(daFare).toContainText('per Fiera del carico');
  await daFare.getByRole('button', { name: 'Produci Mayo di prova' }).click();
  const formProd = prodLab.getByRole('form', { name: 'Nuova produzione' });
  await expect(formProd.getByLabel(/Quantità prodotta/)).toHaveValue('100');
  await formProd.getByLabel('Etichette').fill('0');
  await formProd.getByRole('button', { name: 'Registra e stampa' }).click();
  await expect(prodLab.getByRole('status')).toContainText('Mayo di prova · 100 g');
  await expect(prodLab.getByRole('list', { name: 'Da produrre' })).toHaveCount(0);
  // il titolare sceglie cosa far contare: solo i semilavorati
  await tel.goto('/#/inventario');
  await expect(inv).toContainText('Il magazziniere vede tutte le voci');
  await inv.getByRole('button', { name: 'Scegli cosa contare' }).click();
  await inv.getByRole('button', { name: 'Nessuna' }).click();
  await inv.getByRole('tab', { name: 'Packaging' }).click();
  await inv.getByRole('button', { name: 'Nessuna' }).click();
  await inv.getByRole('tab', { name: 'Semilavorati' }).click();
  await expect(inv.getByRole('list', { name: 'Scelta delle voci' }).getByLabel('Mayo di prova')).toBeChecked();
  await expect(inv).toContainText(/Il magazziniere conta \d+ voci su \d+/);
  await tel.screenshot({ path: 'test-results/inventario-scelta.png' });
  await inv.getByRole('button', { name: 'Fatto' }).click();
  await expect(voci.getByRole('listitem', { name: 'Mayo di prova' })).toBeVisible();
  await inv.getByRole('tab', { name: 'Ingredienti' }).click();
  await expect(voci.getByRole('listitem')).toHaveCount(0);
  await expect(inv).toContainText('il titolare non ha scelto voci di questa sezione');
  // carico unico per due eventi (casse separate): si spuntano, si sommano i pezzi, un solo piano in «Carico»
  await tel.goto('/#/eventi');
  const piano2 = tel.getByRole('region', { name: 'Piano eventi' });
  await piano2.getByText('🚚 Un carico per più eventi').click();
  const insieme = piano2.getByLabel('Carico per più eventi');
  const elencoEv = insieme.getByRole('list', { name: 'Eventi del carico unico' });
  await elencoEv.getByRole('listitem').filter({ hasText: 'Fiera del carico' }).getByRole('checkbox').check();
  await expect(insieme).toContainText('Spunta almeno due eventi');
  await elencoEv.getByRole('listitem').filter({ hasText: 'Fiera Prova Uno' }).getByRole('checkbox').check();
  await expect(insieme).toContainText('Carico unico · 2 eventi');
  await insieme.getByRole('button', { name: 'Prepara il carico unico (2 eventi)' }).click();
  await expect(insieme.getByRole('status')).toContainText('Carico unico pronto per 2 eventi');
  await tel.goto('/#/carico');
  const carico2 = tel.getByRole('region', { name: 'Carico' });
  await expect(carico2.getByRole('heading', { level: 2 })).toContainText('Fiera del carico + Fiera Prova Uno');
  // il piano del solo «Fiera del carico» è stato tolto: resta un carico solo, niente scelta
  await expect(carico2.getByLabel('Evento del carico')).toHaveCount(0);
  const righePrima = await carico2.getByRole('listitem').count();
  const mayoPrima = (await carico2.getByRole('listitem').filter({ hasText: 'Mayo di prova' }).textContent().catch(() => '')) ?? '';
  expect(mayoPrima).toContain('Mayo di prova');
  // si toglie un prodotto da uno degli eventi: il tasto aggiorna il carico unico, non crea un piano separato
  await tel.goto('/#/eventi');
  const piano3 = tel.getByRole('region', { name: 'Piano eventi' });
  await piano3.getByLabel('Evento da pianificare').selectOption({ label: (await piano3.getByLabel('Evento da pianificare').locator('option', { hasText: 'Fiera del carico' }).textContent())! });
  await expect(piano3).toContainText('salvando si aggiorna quello');
  await piano3.getByLabel('Previsione di Wrap di prova').fill('0');
  await piano3.getByRole('button', { name: 'Salva e aggiorna il carico unico' }).click();
  await expect(piano3.getByRole('status').filter({ hasText: 'Carico unico aggiornato' })).toBeVisible();
  await tel.goto('/#/carico');
  await expect(carico2.getByLabel('Evento del carico')).toHaveCount(0);
  await expect(carico2.getByRole('heading', { level: 2 })).toContainText('Fiera del carico + Fiera Prova Uno');
  // via il wrap (20 fissi) di Fiera del carico: la sua voce propria (Mayo) cala o sparisce, mai una lista in più
  expect(await carico2.getByRole('listitem').count()).toBeLessThanOrEqual(righePrima);
  const mayo = carico2.getByRole('listitem').filter({ hasText: 'Mayo di prova' });
  if (await mayo.count()) await expect(mayo).not.toHaveText(mayoPrima); // meno Mayo (o sparita)
  // passaggio alla definitiva: dalla prova si scarica il file con i dati utili (niente scontrini né movimenti)
  await tel.goto('/#/passaggio');
  const passaggio = tel.getByRole('region', { name: 'Passaggio alla definitiva' });
  const scarico = tel.waitForEvent('download');
  await passaggio.getByRole('button', { name: '⬇ Scarica i dati' }).click();
  const file = await scarico;
  expect(file.suggestedFilename()).toMatch(/^vegman-dati-\d{4}-\d{2}-\d{2}\.json$/);
  const pacchetto = JSON.parse(readFileSync((await file.path())!, 'utf8'));
  expect(pacchetto.vegman).toBe(1);
  expect(pacchetto.raccolte.prodotti.length).toBeGreaterThan(0);
  expect(pacchetto.raccolte.ingredienti.length).toBeGreaterThan(0);
  expect(pacchetto.raccolte.scontrini).toBeUndefined();
  expect(pacchetto.raccolte.movimenti).toBeUndefined();
  await expect(passaggio.getByRole('status')).toContainText('File scaricato');
});

test('spese senza fattura: registrazione (importo pagato per intero, IVA non scaricabile), riepilogo del mese, correzione, invio al foglio del piano', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('vegman-oggi', '2026-11-07'));
  const inviati: { chiave: string; anno: string; schede: Record<string, unknown[][]> }[] = [];
  await page.route('https://script.google.com/**', async (r) => {
    inviati.push(JSON.parse(r.request().postData() ?? '{}'));
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, righe: { 'Spese fatturate': 1, 'Spese extra fattura': 2 } }) });
  });
  await accedi(page, MATTEO);
  await apri(page, 'Spese');
  const spese = page.getByRole('region', { name: 'Spese' });
  const nuova = spese.getByRole('form', { name: 'Nuova spesa' });

  // Senza categoria: errore chiaro
  await nuova.getByLabel('Importo').fill('61,00');
  await nuova.getByRole('button', { name: 'Registra la spesa' }).click();
  await expect(nuova.getByRole('alert')).toHaveText('Scegli la categoria.');

  // Gasolio anticipato da Jack: voce del piano; nessuna IVA da scegliere
  await nuova.getByRole('button', { name: /Logistica eventi/ }).click();
  await nuova.getByLabel('Voce', { exact: true }).selectOption('Carburante');
  await expect(nuova.getByLabel('IVA')).toHaveCount(0);
  await nuova.getByLabel('Descrizione').fill('Gasolio Santa Sofia');
  await nuova.getByLabel('Pagata con').selectOption('anticipata');
  await nuova.getByLabel('Persona').fill('Jack');
  await nuova.getByRole('button', { name: 'Registra la spesa' }).click();
  await expect(nuova.getByRole('status')).toHaveText('Registrata: Gasolio Santa Sofia, 61,00 €.');

  // Compenso: una sola voce
  await nuova.getByLabel('Importo').fill('300');
  await nuova.getByRole('button', { name: /Personale/ }).click();
  await expect(nuova.getByLabel('Voce', { exact: true })).toHaveCount(0);
  await nuova.getByLabel('Descrizione').fill('Elena, festa');
  await nuova.getByRole('button', { name: 'Registra la spesa' }).click();

  const totali = spese.getByLabel('Totale del mese');
  await expect(totali).toContainText('361,00 €');
  await expect(totali).not.toContainText('Netto');
  await expect(spese.getByRole('table', { name: 'Per categoria' })).toContainText('Logistica eventi');

  // Correzione: 61 → 73,20
  await spese.getByRole('button', { name: 'Correggi Gasolio Santa Sofia' }).click();
  const corr = spese.getByRole('form', { name: 'Correggi la spesa' });
  await expect(corr.getByLabel('Persona')).toHaveValue('Jack');
  await corr.getByLabel('Importo').fill('73,20');
  await corr.getByRole('button', { name: 'Salva la correzione' }).click();
  await expect(totali).toContainText('373,20 €');

  // Collegamento al foglio: indirizzo sbagliato rifiutato, poi quello giusto; invio a mano e automatico
  const foglio = spese.getByLabel('Piano finanziario (Google)');
  await foglio.getByLabel('Indirizzo del foglio').fill('https://docs.google.com/spreadsheets/d/x');
  await foglio.getByLabel('Chiave del foglio').fill('chiave-di-prova-123');
  await foglio.getByRole('button', { name: 'Collega' }).click();
  await expect(foglio.getByRole('alert')).toContainText('/exec');
  await foglio.getByLabel('Indirizzo del foglio').fill('https://script.google.com/macros/s/PROVA_123/exec');
  await foglio.getByRole('button', { name: 'Collega' }).click();
  await foglio.getByRole('button', { name: /Aggiorna il foglio ora/ }).click();
  await expect(foglio.getByRole('status')).toHaveText('Foglio aggiornato: 1 fatture, 2 spese senza fattura e 0 giornate di incassi del 2026.');
  const ultimo = inviati.at(-1)!;
  expect(ultimo.schede['Incassi']).toEqual([]);
  expect(ultimo.chiave).toBe('chiave-di-prova-123');
  expect(ultimo.anno).toBe('2026');
  const carburante = ultimo.schede['Spese extra fattura']!.find((r) => r[1] === 'Carburante')!;
  expect(carburante.slice(0, 11)).toEqual(['2026-11-07', 'Carburante', 'Logistica eventi', 'Gasolio Santa Sofia', 'Jack', 73.2, '', 0, 73.2, 'Anticipata da qualcuno del team', '']);

  // Eliminazione (con conferma)
  page.once('dialog', (d) => void d.accept());
  await spese.getByRole('button', { name: 'Elimina Elena, festa' }).click();
  await expect(totali).toContainText('73,20 €');
  await spese.screenshot({ path: 'test-results/spese.png' });
});

test('nessuna pagina è più larga di un telefono (360 px)', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 360, height: 760 } })).newPage();
  await page.addInitScript(() => localStorage.setItem('vegman-oggi', '2026-11-07'));
  await accedi(page, MATTEO);
  await expect(page.getByRole('heading', { name: 'Ciao Matteo' })).toBeVisible();
  for (const p of ['vendi', 'prodotti', 'ingredienti', 'fatture', 'avvisi', 'produzione', 'inventario', 'magazzino', 'stazione', 'resoconto', 'pubblica', 'allergeni', 'persone', 'importa', 'eventi', 'carico', 'spese']) {
    await page.goto(`/#/${p}`);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `pagina ${p}`).toBeLessThanOrEqual(360);
  }
});

test('cassa sul tablet: come il telefono, righe grandi, tastierino a richiesta; in orizzontale prodotti a destra', async ({ browser }) => {
  test.setTimeout(90_000);
  for (const [nome, w, h] of [['orizzontale', 1280, 800], ['verticale', 800, 1280]] as const) {
    const page = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
    await page.addInitScript(() => localStorage.setItem('vegman-oggi', '2026-11-07'));
    await accedi(page, MATTEO);
    await page.goto('/#/vendi');
    const apri = page.getByRole('region', { name: 'Apri la cassa' });
    await expect(apri.getByRole('button', { name: /^(Apri cassa|Crea e apri la cassa)$/ }).first()).toBeVisible();
    if (await apri.getByRole('button', { name: 'Crea e apri la cassa' }).isVisible()) {
      await apri.getByLabel('Nome dell\'evento').fill('Fiera col tablet');
      await apri.getByRole('button', { name: 'Crea e apri la cassa' }).click();
    } else await apri.getByRole('button', { name: 'Apri cassa' }).click();
    const cassa = page.getByRole('region', { name: 'Cassa', exact: true });
    const prodotti = cassa.getByRole('group', { name: 'Prodotti' });
    const tastierino = cassa.getByRole('group', { name: 'Tastierino' });
    const righe = cassa.getByRole('list', { name: 'Righe dello scontrino' });
    // tastierino nascosto finché non serve
    await expect(prodotti).toBeVisible();
    await expect(tastierino).toBeHidden();
    const r = (await righe.boundingBox())!;
    const p = (await prodotti.boundingBox())!;
    if (nome === 'orizzontale') {
      expect(p.x).toBeGreaterThan(r.x + r.width - 1); // prodotti a destra
      expect(r.height).toBeGreaterThan(h * 0.4); // righe alte quasi tutta la colonna
    } else {
      expect(p.y).toBeGreaterThan(r.y + r.height - 1); // righe in alto, prodotti sotto
    }
    await prodotti.getByRole('button', { name: /^Pane e olio/ }).click();
    await expect(righe).toContainText('Pane e olio');
    // «⌨ Importo» apre il tastierino al posto dei prodotti; «◀ Prodotti» torna indietro
    await cassa.getByRole('button', { name: /^⌨/ }).click();
    await expect(tastierino).toBeVisible();
    await expect(prodotti).toBeHidden();
    await cassa.getByRole('button', { name: '◀ Prodotti' }).click();
    await expect(prodotti).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);
    await page.screenshot({ path: `test-results/cassa-tablet-${nome}.png` });
    await page.context().close();
  }
});

test('cassa sul telefono: schermata fissa, prodotti e righe in vista, il resto nel menu ☰', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 360, height: 760 } })).newPage();
  await page.addInitScript(() => localStorage.setItem('vegman-oggi', '2026-11-07'));
  await accedi(page, MATTEO);
  await page.goto('/#/vendi');
  const apri = page.getByRole('region', { name: 'Apri la cassa' });
  await expect(apri.getByRole('button', { name: /^(Apri cassa|Crea e apri la cassa)$/ }).first()).toBeVisible();
  if (await apri.getByRole('button', { name: 'Crea e apri la cassa' }).isVisible()) {
    await apri.getByLabel('Nome dell\'evento').fill('Fiera col telefono');
    await apri.getByRole('button', { name: 'Crea e apri la cassa' }).click();
  } else await apri.getByRole('button', { name: 'Apri cassa' }).click();
  const cassa = page.getByRole('region', { name: 'Cassa', exact: true });
  const prodotti = cassa.getByRole('group', { name: 'Prodotti' });
  const tastierino = cassa.getByRole('group', { name: 'Tastierino' });
  await expect(prodotti).toBeVisible();
  await expect(tastierino).toBeHidden();
  for (let i = 0; i < 6; i++) await prodotti.getByRole('button', { name: /^Pane e olio/ }).click();
  await prodotti.getByRole('button', { name: /^Wrap di prova/ }).click();
  // la pagina non scorre: CONT e le righe restano dentro lo schermo
  const altezza = await page.evaluate(() => window.innerHeight);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(altezza);
  const cont = (await cassa.getByRole('button', { name: 'CONT', exact: true }).boundingBox())!;
  expect(cont.y + cont.height).toBeLessThanOrEqual(altezza);
  await expect(cassa.getByRole('list', { name: 'Righe dello scontrino' })).toContainText('Wrap di prova');
  await expect(cassa.getByRole('button', { name: 'Cambia' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/cassa-telefono.png' });
  // tastierino a richiesta, poi di nuovo i prodotti
  await prodotti.getByRole('button', { name: /⌨/ }).click();
  await expect(tastierino).toBeVisible();
  await expect(prodotti).toBeHidden();
  await page.screenshot({ path: 'test-results/cassa-telefono-tastierino.png' });
  await tastierino.getByRole('button', { name: '◀ Prodotti' }).click();
  await expect(prodotti).toBeVisible();
  // menu ☰: cambia, chiudi cassa, scontrini dell'evento
  await cassa.getByRole('button', { name: 'Menu della cassa' }).click();
  const menu = cassa.getByRole('dialog', { name: 'Menu della cassa' });
  await expect(menu.getByRole('button', { name: 'Cambia evento o cassa' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Chiudi cassa' })).toBeVisible();
  await expect(menu).toContainText('Scontrini dell\'evento');
  await page.screenshot({ path: 'test-results/cassa-telefono-menu.png' });
  await menu.getByRole('button', { name: 'Torna alla cassa' }).click();
  await expect(menu).toHaveCount(0);
  // un evento con solo scontrini di PROVA si elimina insieme alle sue prove (quelli veri non si potrebbero)
  await cassa.getByRole('button', { name: 'CONT', exact: true }).click();
  await expect(cassa.getByRole('status').filter({ hasText: '✅' })).toBeVisible();
  const idEvento = await page.evaluate(() => localStorage.getItem('vegman-evento-cassa'));
  await page.goto('/#/eventi');
  const piano = page.getByRole('region', { name: 'Piano eventi' });
  const nomeEvento = (await piano.getByLabel('Evento da pianificare').locator(`option[value="${idEvento}"]`).textContent())!.split(' · ')[0]!;
  await piano.getByText('🗑 Elimina eventi').click();
  const pulizia = piano.getByLabel('Elimina eventi');
  await pulizia.getByRole('button', { name: `Elimina ${nomeEvento}` }).click();
  await expect(pulizia.getByRole('alert')).toContainText('scontrini di prova');
  await pulizia.getByRole('button', { name: 'Sì, elimina' }).click();
  await expect(pulizia.getByRole('status')).toContainText(`«${nomeEvento}» eliminato`);
  await expect(piano.getByLabel('Evento da pianificare').locator(`option[value="${idEvento}"]`)).toHaveCount(0);
  await page.context().close();
});
