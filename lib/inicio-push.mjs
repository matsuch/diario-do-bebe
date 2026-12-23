/**
 * Envia o push "alguém começou uma mamada/soneca" para os OUTROS aparelhos
 * da família (não o `exceto`). Usado pelo /api/sync e pelo /api/atalho.
 * `sent_pushes` garante um aviso só por início, mesmo com dois syncs juntos.
 */
import { iniciosNovos } from './inicio.mjs';
import { ensurePushSchema, sendToFamily } from './web-push.mjs';

let pushPronto = null;
function ensurePush(sql) {
  if (!pushPronto) pushPronto = ensurePushSchema(sql).catch((err) => { pushPronto = null; throw err; });
  return pushPronto;
}

/** `perfil` opcional: quem já leu o perfil da família passa e evita uma consulta. */
export async function avisarInicios(sql, key, anteriores, recebidos, exceto = null, perfil = undefined) {
  const now = Date.now();
  if (perfil === undefined) {
    const fam = await sql`select profile from families where family_key = ${key}`;
    perfil = fam[0]?.profile || null;
  }
  const tz = perfil?.settings?.reminders?.tzOffsetMin ?? -180;
  const novos = iniciosNovos(anteriores || {}, recebidos, { now, tzOffsetMin: tz });
  if (!novos.length) return;
  await ensurePush(sql);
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
