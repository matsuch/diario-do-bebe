/**
 * O `db` do robô de avisos (lib/cron-core.mjs) sobre o Neon. Usado pelo
 * /api/cron (todas as famílias) e pelo /api/aviso (uma família, na hora certa).
 */
import { minutosSonoDaFamilia } from './web-push.mjs';

export function cronDb(sql) {
  return {
    async now() {
      const r = await sql`select extract(epoch from now()) * 1000 as now`;
      return Number(r[0].now);
    },
    async listFamilies() {
      const r = await sql`
        select f.family_key, f.profile from families f
        where f.profile is not null
          and exists (select 1 from push_subscriptions p where p.family_key = f.family_key)`;
      return r.map((row) => ({ key: row.family_key, profile: row.profile }));
    },
    async getFamily(key) {
      const r = await sql`select profile from families where family_key = ${key} and profile is not null`;
      return r.length ? { key, profile: r[0].profile } : null;
    },
    async hasSubscriptions(key) {
      const r = await sql`select 1 from push_subscriptions where family_key = ${key} limit 1`;
      return r.length > 0;
    },
    async getRecentEvents(key, sinceMs) {
      const r = await sql`
        select data from events
        where family_key = ${key} and deleted = false
          and (data->>'at')::double precision > ${sinceMs}
        order by (data->>'at')::double precision desc
        limit 5000`;
      // Os mais recentes primeiro no limite (para nunca cortar a última mamada), depois em ordem.
      return r.map((row) => row.data).reverse();
    },
    async getActive(key) {
      const r = await sql`select kind, data from active_timers where family_key = ${key}`;
      return Object.fromEntries(r.map((row) => [row.kind, row.data]));
    },
    sleepMinutes(key) {
      return minutosSonoDaFamilia(sql, key);
    },
    async markSent(key, pushKey) {
      const r = await sql`
        insert into sent_pushes (family_key, key) values (${key}, ${pushKey})
        on conflict (family_key, key) do nothing
        returning key`;
      return r.length > 0;
    },
    async unmarkSent(key, pushKey) {
      await sql`delete from sent_pushes where family_key = ${key} and key = ${pushKey}`;
    },
    async pruneSent(beforeMs) {
      await sql`delete from sent_pushes where sent_at < to_timestamp(${beforeMs} / 1000.0)`;
    },
  };
}
