/**
 * Testes do Atalho do iPhone que começa a mamada (lib/atalho.mjs).
 *   node tests/atalho.test.mjs
 */
import assert from 'node:assert';
import { ladoSugerido, novaMamada, mensagemIniciada, mensagemJaRodando } from '../lib/atalho.mjs';

let falhas = 0;
async function teste(nome, fn) {
  try { await fn(); console.log(`  ok  ${nome}`); }
  catch (err) { falhas += 1; console.error(`FALHOU ${nome}\n       ${err.stack || err.message}`); }
}

const now = Date.UTC(2026, 0, 15, 7, 30, 0); // 04:30 BRT

teste('lado sugerido é o contrário do último', () => {
  assert.equal(ladoSugerido({ lastSide: 'E' }), 'D');
  assert.equal(ladoSugerido({ lastSide: 'D' }), 'E');
  assert.equal(ladoSugerido(null), null);
  assert.equal(ladoSugerido({}), null);
});

teste('mamada nasce no formato do app (store.startFeed)', () => {
  const f = novaMamada({ now, ultimaMamada: { lastSide: 'E' }, quem: '  Matheus ' });
  assert.deepEqual(f, { startAt: now, side: 'D', segments: [], segStart: now, by: 'Matheus' });
});

teste('sem mamada anterior começa no esquerdo, e sem nome fica "Atalho"', () => {
  const f = novaMamada({ now });
  assert.equal(f.side, 'E');
  assert.equal(f.by, 'Atalho');
  assert.equal(novaMamada({ now, quem: 'x'.repeat(40) }).by.length, 24);
});

teste('mensagens no horário local', () => {
  const f = novaMamada({ now, ultimaMamada: { lastSide: 'D' } });
  assert.equal(mensagemIniciada(f), '🍼 Mamada iniciada às 04:30, lado esquerdo');
  assert.equal(mensagemIniciada(f, { sugerido: false }), '🍼 Mamada iniciada às 04:30');
  assert.equal(mensagemJaRodando(f, { now: now + 12 * 60000 }), '🍼 Já tem mamada rodando desde 04:30 (12 min)');
});

/**
 * `sql` falso: reconhece as consultas do /api/atalho pelo texto e guarda
 * families / events / active_timers em memória, com a regra do upsert
 * (só grava a mamada se não tiver uma rodando).
 */
function fakeSql({ familia = true, eventos = [], ativo = null } = {}) {
  const db = { ativo, push: [] };
  const sql = async (strings, ...v) => {
    const q = strings.join('?');
    if (q.includes('from families')) return familia ? [{ profile: { baby: { name: 'Lia' } } }] : [];
    if (q.includes('from events')) {
      const feeds = eventos.filter((e) => e.type === 'feed' && (e.lastSide === 'E' || e.lastSide === 'D')).sort((a, b) => b.at - a.at);
      return feeds.slice(0, 1).map((data) => ({ data }));
    }
    if (q.includes('insert into active_timers')) {
      if (db.ativo) return [];
      db.ativo = JSON.parse(v[1]);
      return [{ kind: 'feed' }];
    }
    if (q.includes('from active_timers')) return db.ativo ? [{ data: db.ativo }] : [];
    if (q.includes('insert into sent_pushes')) { db.push.push(v[1]); return [{ key: v[1] }]; }
    if (q.includes('from push_subscriptions')) return [];
    return []; // create table / index do schema de push
  };
  return { sql, db };
}

const { iniciarMamada } = await import('../api/atalho.js');

await teste('atalho começa a mamada no lado sugerido e marca o aviso de início', async () => {
  const { sql, db } = fakeSql({ eventos: [
    { type: 'feed', at: now - 3 * 3600000, lastSide: 'D' },
    { type: 'feed', at: now - 6 * 3600000, lastSide: 'E' },
  ] });
  const r = await iniciarMamada(sql, { familyCode: 'abcd-efgh', quem: 'Matheus' }, now);
  assert.equal(r.status, 200);
  assert.equal(r.msg, '🍼 Mamada iniciada às 04:30, lado esquerdo');
  assert.deepEqual(db.ativo, { startAt: now, side: 'E', segments: [], segStart: now, by: 'Matheus' });
});

await teste('mamada do atalho manda o push "começou uma mamada" uma vez', async () => {
  const agora = Date.now(); // o aviso confere o início contra o relógio de verdade
  const { sql, db } = fakeSql();
  await iniciarMamada(sql, { familyCode: 'abcd-efgh' }, agora);
  assert.deepEqual(db.push, [`inicio:feed:${agora}`]);
});

await teste('segundo toque não reinicia a mamada que está rodando', async () => {
  const { sql, db } = fakeSql({ ativo: { startAt: now - 5 * 60000, side: 'D', segments: [], segStart: now - 5 * 60000, by: 'Mãe' } });
  const r = await iniciarMamada(sql, { familyCode: 'abcd-efgh' }, now);
  assert.equal(r.msg, '🍼 Já tem mamada rodando desde 04:25 (5 min)');
  assert.equal(db.ativo.startAt, now - 5 * 60000);
});

await teste('código errado ou curto não grava nada', async () => {
  const { sql, db } = fakeSql({ familia: false });
  assert.equal((await iniciarMamada(sql, { familyCode: 'zzzz-zzzz' }, now)).status, 404);
  assert.equal((await iniciarMamada(sql, { familyCode: 'ab' }, now)).status, 400);
  assert.equal(db.ativo, null);
});

if (falhas) { console.error(`\n${falhas} teste(s) falharam`); process.exit(1); }
console.log('\natalho: tudo ok');
