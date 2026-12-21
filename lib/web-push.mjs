/**
 * Web Push (notificação nativa do sistema, também no iPhone com o app na Tela
 * de Início) — lado do servidor. As inscrições de cada aparelho ficam no Neon,
 * na tabela push_subscriptions, ligadas à família pelo mesmo family_key do sync.
 *
 * Env (Vercel):
 *   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY — par gerado com `npx web-push generate-vapid-keys`
 *   VAPID_SUBJECT                        — opcional, mailto: ou https: de contato
 */
import webpush from 'web-push';

let configurado = false;
function configurar() {
  if (configurado) return;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) throw new Error('VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY não configuradas');
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://baby-routine-three.vercel.app', pub, priv);
  configurado = true;
}

export async function ensurePushSchema(sql) {
  await sql`create table if not exists push_subscriptions (
    endpoint   text primary key,
    family_key text not null,
    sub        jsonb not null,
    device     text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`;
  await sql`create index if not exists push_subs_family on push_subscriptions (family_key)`;
  // Dedup dos avisos (cron e início de mamada/soneca): cada chave sai uma vez só.
  await sql`create table if not exists sent_pushes (
    family_key text not null,
    key text not null,
    sent_at timestamptz not null default now(),
    primary key (family_key, key)
  )`;
  // Quais avisos este aparelho quer (checkboxes em Alertas). Chave ausente = quer.
  await sql`alter table push_subscriptions add column if not exists prefs jsonb`;
}

/** Os três tipos de aviso que cada aparelho escolhe em Alertas. */
export const PREFS = ['previsao', 'inicio', 'salto'];

/** Normaliza as preferências vindas do app: só as chaves conhecidas, em booleano. */
export function limparPrefs(prefs) {
  const out = {};
  for (const k of PREFS) out[k] = !(prefs && typeof prefs === 'object' && prefs[k] === false);
  return out;
}

/** O aparelho quer este tipo de aviso? Sem preferência salva, quer todos. */
export function querAviso(prefs, pref) {
  if (!pref) return true;
  return !(prefs && typeof prefs === 'object' && prefs[pref] === false);
}

/** Envia para uma inscrição. Devolve 'ok' | 'gone' (inscrição morta) | lança em outro erro. */
export async function sendOne(sub, payload) {
  configurar();
  try {
    await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 60 * 60, urgency: 'high' });
    return 'ok';
  } catch (err) {
    if (err.statusCode === 404 || err.statusCode === 410) return 'gone';
    throw new Error(`push HTTP ${err.statusCode || '?'}${err.body ? ` — ${String(err.body).slice(0, 140)}` : ''}`);
  }
}

/**
 * Envia para os aparelhos da família que querem este tipo de aviso (`pref`),
 * menos `exceto` (endpoint de quem causou o aviso), e apaga as inscrições mortas.
 * Lança se havia aparelho para receber e nenhum recebeu (para o cron tentar de novo).
 */
export async function sendToFamily(sql, familyKey, payload, { pref = null, exceto = null } = {}) {
  const todas = await sql`select endpoint, sub, prefs from push_subscriptions where family_key = ${familyKey}`;
  const subs = todas.filter((row) => row.endpoint !== exceto && querAviso(row.prefs, pref));
  let ok = 0;
  let ultimoErro = null;
  for (const row of subs) {
    try {
      const r = await sendOne(row.sub, payload);
      if (r === 'ok') ok += 1;
      else await sql`delete from push_subscriptions where endpoint = ${row.endpoint}`;
    } catch (err) {
      ultimoErro = err;
    }
  }
  if (!ok && ultimoErro) throw ultimoErro;
  return ok;
}
