/**
 * Núcleo do "robô" que dispara os avisos automáticos (sem dependências de
 * banco/rede — tudo injetado, para testar). Roda periodicamente (ex.: a cada
 * 10 min, disparado pelo GitHub Actions) e, para cada família:
 *
 *  1. lê os eventos recentes + perfil (intervalo, nascimento…)
 *  2. pergunta ao agenda-core o que está vencendo AGORA
 *  3. envia por Web Push, para os aparelhos inscritos da família, só o que
 *     ainda não foi enviado (dedup no banco)
 *
 * Como recalcula do zero a cada rodada, não há nada "pré-agendado" para
 * cancelar: antecipar/atrasar uma mamada muda o próximo automaticamente.
 *
 * `db` (async):
 *   now()                         -> epoch ms
 *   listFamilies()                -> [{ key, profile }]  (só as com perfil e ao menos 1 aparelho inscrito)
 *   getRecentEvents(key, sinceMs) -> [data...]           (eventos não apagados)
 *   getActive(key)                -> { feed, sleep, burp } (opcional; cronômetros rodando)
 *   markSent(key, pushKey)        -> true se inseriu agora (false se já existia)
 *   unmarkSent(key, pushKey)      -> desfaz (usado se o envio falhar)
 *   pruneSent(beforeMs)           -> limpa dedup antigo
 *   sleepMinutes(key)             -> opcional; [minutos] escolhidos pelos aparelhos que querem o aviso de sono
 *
 * `deps`:
 *   publish(familyKey, { title, body, tag }, { pref, sonoMin }) -> Promise (envia aos aparelhos da família que
 *                                     marcaram `pref` em Alertas — e, no aviso de sono, escolheram
 *                                     `sonoMin` minutos; lança se nenhum recebeu)
 *   log(...)                                          -> opcional
 */
import { dueReminders, sonoProfundoDue, MS_HOUR } from './agenda-core.mjs';

export async function runCron(db, { publish, log = () => {} } = {}) {
  if (typeof publish !== 'function') throw new Error('publish() é obrigatório');
  const now = await db.now();
  const familias = await db.listFamilies();
  let enviados = 0;
  let consideradas = 0;
  let falhas = 0;
  let ultimoErro = null;

  for (const fam of familias) {
    consideradas += 1;
    const r = await avisarFamilia(db, fam, now, { publish, log });
    enviados += r.enviados;
    falhas += r.falhas;
    if (r.ultimoErro) ultimoErro = r.ultimoErro;
  }

  await db.pruneSent(now - 8 * 24 * MS_HOUR).catch(() => {});
  // `falhas`/`ultimoErro` vão na resposta porque, sem eles, "o push foi recusado" e "não havia nada a enviar" ficam idênticos vistos de fora.
  return { now, familias: familias.length, consideradas, enviados, falhas, ultimoErro };
}

/**
 * O que vence agora para UMA família, enviado uma vez só (dedup no banco).
 * Usado pelo runCron (todas) e pelo /api/aviso (a fila acorda na hora prevista).
 */
export async function avisarFamilia(db, fam, now, { publish, log = () => {} }) {
  const perfil = fam.profile;
  let enviados = 0;
  let falhas = 0;
  let ultimoErro = null;

  // 22 dias: a previsão por horário (mamada e soneca) olha até 21 dias para trás.
  const eventos = await db.getRecentEvents(fam.key, now - 22 * 24 * MS_HOUR);
  const active = db.getActive ? await db.getActive(fam.key) : null;
  const vencendo = dueReminders(perfil, eventos, { now, active });
  if (active?.sleep?.startAt && db.sleepMinutes) {
    vencendo.push(...sonoProfundoDue(active, await db.sleepMinutes(fam.key), { now }));
  }
  if (!vencendo.length) return { enviados, falhas, ultimoErro };

  const nome = String(perfil?.baby?.name || '').trim();
  const title = nome ? `Rotina · ${nome}` : 'Rotina';

  for (const r of vencendo) {
    // Insere o dedup ANTES de enviar (idempotente e à prova de corrida):
    // se outro tick já mandou, markSent devolve false e a gente pula.
    const novo = await db.markSent(fam.key, r.key);
    if (!novo) continue;
    try {
      await publish(fam.key, { title, body: r.message, tag: r.key }, { pref: r.pref, sonoMin: r.sonoMin ?? null });
      enviados += 1;
      log(`enviado ${r.kind} -> ${fam.key.slice(0, 8)}…`);
    } catch (err) {
      await db.unmarkSent(fam.key, r.key); // deixa reenviar no próximo tick
      falhas += 1;
      ultimoErro = err.message;
      log(`falha ao enviar ${r.kind}: ${err.message}`);
    }
  }
  return { enviados, falhas, ultimoErro };
}
