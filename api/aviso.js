/**
 * Consumidor da fila 'aviso' (Vercel Queues): na hora prevista (10 min antes da
 * mamada/soneca), recalcula o que vence para a família e envia — o mesmo
 * avisarFamilia do /api/cron, com o mesmo dedup em sent_pushes. Depois agenda
 * de novo, caso a previsão tenha andado um pouco desde o último sync.
 * Mensagens enfileiradas pelo /api/sync (lib/previsao-agendada.mjs).
 */
import { neon } from '@neondatabase/serverless';
import { handleCallback, send } from '@vercel/queue';
import { ensurePushSchema, sendToFamily } from '../lib/web-push.mjs';
import { cronDb } from '../lib/cron-db.mjs';
import { avisarFamilia } from '../lib/cron-core.mjs';
import { agendarPrevisao } from '../lib/previsao-agendada.mjs';

let _sql = null;
const sql = (strings, ...values) => {
  if (!_sql) _sql = neon(process.env.DATABASE_URL);
  return _sql(strings, ...values);
};

export const POST = handleCallback(async (msg) => {
  const familyKey = String(msg?.familyKey || '');
  if (!familyKey) return;
  const db = cronDb(sql);
  const fam = await db.getFamily(familyKey);
  if (!fam) return;
  await ensurePushSchema(sql);
  const now = Date.now();
  const r = await avisarFamilia(db, fam, now, {
    publish: (key, payload, opts) => sendToFamily(sql, key, payload, opts),
    log: (m) => console.log('[aviso]', m),
  });
  await agendarPrevisao(db, send, familyKey, now, { soFuturos: true }).catch((err) => console.error('reagendar falhou:', err));
  // Algum aviso falhou: a fila tenta de novo (os que já saíram são pulados pelo dedup).
  if (r.falhas) throw new Error(r.ultimoErro || 'push falhou');
}, { retry: (err, meta) => (meta.deliveryCount > 3 ? { acknowledge: true } : { afterSeconds: 30 }) });
