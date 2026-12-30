/**
 * Aviso "Mamada e soneca chegando" AGENDADO na fila da Vercel.
 *
 * O /api/cron depende de um despertador (GitHub Actions) que passa horas sem
 * rodar. Agora, sempre que a rotina muda (/api/sync recebeu registros ou um
 * cronômetro), calculamos a próxima mamada e a próxima soneca previstas e
 * deixamos uma mensagem atrasada na fila (tópico 'aviso') para 10 min antes.
 * Quando ela chega, o /api/aviso recalcula tudo com o estado daquele momento
 * (avisarFamilia, o mesmo do cron) e só envia o que vence: se a previsão mudou,
 * a mensagem velha não faz nada e a nova (com outra chave) cobre o horário novo.
 */
import { feedTargetAt, napTarget, ANTECEDENCIA_MIN, MS_MIN, MS_HOUR } from './agenda-core.mjs';

export const TOPICO_AVISO = 'aviso';
const FOLGA_S = 5;           // chega uns segundos depois do início da janela, nunca antes
const MAX_ATRASO_H = 12;     // previsão muito longe: o próximo sync agenda de novo

/** Horários previstos que valem aviso: [{ kind: 'feed'|'nap', at }]. Pura. */
export function alvosPrevisao(profile, events, active, now = Date.now()) {
  const out = [];
  if (!active?.feed) {
    const feed = feedTargetAt(profile, events, { now, active });
    if (feed != null) out.push({ kind: 'feed', at: feed });
    const nap = napTarget(profile, events, { now, active });
    if (nap) out.push({ kind: 'nap', at: nap.at });
  }
  return out;
}

/** Mensagens a enfileirar para os alvos ainda no futuro. Pura. */
export function mensagensPrevisao(familyKey, alvos, now = Date.now()) {
  const out = [];
  for (const a of alvos) {
    const avisoEm = a.at - ANTECEDENCIA_MIN * MS_MIN;
    if (avisoEm <= now || avisoEm - now > MAX_ATRASO_H * MS_HOUR) continue;
    out.push({
      payload: { familyKey },
      delaySeconds: Math.round((avisoEm - now) / 1000) + FOLGA_S,
      idempotencyKey: `prev:${String(familyKey).slice(0, 24)}:${a.kind}:${Math.round(a.at / MS_MIN)}`,
    });
  }
  return out;
}

/**
 * Calcula e enfileira. `db` é o de lib/cron-db.mjs; `send` o da @vercel/queue.
 * Só para famílias com perfil e ao menos um aparelho inscrito no push.
 */
export async function agendarPrevisao(db, send, familyKey, now = Date.now()) {
  const fam = await db.getFamily(familyKey);
  if (!fam || !(await db.hasSubscriptions(familyKey))) return 0;
  const eventos = await db.getRecentEvents(familyKey, now - 22 * 24 * MS_HOUR);
  const active = await db.getActive(familyKey);
  const msgs = mensagensPrevisao(familyKey, alvosPrevisao(fam.profile, eventos, active, now), now);
  for (const m of msgs) {
    await send(TOPICO_AVISO, m.payload, { delaySeconds: m.delaySeconds, idempotencyKey: m.idempotencyKey });
  }
  return msgs.length;
}
