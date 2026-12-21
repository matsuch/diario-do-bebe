/**
 * Função serverless da Vercel: POST /api/sync.
 * Sincroniza a rotina entre celulares via "código de família", usando Neon (Postgres).
 *
 * Env necessárias (Vercel → Settings → Environment Variables):
 *   DATABASE_URL  — connection string do Neon (com sslmode=require)
 *   SYNC_PEPPER   — segredo do servidor; embaralha o código antes de virar chave
 *
 * O código de família nunca é gravado em claro: guardamos só sha256(código+PEPPER).
 */
import { neon } from '@neondatabase/serverless';
import { familyKey } from '../lib/family-key.mjs';
import { applySync, sanitizeActive } from '../lib/sync-core.mjs';
import { iniciosNovos, INICIO_KINDS } from '../lib/inicio.mjs';
import { ensurePushSchema, sendToFamily } from '../lib/web-push.mjs';

// Inicialização preguiçosa: não quebra no cold start se DATABASE_URL faltar.
let _sql = null;
function getSql() {
  if (!_sql) _sql = neon(process.env.DATABASE_URL);
  return _sql;
}
const sql = (strings, ...values) => getSql()(strings, ...values);

let schemaPronto = null;
function ensureSchema() {
  if (!schemaPronto) {
    schemaPronto = (async () => {
      await sql`create table if not exists families (
        family_key text primary key,
        profile jsonb,
        profile_updated_at timestamptz
      )`;
      await sql`create table if not exists events (
        family_key text not null,
        id text not null,
        data jsonb not null,
        deleted boolean not null default false,
        updated_at timestamptz not null default now(),
        primary key (family_key, id)
      )`;
      await sql`create index if not exists events_family_updated on events (family_key, updated_at)`;
      // Cronômetros em andamento (mamada/sono/arroto): uma linha por tipo, para
      // que o que está acontecendo AGORA apareça no celular do parceiro.
      await sql`create table if not exists active_timers (
        family_key text not null,
        kind text not null,
        data jsonb,
        updated_at timestamptz not null default now(),
        primary key (family_key, kind)
      )`;
      await sql`create index if not exists active_family_updated on active_timers (family_key, updated_at)`;
    })().catch((err) => { schemaPronto = null; throw err; });
  }
  return schemaPronto;
}

// Adaptador de banco que o núcleo (lib/sync-core) usa.
const db = {
  async now() {
    const r = await sql`select extract(epoch from now()) * 1000 as now`;
    return Number(r[0].now);
  },
  // Paginado por (updated_at, id): um lote inteiro gravado de uma vez tem o
  // MESMO updated_at, então paginar só pelo horário pularia parte dele.
  // O `pos` leva o updated_at em texto (microssegundos exatos), não em float.
  async getEventsSince(key, sinceMs, { after = null, limit = 1001 } = {}) {
    const lim = Math.max(1, Math.min(Number(limit) || 1001, 5001));
    const temAfter = after && typeof after.ts === 'string' && typeof after.id === 'string';
    const r = temAfter
      ? await sql`
        select id, data, deleted, extract(epoch from updated_at) * 1000 as u, updated_at::text as ts
        from events
        where family_key = ${key} and (updated_at, id) > (${after.ts}::timestamptz, ${after.id})
        order by updated_at asc, id asc
        limit ${lim}`
      : await sql`
        select id, data, deleted, extract(epoch from updated_at) * 1000 as u, updated_at::text as ts
        from events
        where family_key = ${key} and updated_at > to_timestamp(${sinceMs} / 1000.0)
        order by updated_at asc, id asc
        limit ${lim}`;
    return r.map((row) => ({
      id: row.id, data: row.data, deleted: row.deleted, updatedMs: Number(row.u), pos: { ts: row.ts, id: row.id },
    }));
  },
  // Uma consulta só para o lote inteiro: gravar um por um estourava os 10 s da
  // Vercel quando um celular religava o sync e reenviava tudo (erro 504).
  // A cópia mais velha (por `updatedAt`) não sobrescreve a gravada — mesma regra
  // de `eventoVelho` em lib/sync-core.mjs —, mas o updated_at anda mesmo assim,
  // para quem enviou puxar de volta a versão que ficou.
  async upsertEvents(key, events) {
    if (!events.length) return;
    const linhas = JSON.stringify(events.map((e) => ({ id: e.id, data: e.data, deleted: e.deleted })));
    await sql`
      insert into events (family_key, id, data, deleted, updated_at)
      select ${key}, x.id, x.data, x.deleted, now()
      from jsonb_to_recordset(${linhas}::jsonb) as x(id text, data jsonb, deleted boolean)
      on conflict (family_key, id)
      do update set
        data = case when coalesce((excluded.data->>'updatedAt')::float8, 0) < coalesce((events.data->>'updatedAt')::float8, 0)
                    then events.data else excluded.data end,
        deleted = case when coalesce((excluded.data->>'updatedAt')::float8, 0) < coalesce((events.data->>'updatedAt')::float8, 0)
                       then events.deleted else excluded.deleted end,
        updated_at = now()`;
  },
  async getProfile(key) {
    const r = await sql`
      select profile, extract(epoch from profile_updated_at) * 1000 as u
      from families where family_key = ${key}`;
    if (!r.length || r[0].profile == null) return null;
    return { data: r[0].profile, updatedMs: Number(r[0].u) };
  },
  async upsertProfile(key, data) {
    await sql`
      insert into families (family_key, profile, profile_updated_at)
      values (${key}, ${JSON.stringify(data)}::jsonb, now())
      on conflict (family_key)
      do update set profile = excluded.profile, profile_updated_at = now()`;
  },
  async getActiveSince(key, sinceMs) {
    const r = await sql`
      select kind, data, extract(epoch from updated_at) * 1000 as u
      from active_timers
      where family_key = ${key} and updated_at > to_timestamp(${sinceMs} / 1000.0)
      order by updated_at asc`;
    return r.map((row) => ({ kind: row.kind, data: row.data, updatedMs: Number(row.u) }));
  },
  async upsertActive(key, items) {
    for (const a of items) {
      await sql`
        insert into active_timers (family_key, kind, data, updated_at)
        values (${key}, ${a.kind}, ${a.data == null ? null : JSON.stringify(a.data)}::jsonb, now())
        on conflict (family_key, kind)
        do update set data = excluded.data, updated_at = now()`;
    }
  },
};

let pushPronto = null;
function ensurePush() {
  if (!pushPronto) pushPronto = ensurePushSchema(sql).catch((err) => { pushPronto = null; throw err; });
  return pushPronto;
}

/** Cronômetros de mamada/soneca como estão no banco, antes do sync gravar os novos. */
async function ativosAntes(key, recebidos) {
  if (!recebidos.some((r) => r.data && INICIO_KINDS.includes(r.kind))) return null;
  const r = await sql`select kind, data from active_timers where family_key = ${key}`;
  return Object.fromEntries(r.map((row) => [row.kind, row.data]));
}

/**
 * Avisa os OUTROS aparelhos (não o `exceto`, que é quem mandou) que alguém
 * começou uma mamada/soneca. Nunca derruba o sync: erro aqui só vai pro log.
 */
async function avisarInicios(key, anteriores, recebidos, exceto) {
  const now = Date.now();
  const fam = await sql`select profile from families where family_key = ${key}`;
  const perfil = fam[0]?.profile || null;
  const tz = perfil?.settings?.reminders?.tzOffsetMin ?? -180;
  const novos = iniciosNovos(anteriores || {}, recebidos, { now, tzOffsetMin: tz });
  if (!novos.length) return;
  await ensurePush();
  const nome = String(perfil?.baby?.name || '').trim();
  const title = nome ? `Rotina · ${nome}` : 'Rotina';
  for (const n of novos) {
    const marcou = await sql`
      insert into sent_pushes (family_key, key) values (${key}, ${n.key})
      on conflict (family_key, key) do nothing returning key`;
    if (!marcou.length) continue; // outro sync já avisou este início
    await sendToFamily(sql, key, { title, body: n.message, tag: `inicio:${n.kind}` }, { pref: 'inicio', exceto });
  }
}

async function lerCorpo(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let dados = '';
  for await (const chunk of req) dados += chunk;
  return dados ? JSON.parse(dados) : {};
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'use POST' });

  if (!process.env.DATABASE_URL) return res.status(500).json({ error: 'DATABASE_URL não configurada' });

  try {
    const body = await lerCorpo(req);
    const code = String(body.familyCode || '').trim();
    if (code.length < 4) return res.status(400).json({ error: 'código de família inválido (mín. 4 caracteres)' });

    await ensureSchema();
    const key = familyKey(code);
    const recebidos = sanitizeActive(body.active);
    const anteriores = await ativosAntes(key, recebidos).catch(() => null);
    const resultado = await applySync(db, {
      familyKey: key,
      since: body.since,
      after: body.after,
      events: body.events,
      profile: body.profile,
      active: body.active,
    });
    if (anteriores) {
      const exceto = typeof body.pushEndpoint === 'string' ? body.pushEndpoint : null;
      await avisarInicios(key, anteriores, recebidos, exceto)
        .catch((err) => console.error('aviso de início falhou:', err));
    }
    return res.status(200).json(resultado);
  } catch (err) {
    console.error('sync falhou:', err);
    return res.status(500).json({ error: 'falha ao sincronizar' });
  }
}
