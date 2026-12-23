/**
 * Testes do Atalho do iPhone que começa a mamada (lib/atalho.mjs).
 *   node tests/atalho.test.mjs
 */
import assert from 'node:assert';
import { novaMamada, mensagemIniciada, mensagemJaRodando } from '../lib/atalho.mjs';

let falhas = 0;
async function teste(nome, fn) {
  try { await fn(); console.log(`  ok  ${nome}`); }
  catch (err) { falhas += 1; console.error(`FALHOU ${nome}\n       ${err.stack || err.message}`); }
}

const now = Date.UTC(2026, 0, 15, 7, 30, 0); // 04:30 BRT

teste('mamada nasce no formato do app (store.startFeed)', () => {
  const f = novaMamada({ now, quem: '  Matheus ' });
  assert.deepEqual(f, { startAt: now, segments: [], by: 'Matheus' });
});

teste('sem nome fica "Atalho"', () => {
  const f = novaMamada({ now });
  assert.equal(f.by, 'Atalho');
  assert.equal(novaMamada({ now, quem: 'x'.repeat(40) }).by.length, 24);
});

teste('mensagens no horário local', () => {
  const f = novaMamada({ now });
  assert.equal(mensagemIniciada(f), '🍼 Mamada iniciada às 04:30');
  assert.equal(mensagemJaRodando(f, { now: now + 12 * 60000 }), '🍼 Já tem mamada rodando desde 04:30 (12 min)');
});

/**
 * `sql` falso: reconhece as consultas do /api/atalho pelo texto e guarda
 * families / active_timers em memória, com a regra do upsert
 * (só grava a mamada se não tiver uma rodando).
 */
function fakeSql({ familia = true, ativo = null } = {}) {
  const db = { ativo, push: [] };
  const sql = async (strings, ...v) => {
    const q = strings.join('?');
    if (q.includes('from families')) return familia ? [{ profile: { baby: { name: 'Lia' } } }] : [];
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

await teste('atalho começa a mamada e marca o aviso de início', async () => {
  const { sql, db } = fakeSql();
  const r = await iniciarMamada(sql, { familyCode: 'abcd-efgh', quem: 'Matheus' }, now);
  assert.equal(r.status, 200);
  assert.equal(r.msg, '🍼 Mamada iniciada às 04:30');
  assert.deepEqual(db.ativo, { startAt: now, segments: [], by: 'Matheus' });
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
