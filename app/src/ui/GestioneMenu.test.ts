import { describe, expect, it } from 'vitest';
import { indirizzoMenuPer } from './GestioneMenu';

describe('indirizzo del menu nel QR', () => {
  it('nell\'app Android porta al sito pubblico del progetto', () => {
    expect(indirizzoMenuPer('https://localhost', 'vegman-app')).toBe('https://vegman-app.web.app/#/menu');
    expect(indirizzoMenuPer('capacitor://localhost', 'vegman-prova')).toBe('https://vegman-prova.web.app/#/menu');
    expect(indirizzoMenuPer('null', 'vegman-app')).toBe('https://vegman-app.web.app/#/menu');
  });
  it('nel browser resta il sito aperto', () => {
    expect(indirizzoMenuPer('https://vegman-app.web.app', 'vegman-app')).toBe('https://vegman-app.web.app/#/menu');
    expect(indirizzoMenuPer('http://127.0.0.1:5174', 'vegman-prova')).toBe('http://127.0.0.1:5174/#/menu');
  });
});
