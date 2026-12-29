/**
 * Função serverless da Vercel: /api/push — inscrição do aparelho no Web Push.
 *
 *   GET                                         -> { publicKey }  (chave VAPID pública)
 *   POST { action:'subscribe', familyCode, subscription, device, prefs }
 *        prefs = { previsao, inicio, salto, sono, sonoMin } — os checkboxes de Alertas deste aparelho
 *        (sonoMin: minutos de sono até o aviso de 'sono', padrão 25)
 *   POST { action:'unsubscribe', endpoint }
 *   POST { action:'test', familyCode, endpoint } -> manda um aviso de teste só pra esse aparelho
 *
 * Os avisos de verdade saem do /api/cron (mamada/soneca prevista, salto, sono profundo) e do
 * /api/sync (alguém começou uma mamada/soneca), para os aparelhos que os marcaram.
 */
import { neon } from '@neondatabase/serverless';
import { familyKey } from '../lib/family-key.mjs';
import { ensurePushSchema, sendOne, limparPrefs } from '../lib/web-push.mjs';

let _sql = null;
const sql = (strings, ...values) => {
  if (!_sql) _sql = neon(process.env.DATABASE_URL);
  return _sql(strings, ...values);
};

let schemaPronto = null;
function ensureSchema() {
  if (!schemaPronto) schemaPronto = ensurePushSchema(sql).catch((err) => { schemaPronto = null; throw err; });
  return schemaPronto;
}

async function lerCorpo(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let dados = '';
  for await (const chunk of req) dados += chunk;
  return dados ? JSON.parse(dados) : {};
}

function inscricaoValida(s) {
  return s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint)
    && s.keys && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string';
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    if (!publicKey) return res.status(500).json({ error: 'VAPID_PUBLIC_KEY não configurada' });
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).json({ publicKey });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'use GET ou POST' });
  if (!process.env.DATABASE_URL) return res.status(500).json({ error: 'DATABASE_URL não configurada' });

  try {
    const body = await lerCorpo(req);
    await ensureSchema();

    if (body.action === 'unsubscribe') {
      const endpoint = String(body.endpoint || '');
      if (endpoint) await sql`delete from push_subscriptions where endpoint = ${endpoint}`;
      return res.status(200).json({ ok: true });
    }

    const code = String(body.familyCode || '').trim();
    if (code.length < 4) return res.status(400).json({ error: 'ligue a sincronização primeiro (código de família)' });
    const key = familyKey(code);

    if (body.action === 'subscribe') {
      const sub = body.subscription;
      if (!inscricaoValida(sub)) return res.status(400).json({ error: 'inscrição inválida' });
      const device = String(body.device || '').slice(0, 40) || null;
      const limpa = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
      const prefs = JSON.stringify(limparPrefs(body.prefs));
      await sql`
        insert into push_subscriptions (endpoint, family_key, sub, device, prefs)
        values (${sub.endpoint}, ${key}, ${JSON.stringify(limpa)}::jsonb, ${device}, ${prefs}::jsonb)
        on conflict (endpoint) do update
          set family_key = excluded.family_key, sub = excluded.sub,
              device = excluded.device, prefs = excluded.prefs, updated_at = now()`;
      const r = await sql`select count(*)::int as n from push_subscriptions where family_key = ${key}`;
      return res.status(200).json({ ok: true, aparelhos: r[0].n });
    }

    if (body.action === 'test') {
      const endpoint = String(body.endpoint || '');
      const r = await sql`select sub from push_subscriptions where endpoint = ${endpoint} and family_key = ${key}`;
      if (!r.length) return res.status(404).json({ error: 'aparelho não inscrito' });
      const status = await sendOne(r[0].sub, {
        title: 'Rotina do Bebê', body: '✅ Notificações funcionando neste aparelho.', tag: 'teste',
      });
      if (status === 'gone') {
        await sql`delete from push_subscriptions where endpoint = ${endpoint}`;
        return res.status(410).json({ error: 'inscrição expirou, ative de novo' });
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'ação desconhecida' });
  } catch (err) {
    console.error('push falhou:', err);
    return res.status(500).json({ error: err.message?.startsWith('VAPID') ? err.message : 'falha no push' });
  }
}
