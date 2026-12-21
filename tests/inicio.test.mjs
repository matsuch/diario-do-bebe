/**
 * Testes do aviso "alguém começou uma mamada/soneca" (lib/inicio.mjs).
 *   node tests/inicio.test.mjs
 */
import assert from 'node:assert';
import { iniciosNovos } from '../lib/inicio.mjs';

let falhas = 0;
function teste(nome, fn) {
  try { fn(); console.log(`  ok  ${nome}`); }
  catch (err) { falhas += 1; console.error(`FALHOU ${nome}\n       ${err.stack || err.message}`); }
}

const now = Date.UTC(2026, 0, 15, 17, 0, 0); // 14:00 BRT

teste('mamada nova avisa com quem começou e o horário', () => {
  const r = iniciosNovos({}, [{ kind: 'feed', data: { startAt: now - 60000, by: 'Mamãe' } }], { now });
  assert.equal(r.length, 1);
  assert.equal(r[0].key, `inicio:feed:${now - 60000}`);
  assert.match(r[0].message, /Mamãe começou uma mamada às 13:59/);
});

teste('mesmo cronômetro reenviado (trocou de lado) não avisa de novo', () => {
  const data = { startAt: now - 60000, by: 'Mamãe', side: 'D' };
  assert.equal(iniciosNovos({ feed: { startAt: now - 60000, side: 'E' } }, [{ kind: 'feed', data }], { now }).length, 0);
});

teste('parar o cronômetro, arroto e cronômetro velho não avisam', () => {
  assert.equal(iniciosNovos({ sleep: { startAt: now - 1 } }, [{ kind: 'sleep', data: null }], { now }).length, 0);
  assert.equal(iniciosNovos({}, [{ kind: 'burp', data: { startAt: now } }], { now }).length, 0);
  assert.equal(iniciosNovos({}, [{ kind: 'sleep', data: { startAt: now - 40 * 60000 } }], { now }).length, 0);
});

teste('soneca nova sem nome usa "Alguém"', () => {
  const r = iniciosNovos({ sleep: null }, [{ kind: 'sleep', data: { startAt: now } }], { now });
  assert.match(r[0].message, /Alguém começou uma soneca às 14:00/);
});

if (falhas) { console.error(`\n${falhas} teste(s) falharam.`); process.exit(1); }
console.log('\nOK — aviso de início passou.');
