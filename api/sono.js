/**
 * Consumidor da fila 'sono' (Vercel Queues): sai o push de sono profundo na
 * hora marcada. A mensagem foi enfileirada pelo /api/sync quando a soneca
 * começou (lib/sono-agendado.mjs), atrasada até início + minutos escolhidos.
 *
 * Só envia se a MESMA soneca ainda está rodando, e uma vez só (sent_pushes,
 * mesma chave que o /api/cron usa como reserva).
 */
import { neon } from '@neondatabase/serverless';
import { handleCallback } from '@vercel/queue';
import { ensurePushSchema, sendToFamily } from '../lib/web-push.mjs';
import { mensagemSono } from '../lib/agenda-core.mjs';

let _sql = null;
const sql = (strings, ...values) => {
  if (!_sql) _sql = neon(process.env.DATABASE_URL);
  return _sql(strings, ...values);
};

const ATRASO_MAX_MS = 20 * 60000;

export const POST = handleCallback(async (msg) => {
  const familyKey = String(msg?.familyKey || '');
  const startAt = Number(msg?.startAt);
  const min = Number(msg?.min);
  if (!familyKey || !Number.isFinite(startAt) || !Number.isFinite(min)) return;
  const now = Date.now();
  if (now > startAt + min * 60000 + ATRASO_MAX_MS) return; // velho demais

  const ativo = await sql`select data from active_timers where family_key = ${familyKey} and kind = 'sleep'`;
  if (Number(ativo[0]?.data?.startAt) !== startAt) return; // a soneca já acabou ou é outra

  await ensurePushSchema(sql);
  const chave = `sono:${startAt}:${min}`;
  const marcou = await sql`
    insert into sent_pushes (family_key, key) values (${familyKey}, ${chave})
    on conflict (family_key, key) do nothing returning key`;
  if (!marcou.length) return; // o cron (ou outra entrega) já mandou

  const fam = await sql`select profile from families where family_key = ${familyKey}`;
  const nome = String(fam[0]?.profile?.baby?.name || '').trim();
  try {
    await sendToFamily(sql, familyKey, {
      title: nome ? `Rotina · ${nome}` : 'Rotina',
      body: mensagemSono(startAt, now),
      tag: chave,
    }, { pref: 'sono', sonoMin: min });
  } catch (err) {
    await sql`delete from sent_pushes where family_key = ${familyKey} and key = ${chave}`;
    throw err; // a fila tenta de novo
  }
}, { retry: (err, meta) => (meta.deliveryCount > 3 ? { acknowledge: true } : { afterSeconds: 30 }) });
