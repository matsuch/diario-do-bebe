/**
 * Função serverless da Vercel: POST /api/atalho.
 * Para o Atalho do iPhone (Toque Atrás) começar uma mamada sem abrir o app.
 *
 * Corpo JSON: { "familyCode": "...", "quem": "Matheus" }   ("quem" é opcional)
 * Resposta: texto puro, pronto para o Atalho mostrar numa notificação.
 *
 * O código de família vai no corpo (nunca na URL, que cai em log) e fica
 * guardado só no Atalho, no iPhone. Mesma autenticação do /api/sync.
 * Se já tem mamada rodando, não mexe nela: só avisa desde quando.
 */
import { neon } from '@neondatabase/serverless';
import { familyKey } from '../lib/family-key.mjs';
import { novaMamada, mensagemIniciada, mensagemJaRodando } from '../lib/atalho.mjs';
import { avisarInicios } from '../lib/inicio-push.mjs';

let _sql = null;
function getSql() {
  if (!_sql) _sql = neon(process.env.DATABASE_URL);
  return _sql;
}
const sql = (strings, ...values) => getSql()(strings, ...values);

async function lerCorpo(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let dados = '';
  for await (const chunk of req) dados += chunk;
  if (!dados) return {};
  try { return JSON.parse(dados); } catch { return {}; }
}

function texto(res, status, msg) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).send(msg);
}

/**
 * O trabalho do Atalho, separado do HTTP para dar para testar com um `sql` falso.
 * Devolve { status, msg }.
 */
export async function iniciarMamada(sql, body, now = Date.now()) {
  const code = String(body?.familyCode || '').trim();
  if (code.length < 4) return { status: 400, msg: '⚠️ Código da família inválido no Atalho' };
  const key = familyKey(code);

  const fam = await sql`select profile from families where family_key = ${key}`;
  if (!fam.length) return { status: 404, msg: '⚠️ Código da família não encontrado. Confira o Atalho.' };
  const perfil = fam[0].profile || null;
  const tz = perfil?.settings?.reminders?.tzOffsetMin ?? -180;

  const ultima = await sql`
    select data from events
    where family_key = ${key} and not deleted and data->>'type' = 'feed'
      and data->>'lastSide' in ('E', 'D')
    order by (data->>'at')::float8 desc
    limit 1`;
  const ultimaMamada = ultima[0]?.data || null;
  const feed = novaMamada({ now, ultimaMamada, quem: body.quem });

  // Só grava se não tiver mamada rodando (linha ausente ou data null), numa
  // consulta só: dois toques seguidos não reiniciam o cronômetro.
  const gravou = await sql`
    insert into active_timers (family_key, kind, data, updated_at)
    values (${key}, 'feed', ${JSON.stringify(feed)}::jsonb, now())
    on conflict (family_key, kind)
    do update set data = excluded.data, updated_at = now()
    where active_timers.data is null
    returning kind`;

  if (!gravou.length) {
    const atual = await sql`select data from active_timers where family_key = ${key} and kind = 'feed'`;
    return { status: 200, msg: mensagemJaRodando(atual[0]?.data || feed, { now, tzOffsetMin: tz }) };
  }

  await avisarInicios(sql, key, { feed: null }, [{ kind: 'feed', data: feed }], null, perfil)
    .catch((err) => console.error('aviso de início (atalho) falhou:', err));
  return { status: 200, msg: mensagemIniciada(feed, { tzOffsetMin: tz, sugerido: !!ultimaMamada }) };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return texto(res, 405, 'Use POST');
  if (!process.env.DATABASE_URL) return texto(res, 500, 'Servidor sem banco configurado');
  try {
    const { status, msg } = await iniciarMamada(sql, await lerCorpo(req));
    return texto(res, status, msg);
  } catch (err) {
    console.error('atalho falhou:', err);
    return texto(res, 500, '⚠️ Não deu para iniciar a mamada. Abra o app.');
  }
}
