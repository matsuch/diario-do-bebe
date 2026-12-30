/**
 * Testes do robô de avisos automáticos (lib/cron-core), sem Neon nem rede.
 *   node tests/cron.test.mjs
 */
import assert from 'node:assert';
import { runCron } from '../lib/cron-core.mjs';
import { mensagensSono } from '../lib/sono-agendado.mjs';
import { alvosPrevisao, mensagensPrevisao } from '../lib/previsao-agendada.mjs';
import { MS_MIN, MS_HOUR } from '../lib/agenda-core.mjs';

let falhas = 0;
async function teste(nome, fn) {
  try { await fn(); console.log(`  ok  ${nome}`); }
  catch (err) { falhas += 1; console.error(`FALHOU ${nome}\n       ${err.stack || err.message}`); }
}

const perfil = () => ({
  baby: { name: 'Teresa' },
  settings: {
    feedIntervalMin: 180,
    reminders: { tzOffsetMin: -180 },
  },
  meds: [],
});

/** Banco em memória para o cron. `now` é fixo (relógio do teste). */
function fakeDb({ now, families, events = {}, active = {} }) {
  const sent = new Set();
  const chave = (k, pk) => `${k}::${pk}`;
  return {
    _sent: sent,
    async now() { return now; },
    async listFamilies() { return families; },
    async getRecentEvents(key, since) {
      return (events[key] || []).filter((e) => !e.deleted && e.at > since);
    },
    async getActive(key) { return active[key] || {}; },
    async markSent(key, pk) { const id = chave(key, pk); if (sent.has(id)) return false; sent.add(id); return true; },
    async unmarkSent(key, pk) { sent.delete(chave(key, pk)); },
    async pruneSent() { /* no-op no teste */ },
  };
}

function capturador() {
  const enviados = [];
  return { enviados, publish: async (fam, opts) => { enviados.push({ fam, opts }); } };
}

const FAM = 'fam1';
const feedVencida = (now) => ({ [FAM]: [{ type: 'feed', at: now - 200 * MS_MIN, endAt: now - 180 * MS_MIN }] });

await teste('envia a mamada vencida uma vez', async () => {
  const now = 10 * MS_HOUR;
  const db = fakeDb({ now, families: [{ key: FAM, profile: perfil() }], events: feedVencida(now) });
  const cap = capturador();
  const r = await runCron(db, cap);
  assert.equal(r.enviados, 1, 'deveria enviar 1 push');
  assert.match(cap.enviados[0].opts.body, /mamada/i);
  assert.equal(cap.enviados[0].opts.title, 'Rotina · Teresa');
  assert.equal(cap.enviados[0].fam, FAM, 'envia para os aparelhos da família');
  assert.match(cap.enviados[0].opts.tag, /^feed:/, 'tag estável (a notificação nova substitui a repetida)');
});

await teste('mamada em andamento no celular do parceiro silencia o aviso', async () => {
  const now = 10 * MS_HOUR;
  const db = fakeDb({
    now,
    families: [{ key: FAM, profile: perfil() }],
    events: feedVencida(now),
    active: { [FAM]: { feed: { startAt: now - 5 * MS_MIN, by: 'Mamãe' } } },
  });
  const cap = capturador();
  const r = await runCron(db, cap);
  assert.equal(r.enviados, 0, 'já estão amamentando: o push só atrapalharia');
});

await teste('soneca em andamento não silencia o aviso de mamada', async () => {
  const now = 10 * MS_HOUR;
  const db = fakeDb({
    now,
    families: [{ key: FAM, profile: perfil() }],
    events: feedVencida(now),
    active: { [FAM]: { sleep: { startAt: now - 30 * MS_MIN } } },
  });
  const cap = capturador();
  assert.equal((await runCron(db, cap)).enviados, 1);
});

await teste('não reenvia no tick seguinte (dedup)', async () => {
  const now = 10 * MS_HOUR;
  const db = fakeDb({ now, families: [{ key: FAM, profile: perfil() }], events: feedVencida(now) });
  const cap = capturador();
  await runCron(db, cap);              // manda
  const r2 = await runCron(db, cap);   // mesmo estado -> nada
  assert.equal(r2.enviados, 0, 'não pode repetir o mesmo lembrete');
  assert.equal(cap.enviados.length, 1);
});

await teste('antecipar a mamada: o tick seguinte NÃO manda o aviso do horário antigo', async () => {
  const now = 10 * MS_HOUR;
  const events = feedVencida(now);
  const db = fakeDb({ now, families: [{ key: FAM, profile: perfil() }], events });
  const cap = capturador();
  await runCron(db, cap); // manda a mamada (venceu agora)
  // Mãe antecipa: registra a mamada 30 min atrás. Próxima passa a ser now+150min.
  events[FAM].push({ type: 'feed', at: now - 40 * MS_MIN, endAt: now - 30 * MS_MIN });
  const r2 = await runCron(db, cap);
  assert.equal(r2.enviados, 0, 'depois de mamar, nenhum aviso de mamada deve sair');
});

await teste('conta as falhas de envio na resposta (não fica igual a "nada a enviar")', async () => {
  const now = 10 * MS_HOUR;
  const db = fakeDb({ now, families: [{ key: FAM, profile: perfil() }], events: feedVencida(now) });
  const r = await runCron(db, { publish: async () => { throw new Error('HTTP 400 — invalid JSON'); } });
  assert.equal(r.enviados, 0);
  assert.equal(r.falhas, 1, 'a falha precisa aparecer no resumo do cron');
  assert.match(r.ultimoErro, /400/);
});

await teste('alertas cadastrados não viram mais push; mamada vai com pref "previsao"', async () => {
  const now = 10 * MS_HOUR;
  const p = perfil();
  p.meds = [{ id: 'm1', name: 'Cefalexina', active: true, category: 'remedio', repeat: { every: 6, unit: 'hour' }, startAt: now }];
  const enviados = [];
  const db = fakeDb({ now, families: [{ key: FAM, profile: p }], events: feedVencida(now) });
  const r = await runCron(db, { publish: async (fam, payload, opts) => { enviados.push({ payload, opts }); } });
  assert.equal(r.enviados, 1, 'só a mamada');
  assert.doesNotMatch(enviados[0].payload.body, /Cefalexina/);
  assert.equal(enviados[0].opts.pref, 'previsao', 'cada aparelho filtra pelo checkbox');
});

await teste('falha no envio desmarca o dedup (reenvia no próximo tick)', async () => {
  const now = 10 * MS_HOUR;
  const db = fakeDb({ now, families: [{ key: FAM, profile: perfil() }], events: feedVencida(now) });
  let tentativas = 0;
  const publishFalha = async () => { tentativas += 1; if (tentativas === 1) throw new Error('rede'); };
  await runCron(db, { publish: publishFalha }); // 1ª falha
  assert.equal(db._sent.size, 0, 'dedup foi desfeito após falha');
  const cap = capturador();
  const r = await runCron(db, cap); // reenvia
  assert.equal(r.enviados, 1, 'deveria reenviar depois da falha');
});

await teste('aviso de sono profundo: sai nos minutos de cada aparelho, uma vez por soneca', async () => {
  const now = 10 * MS_HOUR;
  const inicio = now - 26 * MS_MIN;
  const db = fakeDb({ now, families: [{ key: FAM, profile: perfil() }], active: { [FAM]: { sleep: { startAt: inicio } } } });
  db.sleepMinutes = async () => [25, 40];
  const enviados = [];
  const publish = async (fam, payload, opts) => { enviados.push({ payload, opts }); };
  const r = await runCron(db, { publish });
  assert.equal(r.enviados, 1, 'só o de 25 min venceu (o de 40 ainda não)');
  assert.equal(enviados[0].opts.pref, 'sono');
  assert.equal(enviados[0].opts.sonoMin, 25, 'vai só para quem escolheu 25 min');
  assert.match(enviados[0].payload.body, /26 min/);
  assert.equal(enviados[0].payload.tag, `sono:${inicio}:25`);
  const r2 = await runCron(db, { publish });
  assert.equal(r2.enviados, 0, 'não repete na mesma soneca');
});

await teste('aviso de sono: sem soneca rodando ou atrasado demais, não sai', async () => {
  const now = 10 * MS_HOUR;
  const semSono = fakeDb({ now, families: [{ key: FAM, profile: perfil() }] });
  semSono.sleepMinutes = async () => [25];
  assert.equal((await runCron(semSono, capturador())).enviados, 0);
  const velho = fakeDb({ now, families: [{ key: FAM, profile: perfil() }], active: { [FAM]: { sleep: { startAt: now - 50 * MS_MIN } } } });
  velho.sleepMinutes = async () => [25];
  assert.equal((await runCron(velho, capturador())).enviados, 0, '25 min passou há 25 min: desiste');
});

await teste('sono agendado: uma mensagem atrasada por tempo escolhido, com chave estável', async () => {
  const now = 10 * MS_HOUR;
  const ms = mensagensSono('famkey', now - 60000, [25, 40], now);
  assert.equal(ms.length, 2);
  assert.equal(ms[0].delaySeconds, 24 * 60, 'começou há 1 min: faltam 24 min');
  assert.equal(ms[1].delaySeconds, 39 * 60);
  assert.deepEqual(ms[0].payload, { familyKey: 'famkey', startAt: now - 60000, min: 25 });
  assert.equal(ms[0].idempotencyKey, `sono:famkey:${now - 60000}:25`);
  assert.equal(mensagensSono('f', now - 30 * MS_MIN, [25], now)[0].delaySeconds, 0, 'já passou: sai na hora');
});

await teste('previsão agendada: mensagem 10 min antes da mamada prevista, chave pelo horário', async () => {
  const now = 10 * MS_HOUR;
  const perfilFixo = { ...perfil(), settings: { ...perfil().settings, feedMode: 'intervalo' } };
  const eventos = [{ type: 'feed', at: now - 60 * MS_MIN, endAt: now - 40 * MS_MIN }];
  const alvos = alvosPrevisao(perfilFixo, eventos, {}, now);
  const feed = alvos.find((a) => a.kind === 'feed');
  assert.equal(feed.at, now + 140 * MS_MIN, 'fim da última + 180 min');
  const ms = mensagensPrevisao('famkey', alvos, now);
  assert.equal(ms.length, 1);
  assert.equal(ms[0].delaySeconds, 130 * 60 + 5, '10 min antes, com 5 s de folga');
  assert.deepEqual(ms[0].payload, { familyKey: 'famkey' });
  assert.equal(ms[0].idempotencyKey, `prev:famkey:feed:${Math.round(feed.at / MS_MIN)}`);
  assert.equal(alvosPrevisao(perfilFixo, eventos, { feed: { startAt: now } }, now).length, 0, 'mamando: nada a agendar');
});

await teste('previsão agendada: janela aberta sai na hora; longe ou atrasado demais não', async () => {
  const now = 10 * MS_HOUR;
  const aberta = mensagensPrevisao('f', [{ kind: 'nap', at: now + 5 * MS_MIN }], now);
  assert.equal(aberta.length, 1, 'janela já aberta: sai na hora');
  assert.equal(aberta[0].delaySeconds, 5);
  assert.equal(mensagensPrevisao('f', [{ kind: 'nap', at: now + 5 * MS_MIN }], now, { soFuturos: true }).length, 0, 'reagendamento: só futuros');
  assert.equal(mensagensPrevisao('f', [{ kind: 'feed', at: now - 50 * MS_MIN }], now).length, 0, 'atrasado demais');
  assert.equal(mensagensPrevisao('f', [{ kind: 'nap', at: now + 13 * MS_HOUR }], now).length, 0, 'mais de 12 h');
});

if (falhas) { console.error(`\n${falhas} teste(s) falharam.`); process.exit(1); }
console.log('\nOK — robô de avisos automáticos (cron-core) passou.');
