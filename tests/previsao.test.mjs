/**
 * Testes da previsão por horário do dia (assets/js/previsao.js) e do espelho
 * no servidor (lib/agenda-core.mjs). Sem navegador nem rede.
 *   node tests/previsao.test.mjs
 */
import assert from 'node:assert';
import {
  intervaloMamadaPorHorario, vigiliaPorHorario, amostrasMamada, dormiuDesdeMamada,
  distanciaHoras, medianaPonderada, horaDoDia,
} from '../assets/js/previsao.js';
import { feedTargetAt, dueReminders } from '../lib/agenda-core.mjs';

let falhas = 0;
function teste(nome, fn) {
  try { fn(); console.log(`  ok  ${nome}`); }
  catch (err) { falhas += 1; console.error(`FALHOU ${nome}\n       ${err.stack || err.message}`); }
}

const M = 60000; const H = 3600000; const D = 24 * H;
const TZ = -180; // Brasil
// Meia-noite local (Brasil) de um dia "base" qualquer, em UTC.
const DIA0 = Date.UTC(2026, 10, 1) + 3 * H;
/** Instante local "dia d, hh:mm" (fuso -3h). */
const t = (d, hh, mm = 0) => DIA0 + d * D + hh * H + mm * M;

/**
 * Uma rotina típica de 3 meses, repetida `dias` vezes (dias 0..dias-1):
 * mamadas em cacho à tarde (17h, 18h30, 19h15), a de dormir às 20h que vai até
 * as 2h, a das 2h que vai até as 5h30, e de dia a cada ~2h30.
 */
function rotina(dias = 10) {
  const evs = [];
  let id = 0;
  const mamada = (d, hh, mm, dur = 20) => evs.push({ id: `f${id += 1}`, type: 'feed', at: t(d, hh, mm), endAt: t(d, hh, mm) + dur * M });
  const sono = (d, hh, mm, min) => evs.push({ id: `s${id += 1}`, type: 'sleep', at: t(d, hh, mm), endAt: t(d, hh, mm) + min * M });
  for (let d = 0; d < dias; d += 1) {
    mamada(d, 2, 0); sono(d, 2, 25, 180);
    mamada(d, 5, 30); sono(d, 6, 0, 90);
    mamada(d, 8, 0); sono(d, 9, 30, 60);
    mamada(d, 10, 30); sono(d, 12, 0, 60);
    mamada(d, 13, 0); sono(d, 14, 30, 60);
    mamada(d, 15, 30);
    mamada(d, 17, 0);
    mamada(d, 18, 30);
    mamada(d, 19, 0);
    mamada(d, 20, 0, 30); sono(d, 20, 40, 300);
  }
  return evs;
}

teste('distância no relógio de 24h: 23h30 fica perto de 0h30', () => {
  assert.equal(distanciaHoras(23.5, 0.5), 1);
  assert.equal(distanciaHoras(2, 14), 12);
});

teste('mediana ponderada respeita os pesos', () => {
  assert.equal(medianaPonderada([{ v: 60, w: 1 }, { v: 360, w: 3 }]), 360);
  assert.equal(medianaPonderada([{ v: 60, w: 3 }, { v: 360, w: 1 }]), 60);
  assert.equal(medianaPonderada([]), null);
});

teste('horaDoDia usa o fuso da família', () => {
  assert.equal(horaDoDia(t(0, 20, 30), TZ), 20.5);
});

teste('amostras pulam o complemento que começa logo depois do fim da mamada', () => {
  const evs = [
    { type: 'feed', at: t(0, 10, 0), endAt: t(0, 10, 20) },
    { type: 'feed', at: t(0, 10, 35), endAt: t(0, 10, 45) }, // complemento (15 min depois do fim)
    { type: 'feed', at: t(0, 13, 0), endAt: t(0, 13, 20) },
  ];
  const a = amostrasMamada(evs, { now: t(0, 14), tzOffsetMin: TZ });
  assert.equal(a[0].min, 180, 'a das 10h conta até a das 13h, não até o complemento');
});

teste('mamada das 20h em que o bebê dormiu: prevê a das ~2h (e não a média da noite)', () => {
  const evs = rotina();
  const d = 10; // hoje
  const ultima = { type: 'feed', at: t(d, 20, 0), endAt: t(d, 20, 30) };
  const now = t(d, 21, 0);
  const k = intervaloMamadaPorHorario([...evs, ultima], { ref: ultima.at, now, tzOffsetMin: TZ, dormindo: true });
  assert.ok(k, 'deveria ter histórico no horário');
  assert.equal(k.min, 360, `deveria ser ~6h, deu ${k.min} min`);
});

teste('mamada das 2h: prevê a das ~5h30', () => {
  const evs = rotina();
  const ultima = { type: 'feed', at: t(10, 2, 0), endAt: t(10, 2, 20) };
  const k = intervaloMamadaPorHorario([...evs, ultima], { ref: ultima.at, now: t(10, 3), tzOffsetMin: TZ, dormindo: true });
  assert.equal(k.min, 210);
});

teste('mamada de cacho às 19h com o bebê acordado: prevê a próxima logo', () => {
  const evs = rotina();
  const ultima = { type: 'feed', at: t(10, 19, 0), endAt: t(10, 19, 20) };
  const k = intervaloMamadaPorHorario([...evs, ultima], { ref: ultima.at, now: t(10, 19, 25), tzOffsetMin: TZ, dormindo: false });
  assert.ok(k.min <= 90, `cacho: deveria ser curto, deu ${k.min} min`);
});

teste('sem histórico no horário devolve null (cai no fallback)', () => {
  const evs = [{ type: 'feed', at: t(0, 10), endAt: t(0, 10, 20) }, { type: 'feed', at: t(0, 13), endAt: t(0, 13, 20) }];
  assert.equal(intervaloMamadaPorHorario(evs, { ref: t(0, 13), now: t(0, 14), tzOffsetMin: TZ }), null);
});

teste('dormiuDesdeMamada: cronômetro de sono depois da mamada conta; antes não', () => {
  const ultima = { type: 'feed', at: t(0, 20), endAt: t(0, 20, 30) };
  assert.equal(dormiuDesdeMamada([ultima], ultima, { now: t(0, 21), sonoAtivoDesde: t(0, 20, 40) }), true);
  assert.equal(dormiuDesdeMamada([ultima], ultima, { now: t(0, 21), sonoAtivoDesde: t(0, 18) }), false);
  assert.equal(dormiuDesdeMamada([ultima], ultima, { now: t(0, 21) }), false);
});

teste('vigília por horário: aprende o tempo acordado de cada momento do dia', () => {
  const evs = rotina();
  // de manhã ela acorda 7h30 e dorme 9h30 (120 min acordada)
  const k = vigiliaPorHorario(evs, { wake: t(10, 7, 30), now: t(10, 7, 40), tzOffsetMin: TZ });
  assert.equal(k.min, 120);
});

/* ---- espelho do servidor ---- */
const perfil = (feedMode) => ({ settings: { feedMode, feedIntervalMin: 180, reminders: { tzOffsetMin: TZ } } });

teste('servidor: dormindo depois da mamada das 20h, o aviso fica para ~2h', () => {
  const evs = [...rotina(), { id: 'u', type: 'feed', at: t(10, 20), endAt: t(10, 20, 30) }];
  const now = t(10, 21);
  const alvo = feedTargetAt(perfil('media'), evs, { now, active: { sleep: { startAt: t(10, 20, 40) } } });
  assert.equal(alvo, t(10, 20) + 360 * M);
  // às 21h30, sem aviso de mamada (ela está dormindo a mamada de dormir)
  const r = dueReminders(perfil('media'), evs, { now: t(10, 21, 30), active: { sleep: { startAt: t(10, 20, 40) } } });
  assert.ok(!r.some((x) => x.kind === 'feed'));
});

teste('servidor: modo intervalo continua fixo (fim da última + intervalo)', () => {
  const evs = [...rotina(), { id: 'u', type: 'feed', at: t(10, 20), endAt: t(10, 20, 30) }];
  assert.equal(feedTargetAt(perfil('intervalo'), evs, { now: t(10, 21) }), t(10, 20, 30) + 180 * M);
});

if (falhas) { console.error(`\n${falhas} teste(s) falharam.`); process.exit(1); }
console.log('\nOK — previsão por horário do dia passou.');
