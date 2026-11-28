/**
 * Previsão por HORÁRIO DO DIA (puro, sem DOM/estado): usado pelo app (store.js)
 * e pelo robô do servidor (lib/agenda-core.mjs), para os dois preverem igual.
 *
 * A ideia: o bebê repete o dia. A mamada das 20h é a da rotina do sono e
 * segura até ~2h; a das 2h~3h vai até ~5h~6h; à tarde elas vêm em cacho. Uma
 * média por período ("noite" 18–24h) mistura tudo isso e erra feio justo
 * na mamada que mais importa. Então, para prever o que vem depois de um evento
 * às HH:MM, olhamos o que aconteceu depois dos eventos parecidos dos últimos
 * dias, dando mais peso a:
 *   - quem aconteceu perto do mesmo horário (núcleo gaussiano, σ = 1h, com a
 *     distância medida no relógio de 24h, então 23h30 fica perto de 0h30);
 *   - quem é mais recente (o peso cai pela metade a cada 7 dias);
 *   - na mamada, quem estava no mesmo estado: se o bebê pegou no sono depois
 *     da mamada, valem mais as mamadas depois das quais ele também dormiu
 *     (é isso que separa a mamada de cacho das 19h da mamada de dormir das 20h).
 * O resultado é a mediana ponderada (resistente a um dia atípico).
 *
 * Validado contra o histórico real (backtest nas mamadas dos últimos 14 dias,
 * prevendo cada uma só com o que veio antes): o erro médio caiu de ~64 para
 * ~38 min no geral, e de ~136 para ~50 min nas mamadas das 18h–23h.
 */

export const MS_MIN = 60000;
export const MS_HOUR = 3600000;
const MS_DIA = 24 * MS_HOUR;

export const PREVISAO = {
  sigmaHoras: 1,          // largura do "perto do mesmo horário"
  meiaVidaDias: 7,        // recência: peso cai pela metade a cada 7 dias
  dias: 21,               // olha até 3 semanas para trás
  pesoMinimo: 3,          // ~3 eventos no horário para confiar (senão, cai no fallback)
  pesoOutroEstado: 0.3,   // mamada em outro estado (dormiu × acordado) vale menos
  topUpMin: 30,           // mamada que começa até 30 min do fim da anterior é a mesma sessão
  dormiuAteMin: 30,       // "dormiu depois da mamada": pegou no sono até 30 min após o fim
};

/** Hora do dia (0–24, fracionária). Com `tzOffsetMin`, no fuso dado; sem, no fuso do aparelho. */
export function horaDoDia(ts, tzOffsetMin) {
  if (tzOffsetMin == null) {
    const d = new Date(ts);
    return d.getHours() + d.getMinutes() / 60;
  }
  const d = new Date(ts + tzOffsetMin * MS_MIN);
  return d.getUTCHours() + d.getUTCMinutes() / 60;
}

/** Distância entre duas horas no relógio de 24h (0–12). */
export function distanciaHoras(a, b) {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
}

/** Mediana ponderada de [{ v, w }]. */
export function medianaPonderada(itens) {
  const s = itens.filter((x) => x.w > 0).sort((a, b) => a.v - b.v);
  const total = s.reduce((t, x) => t + x.w, 0);
  if (!total) return null;
  let acc = 0;
  for (const x of s) {
    acc += x.w;
    if (acc >= total / 2) return x.v;
  }
  return s[s.length - 1].v;
}

const vivos = (events, type) => (events || [])
  .filter((e) => e && !e.deleted && e.type === type)
  .sort((a, b) => a.at - b.at);

/** Sonos concluídos, com sobreposições (registro duplicado em 2 celulares) fundidas. */
function sonosFundidos(events) {
  const out = [];
  for (const s of vivos(events, 'sleep')) {
    if (!s.endAt) continue;
    const ant = out[out.length - 1];
    if (ant && s.at <= ant.endAt) ant.endAt = Math.max(ant.endAt, s.endAt);
    else out.push({ at: s.at, endAt: s.endAt });
  }
  return out;
}

/** O bebê pegou no sono logo depois desta mamada? */
function dormiuDepois(mamada, sonos, p = PREVISAO) {
  const fim = mamada.endAt || mamada.at;
  return sonos.some((s) => s.at >= mamada.at - 15 * MS_MIN && s.at <= fim + p.dormiuAteMin * MS_MIN);
}

/**
 * Amostras de mamada: para cada mamada, quanto tempo (início a início) até a
 * próxima mamada de verdade — pulando os "complementos" que começam até 30 min
 * depois do fim dela. [{ at, hora, min, dormiu }]
 */
export function amostrasMamada(events, { now = Date.now(), tzOffsetMin, p = PREVISAO } = {}) {
  const desde = now - p.dias * MS_DIA;
  const mam = vivos(events, 'feed').filter((e) => e.at >= desde - MS_DIA && e.at <= now);
  const sonos = sonosFundidos(events);
  const out = [];
  for (let i = 0; i < mam.length - 1; i += 1) {
    const a = mam[i];
    if (a.at < desde) continue;
    const fim = a.endAt || a.at;
    let j = i + 1;
    while (j < mam.length && mam[j].at - fim < p.topUpMin * MS_MIN) j += 1;
    if (j >= mam.length) break;
    const min = (mam[j].at - a.at) / MS_MIN;
    if (min < 30 || min > 12 * 60) continue; // lixo / dia sem registro
    out.push({ at: a.at, hora: horaDoDia(a.at, tzOffsetMin), min, dormiu: dormiuDepois(a, sonos, p) });
  }
  return out;
}

/**
 * Intervalo previsto (min, início a início) depois de uma mamada que começou em
 * `ref`, pelo que costuma acontecer nesse horário. `dormindo` = o bebê pegou no
 * sono depois dela (true/false), ou null quando não se sabe (projeções futuras).
 * Devolve { min, n, peso, hora } — ou null se ainda não há histórico no horário.
 */
export function intervaloMamadaPorHorario(events, {
  ref, now = Date.now(), tzOffsetMin, dormindo = null, p = PREVISAO,
} = {}) {
  const hora = horaDoDia(ref, tzOffsetMin);
  const itens = []; let peso = 0;
  for (const s of amostrasMamada(events, { now, tzOffsetMin, p })) {
    const wh = Math.exp(-0.5 * (distanciaHoras(s.hora, hora) / p.sigmaHoras) ** 2);
    const we = dormindo == null || s.dormiu === dormindo ? 1 : p.pesoOutroEstado;
    const wr = 0.5 ** ((now - s.at) / MS_DIA / p.meiaVidaDias);
    const w = wh * we * wr;
    if (w < 1e-3) continue;
    itens.push({ v: s.min, w });
    peso += wh * we;
  }
  if (peso < p.pesoMinimo) return null;
  return { min: Math.round(medianaPonderada(itens)), n: itens.length, peso, hora };
}

/**
 * O bebê está dormindo DEPOIS da última mamada? Olha o cronômetro de sono em
 * andamento (`sonoAtivoDesde`) e os sonos já registrados. true/false.
 */
export function dormiuDesdeMamada(events, ultima, { now = Date.now(), sonoAtivoDesde = null } = {}) {
  if (!ultima) return false;
  const inicio = ultima.at - 15 * MS_MIN;
  if (sonoAtivoDesde != null) return sonoAtivoDesde >= inicio;
  // sem cronômetro: só conta um sono registrado que ainda cobre "agora"
  return vivos(events, 'sleep').some((s) => s.at >= inicio && s.at <= now && s.endAt && s.endAt > now);
}

/**
 * Amostras de vigília: para cada acordar, quanto tempo acordado até o próximo
 * sono. [{ at (o acordar), hora, min }]
 */
export function amostrasVigilia(events, { now = Date.now(), tzOffsetMin, p = PREVISAO } = {}) {
  const desde = now - p.dias * MS_DIA;
  const sonos = sonosFundidos(events).filter((s) => s.at <= now);
  const out = [];
  for (let i = 1; i < sonos.length; i += 1) {
    const ant = sonos[i - 1];
    if (ant.endAt < desde) continue;
    const min = (sonos[i].at - ant.endAt) / MS_MIN;
    if (min < 20 || min > 8 * 60) continue; // descarta lixo e vigília de dia inteiro
    out.push({ at: ant.endAt, hora: horaDoDia(ant.endAt, tzOffsetMin), min });
  }
  return out;
}

/**
 * Tempo acordado previsto (min) para quem acordou em `wake`, pelo que costuma
 * acontecer nesse horário. { min, n, peso, hora } — ou null sem histórico.
 */
export function vigiliaPorHorario(events, { wake, now = Date.now(), tzOffsetMin, p = PREVISAO } = {}) {
  const hora = horaDoDia(wake, tzOffsetMin);
  const itens = []; let peso = 0;
  for (const s of amostrasVigilia(events, { now, tzOffsetMin, p })) {
    const wh = Math.exp(-0.5 * (distanciaHoras(s.hora, hora) / p.sigmaHoras) ** 2);
    const wr = 0.5 ** ((now - s.at) / MS_DIA / p.meiaVidaDias);
    const w = wh * wr;
    if (w < 1e-3) continue;
    itens.push({ v: s.min, w });
    peso += wh;
  }
  if (peso < p.pesoMinimo) return null;
  return { min: Math.round(medianaPonderada(itens)), n: itens.length, peso, hora };
}
