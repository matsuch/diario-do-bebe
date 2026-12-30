/**
 * Aviso de sono profundo AGENDADO na hora em que a soneca começa.
 *
 * O /api/cron depende de um despertador (GitHub Actions) que passa horas sem
 * rodar, então um aviso de "25 min de sono" quase sempre caía num buraco. Aqui,
 * quando o /api/sync vê uma soneca nova, deixa uma mensagem atrasada na fila da
 * Vercel (Vercel Queues, `delaySeconds`) para cada tempo escolhido pelos
 * aparelhos; o /api/sono recebe na hora certa e envia o push. O cron continua
 * como reserva: os dois usam a mesma chave em sent_pushes, então sai uma vez só.
 */
import { MS_MIN } from './agenda-core.mjs';
import { minutosSonoDaFamilia } from './web-push.mjs';

export const TOPICO_SONO = 'sono';

/** Mensagens a enfileirar: [{ payload, delaySeconds, idempotencyKey }]. Pura, para testar. */
export function mensagensSono(familyKey, startAt, minutos, now = Date.now()) {
  return (minutos || []).map((min) => ({
    payload: { familyKey, startAt, min },
    delaySeconds: Math.max(0, Math.round((startAt + min * MS_MIN - now) / 1000)),
    idempotencyKey: `sono:${String(familyKey).slice(0, 24)}:${startAt}:${min}`,
  }));
}

/** Enfileira os avisos desta soneca. `send` é o da @vercel/queue (injetado). */
export async function agendarSono(sql, send, familyKey, startAt, now = Date.now()) {
  const minutos = await minutosSonoDaFamilia(sql, familyKey);
  for (const m of mensagensSono(familyKey, startAt, minutos, now)) {
    await send(TOPICO_SONO, m.payload, { delaySeconds: m.delaySeconds, idempotencyKey: m.idempotencyKey });
  }
  return minutos.length;
}
