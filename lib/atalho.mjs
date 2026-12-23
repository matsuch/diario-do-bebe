/**
 * Atalho do iPhone (Toque Atrás): começa uma mamada sem abrir o app.
 * Puro, sem banco/rede: api/atalho.js busca os dados e grava o resultado.
 *
 * A mamada nasce igual à que o botão da Início cria (store.startFeed), já no
 * lado sugerido (o contrário do último), então o app a mostra rodando assim
 * que abre ou sincroniza.
 */
import { horaLocal } from './agenda-core.mjs';

const LADO = { E: 'esquerdo', D: 'direito' };

/** Lado a oferecer agora: o contrário do `lastSide` da última mamada (ou null). */
export function ladoSugerido(ultimaMamada) {
  const l = ultimaMamada?.lastSide;
  if (l === 'E') return 'D';
  if (l === 'D') return 'E';
  return null;
}

/** O cronômetro em andamento, no mesmo formato de state.activeFeed. */
export function novaMamada({ now, ultimaMamada = null, quem = '' }) {
  const side = ladoSugerido(ultimaMamada) || 'E';
  const by = String(quem || '').trim().slice(0, 24) || 'Atalho';
  return { startAt: now, side, segments: [], segStart: now, by };
}

/** Texto curto que o Atalho mostra na notificação. */
export function mensagemIniciada(feed, { tzOffsetMin = -180, sugerido = true } = {}) {
  const hora = horaLocal(feed.startAt, tzOffsetMin);
  return sugerido
    ? `🍼 Mamada iniciada às ${hora}, lado ${LADO[feed.side]}`
    : `🍼 Mamada iniciada às ${hora}`;
}

export function mensagemJaRodando(feed, { now, tzOffsetMin = -180 } = {}) {
  const inicio = Number(feed.startAt);
  const min = Math.max(0, Math.round((now - inicio) / 60000));
  return `🍼 Já tem mamada rodando desde ${horaLocal(inicio, tzOffsetMin)} (${min} min)`;
}
