/**
 * Testes do núcleo da agenda (o que decide o que está vencendo AGORA).
 *   node tests/agenda-core.test.mjs
 */
import assert from 'node:assert';
import {
  nextFeedAt, feedTargetAt, recentFeedIntervalMin, dueReminders, idadeDias, napTarget, MS_MIN, MS_HOUR,
} from '../lib/agenda-core.mjs';

let falhas = 0;
function teste(nome, fn) {
  try { fn(); console.log(`  ok  ${nome}`); }
  catch (err) { falhas += 1; console.error(`FALHOU ${nome}\n       ${err.stack || err.message}`); }
}

const perfilBase = () => ({
  baby: { name: 'Teresa' },
  settings: { feedIntervalMin: 180 },
  // Alertas cadastrados não viram mais push: só ficam para garantir que não vazam.
  meds: [{ id: 'med-x', name: 'Paracetamol', category: 'remedio', startAt: 2 * MS_HOUR, repeat: { every: 8, unit: 'hour' }, active: true }],
});

teste('nextFeedAt = fim da última mamada + intervalo', () => {
  const now = 10 * MS_HOUR;
  const evs = [{ type: 'feed', at: now - 200 * MS_MIN, endAt: now - 180 * MS_MIN }];
  assert.equal(nextFeedAt(perfilBase(), evs), now); // -180min + 180min = now
});

teste('dueReminders: mamada vencida entra', () => {
  const now = 10 * MS_HOUR;
  const evs = [{ type: 'feed', at: now - 200 * MS_MIN, endAt: now - 180 * MS_MIN }];
  const r = dueReminders(perfilBase(), evs, { now });
  assert.ok(r.some((x) => x.kind === 'feed'), 'deveria ter lembrete de mamada');
});

teste('dueReminders: antecipar a mamada 30 min CANCELA o aviso do horário antigo', () => {
  const now = 10 * MS_HOUR;
  // Sem a antecipação, a mamada venceria exatamente agora.
  const antes = dueReminders(perfilBase(), [
    { type: 'feed', at: now - 200 * MS_MIN, endAt: now - 180 * MS_MIN },
  ], { now });
  assert.ok(antes.some((x) => x.kind === 'feed'));

  // Registra uma mamada 30 min atrás (antecipada): próxima passa a ser now+150min.
  const depois = dueReminders(perfilBase(), [
    { type: 'feed', at: now - 200 * MS_MIN, endAt: now - 180 * MS_MIN },
    { type: 'feed', at: now - 40 * MS_MIN, endAt: now - 30 * MS_MIN },
  ], { now });
  assert.ok(!depois.some((x) => x.kind === 'feed'), 'não pode mais avisar mamada: já mamou');
});

teste('dueReminders: alertas cadastrados e horários de troca não viram mais aviso', () => {
  const now = Date.UTC(2026, 0, 15, 17, 0, 0); // 14:00 BRT (antigo horário de troca)
  const perfil = perfilBase();
  perfil.settings.reminders = { diaperTimes: ['14:00'], tzOffsetMin: -180 };
  const evs = [{ type: 'med', medId: 'med-x', at: now - 8 * MS_HOUR }];
  assert.equal(dueReminders(perfil, evs, { now }).length, 0);
});

teste('dueReminders: mamada avisa 10 min antes, uma chave por mamada', () => {
  const now = 10 * MS_HOUR;
  const ult = { id: 'f1', type: 'feed', at: now - 190 * MS_MIN, endAt: now - 170 * MS_MIN }; // fixo: alvo = now+10
  const p = perfilBase(); p.settings.feedMode = 'intervalo';
  const r = dueReminders(p, [ult], { now });
  const f = r.find((x) => x.kind === 'feed');
  assert.ok(f, 'deveria avisar 10 min antes');
  assert.equal(f.pref, 'previsao');
  assert.equal(f.key, 'feed:f1');
  assert.match(f.message, /em ~10 min/);
  assert.ok(!dueReminders(p, [ult], { now: now - 2 * MS_MIN }).some((x) => x.kind === 'feed'), '12 min antes ainda não');
  // Um pouco depois, a chave é a mesma (o servidor não manda de novo).
  assert.equal(dueReminders(p, [ult], { now: now + 5 * MS_MIN }).find((x) => x.kind === 'feed').key, 'feed:f1');
});

teste('dueReminders: mamando agora não avisa mamada', () => {
  const now = 10 * MS_HOUR;
  const evs = [{ type: 'feed', at: now - 200 * MS_MIN, endAt: now - 180 * MS_MIN }];
  const r = dueReminders(perfilBase(), evs, { now, active: { feed: { startAt: now - 60000 } } });
  assert.ok(!r.some((x) => x.kind === 'feed'));
});

teste('napTarget/dueReminders: soneca avisa 10 min antes do início da janela', () => {
  const now = Date.UTC(2026, 0, 15, 15, 0, 0);
  const p = { ...perfilBase(), baby: { name: 'T', birth: '2026-01-05' } }; // 10 dias: janela 40–60 min
  const wakeAt = now - 60 * MS_MIN;
  const evs = [{ id: 's1', type: 'sleep', at: wakeAt - 90 * MS_MIN, endAt: wakeAt }];
  const alvo = napTarget(p, evs, { now }).at;
  assert.ok(alvo > wakeAt && alvo < wakeAt + 60 * MS_MIN, 'início da janela entre 0 e 60 min após acordar');
  const r = dueReminders(p, evs, { now: alvo - 5 * MS_MIN });
  const n = r.find((x) => x.kind === 'nap');
  assert.ok(n, 'deveria avisar a soneca');
  assert.equal(n.key, `nap:${wakeAt}`);
  assert.ok(!dueReminders(p, evs, { now: alvo - 5 * MS_MIN, active: { sleep: { startAt: now } } }).some((x) => x.kind === 'nap'),
    'dormindo não avisa soneca');
});

teste('dueReminders: salto avisa no começo da janela, de dia', () => {
  // salto-1 começa com 28 dias. Nascido 2026-01-01 -> 28 dias em 2026-01-29.
  const p = { ...perfilBase(), baby: { name: 'T', birth: '2026-01-01' } };
  const manha = Date.UTC(2026, 0, 29, 13, 0, 0); // 10:00 BRT
  assert.equal(idadeDias('2026-01-01', manha, -180), 28);
  const s = dueReminders(p, [], { now: manha }).find((x) => x.kind === 'salto');
  assert.ok(s, 'deveria avisar o salto');
  assert.equal(s.key, 'salto:salto-1');
  assert.equal(s.pref, 'salto');
  const madrugada = Date.UTC(2026, 0, 29, 6, 0, 0); // 03:00 BRT
  assert.ok(!dueReminders(p, [], { now: madrugada }).some((x) => x.kind === 'salto'), 'de madrugada não');
  const meio = Date.UTC(2026, 1, 8, 13, 0, 0); // 38 dias, meio da janela
  assert.ok(!dueReminders(p, [], { now: meio }).some((x) => x.kind === 'salto'), 'só no começo da janela');
});

teste('dueReminders: janela maxLate ignora avisos muito antigos', () => {
  const now = 10 * MS_HOUR;
  // Mamada venceu 2h atrás (> maxLate padrão de 45 min): não deve disparar.
  const evs = [{ type: 'feed', at: now - 6 * MS_HOUR, endAt: now - 5 * MS_HOUR }];
  const r = dueReminders(perfilBase(), evs, { now });
  assert.ok(!r.some((x) => x.kind === 'feed'), 'aviso velho demais não deve entrar');
});

// Mamadas a cada 150 min (início→início) ao longo do último dia.
const mamadasRegulares = (now, n = 8, gap = 150) => Array.from({ length: n }, (_, i) => {
  const at = now - (n - i) * gap * MS_MIN;
  return { type: 'feed', at, endAt: at + 20 * MS_MIN };
});

teste('feedTargetAt (média, padrão): início da última + mediana recente', () => {
  const now = 3 * 24 * MS_HOUR;
  const evs = mamadasRegulares(now);
  assert.equal(recentFeedIntervalMin(perfilBase(), evs, { now, periodo: 'dia' }), 150);
  assert.equal(feedTargetAt(perfilBase(), evs, { now }), evs.at(-1).at + 150 * MS_MIN);
});

teste('feedTargetAt (intervalo fixo): fim da última + intervalo configurado', () => {
  const now = 3 * 24 * MS_HOUR;
  const evs = mamadasRegulares(now);
  const p = perfilBase(); p.settings.feedMode = 'intervalo';
  assert.equal(feedTargetAt(p, evs, { now }), evs.at(-1).endAt + 180 * MS_MIN);
});

teste('feedTargetAt (média) sem histórico cai no intervalo fixo', () => {
  const now = 10 * MS_HOUR;
  const evs = [{ type: 'feed', at: now - 200 * MS_MIN, endAt: now - 180 * MS_MIN }];
  assert.equal(feedTargetAt(perfilBase(), evs, { now }), now);
});

teste('dueReminders segue o modo: média avisa antes do intervalo fixo', () => {
  const now = 3 * 24 * MS_HOUR;
  const evs = mamadasRegulares(now);
  // Última mamada começou há 150 min: pela média (150) já venceu; pelo fixo
  // (fim + 180 = daqui a 50 min) ainda não.
  const media = dueReminders(perfilBase(), evs, { now });
  assert.ok(media.some((r) => r.kind === 'feed'), 'modo média deveria avisar');
  const p = perfilBase(); p.settings.feedMode = 'intervalo';
  assert.ok(!dueReminders(p, evs, { now }).some((r) => r.kind === 'feed'), 'modo intervalo não deveria avisar ainda');
});

if (falhas) { console.error(`\n${falhas} teste(s) falharam.`); process.exit(1); }
console.log('\nOK — núcleo da agenda (lembretes vencendo) passou.');
