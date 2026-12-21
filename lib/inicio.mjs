/**
 * Aviso "alguém começou uma mamada/soneca" (puro, sem banco/rede).
 *
 * Quando um aparelho sobe um cronômetro em andamento pelo /api/sync, os OUTROS
 * aparelhos da família recebem um push na hora. Aqui só se decide o que é um
 * início novo de verdade: o mesmo cronômetro reenviado (trocou o lado do peito,
 * o sync repetiu) tem o mesmo `startAt` e não avisa de novo, e um cronômetro
 * velho que chega atrasado (celular voltou da rua sem rede) também não.
 */
import { horaLocal } from './agenda-core.mjs';

export const INICIO_KINDS = ['feed', 'sleep']; // arroto é rápido demais para valer um aviso
export const INICIO_MAX_ATRASO_MS = 15 * 60000;

const TEXTO = {
  feed: (quem, hora) => `🍼 ${quem} começou uma mamada às ${hora}`,
  sleep: (quem, hora) => `😴 ${quem} começou uma soneca às ${hora}`,
};

/**
 * `anteriores`: { feed, sleep } como estavam no banco ANTES do sync (data ou null).
 * `recebidos`:  [{ kind, data }] que o aparelho mandou (sanitizeActive).
 * Devolve [{ kind, key, message }] para enviar.
 */
export function iniciosNovos(anteriores, recebidos, { now = Date.now(), tzOffsetMin = -180 } = {}) {
  const out = [];
  for (const r of recebidos || []) {
    if (!INICIO_KINDS.includes(r.kind) || !r.data) continue;
    const startAt = Number(r.data.startAt);
    if (!Number.isFinite(startAt)) continue;
    if (now - startAt > INICIO_MAX_ATRASO_MS || startAt - now > INICIO_MAX_ATRASO_MS) continue;
    const antes = anteriores?.[r.kind];
    if (antes && Number(antes.startAt) === startAt) continue;
    const quem = String(r.data.by || '').trim().slice(0, 24) || 'Alguém';
    out.push({ kind: r.kind, key: `inicio:${r.kind}:${startAt}`, message: TEXTO[r.kind](quem, horaLocal(startAt, tzOffsetMin)) });
  }
  return out;
}
