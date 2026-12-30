/**
 * Núcleo da agenda (puro, sem DOM/banco): dado o perfil + eventos + "agora",
 * diz QUAIS lembretes estão vencendo NESTE instante. Nada é pré-agendado.
 *
 * É isso que permite criar/editar/cancelar de graça: como o robô do servidor
 * recalcula a cada rodada a partir do estado atual, antecipar uma mamada em
 * 30 min simplesmente faz o "próximo" mudar — o aviso do horário antigo nunca
 * chega a ser enviado.
 *
 * Compartilhado entre o cliente (store) e o /api/cron do servidor.
 */

import { intervaloMamadaPorHorario, dormiuDesdeMamada, proximaSoneca } from '../assets/js/previsao.js';
import { SALTOS } from '../assets/js/fases.js';

export const MS_MIN = 60000;
export const MS_HOUR = 3600000;

/** Último evento de um tipo (mais recente por `at`), ignorando apagados. */
export function lastEvent(events, type, filtro = () => true) {
  let melhor = null;
  for (const ev of events) {
    if (ev && ev.type === type && !ev.deleted && filtro(ev)) {
      if (!melhor || ev.at > melhor.at) melhor = ev;
    }
  }
  return melhor;
}

/** Quando deveria ser a próxima mamada (fim da última + intervalo). */
export function nextFeedAt(profile, events) {
  const ultima = lastEvent(events, 'feed');
  if (!ultima) return null;
  const intervaloMin = profile?.settings?.feedIntervalMin ?? 180;
  return (ultima.endAt || ultima.at) + intervaloMin * MS_MIN;
}

/* ------------------------------------------------------- mamada pela média
 * Espelha recentFeedIntervalMin/predictedFeedAt do store.js (modo 'media' dos
 * Ajustes): mediana dos intervalos início→início dos últimos 7 dias, separada
 * por período do dia no fuso da família, limitada a ±50% do intervalo
 * configurado. Sem amostras suficientes, cai no intervalo fixo.
 */
const FEED_DAYS = 7;
const FEED_MIN_SAMPLES = 6;

/** Período do dia ('dia' 6–18h, 'noite' 18–24h, 'madrugada' 0–6h) no fuso da família. */
export function periodoDe(ts, tzOffsetMin = -180) {
  const h = new Date(ts + tzOffsetMin * MS_MIN).getUTCHours();
  if (h >= 6 && h < 18) return 'dia';
  return h >= 18 ? 'noite' : 'madrugada';
}

function mediana(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Intervalo médio recente entre mamadas (min) para um período — ou null. */
export function recentFeedIntervalMin(profile, events, { now = Date.now(), periodo } = {}) {
  const tz = profile?.settings?.reminders?.tzOffsetMin ?? -180;
  const cfg = profile?.settings?.feedIntervalMin ?? 180;
  const desde = now - FEED_DAYS * 24 * MS_HOUR;
  const mam = (events || [])
    .filter((e) => e && !e.deleted && e.type === 'feed' && e.at >= desde)
    .sort((a, b) => a.at - b.at);
  const gaps = [];
  for (let i = 1; i < mam.length; i += 1) {
    const g = (mam[i].at - mam[i - 1].at) / MS_MIN;
    if (g >= 30 && g <= 6 * 60) gaps.push({ min: g, periodo: periodoDe(mam[i - 1].at, tz) });
  }
  const doPeriodo = gaps.filter((g) => g.periodo === periodo);
  const usar = doPeriodo.length >= FEED_MIN_SAMPLES ? doPeriodo : gaps;
  if (usar.length < FEED_MIN_SAMPLES) return null;
  return Math.round(Math.min(cfg * 1.5, Math.max(cfg * 0.5, mediana(usar.map((g) => g.min)))));
}

/**
 * Próxima mamada conforme o modo dos Ajustes (settings.feedMode):
 * 'intervalo' = fim da última + intervalo fixo; 'media' (padrão) = início da
 * última + o que costuma vir depois de uma mamada nesse HORÁRIO (previsao.js,
 * o mesmo do app), senão a média do período, senão o intervalo fixo.
 * `active` são os cronômetros em andamento ({ sleep: { startAt } }): o bebê
 * dormindo depois da mamada puxa para o padrão das mamadas "de dormir".
 */
export function feedTargetAt(profile, events, { now = Date.now(), active = null } = {}) {
  if (profile?.settings?.feedMode === 'intervalo') return nextFeedAt(profile, events);
  const ultima = lastEvent(events || [], 'feed');
  if (!ultima) return null;
  const tz = profile?.settings?.reminders?.tzOffsetMin ?? -180;
  const dormindo = dormiuDesdeMamada(events, ultima, { now, sonoAtivoDesde: active?.sleep?.startAt ?? null });
  const k = intervaloMamadaPorHorario(events, { ref: ultima.at, now, tzOffsetMin: tz, dormindo });
  if (k) return ultima.at + k.min * MS_MIN;
  const intervalo = recentFeedIntervalMin(profile, events, { now, periodo: periodoDe(ultima.at, tz) });
  if (intervalo == null) return nextFeedAt(profile, events);
  return ultima.at + intervalo * MS_MIN;
}

/* ------------------------------------------------------------ horários locais
 * O servidor roda em UTC; idade e horários dos avisos são no fuso da família
 * (Brasil = -180 min). Convertidos sem depender de libs.
 */
function partesLocais(now, tzOffsetMin) {
  const d = new Date(now + tzOffsetMin * MS_MIN);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), da: d.getUTCDate() };
}

export const REMINDERS_PADRAO = {
  tzOffsetMin: -180, // Brasil (sem horário de verão)
};

/** Idade em dias completos no fuso da família, ou null sem data de nascimento. */
export function idadeDias(birth, now, tzOffsetMin = -180) {
  if (!birth || !/^\d{4}-\d{2}-\d{2}$/.test(String(birth))) return null;
  const [y, m, d] = String(birth).split('-').map(Number);
  const nasc = Date.UTC(y, m - 1, d);
  const { y: yy, mo, da } = partesLocais(now, tzOffsetMin);
  const hoje = Date.UTC(yy, mo, da);
  const dias = Math.round((hoje - nasc) / (24 * MS_HOUR));
  return dias >= 0 ? dias : null;
}

/** "HH:MM" no fuso da família. */
export function horaLocal(ts, tzOffsetMin = -180) {
  const d = new Date(ts + tzOffsetMin * MS_MIN);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** Próxima soneca prevista (início da janela), como a Home mostra — ou null. */
export function napTarget(profile, events, { now = Date.now(), active = null } = {}) {
  if (active && active.sleep) return null; // já está dormindo
  const tz = profile?.settings?.reminders?.tzOffsetMin ?? -180;
  const ultimoSono = lastEvent(events || [], 'sleep', (e) => e.endAt);
  if (!ultimoSono) return null;
  const dias = idadeDias(profile?.baby?.birth, now, tz);
  const nap = proximaSoneca(events, { ref: now, dias, tzOffsetMin: tz, wake: ultimoSono.endAt });
  return nap ? { at: nap.start, wake: ultimoSono.endAt } : null;
}

/** Quanto antes da mamada/soneca prevista o aviso sai. */
export const ANTECEDENCIA_MIN = 10;
/** Salto: avisa de dia, uma vez, nos primeiros dias da janela (o cron pode falhar num dia). */
const SALTO_DIAS_TOLERANCIA = 3;
const SALTO_HORA_DE = 9;
const SALTO_HORA_ATE = 21;

/**
 * Avisos vencendo em `now`. São só três tipos — cada aparelho escolhe quais
 * recebe em Alertas (`pref` diz qual checkbox vale):
 *
 *   - 'previsao': mamada e soneca previstas, ANTECEDENCIA_MIN antes;
 *   - 'salto':    começou um período de salto de desenvolvimento;
 *   - ('inicio', aviso de que alguém começou uma mamada/soneca, sai do /api/sync
 *     na hora em que acontece, não daqui).
 *
 * A `key` é estável para o servidor enviar uma vez só: a da mamada é amarrada
 * à última mamada (não ao horário previsto, que oscila um pouco a cada rodada
 * conforme o histórico envelhece) e a da soneca ao último acordar.
 *
 * Retorna [{ kind, pref, key, message, at }]. O título (com o nome do bebê) é
 * montado por quem envia. `active` são os cronômetros em andamento da família
 * ({ feed, sleep, burp }): mamando agora não avisa mamada; dormindo, não avisa soneca.
 */
export function dueReminders(profile, events, {
  now = Date.now(),
  maxLateMs = 45 * MS_MIN,
  active = null,
} = {}) {
  const evs = Array.isArray(events) ? events : [];
  const tz = profile?.settings?.reminders?.tzOffsetMin ?? REMINDERS_PADRAO.tzOffsetMin;
  const out = [];
  const antes = ANTECEDENCIA_MIN * MS_MIN;
  // Vence a partir de 10 min antes do alvo; depois de muito atrasado, desiste
  // (o servidor pode ter ficado fora do ar e não deve despejar avisos velhos).
  const vence = (alvo) => alvo != null && now >= alvo - antes && now <= alvo + maxLateMs;
  const texto = (alvo, quando, agora) => {
    const falta = Math.round((alvo - now) / MS_MIN);
    return falta >= 1 ? `${quando} em ~${falta} min (${horaLocal(alvo, tz)})` : `${agora} (prevista ${horaLocal(alvo, tz)})`;
  };

  const ultimaMamada = lastEvent(evs, 'feed');
  const mamada = active && active.feed ? null : feedTargetAt(profile, evs, { now, active });
  if (ultimaMamada && vence(mamada)) {
    out.push({
      kind: 'feed', pref: 'previsao', key: `feed:${ultimaMamada.id || ultimaMamada.at}`,
      message: texto(mamada, '🍼 Próxima mamada', '🍼 Hora da mamada'), at: mamada,
    });
  }

  const soneca = active && active.feed ? null : napTarget(profile, evs, { now, active });
  if (soneca && vence(soneca.at)) {
    out.push({
      kind: 'nap', pref: 'previsao', key: `nap:${soneca.wake}`,
      message: texto(soneca.at, '🌙 Próxima soneca', '🌙 Hora da soneca'), at: soneca.at,
    });
  }

  const dias = idadeDias(profile?.baby?.birth, now, tz);
  const hora = new Date(now + tz * MS_MIN).getUTCHours();
  if (dias != null && hora >= SALTO_HORA_DE && hora < SALTO_HORA_ATE) {
    const salto = SALTOS.find((x) => dias >= x.de && dias < x.de + SALTO_DIAS_TOLERANCIA);
    if (salto) {
      out.push({
        kind: 'salto', pref: 'salto', key: `salto:${salto.id}`,
        message: `✨ Começando um período de salto (${salto.semanas}): ${salto.titulo}. Veja o Guia em Evolução.`,
        at: now,
      });
    }
  }

  return out.sort((a, b) => a.at - b.at);
}

/** Texto do push de sono profundo (cron e /api/sono). */
export function mensagemSono(inicio, now = Date.now()) {
  return `😴 Dormindo há ${Math.round((now - inicio) / MS_MIN)} min: já deve estar no sono profundo.`;
}

/** Depois de quanto atraso o aviso de sono desiste (o despertador pode falhar). */
const SONO_ATRASO_MAX_MIN = 20;

/**
 * Aviso de sono profundo: com uma soneca rodando (`active.sleep.startAt`), para
 * cada quantidade de minutos escolhida pelos aparelhos (`minutos`), vence quando
 * o sono passa desses minutos. Recém-nascidos entram no sono pelo sono ativo
 * (leve) e só chegam ao sono quieto (profundo) depois de uns 20 min; o ciclo
 * todo dura 30–50 min. Por isso o padrão é 25 min.
 *
 * Retorna [{ kind:'sono', pref:'sono', sonoMin, key, message, at }]. A `key` amarra
 * ao início do sono e aos minutos, para sair uma vez só por soneca.
 */
export function sonoProfundoDue(active, minutos, { now = Date.now() } = {}) {
  const inicio = active?.sleep?.startAt;
  if (!inicio || !Array.isArray(minutos)) return [];
  const out = [];
  for (const min of minutos) {
    const alvo = inicio + min * MS_MIN;
    if (now < alvo || now > alvo + SONO_ATRASO_MAX_MIN * MS_MIN) continue;
    out.push({
      kind: 'sono', pref: 'sono', sonoMin: min, key: `sono:${inicio}:${min}`,
      message: mensagemSono(inicio, now),
      at: alvo,
    });
  }
  return out;
}
