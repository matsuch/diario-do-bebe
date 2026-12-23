/**
 * Atalho do iPhone (Toque Atrás): começa uma mamada sem abrir o app.
 * Puro, sem banco/rede: api/atalho.js busca os dados e grava o resultado.
 *
 * A mamada nasce igual à que o botão da Início cria (store.startFeed),
 * então o app a mostra rodando assim que abre ou sincroniza.
 */
import { horaLocal } from './agenda-core.mjs';

/** O cronômetro em andamento, no mesmo formato de state.activeFeed. */
export function novaMamada({ now, quem = '' }) {
  const by = String(quem || '').trim().slice(0, 24) || 'Atalho';
  return { startAt: now, segments: [], by };
}

/** Texto curto que o Atalho mostra na notificação. */
export function mensagemIniciada(feed, { tzOffsetMin = -180 } = {}) {
  return `🍼 Mamada iniciada às ${horaLocal(feed.startAt, tzOffsetMin)}`;
}

export function mensagemJaRodando(feed, { now, tzOffsetMin = -180 } = {}) {
  const inicio = Number(feed.startAt);
  const min = Math.max(0, Math.round((now - inicio) / 60000));
  return `🍼 Já tem mamada rodando desde ${horaLocal(inicio, tzOffsetMin)} (${min} min)`;
}
