/**
 * Função serverless da Vercel: GET/POST /api/cron.
 *
 * O "despertador" (GitHub Actions, a cada ~10 min) chama este endpoint. Ele lê
 * o Neon, pergunta ao agenda-core o que está vencendo AGORA e dispara por Web Push —
 * em tempo real, então antecipar/atrasar uma mamada muda o próximo aviso sozinho
 * (nada fica pré-agendado para cancelar).
 *
 * Env (Vercel → Settings → Environment Variables):
 *   DATABASE_URL      — Neon (mesma do /api/sync)
 *   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY — chaves do Web Push (ver lib/web-push.mjs)
 *   PUSH_CRON_SECRET  — segredo compartilhado com o despertador (opcional, mas
 *                       recomendado; se ausente, o endpoint fica aberto)
 */
import { neon } from '@neondatabase/serverless';
import { runCron } from '../lib/cron-core.mjs';
import { ensurePushSchema, sendToFamily } from '../lib/web-push.mjs';
import { cronDb } from '../lib/cron-db.mjs';

let _sql = null;
function getSql() {
  if (!_sql) _sql = neon(process.env.DATABASE_URL);
  return _sql;
}
const sql = (strings, ...values) => getSql()(strings, ...values);

let schemaPronto = null;
function ensureSchema() {
  if (!schemaPronto) {
    schemaPronto = ensurePushSchema(sql).catch((err) => { schemaPronto = null; throw err; });
  }
  return schemaPronto;
}

const db = cronDb(sql);

/** Confere o segredo (header Authorization: Bearer, x-cron-secret ou ?key=). */
function autorizado(req) {
  const esperado = process.env.PUSH_CRON_SECRET;
  if (!esperado) return true; // sem segredo configurado: endpoint aberto
  const auth = req.headers.authorization || '';
  const url = new URL(req.url, 'http://x');
  const dado = auth.replace(/^Bearer\s+/i, '') || req.headers['x-cron-secret'] || url.searchParams.get('key') || '';
  if (dado !== esperado) {
    console.warn('[cron] 401 — esperado %d chars, recebido %d chars, auth header %s',
      esperado.length, dado.length, auth ? 'presente' : 'ausente');
  }
  return dado === esperado;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'use GET ou POST' });
  }
  if (!autorizado(req)) return res.status(401).json({ error: 'não autorizado' });
  if (!process.env.DATABASE_URL) return res.status(500).json({ error: 'DATABASE_URL não configurada' });

  try {
    await ensureSchema();
    const resumo = await runCron(db, { publish: (key, payload, opts) => sendToFamily(sql, key, payload, opts), log: (m) => console.log('[cron]', m) });
    return res.status(200).json({ ok: true, ...resumo });
  } catch (err) {
    console.error('cron falhou:', err);
    return res.status(500).json({ error: 'falha no cron' });
  }
}
