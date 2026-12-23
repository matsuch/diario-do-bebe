/** Rotina do Bebê — telas, interações e avisos. */
import * as S from './store.js';
import { MS_MIN, MS_HOUR, state } from './store.js';
import {
  countdown, describeFeed, fmtAge, fmtDate, fmtDateTime, fmtGap, fmtMin, fmtTime,
  fromLocalInput, pad, SIDE_LABEL, toLocalInput,
} from './format.js';
import * as CRESC from './crescimento.js';
import * as GUIA from './fases.js';
import * as PUSH from './push.js';
import * as SYNC from './sync.js';
import { MUSICAS, MOMENTOS } from './musicas.js';
import * as VAC from './vacinas.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const TITULOS = {
  agora: 'Início',
  remedios: 'Alertas',
  evolucao: 'Evolução',
  atividades: 'Músicas',
  ajustes: 'Ajustes',
};

const BURP_TARGET_MIN = 20; // meta do cronômetro de arroto

let viewAtual = 'agora';
let viewAntesAjustes = 'agora'; // para o "‹ Voltar" dos Ajustes
let evoAba = 'guia'; // sub-aba da Evolução: 'guia' (padrão), 'registro' ou 'diario'
let diaDiario = 0; // 0 = hoje, -1 = ontem...
let burpAvisado = false; // já avisou que a meta de arroto foi atingida?

/* ================================================================ utilidades */

/**
 * Aviso curto no rodapé. Com `desfazer`, ganha um botão "Desfazer" e fica um
 * pouco mais na tela — é ele que substitui o "Tem certeza?" ao apagar.
 */
function toast(msg, desfazer = null) {
  const caixa = $('#toast');
  const botao = $('#toastAcao');
  $('#toastMsg').textContent = msg;
  botao.hidden = !desfazer;
  botao.onclick = null;
  if (desfazer) {
    botao.textContent = 'Desfazer';
    botao.onclick = () => {
      caixa.hidden = true;
      clearTimeout(toast.t);
      desfazer();
      vibrar();
    };
  }
  caixa.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { caixa.hidden = true; }, desfazer ? 5000 : 2600);
}

/** Apaga um registro já salvo, com "Desfazer" no aviso (sem caixa de confirmação). */
function apagarRegistro(ev, msg = 'Registro apagado') {
  S.removeEvent(ev.id);
  closeSheet();
  toast(msg, () => S.restoreEvent(ev.id));
}

/** Cancela um cronômetro em andamento, também com "Desfazer". */
function cancelarAndamento(tipo, msg = 'Cronômetro cancelado') {
  const copia = S.cancelOngoing(tipo);
  if (tipo === 'burp') burpAvisado = false;
  closeSheet();
  toast(msg, () => {
    if (!S.restoreOngoing(tipo, copia)) toast('Outro cronômetro já começou; não deu para desfazer');
  });
}

/** "acordado"/"acordada" conforme o sexo informado nos Ajustes. */
function gen(masc, fem) {
  return state.baby.sex === 'female' ? fem : masc;
}

function el(tag, className, html) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html != null) node.innerHTML = html;
  return node;
}

function vibrar(ms = 12) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

/**
 * "por Ana" — só quando o cronômetro foi começado no OUTRO celular. No aparelho
 * de quem começou não faz sentido (a pessoa sabe que foi ela), e sem apelido
 * configurado a gente não inventa nome.
 */
function autorAndamento(v) {
  const nome = String(v?.by || '').trim();
  if (!nome || nome === S.deviceName()) return '';
  return `por ${nome}`;
}

/** Junta pedaços de subtítulo pulando os vazios. */
function juntar(...partes) {
  return partes.filter(Boolean).join(' · ');
}

function openSheet(titulo, conteudo) {
  $('#sheetTitle').textContent = titulo;
  const body = $('#sheetBody');
  body.innerHTML = '';
  body.append(conteudo);
  $('#sheetBackdrop').hidden = false;
}

function closeSheet() {
  $('#sheetBackdrop').hidden = true;
}

async function copiar(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    toast('Copiado!');
  } catch {
    const ta = el('textarea');
    ta.value = texto;
    ta.className = 'field';
    openSheet('Copie o texto', ta);
    ta.select();
  }
}

/* ================================================================ navegação */

function irPara(view) {
  // A Evolução sempre abre no Guia (o texto explicativo); os registros ficam na outra aba.
  if (view === 'evolucao' && viewAtual !== 'evolucao') evoAba = 'guia';
  if (view === 'ajustes' && viewAtual !== 'ajustes') viewAntesAjustes = viewAtual;
  viewAtual = view;
  $$('.view').forEach((v) => { v.hidden = v.id !== `view-${view}`; });
  $$('.tab').forEach((t) => {
    const ativa = t.dataset.view === view;
    t.classList.toggle('is-active', ativa);
    if (ativa) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  // Ajustes saiu da tabbar e virou a engrenagem do topo: ela é quem marca a view.
  $('#btnAjustes').classList.toggle('is-on', view === 'ajustes');
  // A barra de registro só aparece no Início.
  $('#dock').hidden = view !== 'agora';
  document.body.classList.toggle('com-dock', view === 'agora');
  $('#topTitle').textContent = TITULOS[view];
  window.scrollTo({ top: 0 });
  render();
  if (view === 'remedios') { renderPushTipos(); renderPush(); }
}

/* ================================================================ AGORA */

/**
 * Linha do card "Próximos" (mamada, soneca, alerta): o que é, uma frase em
 * português simples e, à direita, o horário com a contagem. Só informa: as
 * ações moram na barra de registro, para um toque sem querer não iniciar nada.
 */
function linhaProxima({ emoji, tint, titulo, sub, at, quando, estado = '', onClick = null }) {
  const linha = el(onClick ? 'button' : 'div', `prox${estado ? ` ${estado}` : ''}`);
  if (onClick) { linha.type = 'button'; linha.addEventListener('click', onClick); }
  linha.append(el('div', `chip tint-${tint}`, emoji));
  const corpo = el('div', 'prox-b');
  corpo.append(el('b', null, titulo), el('span', null, sub));
  linha.append(corpo);
  const direita = el('div', 'prox-when');
  const info = at ? countdown(at) : null;
  direita.append(el('b', null, quando ?? (at ? `~${fmtTime(at)}` : '')));
  if (info) direita.append(el('span', null, info.label));
  linha.append(direita);
  return linha;
}

/** Card com o cronômetro de arroto, no topo do Agora enquanto está ativo. */
function cardArroto() {
  const b = state.activeBurp;
  const decorrido = Date.now() - b.startAt;
  const min = Math.floor(decorrido / MS_MIN);
  const seg = Math.floor(decorrido / 1000) % 60;
  const atingiu = min >= BURP_TARGET_MIN;

  const card = el('div', 'card timer-card');
  if (atingiu) card.classList.add('is-done');
  card.append(el('p', 'muted', juntar(`Arroto · começou ${fmtTime(b.startAt)}`, `meta ${BURP_TARGET_MIN} min`, autorAndamento(b))));
  card.append(el('div', 'timer', `${pad(min)}:${pad(seg)}`));
  card.append(el('p', atingiu ? 'burp-meta is-done' : 'burp-meta',
    atingiu ? '✅ Meta de 20 min atingida' : `Faltam ${fmtMin(BURP_TARGET_MIN - min)}`));

  const fim = el('button', 'btn btn-primary block', 'Finalizar arroto');
  fim.type = 'button';
  fim.addEventListener('click', () => {
    const ev = S.finishBurp();
    burpAvisado = false;
    vibrar();
    if (ev) toast(`Arroto de ${fmtMin(ev.durationMin)} registrado`);
  });
  const cancelar = el('button', 'link-btn', 'Cancelar arroto');
  cancelar.type = 'button';
  cancelar.addEventListener('click', () => cancelarAndamento('burp', 'Arroto cancelado'));
  card.append(fim, cancelar);
  return card;
}

/** Duração longa como H:MM (para o sono). */
function fmtHM(ms) {
  const totalMin = Math.floor(ms / MS_MIN);
  return `${Math.floor(totalMin / 60)}:${pad(totalMin % 60)}`;
}

/** Cronômetro da mamada: MM:SS na primeira hora, depois H:MM:SS. */
function fmtCrono(ms) {
  const seg = Math.floor(ms / 1000);
  const h = Math.floor(seg / 3600);
  const m = Math.floor(seg / 60) % 60;
  return h ? `${h}:${pad(m)}:${pad(seg % 60)}` : `${pad(m)}:${pad(seg % 60)}`;
}

/** Começa uma mamada aqui mesmo na Home, já no lado sugerido (o oposto da última). */
function iniciarMamada() {
  if (state.activeFeed) return;
  const sugerido = S.nextSide();
  S.startFeed(sugerido || 'E');
  vibrar();
  // O cronômetro e os lados ficam no topo: sobe a tela até eles.
  window.scrollTo({ top: 0, behavior: 'smooth' });
  toast(sugerido ? `Mamada iniciada no lado ${SIDE_LABEL[sugerido]}` : 'Mamada iniciada');
}

/** Encerra a mamada em andamento (botão da barra de registro). */
function finalizarMamada() {
  const ev = S.finishFeed();
  vibrar();
  if (ev) toast(`Mamada de ${fmtMin(ev.durationMin)} registrada`);
}

/**
 * Card da mamada em andamento: o cronômetro está no centro do relógio e o
 * "Finalizar" na barra de registro; aqui ficam os lados (com o tempo de cada
 * um), a relactação (só se foi usada nas últimas 2 semanas) e o cancelar.
 */
function cardMamadaAtiva() {
  const f = state.activeFeed;
  const minPorLado = {};
  f.segments.forEach((s) => { minPorLado[s.side] = (minPorLado[s.side] || 0) + s.ms; });
  minPorLado[f.side] = (minPorLado[f.side] || 0) + (Date.now() - f.segStart);

  const card = el('div', 'card timer-card feed-card');
  card.append(el('p', 'muted small', juntar('Toque no lado em que está mamando', autorAndamento(f))));

  const lados = el('div', 'side-row');
  ['E', 'D'].forEach((side) => {
    const b = el('button', `side-btn${f.side === side ? ' is-active' : ''}`);
    b.type = 'button'; b.dataset.side = side;
    b.setAttribute('aria-pressed', f.side === side ? 'true' : 'false');
    const min = minPorLado[side] ? Math.round(minPorLado[side] / MS_MIN) : 0;
    b.innerHTML = `${side === 'E' ? 'Esquerdo' : 'Direito'}<span class="side-min">${min} min</span>`;
    b.addEventListener('click', () => { vibrar(); S.switchSide(side); });
    lados.append(b);
  });
  card.append(lados);

  if (f.relactation || S.usouRelactacao()) {
    const sw = el('label', 'switch');
    const chk = el('input'); chk.type = 'checkbox'; chk.checked = !!f.relactation;
    chk.addEventListener('change', () => S.setFeedRelactation(chk.checked));
    sw.append(el('span', null, 'Relactação'), chk);
    card.append(sw);
  }

  const cancelar = el('button', 'link-btn', 'Cancelar mamada');
  cancelar.type = 'button';
  cancelar.addEventListener('click', () => cancelarAndamento('feed', 'Mamada cancelada'));
  card.append(cancelar);
  return card;
}

/** Alerta na Home: bebê com risco de ficar irritado/chorando (só dados já registrados). */
function cardIrritacao() {
  const r = S.fussRisk();
  if (!r) return null;
  const card = el('div', `next ${r.level === 'alto' ? 'is-late' : 'is-due'}`);
  card.append(el('div', 'emoji', r.level === 'alto' ? '😭' : '😣'));
  const corpo = el('div', 'next-body');
  corpo.append(
    el('div', 'next-title', r.level === 'alto' ? 'Risco alto de choro' : gen('Pode ficar irritado', 'Pode ficar irritada')),
    el('div', 'next-sub', r.motivos.join(' · ')),
  );
  card.append(corpo);
  return card;
}

/** "1h10" / "45 min" para o texto da janela de sono. */
function fmtJanela(min) {
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h}h${pad(m)}` : `${h}h`;
}

/** Linha da próxima soneca (quando acordado), em português simples. */
function linhaSoneca() {
  const nap = S.nextNap();
  if (!nap) return null;
  const agora = Date.now();
  const acordado = `${gen('acordado', 'acordada')} há ${fmtGap(agora - nap.wake)}`;
  const w = nap.window;
  const base = { emoji: '🌙', tint: 'sleep' };
  if (agora < nap.start) {
    return linhaProxima({
      ...base, titulo: 'Próxima soneca', at: nap.start,
      sub: `${acordado} · costuma aguentar ${fmtJanela(w.min)} a ${fmtJanela(w.max)} ${gen('acordado', 'acordada')}`,
    });
  }
  if (agora < nap.end) {
    return linhaProxima({
      ...base, titulo: 'Hora da soneca', quando: 'agora', estado: 'is-due',
      sub: `${acordado} · bom momento até ~${fmtTime(nap.end)}`,
    });
  }
  return linhaProxima({
    ...base, titulo: 'Passou da hora da soneca', quando: `+${fmtGap(agora - nap.end)}`, estado: 'is-late',
    sub: `${acordado} · pode estar ${gen('cansado', 'cansada')}`,
  });
}

/** Barra "sono do dia vs. recomendado para a idade". */
function renderSleepBar(container, ref = new Date()) {
  container.innerHTML = '';
  const min = S.daySummary(ref).minutosDormindo;
  const rec = S.recommendedSleepH();
  const alvoMin = rec.min * 60;
  const frac = Math.min(1, alvoMin ? min / alvoMin : 0);
  const atingiu = min >= alvoMin;

  const card = el('div', 'card sleepbar');
  const topo = el('div', 'sleepbar-top');
  topo.append(
    el('span', null, '😴 Sono do dia'),
    el('strong', null, `${fmtMin(min)} <span class="muted">/ ~${rec.min}–${rec.max}h</span>`),
  );
  card.append(topo);
  const trilho = el('div', 'sleepbar-track');
  const barra = el('div', `sleepbar-fill${atingiu ? ' is-done' : ''}`);
  barra.style.width = `${Math.round(frac * 100)}%`;
  trilho.append(barra);
  card.append(trilho);
  container.append(card);
}

/** O evento em destaque no centro do herói: o próximo mais relevante. */
function heroFoco() {
  // Em andamento, o centro do relógio É o cronômetro (sem repetir num card).
  // `sub` troca a linha de baixo (o horário) por "desde 14:58 · por Ana".
  const f = state.activeFeed;
  if (f) {
    return {
      label: `Mamando · ${SIDE_LABEL[f.side] || ''}`.trim(), big: fmtCrono(Date.now() - f.startAt), tone: 'lamp',
      sub: juntar(`desde ${fmtTime(f.startAt)}`, autorAndamento(f)),
    };
  }
  const s = state.activeSleep;
  if (s) {
    return {
      label: 'Dormindo', big: fmtHM(Date.now() - s.startAt), tone: 'sleep', at: s.startAt,
      sub: juntar(`desde ${fmtTime(s.startAt)}`, autorAndamento(s)),
    };
  }
  const cand = [];
  const feed = S.feedTargetAt();
  if (feed) cand.push({ at: feed, label: 'Próxima mamada', tone: 'lamp' });
  const nap = S.nextNap();
  if (nap) cand.push({ at: nap.start, label: 'Próxima soneca', tone: 'sleep' });
  if (!cand.length) return { label: 'Vamos começar', big: 'registre', tone: 'sleep' };
  cand.sort((a, b) => a.at - b.at);
  const c = cand[0];
  const info = countdown(c.at);
  const big = info.state === 'due' ? 'agora' : info.state === 'late' ? 'atrasada' : info.label;
  return { label: c.label, big, tone: c.tone, at: c.at };
}

/* ---------- Herói: timeline circular de 24h (SVG) ----------
 * Geometria fixa; a estrutura é montada uma vez e o tick só reposiciona o
 * marcador de "agora" e reescreve o texto central — assim as animações de
 * entrada não se repetem a cada segundo. Toda a lógica de dados/estados
 * (heroFoco, sono, mamadas, marcador de agora) é preservada. */
const HERO_NS = 'http://www.w3.org/2000/svg';
/**
 * Geometria da órbita: 24h = 360°, cada minuto vira um ângulo proporcional.
 * A trilha de fundo e os períodos usam o MESMO raio e a MESMA espessura — o
 * sono preenche o próprio traço do dia, em vez de flutuar sobre uma linha fina.
 */
const HERO = {
  vb: 280, cx: 140, cy: 140,
  R: 88,           // linha central da órbita
  faixa: 12,       // espessura da trilha das 24h (períodos acordada)
  faixaSono: 15,   // períodos de sono: preenchem a trilha e ficam mais grossos
  rMarca: 16,      // marcador principal (mamada) — ~36px em tela
  rMarcaMin: 9.5,  // marcadores secundários (acordou / arroto)
};
HERO.rLabel = HERO.R + HERO.rMarca + 8;

/**
 * Céu de fundo da órbita: estrelinhas que acendem e apagam. Posições fixas
 * (gerador com semente), só onde NÃO atrapalham a leitura: dentro do anel,
 * fora do bloco de texto central, e nos cantos além dos horários.
 */
function heroCeu() {
  const g = svgEl('g', { class: 'hero-stars', 'aria-hidden': 'true' });
  let seed = 20260507;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const { cx, cy, R, faixaSono, rMarca } = HERO;
  const rInterno = R - faixaSono / 2 - rMarca - 2;     // limite interno livre dos marcadores
  const livre = (dx, dy) => {
    const r = Math.hypot(dx, dy);
    if (r < rInterno) return !(Math.abs(dx) < 72 && Math.abs(dy) < 30) && r > 18; // fora do texto
    return Math.abs(dx) > 78 && Math.abs(dy) > 78 && r > 128;                      // cantos
  };
  let n = 0;
  for (let guard = 0; n < 30 && guard < 600; guard += 1) {
    const dx = (rnd() * 2 - 1) * 148; const dy = (rnd() * 2 - 1) * 148;
    if (!livre(dx, dy)) continue;
    const brilho = rnd() < 0.2;                          // algumas viram "faíscas" de 4 pontas
    const tam = brilho ? 2.1 + rnd() * 1.1 : 0.5 + rnd() * 0.8;
    const st = { class: `hero-star${brilho ? ' is-spark' : ''}`, style: `--d:${(2.6 + rnd() * 3.6).toFixed(2)}s;--dl:-${(rnd() * 6).toFixed(2)}s` };
    const x = cx + dx; const y = cy + dy;
    g.append(brilho
      ? svgEl('path', { ...st, d: `M${x} ${y - tam}Q${x} ${y} ${x + tam} ${y}Q${x} ${y} ${x} ${y + tam}Q${x} ${y} ${x - tam} ${y}Q${x} ${y} ${x} ${y - tam}Z` })
      : svgEl('circle', { ...st, cx: x, cy: y, r: tam }));
    n += 1;
  }
  return g;
}

function svgEl(tag, attrs = {}) {
  const e = document.createElementNS(HERO_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
function heroPonto(raio, deg) {
  const a = (deg * Math.PI) / 180;
  return [HERO.cx + raio * Math.cos(a), HERO.cy + raio * Math.sin(a)];
}
function heroAng(t, inicio) { return ((t - inicio) / (24 * MS_HOUR)) * 360 - 90; }

/** Path de um arco da órbita entre dois ângulos (graus). */
function heroArcoD(a1, a2, raio) {
  const [x1, y1] = heroPonto(raio, a1); const [x2, y2] = heroPonto(raio, a2);
  return `M ${x1} ${y1} A ${raio} ${raio} 0 ${a2 - a1 > 180 ? 1 : 0} 1 ${x2} ${y2}`;
}

/**
 * Âncora do rótulo conforme o quadrante: nas laterais o texto "sai" da órbita
 * (start/end) e no topo/base fica centrado — assim ele acompanha o círculo.
 */
function heroAnchor(deg) {
  const ux = Math.cos((deg * Math.PI) / 180);
  if (ux > 0.3) return 'start';
  if (ux < -0.3) return 'end';
  return 'middle';
}

/** Mantém só itens separados por `minGap` graus (recebe ordenado por prioridade). */
function heroSepara(itens, minGap) {
  const postos = [];
  for (const it of itens) {
    const livre = postos.every((p) => {
      const d = Math.abs(p.deg - it.deg) % 360;
      return Math.min(d, 360 - d) >= minGap;
    });
    if (livre) postos.push(it);
  }
  return postos;
}

/* ---------- ícones (caixa ~14 unidades, centrados em 0,0) ---------- */
function icMamadeira() {
  const g = svgEl('g', { class: 'hero-ic' });
  g.append(
    svgEl('rect', { x: -1.9, y: -7.6, width: 3.8, height: 2.7, rx: 1.35 }), // bico
    svgEl('rect', { x: -3.5, y: -5.3, width: 7, height: 1.9, rx: 0.95 }),   // colar
    svgEl('rect', { x: -3.9, y: -3.2, width: 7.8, height: 9.9, rx: 2.7 }),  // corpo
    svgEl('line', { x1: -1.7, y1: -0.2, x2: 1.3, y2: -0.2, class: 'hero-ic-line' }),
    svgEl('line', { x1: -1.7, y1: 2.5, x2: 1.3, y2: 2.5, class: 'hero-ic-line' }),
  );
  return g;
}
function icLua() {
  const g = svgEl('g', { class: 'hero-ic' });
  g.append(svgEl('path', { d: 'M 3.6 -4.8 A 6 6 0 1 0 3.6 4.8 A 5 5 0 1 1 3.6 -4.8 Z' }));
  return g;
}
function icAcordou() {
  const g = svgEl('g', { class: 'hero-ic' });
  g.append(svgEl('circle', { r: 2.9 }));
  for (let i = 0; i < 8; i += 1) {
    const a = (i * 45 * Math.PI) / 180;
    g.append(svgEl('line', {
      x1: Math.cos(a) * 4.7, y1: Math.sin(a) * 4.7,
      x2: Math.cos(a) * 6.5, y2: Math.sin(a) * 6.5, class: 'hero-ic-ray',
    }));
  }
  return g;
}
function icArroto() {
  const g = svgEl('g', { class: 'hero-ic' });
  g.append(
    svgEl('circle', { cx: -2.9, cy: 2.9, r: 1.8 }),
    svgEl('circle', { cx: 0.4, cy: -0.2, r: 2.4 }),
    svgEl('circle', { cx: 3.4, cy: -3.2, r: 1.4 }),
  );
  return g;
}
const HERO_ICONE = { feed: icMamadeira, sleep: icLua, wake: icAcordou, burp: icArroto };

/** Marcador composto (halo + disco + anel + ícone), centrado na linha da órbita. */
function heroMarcador({ tipo, r = HERO.rMarca, escala = 1.2, ghost = false, i = 0 }) {
  const g = svgEl('g', { class: `hero-mark hero-mark--${tipo}${ghost ? ' is-ghost' : ''}`, style: `--i:${i}` });
  g.append(svgEl('circle', { r, class: 'mk-halo' }));
  g.append(svgEl('circle', { r: r * 0.75, class: 'mk-disc' }));
  g.append(svgEl('circle', { r: r * 0.75, class: 'mk-ring' }));
  const ic = (HERO_ICONE[tipo] || icMamadeira)();
  ic.setAttribute('transform', `scale(${escala})`);
  g.append(ic);
  return g;
}

/** Monta o SVG do herói do zero (só quando os dados mudam). */
function montarHero(container, { foco, inicio, fim, feeds, segs, burps, passado = false }) {
  container.innerHTML = '';
  const cor = foco.tone === 'lamp' ? 'var(--accent)' : 'var(--sleep)';
  const { cx, cy, R, faixa, rLabel, vb } = HERO;
  const svg = svgEl('svg', { viewBox: `0 0 ${vb} ${vb}`, class: 'hero-ring is-enter' });

  const defs = svgEl('defs');
  defs.innerHTML = '<linearGradient id="heroSleepGrad" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0" style="stop-color:var(--sleep,#bab4ff);stop-opacity:1"/>'
    + '<stop offset="1" style="stop-color:var(--sleep,#bab4ff);stop-opacity:.9"/></linearGradient>';
  svg.append(defs);

  svg.append(heroCeu()); // estrelinhas ao fundo (atrás da trilha e dos marcadores)

  // trilha das 24h: faixa espessa e contínua (a timeline em si)
  svg.append(svgEl('circle', { cx, cy, r: R, class: 'hero-track' }));

  // micro-partículas de hora, logo fora da faixa
  const rDot = R + HERO.faixaSono / 2 + 4;
  for (let h = 0; h < 24; h += 1) {
    const [x, y] = heroPonto(rDot, (h / 24) * 360 - 90);
    const marco = h % 6 === 0;
    svg.append(svgEl('circle', { cx: x, cy: y, r: marco ? 1.1 : 0.7, class: marco ? 'hero-dot6' : 'hero-dot' }));
  }

  // períodos de sono: preenchem a MESMA faixa (vários intervalos coexistem)
  segs.forEach((seg, i) => {
    const a1 = heroAng(seg.at, inicio); const a2 = heroAng(seg.endAt, inicio);
    if (a2 - a1 < 0.6) return;
    svg.append(svgEl('path', { d: heroArcoD(a1, a2, R), class: 'hero-sleep', style: `--i:${i}` }));
  });

  // sono EM ANDAMENTO: mesmo lavanda, crescendo até "agora" (atualizado no tick),
  // para que "roxo = dormindo" valha também durante a soneca atual.
  const liveArc = state.activeSleep && !passado ? svgEl('path', { class: 'hero-sleep is-live', d: '' }) : null;
  if (liveArc) svg.append(liveArc);

  // eventos pontuais sobre a órbita (prioridade: próximo > mamada > acordou > arroto)
  const marcas = [];
  const focoNoDia = foco.at && foco.at >= inicio && foco.at < fim;
  if (focoNoDia) {
    marcas.push({
      deg: heroAng(foco.at, inicio), t: foco.at, prio: 0, ghost: true,
      tipo: foco.tone === 'lamp' ? 'feed' : 'sleep', r: HERO.rMarca, escala: 1.2,
    });
  }
  feeds.forEach((e) => marcas.push({ deg: heroAng(e.at, inicio), t: e.at, prio: 1, tipo: 'feed', r: HERO.rMarca, escala: 1.2 }));
  segs.forEach((s) => {
    if (s.endAt >= fim - 1000) return; // fim de dia não é "acordou"
    marcas.push({ deg: heroAng(s.endAt, inicio), t: s.endAt, prio: 2, tipo: 'wake', r: HERO.rMarcaMin, escala: 0.75 });
  });
  burps.forEach((e) => marcas.push({ deg: heroAng(e.at, inicio), t: e.at, prio: 3, tipo: 'burp', r: HERO.rMarcaMin, escala: 0.75 }));
  marcas.sort((a, b) => a.prio - b.prio);
  const postas = heroSepara(marcas, 21).sort((a, b) => a.deg - b.deg);
  postas.forEach((m, i) => {
    const [x, y] = heroPonto(R, m.deg);
    const holder = svgEl('g', { transform: `translate(${x} ${y})` });
    holder.append(heroMarcador({ ...m, i }));
    svg.append(holder);
  });

  // horários: sempre atrelados a um evento (marcador ou início de soneca)
  const cands = postas.map((m) => ({ deg: m.deg, t: m.t, prio: m.prio, foco: !!m.ghost }))
    .concat(segs.map((s) => ({ deg: heroAng(s.at, inicio), t: s.at, prio: 5, lead: true })));
  cands.sort((a, b) => a.prio - b.prio);
  heroSepara(cands, 15).forEach((L) => {
    if (L.lead) { // sem marcador: um fio curtinho liga o texto à faixa
      const [g1x, g1y] = heroPonto(R + HERO.faixaSono / 2 + 2, L.deg);
      const [g2x, g2y] = heroPonto(R + HERO.faixaSono / 2 + 8, L.deg);
      svg.append(svgEl('line', { x1: g1x, y1: g1y, x2: g2x, y2: g2y, class: 'hero-lead' }));
    }
    const [lx, ly] = heroPonto(rLabel, L.deg);
    const txt = svgEl('text', {
      x: lx, y: ly, class: `hero-tlabel${L.foco ? ' is-foco' : ''}`,
      'text-anchor': heroAnchor(L.deg), 'dominant-baseline': 'middle',
    });
    txt.textContent = fmtTime(L.t);
    svg.append(txt);
  });

  // Dia que já passou: só a órbita (sem "agora" e sem texto no centro).
  if (passado) {
    container.append(svg);
    container.__nowG = null; container.__tl = null; container.__tb = null; container.__ts = null;
    container.__liveArc = null;
    return;
  }

  // AGORA: cabeçote cruzando a faixa (desenhado no topo e rotacionado no tick)
  const nowG = svgEl('g', { class: 'hero-now-g' });
  const [n1x, n1y] = heroPonto(R - HERO.faixaSono / 2 - 2.5, -90);
  const [n2x, n2y] = heroPonto(R + HERO.faixaSono / 2 + 2.5, -90);
  nowG.append(svgEl('circle', { cx, cy: cy - R, r: 9, class: 'hero-now-pulse' }));
  nowG.append(svgEl('line', { x1: n1x, y1: n1y, x2: n2x, y2: n2y, class: 'hero-now-tick' }));
  nowG.append(svgEl('circle', { cx, cy: cy - R, r: 3.2, class: 'hero-now-dot' }));
  svg.append(nowG);

  // centro (hierarquia: rótulo secundário · número principal · horário secundário)
  const tl = svgEl('text', { x: cx, y: cy - 15, class: 'hero-label', 'text-anchor': 'middle' });
  const tb = svgEl('text', { x: cx, y: cy + 7, class: 'hero-big', 'text-anchor': 'middle', fill: cor });
  const ts = svgEl('text', { x: cx, y: cy + 25, class: 'hero-sub', 'text-anchor': 'middle' });
  svg.append(tl, tb, ts);

  container.append(svg);
  container.__nowG = nowG; container.__tl = tl; container.__tb = tb; container.__ts = ts;
  container.__liveArc = liveArc;
}

/** Atualiza só o que muda a cada segundo (posição do "agora" + centro). */
function atualizarHero(container, { foco, inicio }) {
  if (container.__liveArc && state.activeSleep) {
    const ini = Math.max(state.activeSleep.startAt, inicio);
    const a1 = heroAng(ini, inicio);
    const a2 = Math.max(heroAng(Date.now(), inicio), a1 + 0.8); // sempre visível
    container.__liveArc.setAttribute('d', heroArcoD(a1, a2, HERO.R));
  }
  if (container.__nowG) {
    container.__nowG.setAttribute('transform', `rotate(${heroAng(Date.now(), inicio) + 90} ${HERO.cx} ${HERO.cy})`);
  }
  if (container.__tl) container.__tl.textContent = foco.label;
  if (container.__tb) container.__tb.textContent = foco.big;
  if (container.__ts) container.__ts.textContent = foco.sub ?? (foco.at ? fmtTime(foco.at) : '');
}

/** Herói da Home: timeline circular do dia (o centro mostra o que vem ou o que está rodando). */
function renderHero(container) {
  const foco = heroFoco();
  const [inicio, fim] = S.dayBounds();
  const doDia = S.daySummary().eventos;
  const feeds = doDia.filter((e) => e.type === 'feed');
  const burps = doDia.filter((e) => e.type === 'burp');
  // A soneca em andamento tem arco próprio (cresce a cada tick), então fica
  // fora dos segmentos fixos — senão o herói seria remontado de segundo em segundo.
  const segs = S.sleepSegmentsInDay().filter((seg) => !seg.ongoing);

  // Assinatura do que é "estático" (tudo menos o segundo atual).
  const sig = JSON.stringify({
    l: foco.label, tone: foco.tone, at: foco.at || 0, i: inicio,
    f: feeds.map((e) => e.at), b: burps.map((e) => e.at),
    s: segs.map((x) => [x.at, x.endAt]),
    sl: !!state.activeSleep, fe: !!state.activeFeed,
  });
  if (container.__sig !== sig) {
    container.__sig = sig;
    montarHero(container, { foco, inicio, fim, feeds, segs, burps });
  }
  atualizarHero(container, { foco, inicio });

  // Leitura para o VoiceOver: o desenho em si não diz nada.
  const feitas = feeds.length;
  const ultima = S.lastEvent('feed');
  container.setAttribute('role', 'img');
  container.setAttribute('aria-label', juntar(
    `Hoje: ${feitas} mamada${feitas === 1 ? '' : 's'}`,
    ultima ? `última às ${fmtTime(ultima.at)}` : '',
    `${foco.label} ${foco.big}`,
  ));
}

/** De onde vem a previsão da próxima mamada, em português simples. */
function subProximaMamada() {
  const ultima = S.lastEvent('feed');
  const desde = ultima ? `última às ${fmtTime(ultima.endAt || ultima.at)}` : '';
  const cfg = fmtMin(state.settings.feedIntervalMin);
  if (S.feedMode() === 'intervalo') return juntar(desde, `intervalo fixo de ${cfg}`);
  const p = S.feedPrediction();
  if (!p || p.escopo === 'fixo') return juntar(desde, `a cada ${cfg} até ter histórico`);
  if (p.escopo === 'horario') {
    const porque = p.dormindo ? 'como dormiu depois, ' : 'nesse horário ';
    return juntar(desde, `${porque}costuma pedir em ~${fmtMin(p.min)}`);
  }
  const de = { dia: 'de dia', noite: 'à noite', madrugada: 'de madrugada' }[p.periodo];
  return juntar(desde, `${de} costuma pedir a cada ~${fmtMin(p.min)}`);
}

/**
 * Primeiro uso: nome, nascimento e menina/menino num card só. O nascimento
 * liga o Guia e a janela de sono; o sexo, as curvas da OMS. Some quando salvo.
 */
let boasVindas = null; // mantém o que foi digitado entre os renders do relógio
function cardBoasVindas() {
  if (boasVindas) return boasVindas;
  const card = el('form', 'card boas-vindas');
  card.innerHTML = `
    <h3>Vamos começar 💛</h3>
    <p class="muted small">Com a data de nascimento o app ajusta a soneca, o Guia da fase e as curvas de crescimento.</p>
    <label class="field"><span>Nome do bebê</span><input type="text" name="nome" autocomplete="off" placeholder="Bebê"></label>
    <label class="field"><span>Nascimento</span><input type="date" name="nasc" required></label>
    <div class="field"><span>Sexo</span>
      <div class="seg" role="radiogroup" aria-label="Sexo">
        <label class="seg-opt"><input type="radio" name="sexo" value="female"><span>Menina</span></label>
        <label class="seg-opt"><input type="radio" name="sexo" value="male"><span>Menino</span></label>
      </div></div>
    <button class="btn btn-primary block" type="submit">Salvar</button>
    <p class="muted small">Vai usar em dois celulares? Depois ligue a sincronização em Ajustes (⚙️).</p>`;
  card.addEventListener('submit', (e) => {
    e.preventDefault();
    const dados = new FormData(card);
    if (!dados.get('nasc')) { toast('Falta a data de nascimento'); return; }
    state.baby.name = String(dados.get('nome') || '').trim() || state.baby.name;
    state.baby.birth = dados.get('nasc');
    if (dados.get('sexo')) state.baby.sex = dados.get('sexo');
    boasVindas = null;
    S.save();
    toast('Pronto! Agora é só registrar');
  });
  boasVindas = card;
  return card;
}

/** Alertas (remédio, vacina…) só aparecem no Início quando vencem nas próximas 2h. */
const ALERTA_ANTECEDENCIA = 2 * MS_HOUR;

function renderAgora() {
  renderHero($('#hero'));

  // Boas-vindas fica fora do card que o relógio redesenha a cada segundo (senão
  // o seletor de data do iPhone fecharia sozinho enquanto a pessoa escolhe).
  const bv = $('#boasVindas');
  if (!state.baby.birth && !bv.firstChild) bv.append(cardBoasVindas());
  if (state.baby.birth && bv.firstChild) bv.innerHTML = '';

  const cards = $('#nextCards');
  cards.innerHTML = '';
  const turno = cardTurno();
  if (turno) cards.append(turno);
  const conquista = cardConquistaInicio();
  if (conquista) cards.append(conquista);
  if (state.activeFeed) cards.append(cardMamadaAtiva());
  if (state.activeBurp) cards.append(cardArroto());
  const risco = cardIrritacao();
  if (risco) cards.append(risco);

  // "Próximos": um card só, uma linha por coisa (o que está rodando já está no relógio).
  const linhas = [];
  const mamadaPrevista = S.feedTargetAt();
  if (mamadaPrevista && !state.activeFeed) {
    const info = countdown(mamadaPrevista);
    linhas.push(linhaProxima({
      emoji: '🍼', tint: 'lamp', titulo: 'Próxima mamada', sub: subProximaMamada(), at: mamadaPrevista,
      estado: info.state === 'ok' ? '' : info.state === 'late' ? 'is-late' : 'is-due',
    }));
  }
  const soneca = linhaSoneca();
  if (soneca) linhas.push(soneca);
  state.meds
    .map((m) => ({ med: m, at: S.nextAlertAt(m) }))
    .filter(({ at }) => at != null && at - Date.now() <= ALERTA_ANTECEDENCIA)
    .sort((a, b) => a.at - b.at)
    .slice(0, 3)
    .forEach(({ med, at }) => {
      const info = countdown(at);
      const c = catInfo(med.category);
      linhas.push(linhaProxima({
        emoji: c.emoji, tint: c.tint, titulo: med.name, at, quando: fmtTime(at),
        sub: juntar(med.repeat ? repeatLabel(med) : '', med.dose),
        estado: info.state === 'ok' ? '' : info.state === 'late' ? 'is-late' : 'is-due',
        onClick: () => irPara('remedios'),
      }));
    });
  // Vacinas da idade que chegou (ou chega em até 14 dias) e ainda não foram marcadas.
  const vacAgora = vacinasPorGrupo().find((g) => g.itens.some((v) => v.estado === 'agora'));
  if (vacAgora) {
    const falta = vacAgora.itens.filter((v) => v.estado === 'agora');
    linhas.push(linhaProxima({
      emoji: '💉', tint: 'aqua', titulo: `Vacinas ${vacAgora.meses === 0 ? 'ao nascer' : `dos ${VAC.rotuloIdade(vacAgora.meses)}`}`,
      sub: falta.map((v) => v.nome.split(' (')[0]).join(', '),
      quando: fmtDate(vacAgora.quando), onClick: () => irPara('remedios'),
    }));
  }
  if (linhas.length) {
    const card = el('div', 'card proximos');
    linhas.forEach((l) => card.append(l));
    cards.append(card);
  }

  renderDock();
  $('#btnArroto').textContent = state.activeBurp ? 'Encerrar arroto' : 'Arroto';

  renderRegistros();
}

/** Barra de registro: Mamada/Finalizar, Fralda, Dormiu/Acordou (com o tempo correndo). */
function renderDock() {
  const f = state.activeFeed;
  const sono = state.activeSleep;
  const mamada = $('#dock [data-quick="mamada"]');
  mamada.classList.toggle('is-on', !!f);
  $('#quickMamadaLabel').textContent = f ? 'Finalizar' : 'Mamada';
  $('#quickMamadaSub').hidden = !f;
  if (f) $('#quickMamadaSub').textContent = fmtCrono(Date.now() - f.startAt);
  mamada.setAttribute('aria-label', f ? `Finalizar mamada, ${fmtGap(Date.now() - f.startAt)}` : 'Iniciar mamada');

  const dormiu = $('#dock [data-quick="sono"]');
  dormiu.classList.toggle('is-on', !!sono);
  $('#quickSonoIcon').textContent = sono ? '🌞' : '😴';
  $('#quickSonoLabel').textContent = sono ? 'Acordou' : 'Dormiu';
  $('#quickSonoSub').hidden = !sono;
  if (sono) $('#quickSonoSub').textContent = fmtHM(Date.now() - sono.startAt);
  dormiu.setAttribute('aria-label', sono ? `Acordou, dormiu ${fmtGap(Date.now() - sono.startAt)}` : 'Dormiu agora');
}

/** Fralda: três escolhas grandes, registra no toque (com "Desfazer"). */
function sheetNovaFralda() {
  const grade = el('div', 'fralda-grid');
  [['xixi', '💧', 'Xixi'], ['cocô', '💩', 'Cocô'], ['xixi e cocô', '💧💩', 'Os dois']].forEach(([kind, emoji, rotulo]) => {
    const b = el('button', 'fralda-opt');
    b.type = 'button';
    b.dataset.kind = kind;
    b.innerHTML = `<span aria-hidden="true">${emoji}</span>${rotulo}`;
    b.addEventListener('click', () => {
      const ev = S.addEvent({ type: 'diaper', kind });
      vibrar();
      closeSheet();
      toast(`Fralda registrada: ${rotulo.toLowerCase()}`, () => S.removeEvent(ev.id));
    });
    grade.append(b);
  });
  openSheet('Fralda', grade);
}

/** Órbita de um dia que já passou (sono e mamadas), sem nada escrito no centro. */
function renderOrbitaDia(container, ref) {
  const [inicio, fim] = S.dayBounds(ref);
  const doDia = S.daySummary(ref).eventos;
  const feeds = doDia.filter((e) => e.type === 'feed');
  const burps = doDia.filter((e) => e.type === 'burp');
  const segs = S.sleepSegmentsInDay(ref);
  const sig = JSON.stringify({ i: inicio, f: feeds.map((e) => e.at), b: burps.map((e) => e.at), s: segs.map((x) => [x.at, x.endAt]) });
  if (container.__sig === sig) return;
  container.__sig = sig;
  montarHero(container, { foco: {}, inicio, fim, feeds, segs, burps, passado: true });
}

/** Bloco "Registros" da Home: navegação por dia, totais do dia escolhido e linha do tempo. */
function renderRegistros() {
  const ref = refDia();
  $('#dayLabel').textContent = diaDiario === 0 ? 'Hoje'
    : diaDiario === -1 ? 'Ontem'
    : ref.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  $('#dayNext').disabled = diaDiario >= 0;

  // Dias passados ganham a mesma órbita do topo (a de hoje já é o herói).
  const orbita = $('#dayOrbita');
  orbita.hidden = diaDiario === 0;
  if (!orbita.hidden) renderOrbitaDia(orbita, ref);

  // Os totais e a barra de sono acompanham o dia escolhido (hoje, ontem…).
  renderResumo($('#todayGrid'), S.daySummary(ref));
  renderSleepBar($('#sleepBar'), ref);

  const linha = $('#timeline');
  linha.innerHTML = '';
  // Mais recente em cima; o que está em andamento fica no topo da lista.
  const doDia = S.daySummary(ref).eventos.filter((e) => e.type !== 'question');
  const eventos = [
    ...doDia.filter((e) => e.ongoing).sort((a, b) => b.at - a.at),
    ...doDia.filter((e) => !e.ongoing).reverse(),
  ];
  if (!eventos.length) linha.append(el('p', 'empty', 'Nenhum registro neste dia.'));
  eventos.forEach((ev) => linha.append(linhaEvento(ev)));
}

function renderResumo(grid, resumo) {
  grid.innerHTML = '';
  const stats = [
    ['🍼', resumo.mamadas, 'mamadas'],
    ['⏱️', fmtMin(resumo.minutosMamando), 'mamando'],
    ['💧', resumo.xixis, 'xixis'],
    ['💩', resumo.cocos, 'cocôs'],
    ['😴', resumo.minutosDormindo ? fmtMin(resumo.minutosDormindo) : '0', 'sono'],
  ];
  stats.forEach(([emoji, valor, rotulo]) => {
    const stat = el('div', 'stat');
    stat.append(el('b', null, String(valor)), el('span', null, `${emoji} ${rotulo}`));
    grid.append(stat);
  });
}

/* ================================================================ linhas de evento */

const EVENTO_EMOJI = { feed: '🍼', diaper: '💧', sleep: '😴', med: '💊', burp: '💨', measure: '⚖️', note: '📝', vaccine: '💉', food: '🥄' };

function tituloEvento(ev) {
  switch (ev.type) {
    case 'feed': return 'Mamada';
    case 'diaper': return `Fralda · ${ev.kind}`;
    case 'sleep': return 'Sono';
    case 'med': return ev.name;
    case 'burp': return 'Arroto';
    case 'measure': return 'Peso e altura';
    case 'vaccine': return `Vacina · ${(VAC.VACINAS.find((v) => v.id === ev.vacina) || {}).nome || ev.vacina}`;
    case 'food': return `Comida · ${ev.food}`;
    default: return 'Anotação';
  }
}

function subtituloEvento(ev) {
  // Em andamento: o subtítulo é o cronômetro rodando (o tick redesenha a lista).
  if (ev.ongoing) {
    const decorrido = fmtGap(Date.now() - ev.at);
    const quem = autorAndamento(ev);
    if (ev.type === 'feed') return juntar(decorrido, `lado ${SIDE_LABEL[ev.lastSide] || '—'}`, quem);
    if (ev.type === 'burp') return juntar(decorrido, `no colo · meta ${BURP_TARGET_MIN}min`, quem);
    return juntar(`dormindo há ${decorrido}`, quem);
  }
  switch (ev.type) {
    case 'feed': return describeFeed(ev);
    case 'sleep': return ev.endAt
      ? `${fmtMin((ev.endAt - ev.at) / MS_MIN)} · até ${fmtTime(ev.endAt)}`
      : 'sem hora de acordar';
    case 'med': return ev.dose || 'dose tomada';
    case 'burp': return ev.durationMin ? `${fmtMin(ev.durationMin)} no colo` : 'arrotou';
    case 'measure': return [
      ev.weightKg > 0 ? `${num(ev.weightKg, 2)}kg` : null,
      ev.heightCm > 0 ? `${num(ev.heightCm, 1)}cm` : null,
    ].filter(Boolean).join(' · ') || 'sem valores';
    case 'note': return ev.text || '';
    case 'vaccine': return (VAC.VACINAS.find((v) => v.id === ev.vacina) || {}).dose || '';
    case 'food': return juntar(ACEITE[ev.aceitou] || '', ev.reacao ? '⚠️ reação' : '', ev.nota);
    default: return '';
  }
}

const EVENTO_TONE = { feed: 'lamp', sleep: 'sleep', burp: 'leaf', med: 'med', diaper: 'aqua', measure: 'leaf', note: '', vaccine: 'aqua', food: 'leaf' };

/** Categorias dos alertas (picklist do cadastro). O id é o que fica salvo. */
const CATEGORIAS = [
  { id: 'remedio', label: 'Remédio', emoji: '💊', tint: 'med' },
  { id: 'vacina', label: 'Vacina', emoji: '💉', tint: 'aqua' },
  { id: 'consulta', label: 'Consulta', emoji: '🩺', tint: 'sleep' },
  { id: 'alimentacao', label: 'Alimentação', emoji: '🍼', tint: 'lamp' },
  { id: 'higiene', label: 'Higiene', emoji: '🧴', tint: 'leaf' },
  { id: 'outro', label: 'Outro', emoji: '🔔', tint: 'plain' },
];
const catInfo = (id) => CATEGORIAS.find((c) => c.id === id) || CATEGORIAS[0];

const UNIDADES = [
  { id: 'hour', label: 'horas', sing: 'hora' },
  { id: 'day', label: 'dias', sing: 'dia' },
  { id: 'week', label: 'semanas', sing: 'semana' },
  { id: 'month', label: 'meses', sing: 'mês' },
];

/** "a cada 8h" · "a cada 2 dias" · "uma vez" (sem repetição). */
function repeatLabel(med) {
  if (!med.repeat) return 'uma vez';
  const { every, unit } = med.repeat;
  if (unit === 'hour') return `a cada ${every}h`;
  const u = UNIDADES.find((x) => x.id === unit) || UNIDADES[0];
  return `a cada ${every === 1 ? '' : `${every} `}${every === 1 ? u.sing : u.label}`;
}

/** A ficha de edição de cada tipo de registro (em andamento: só o início). */
function editarEvento(ev) {
  if (ev.ongoing) return sheetAndamento(ev);
  switch (ev.type) {
    case 'feed': return sheetMamada(ev);
    case 'sleep': return sheetSono(ev);
    case 'diaper': return sheetFralda(ev);
    case 'burp': return sheetArroto(ev);
    case 'med': return sheetDose(ev);
    case 'measure': return sheetMedida(ev);
    case 'vaccine': return sheetVacina(VAC.VACINAS.find((v) => v.id === ev.vacina), ev);
    case 'food': return sheetComida(ev);
    default: return sheetAnotacao(ev);
  }
}

function linhaEvento(ev) {
  const item = el('div', 'item');
  let emoji = ev.type === 'diaper' && ev.kind !== 'xixi' ? '💩' : EVENTO_EMOJI[ev.type] || '•';
  let tint = EVENTO_TONE[ev.type] || 'plain';
  if (ev.type === 'med') { const c = catInfo(ev.category); emoji = c.emoji; tint = c.tint; }
  item.append(el('div', `emoji tint-${tint}`, emoji));

  const corpo = el('div', 'item-body');
  const titulo = el('div', 'item-title');
  titulo.textContent = tituloEvento(ev);
  if (ev.ongoing) {
    item.classList.add('is-live');
    titulo.append(' ', el('span', 'live-pill', '<i></i>em andamento'));
  }
  if (ev.type === 'feed' && ev.relactation) titulo.append(' ', el('span', 'tag-pill', 'relactação'));
  const sub = el('div', 'item-sub');
  sub.textContent = subtituloEvento(ev);
  corpo.append(titulo, sub);
  item.append(corpo, el('div', 'item-time', fmtTime(ev.at)));

  // Todo registro é editável: tocar na linha abre a ficha dele (apagar mora lá,
  // com "Desfazer"). Sem lápis e ✕ minúsculos colados um no outro.
  item.classList.add('editavel');
  item.setAttribute('role', 'button');
  item.setAttribute('tabindex', '0');
  item.setAttribute('aria-label', juntar(tituloEvento(ev), fmtTime(ev.at), subtituloEvento(ev), ev.ongoing ? 'em andamento' : ''));
  item.addEventListener('click', () => editarEvento(ev));
  item.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); editarEvento(ev); }
  });
  const chev = el('span', 'item-chev', '›');
  chev.setAttribute('aria-hidden', 'true');
  item.append(chev);
  return item;
}

/* ================================================================ MAMADA */

/** Que opção de lado mostrar no editor de uma mamada já salva. */
function ladoDaMamada(ev) {
  if (ev.bottle) return 'mamadeira';
  const lados = Object.entries(ev.sides || {}).filter(([, min]) => min > 0);
  if (lados.length > 1) return 'ambos';
  if (lados.length === 1) return lados[0][0];
  return ev.lastSide || 'ambos';
}

/**
 * Traduz "lado + duração" nos campos do evento. Em "os dois", mantém a
 * proporção que já estava registrada; sem essa informação, não inventa a
 * divisão (fica só a duração total, como sempre foi no registro manual).
 */
function ladosDaMamada(side, min, ev = null) {
  if (side === 'E' || side === 'D') return { sides: { [side]: min }, lastSide: side, bottle: false };
  if (side === 'mamadeira') return { sides: {}, lastSide: null, bottle: true };
  const e = (ev && ev.sides && ev.sides.E) || 0;
  const d = (ev && ev.sides && ev.sides.D) || 0;
  const anterior = ev ? ev.lastSide || null : null;
  if (e + d > 0) {
    const parteE = Math.round((min * e) / (e + d));
    return { sides: { E: parteE, D: min - parteE }, lastSide: anterior, bottle: false };
  }
  return { sides: {}, lastSide: anterior, bottle: false };
}

/** Registrar (ev = null) ou editar uma mamada já concluída. */
/**
 * Atalhos de toque para um campo de data/hora ("agora", "há 15 min"...) ou de
 * número ("10 min", "15 min"...). O campo continua lá para o ajuste fino.
 */
function atalhos(campo, opcoes, aoMudar = null) {
  const linha = el('div', 'atalhos');
  opcoes.forEach(([rotulo, valor]) => {
    const b = el('button', 'atalho', rotulo);
    b.type = 'button';
    b.addEventListener('click', () => {
      campo.value = typeof valor === 'function' ? valor() : valor;
      campo.dispatchEvent(new Event('input', { bubbles: true }));
      linha.querySelectorAll('.atalho').forEach((x) => x.classList.toggle('is-on', x === b));
      if (aoMudar) aoMudar();
    });
    linha.append(b);
  });
  campo.closest('.field').append(linha);
}
const haMin = (min) => () => toLocalInput(Date.now() - min * MS_MIN);

function sheetMamada(ev = null) {
  const inicio = ev ? ev.at : Date.now() - 30 * MS_MIN;
  const minAtual = ev
    ? ev.durationMin || Math.max(1, Math.round(((ev.endAt || ev.at) - ev.at) / MS_MIN))
    : 20;
  const ladoAtual = ev ? ladoDaMamada(ev) : (S.nextSide() || 'E');
  const opcoes = [['E', 'Esquerdo'], ['D', 'Direito'], ['ambos', 'Os dois'], ['mamadeira', 'Mamadeira']]
    .map(([v, rotulo]) => `<label class="seg-opt"><input type="radio" name="side" value="${v}"${v === ladoAtual ? ' checked' : ''}><span>${rotulo}</span></label>`)
    .join('');
  const mostraRelact = (ev && ev.relactation) || S.usouRelactacao();
  const form = el('form');
  form.innerHTML = `
    <label class="field"><span>Começou às</span>
      <input type="datetime-local" name="at" value="${toLocalInput(inicio)}" required></label>
    <label class="field"><span>Duração (minutos)</span>
      <input type="number" name="min" value="${minAtual}" min="1" max="240" inputmode="numeric" required></label>
    <div class="field"><span>Lado</span>
      <div class="seg seg-4" role="radiogroup" aria-label="Lado">${opcoes}</div></div>
    ${mostraRelact ? `<label class="switch"><span>Relactação</span>
      <input type="checkbox" name="relactation"${ev && ev.relactation ? ' checked' : ''}></label>` : ''}
    <button class="btn btn-primary block" type="submit">Salvar mamada</button>
    ${ev ? '<button class="btn btn-ghost block" type="button" id="mamadaDel">Apagar registro</button>' : ''}`;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const dados = new FormData(form);
    const at = fromLocalInput(dados.get('at'));
    if (!at) { toast('Confira o horário'); return; }
    const min = Math.max(1, Number(dados.get('min')) || 1);
    const campos = {
      at, endAt: at + min * MS_MIN, durationMin: min,
      ...ladosDaMamada(dados.get('side'), min, ev),
      relactation: dados.get('relactation') === 'on',
    };
    if (ev) S.updateEvent(ev.id, campos);
    else S.addEvent({ type: 'feed', ...campos });
    closeSheet();
    toast(ev ? 'Mamada atualizada' : 'Mamada registrada');
  });
  const del = form.querySelector('#mamadaDel');
  if (del) del.addEventListener('click', () => {
    apagarRegistro(ev);
  });
  if (!ev) {
    atalhos(form.at, [['há 15 min', haMin(15)], ['há 30 min', haMin(30)], ['há 1h', haMin(60)], ['há 2h', haMin(120)]]);
    atalhos(form.min, [['10 min', 10], ['15 min', 15], ['20 min', 20], ['30 min', 30]]);
  }
  openSheet(ev ? 'Editar mamada' : 'Registrar mamada passada', form);
}

/**
 * Registrar (ev = null) ou editar um sono, ajustando início/fim — a duração e
 * os totais do dia vêm daí. Sono que cruza a meia-noite é dividido entre os dias.
 */
function sheetSono(ev = null) {
  const inicioPadrao = ev ? ev.at : Date.now() - 2 * MS_HOUR;
  const fimPadrao = ev ? (ev.endAt || ev.at) : Date.now() - 30 * MS_MIN;
  const form = el('form');
  form.innerHTML = `
    <label class="field"><span>Começou a dormir</span>
      <input type="datetime-local" name="at" value="${toLocalInput(inicioPadrao)}" required></label>
    <label class="field"><span>Acordou</span>
      <input type="datetime-local" name="end" value="${toLocalInput(fimPadrao)}" required></label>
    <p class="muted small" id="sonoDur" aria-live="polite"></p>
    <button class="btn btn-primary block" type="submit">Salvar sono</button>
    ${ev ? '<button class="btn btn-ghost block" type="button" id="sonoDel">Apagar registro</button>' : ''}`;

  const aviso = form.querySelector('#sonoDur');
  const lerHoras = () => ({ at: fromLocalInput(form.at.value), end: fromLocalInput(form.end.value) });
  const recalcular = () => {
    const { at, end } = lerHoras();
    if (at && end && end > at) aviso.textContent = `Dormiu ${fmtMin((end - at) / MS_MIN)}.`;
    else aviso.textContent = 'A hora de acordar precisa ser depois da de dormir.';
  };
  form.at.addEventListener('input', recalcular);
  form.end.addEventListener('input', recalcular);
  recalcular();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const { at, end } = lerHoras();
    if (!at || !end || end <= at) { toast('Confira os horários'); return; }
    if (ev) S.updateEvent(ev.id, { at, endAt: end });
    else S.addEvent({ type: 'sleep', at, endAt: end });
    closeSheet();
    toast(`${ev ? 'Sono atualizado' : 'Sono registrado'} · ${fmtMin((end - at) / MS_MIN)}`);
  });
  const del = form.querySelector('#sonoDel');
  if (del) del.addEventListener('click', () => {
    apagarRegistro(ev);
  });
  if (!ev) {
    atalhos(form.at, [['há 1h', haMin(60)], ['há 2h', haMin(120)], ['há 3h', haMin(180)]]);
    atalhos(form.end, [['agora', haMin(0)], ['há 15 min', haMin(15)], ['há 30 min', haMin(30)]]);
  }
  openSheet(ev ? 'Editar sono' : 'Registrar sono passado', form);
}

/* ================================================================ fichas dos registros */

/**
 * Registro EM ANDAMENTO (mamada, sono ou arroto): enquanto o cronômetro roda,
 * a única coisa que dá para corrigir é a hora em que começou (e, na mamada,
 * se é relactação) — a duração é o relógio. Também dá para cancelar, e aí
 * nada vai para o histórico.
 */
function sheetAndamento(ev) {
  const NOME = { feed: 'mamada', sleep: 'sono', burp: 'arroto' };
  const nome = NOME[ev.ongoing] || 'registro';
  const form = el('form');
  form.innerHTML = `
    <p class="muted small">Em andamento: só o início${ev.ongoing === 'feed' ? ' e a relactação podem' : ' pode'} mudar agora. A duração acompanha o
      cronômetro e o resto fica editável quando você encerrar.</p>
    <label class="field"><span>Começou às</span>
      <input type="datetime-local" name="at" value="${toLocalInput(ev.at)}" max="${toLocalInput(Date.now())}" required></label>
    <p class="muted small" id="andDur" aria-live="polite"></p>
    ${ev.ongoing === 'feed' ? `<label class="switch"><span>Relactação</span>
      <input type="checkbox" name="relactation"${ev.relactation ? ' checked' : ''}></label>` : ''}
    <button class="btn btn-primary block" type="submit">Salvar</button>
    <button class="btn btn-ghost block" type="button" id="andCancel">Cancelar ${nome}</button>`;

  const aviso = form.querySelector('#andDur');
  const recalcular = () => {
    const at = fromLocalInput(form.at.value);
    if (!at) { aviso.textContent = 'Confira o horário.'; return; }
    if (at > Date.now()) { aviso.textContent = 'O início não pode estar no futuro.'; return; }
    aviso.textContent = `Já são ${fmtGap(Date.now() - at)} de ${nome}.`;
  };
  form.at.addEventListener('input', recalcular);
  recalcular();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const at = fromLocalInput(form.at.value);
    if (!at) { toast('Confira o horário'); return; }
    if (at > Date.now()) { toast('O início não pode estar no futuro'); return; }
    S.setOngoingStart(ev.ongoing, at);
    if (ev.ongoing === 'feed') S.setFeedRelactation(form.relactation.checked);
    if (ev.ongoing === 'burp') burpAvisado = false; // a meta é recontada do novo início
    closeSheet();
    toast(ev.ongoing === 'feed' ? 'Mamada em andamento atualizada' : `Início ajustado para ${fmtTime(at)}`);
  });

  form.querySelector('#andCancel').addEventListener('click', () => {
    cancelarAndamento(ev.ongoing, `${nome[0].toUpperCase()}${nome.slice(1)} cancelad${ev.ongoing === 'feed' ? 'a' : 'o'}`);
  });

  openSheet(`${tituloEvento(ev)} em andamento`, form);
}

/** Editar uma troca de fralda: horário e o que tinha nela. */
function sheetFralda(ev) {
  const TIPOS = [['xixi', '💧 Xixi'], ['cocô', '💩 Cocô'], ['xixi e cocô', '💧💩 Os dois']];
  const atual = TIPOS.some(([k]) => k === ev.kind) ? ev.kind : 'xixi';
  const opcoes = TIPOS
    .map(([k, rotulo]) => `<option value="${k}"${k === atual ? ' selected' : ''}>${rotulo}</option>`)
    .join('');
  const form = el('form');
  form.innerHTML = `
    <label class="field"><span>Quando</span>
      <input type="datetime-local" name="at" value="${toLocalInput(ev.at)}" required></label>
    <label class="field"><span>O que tinha</span>
      <select name="kind">${opcoes}</select></label>
    <button class="btn btn-primary block" type="submit">Salvar troca</button>
    <button class="btn btn-ghost block" type="button" id="fraldaDel">Apagar registro</button>`;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const at = fromLocalInput(form.at.value);
    if (!at) { toast('Confira o horário'); return; }
    S.updateEvent(ev.id, { at, kind: form.kind.value });
    closeSheet();
    toast('Troca atualizada');
  });
  form.querySelector('#fraldaDel').addEventListener('click', () => {
    apagarRegistro(ev);
  });
  openSheet('Editar fralda', form);
}

/** Editar um arroto já registrado: início e quanto tempo no colo. */
function sheetArroto(ev) {
  const minAtual = ev.durationMin || Math.max(1, Math.round(((ev.endAt || ev.at) - ev.at) / MS_MIN));
  const form = el('form');
  form.innerHTML = `
    <label class="field"><span>Começou às</span>
      <input type="datetime-local" name="at" value="${toLocalInput(ev.at)}" required></label>
    <label class="field"><span>Tempo no colo (minutos)</span>
      <input type="number" name="min" value="${minAtual}" min="1" max="240" inputmode="numeric" required></label>
    <button class="btn btn-primary block" type="submit">Salvar arroto</button>
    <button class="btn btn-ghost block" type="button" id="arrotoDel">Apagar registro</button>`;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const at = fromLocalInput(form.at.value);
    if (!at) { toast('Confira o horário'); return; }
    const min = Math.max(1, Number(form.min.value) || 1);
    S.updateEvent(ev.id, { at, endAt: at + min * MS_MIN, durationMin: min });
    closeSheet();
    toast('Arroto atualizado');
  });
  form.querySelector('#arrotoDel').addEventListener('click', () => {
    apagarRegistro(ev);
  });
  openSheet('Editar arroto', form);
}

/** Editar uma dose/alerta já registrado: horário e descrição. */
function sheetDose(ev) {
  const form = el('form');
  form.innerHTML = `
    <label class="field"><span>Quando</span>
      <input type="datetime-local" name="at" value="${toLocalInput(ev.at)}" required></label>
    <label class="field"><span>Descrição (opcional)</span>
      <input type="text" name="dose" placeholder="Ex.: 1 comprimido"></label>
    <button class="btn btn-primary block" type="submit">Salvar registro</button>
    <button class="btn btn-ghost block" type="button" id="doseDel">Apagar registro</button>`;
  form.dose.value = ev.dose || '';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const at = fromLocalInput(form.at.value);
    if (!at) { toast('Confira o horário'); return; }
    S.updateEvent(ev.id, { at, dose: form.dose.value.trim() });
    closeSheet();
    toast('Registro atualizado');
  });
  form.querySelector('#doseDel').addEventListener('click', () => {
    apagarRegistro(ev);
  });
  openSheet(`Editar ${tituloEvento(ev)}`, form);
}

/** Editar uma anotação livre: horário e texto. */
function sheetAnotacao(ev) {
  const form = el('form');
  form.innerHTML = `
    <label class="field"><span>Quando</span>
      <input type="datetime-local" name="at" value="${toLocalInput(ev.at)}" required></label>
    <label class="field"><span>Anotação</span>
      <input type="text" name="text" placeholder="O que aconteceu"></label>
    <button class="btn btn-primary block" type="submit">Salvar anotação</button>
    <button class="btn btn-ghost block" type="button" id="notaDel">Apagar registro</button>`;
  form.text.value = ev.text || '';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const at = fromLocalInput(form.at.value);
    if (!at) { toast('Confira o horário'); return; }
    S.updateEvent(ev.id, { at, text: form.text.value.trim() });
    closeSheet();
    toast('Anotação atualizada');
  });
  form.querySelector('#notaDel').addEventListener('click', () => {
    apagarRegistro(ev);
  });
  openSheet('Editar anotação', form);
}

/* ================================================================ REMÉDIOS */

function renderRemedios() {
  const lista = $('#medList');
  lista.innerHTML = '';
  if (!state.meds.length) {
    lista.append(el('p', 'empty', 'Nenhum alerta cadastrado.'));
    return;
  }

  state.meds.forEach((med) => {
    const cat = catInfo(med.category);
    const card = el('div', 'card med');
    const head = el('div', 'med-head');
    head.append(el('div', `chip tint-${cat.tint}`, cat.emoji));
    const texto = el('div', 'med-head-text');
    texto.append(
      el('div', 'med-name', med.name),
      el('div', 'med-meta', `${cat.label} · ${repeatLabel(med)}${med.dose ? ` · ${med.dose}` : ''}`),
    );
    head.append(texto);
    card.append(head);

    const dose = S.lastDose(med.id);
    const prox = S.nextAlertAt(med);
    const quando = el('div', 'med-when');
    if (prox) {
      const info = countdown(prox);
      if (info.state !== 'ok') quando.classList.add(info.state === 'late' ? 'is-late' : 'is-due');
      const ultimo = dose ? ` · último ${fmtDateTime(dose.at)}` : '';
      quando.textContent = `Próximo ${fmtDateTime(prox)} (${info.label})${ultimo}`;
    } else {
      quando.textContent = dose ? `Concluído · ${fmtDateTime(dose.at)}` : 'Sem data definida';
    }
    card.append(quando);

    const acoes = el('div', 'med-actions');
    // Data marcada (sem repetição): "Concluir" registra e encerra o alerta.
    const rotulo = med.repeat ? 'Registrei agora' : 'Concluir';
    const tomar = el('button', 'btn btn-primary', rotulo);
    tomar.addEventListener('click', () => {
      S.takeMed(med);
      if (!med.repeat) S.saveMed({ id: med.id, active: false }); // one-off vira concluído
      vibrar();
      toast(`${med.name} · registrado às ${fmtTime(Date.now())}`);
    });
    const ajustar = el('button', 'btn btn-ghost btn-icon', '⏱');
    ajustar.title = 'Registrar em outro horário';
    ajustar.addEventListener('click', () => sheetDoseHorario(med));
    const editar = el('button', 'btn btn-ghost btn-icon', '✎');
    editar.title = 'Editar alerta';
    editar.addEventListener('click', () => sheetMed(med));
    acoes.append(tomar, ajustar, editar);
    card.append(acoes);
    lista.append(card);
  });
}

function sheetDoseHorario(med) {
  const form = el('form');
  form.innerHTML = `
    <label class="field"><span>Horário da dose</span>
      <input type="datetime-local" name="at" value="${toLocalInput(Date.now())}" required></label>
    <button class="btn btn-primary block" type="submit">Registrar dose</button>`;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const at = fromLocalInput(new FormData(form).get('at'));
    if (!at) return;
    S.takeMed(med, at);
    closeSheet();
    toast(`${med.name} · registrado às ${fmtTime(at)}`);
  });
  openSheet(med.name, form);
}

function sheetMed(med = null) {
  const categoriaAtual = med ? (med.category || 'remedio') : 'remedio';
  const catOpc = CATEGORIAS
    .map((c) => `<option value="${c.id}"${c.id === categoriaAtual ? ' selected' : ''}>${c.emoji} ${c.label}</option>`)
    .join('');
  const repetir = med ? !!med.repeat : true; // novo alerta já vem como recorrente
  const every = med && med.repeat ? med.repeat.every : 8;
  const unit = med && med.repeat ? med.repeat.unit : 'hour';
  const unitOpc = UNIDADES.map((u) => `<option value="${u.id}"${u.id === unit ? ' selected' : ''}>${u.label}</option>`).join('');
  const quando = toLocalInput(med && med.startAt ? med.startAt : Date.now());

  const form = el('form');
  form.innerHTML = `
    <label class="field"><span>Categoria</span>
      <select name="category">${catOpc}</select></label>
    <label class="field"><span>Nome</span>
      <input type="text" name="name" value="${med ? med.name : ''}" placeholder="Ex.: Cefalexina" required></label>
    <label class="field"><span>Data e hora</span>
      <input type="datetime-local" name="startAt" value="${quando}" required></label>
    <label class="switch">
      <span>Repetir</span>
      <input type="checkbox" name="repetir" ${repetir ? 'checked' : ''}></label>
    <div class="field freq-row" id="freqRow"${repetir ? '' : ' hidden'}>
      <span>A cada</span>
      <input type="number" name="every" value="${every}" min="1" max="999" inputmode="numeric" class="freq-num">
      <select name="unit">${unitOpc}</select>
    </div>
    <label class="field"><span>Descrição (opcional)</span>
      <input type="text" name="dose" value="${med ? med.dose || '' : ''}" placeholder="Ex.: 1 comprimido, jejum, Dra. Ana…"></label>
    <button class="btn btn-primary block" type="submit">Salvar</button>`;

  form.querySelector('input[name="repetir"]').addEventListener('change', (e) => {
    form.querySelector('#freqRow').hidden = !e.target.checked;
  });

  if (med) {
    const apagar = el('button', 'btn btn-danger block', 'Apagar alerta');
    apagar.type = 'button';
    apagar.addEventListener('click', () => {
      if (confirm(`Apagar ${med.name} e o histórico?`)) {
        S.removeMed(med.id);
        closeSheet();
        toast('Alerta apagado');
      }
    });
    form.append(apagar);
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    const startAt = fromLocalInput(d.startAt);
    if (!startAt) { toast('Confira a data e hora'); return; }
    const repeat = d.repetir
      ? { every: Math.max(1, Number(d.every) || 1), unit: d.unit }
      : null;
    S.saveMed({
      id: med ? med.id : undefined,
      category: d.category,
      name: d.name.trim(),
      startAt,
      repeat,
      dose: d.dose.trim(),
      active: true,
    });
    closeSheet();
    toast('Salvo');
  });
  openSheet(med ? 'Editar alerta' : 'Novo alerta', form);
}

/* ================================================================ DIÁRIO */

function refDia() {
  const d = new Date();
  d.setDate(d.getDate() + diaDiario);
  return d;
}

function renderDiario() {
  renderChart7d($('#chartSono'), CHARTS_7D.sono);
  renderChart7d($('#chartXixi'), CHARTS_7D.xixi);
  renderChart7d($('#chartCoco'), CHARTS_7D.coco);
}

/**
 * As três séries de 7 dias do Diário. Cada uma lê uma métrica do resumo diário
 * e traz seu próprio formato — o gráfico em si não sabe de que métrica se trata.
 * `piso` é o mínimo da escala, para um dia fraco não virar uma barra gigante.
 */
const CHARTS_7D = {
  sono: {
    titulo: '😴 Sono',
    tom: 'sono',
    piso: 8,
    ler: (r) => r.minutosDormindo / 60,
    rotulo: (v) => `${Math.round(v)}h`,
    media: (v) => fmtMin(v * 60),
    descricao: (v) => fmtMin(v * 60),
    ref: () => S.recommendedSleepH(),
  },
  xixi: {
    titulo: '💧 Xixis',
    tom: 'xixi',
    piso: 4,
    ler: (r) => r.xixis,
    rotulo: (v) => String(v),
    media: (v) => v.toFixed(1).replace('.', ','),
    descricao: (v) => `${v} xixi${v === 1 ? '' : 's'}`,
    ref: (dias) => CRESC.refXixi(dias),
  },
  coco: {
    titulo: '💩 Cocôs',
    tom: 'coco',
    piso: 3,
    ler: (r) => r.cocos,
    rotulo: (v) => String(v),
    media: (v) => v.toFixed(1).replace('.', ','),
    descricao: (v) => `${v} cocô${v === 1 ? '' : 's'}`,
    ref: (dias) => CRESC.refCoco(dias),
  },
};

const DIA_INICIAL = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

/**
 * Gráfico de barras dos últimos 7 dias (mais antigo à esquerda, hoje à direita),
 * com o valor de cada dia rotulado sobre a barra. Série única: quem nomeia a
 * métrica é o título, então a cor nunca é o único indício do que está ali.
 */
function renderChart7d(container, spec) {
  container.innerHTML = '';
  const dias = [];
  for (let i = 6; i >= 0; i -= 1) { const d = new Date(); d.setDate(d.getDate() - i); dias.push(d); }
  const valores = dias.map((d) => spec.ler(S.daySummary(d)));
  const comDados = valores.filter((v) => v > 0).length;
  const media = comDados ? valores.reduce((t, v) => t + v, 0) / comDados : 0;
  // Sem data de nascimento não há idade, e sem idade não há referência honesta.
  const idade = S.ageDays();
  const ref = idade == null ? null : spec.ref(idade);
  const alvos = ref ? [ref.min, ref.max].filter((v) => v > 0) : [];
  const max = Math.max(spec.piso, ...valores, ...alvos);

  const card = el('div', 'card');
  const topo = el('div', 'sleepbar-top');
  topo.append(el('span', null, spec.titulo),
    el('strong', null, `média ${media ? spec.media(media) : '—'}`));
  card.append(topo);
  // A legenda da meta fica aqui, não no SVG: dentro do gráfico ela colide
  // com o rótulo do dia mais alto.
  if (alvos.length) {
    const alvo = ref.max ? `${spec.rotulo(ref.min)}–${spec.rotulo(ref.max)}` : `mín. ${spec.rotulo(ref.min)}`;
    card.append(el('p', 'wc-legenda', `- - -  esperado para a idade: ${alvo}`));
  }

  const NS = 'http://www.w3.org/2000/svg';
  const W = 320; const H = 120; const base = 96; const bw = 26; const gap = (W - bw * 7) / 8;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'weekchart');
  const add = (tag, attrs, txt) => {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v));
    if (txt != null) e.textContent = txt;
    svg.append(e);
    return e;
  };
  // Linha de meta primeiro, para as barras passarem por cima dela.
  const y = (v) => base - Math.round((v / max) * (base - 12));
  alvos.forEach((alvo) => {
    add('line', { x1: 2, x2: W - 2, y1: y(alvo), y2: y(alvo), class: 'wc-meta' });
  });

  dias.forEach((d, i) => {
    const x = gap + i * (bw + gap);
    const h = Math.round((valores[i] / max) * (base - 12));
    const hoje = i === 6;
    // Dia zerado não ganha barra: um traço de 2px na base leria como artefato.
    if (valores[i] > 0) {
      const altura = Math.max(h, 2);
      const barra = add('rect', {
        x, y: base - altura, width: bw, height: altura, rx: 6,
        class: `wc-bar wc-bar--${spec.tom}${hoje ? ' is-today' : ''}`,
      });
      const quando = hoje ? 'hoje' : d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
      const titulo = document.createElementNS(NS, 'title');
      titulo.textContent = `${quando}: ${spec.descricao(valores[i])}`;
      barra.append(titulo);
    }
    add('text', { x: x + bw / 2, y: base + 14, class: 'wc-day' }, DIA_INICIAL[d.getDay()]);
    if (valores[i] > 0) add('text', { x: x + bw / 2, y: base - h - 4, class: 'wc-val' }, spec.rotulo(valores[i]));
  });
  card.append(svg);
  container.append(card);
}

/* ============================================================== GUIA DA FASE
 * A aba Evolução abre com um guia do momento do bebê: quantos dias/semanas ele
 * tem, o que costuma acontecer nesta fase, o que dá para observar, como ajudar
 * e quando vale conversar com o pediatra. Todo o conteúdo e a regra de "qual
 * fase vale para esta idade" moram em fases.js — aqui é só desenho.
 *
 * Duas escolhas de produto que valem registrar:
 *
 *  - O guia NÃO é checklist. Nenhum item tem caixinha de marcar, porque marco
 *    não cumprido na semana exata não é atraso — e uma caixinha vazia diria o
 *    contrário.
 *  - A régua de fases deixa espiar antes e depois, mas sempre com um jeito de
 *    voltar para hoje: quem abre a aba tem que cair na fase do bebê dele.
 */

/**
 * Idade em dias que o guia usa. É o ÚNICO ponto a mudar no dia em que o
 * cadastro guardar data prevista do parto / prematuridade: basta devolver a
 * idade corrigida aqui, porque fases.js só recebe dias.
 */
function idadeGuia() {
  return S.ageDays();
}

let faseEspiada = null;  // fase aberta na régua (null = a fase de hoje)
let guiaDesenhado = '';  // o que já está na tela, para não redesenhar a cada evento

/** <ul> de itens do conteúdo (aceita string ou { texto, fonte }). */
function listaGuia(itens, extra = '') {
  const ul = el('ul', `guia-lista${extra ? ` ${extra}` : ''}`);
  itens.forEach((it) => {
    const li = document.createElement('li');
    li.textContent = typeof it === 'string' ? it : it.texto;
    ul.append(li);
  });
  return ul;
}

/** Cabeçalho de um card: ícone redondo + título + subtítulo. */
function topoGuia(emoji, tint, titulo, sub) {
  const topo = el('div', 'guia-card-top');
  topo.append(el('span', `guia-ic ${tint}`, emoji));
  const txt = el('div', 'guia-card-txt');
  txt.append(el('b', null, titulo));
  if (sub) txt.append(el('span', 'muted small', sub));
  topo.append(txt);
  return topo;
}

/** Sem data de nascimento não existe fase — peça o dado em vez de sumir. */
function guiaSemData() {
  const card = el('div', 'card guia-vazio');
  card.append(el('b', null, 'Um guia do que está acontecendo com o seu bebê'));
  card.append(el('p', 'muted small',
    'Informe a data de nascimento nos Ajustes para a aba mostrar, por idade, o que costuma '
    + 'acontecer nesta fase, o que você pode observar e quando vale conversar com o pediatra.'));
  const btn = el('button', 'btn btn-primary block', 'Informar data de nascimento');
  btn.type = 'button';
  btn.addEventListener('click', () => irPara('ajustes'));
  card.append(btn);
  return [card];
}

/**
 * Ilustração do herói do guia: bebê dormindo numa lua, com estrelinhas.
 * SVG inline (funciona offline e herda as cores do tema); decorativa.
 */
function ilustracaoBebe() {
  const wrap = el('div', 'guia-ilustra');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.innerHTML = `<svg viewBox="0 0 96 96" width="88" height="88">
    <circle cx="48" cy="48" r="44" class="il-halo"/>
    <path class="il-lua" d="M62 18a32 32 0 1 0 18 45A26 26 0 0 1 62 18z"/>
    <circle cx="40" cy="50" r="15" class="il-rosto"/>
    <path class="il-cabelo" d="M33 37c3-5 11-6 15-2-3-1-6 0-8 2"/>
    <path class="il-olho" d="M33 50q2.5 2.2 5 0M42.5 50q2.5 2.2 5 0"/>
    <circle cx="33" cy="55.5" r="2.4" class="il-bochecha"/>
    <circle cx="47.5" cy="55.5" r="2.4" class="il-bochecha"/>
    <path class="il-boca" d="M38.5 58.5q1.7 1.4 3.4 0"/>
    <path class="il-manta" d="M22 66c8-6 22-7 34-2 6 3 9 7 10 11-12 6-31 7-44-1-1-3-1-6 0-8z"/>
    <path class="il-estrela" d="M78 22l1.6 3.4 3.4 1.6-3.4 1.6L78 32l-1.6-3.4-3.4-1.6 3.4-1.6z"/>
    <circle cx="20" cy="26" r="1.8" class="il-ponto"/>
    <circle cx="84" cy="48" r="1.4" class="il-ponto"/>
    <text x="64" y="40" class="il-z">z</text><text x="70" y="32" class="il-z il-z2">z</text>
  </svg>`;
  return wrap;
}

/** Barra de quanto da fase já passou (dias), com rótulo legível em texto. */
function barraFase(dias, fase) {
  const total = Math.max(1, fase.ate - fase.de + 1);
  const feito = Math.min(total, Math.max(0, dias - fase.de + 1));
  const barra = el('div', 'guia-progresso');
  barra.setAttribute('role', 'progressbar');
  barra.setAttribute('aria-label', 'Quanto desta fase já passou');
  barra.setAttribute('aria-valuemin', '0');
  barra.setAttribute('aria-valuemax', String(total));
  barra.setAttribute('aria-valuenow', String(feito));
  const fill = el('span', 'guia-progresso-fill');
  fill.style.width = `${Math.round((feito / total) * 100)}%`;
  barra.append(fill);
  return barra;
}

/** "Hoje seu bebê está com X" — ou o aviso de que você está espiando outra fase. */
function cardIdade(dias, fase, faseHoje) {
  const espiando = fase.id !== faseHoje.id;
  const card = el('div', `card guia-hero${espiando ? ' is-preview' : ''}`);

  if (espiando) {
    const futura = GUIA.indiceDaFase(fase.id) > GUIA.indiceDaFase(faseHoje.id);
    card.append(el('span', 'guia-kicker', futura ? 'Espiando o que vem por aí' : 'Olhando uma fase que já passou'));
    card.append(el('b', 'guia-idade', fase.titulo));
    card.append(el('span', 'guia-dias', `Seu bebê está com ${GUIA.idadeTexto(dias)} — ${faseHoje.titulo}`));
  } else {
    const topo = el('div', 'guia-hero-top');
    const txt = el('div', 'guia-hero-txt');
    txt.append(el('span', 'guia-kicker', 'Hoje seu bebê está com'));
    txt.append(el('b', 'guia-idade', GUIA.idadeTexto(dias)));
    topo.append(txt, ilustracaoBebe());
    card.append(topo);
    // A idade (semanas COMPLETAS) e o nome da fase (a semana que ele está
    // vivendo) são dois números diferentes do mesmo dia: aos 35 dias são
    // "5 semanas" e a "6ª semana". Lado a lado na mesma linha isso confunde,
    // então o nome da fase desce para a etiqueta do bloco de conteúdo.
    const detalhe = [`${dias} ${dias === 1 ? 'dia de vida' : 'dias de vida'}`];
    const falta = GUIA.diasAteProximaFase(dias);
    if (falta != null) detalhe.push(falta === 1 ? 'muda de fase amanhã' : `faltam ${falta} dias para a próxima fase`);
    card.append(el('span', 'guia-dias', detalhe.join(' · ')));
    // A última fase (2 anos ou mais) não tem fim: sem barra de progresso.
    if (Number.isFinite(faseHoje.ate)) card.append(barraFase(dias, faseHoje));
  }

  const cabeca = el('div', 'guia-titulo-bloco');
  cabeca.append(el('span', 'guia-fase-tag', fase.titulo));
  cabeca.append(el('h2', 'guia-titulo', 'O que pode acontecer nesta fase'));
  card.append(cabeca);
  card.append(el('p', 'guia-resumo', fase.resumo));

  // Leitura de 10 segundos: um ponto de cada uma das três primeiras áreas.
  const pontos = GUIA.CATEGORIAS.map((c) => (fase.blocos[c.id] || [])[0]).filter(Boolean).slice(0, 3);
  if (pontos.length) {
    card.append(el('b', 'guia-sub', espiando ? 'Nessa fase, em resumo' : 'Esta semana, em resumo'));
    card.append(listaGuia(pontos));
  }
  const ajuda = el('button', 'btn btn-ghost block guia-ajuda', '🩺 Quando procurar ajuda');
  ajuda.type = 'button';
  ajuda.addEventListener('click', () => {
    const alvo = document.querySelector('#view-evolucao .guia-alerta');
    if (alvo) alvo.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  card.append(ajuda);

  if (espiando) {
    const voltar = el('button', 'btn btn-ghost block', 'Voltar para a fase de hoje');
    voltar.type = 'button';
    voltar.addEventListener('click', () => { faseEspiada = null; guiaDesenhado = ''; renderGuia(); });
    card.append(voltar);
  }
  return card;
}

/** Régua de fases: progressão temporal, rolável, com a fase atual destacada. */
function cardRegua(fase, faseHoje) {
  const regua = el('div', 'guia-regua');
  GUIA.FASES.forEach((f) => {
    const chip = el('button', 'guia-chip', null);
    chip.type = 'button';
    chip.textContent = f.chip;
    chip.title = f.titulo;
    if (f.id === faseHoje.id) chip.classList.add('is-hoje');
    if (f.id === fase.id) { chip.classList.add('is-on'); chip.setAttribute('aria-current', 'true'); }
    chip.addEventListener('click', () => {
      faseEspiada = f.id === faseHoje.id ? null : f.id;
      guiaDesenhado = '';
      renderGuia();
    });
    regua.append(chip);
  });
  return regua;
}

/**
 * Centraliza a fase aberta na régua. Só depois de estar no documento: fora
 * dele clientWidth é 0 e a conta daria sempre o começo da lista. Não usa
 * scrollIntoView de propósito — ele arrastaria a tela inteira no celular.
 */
function centralizarRegua(regua) {
  const ativo = regua.querySelector('.is-on');
  if (ativo) regua.scrollLeft = ativo.offsetLeft - (regua.clientWidth - ativo.offsetWidth) / 2;
}

/** Card do salto de desenvolvimento, quando a idade cai numa das janelas. */
function cardSalto(salto) {
  const card = el('div', 'card guia-salto');
  card.append(topoGuia('✨', 'tint-sleep', `Período de salto · ${salto.semanas}`, salto.titulo));
  // Texto longo recolhido: o cabeçalho já diz o essencial; quem quiser abre.
  const mais = el('details', 'guia-mais');
  const sum = document.createElement('summary');
  sum.append(el('span', null, 'Ver o que você pode perceber'), el('span', 'guia-seta', '›'));
  mais.append(sum);
  mais.append(el('p', 'guia-nota',
    'Alguns bebês ficam mais irritados, pedem mais colo ou mudam o sono enquanto uma habilidade '
    + 'nova amadurece. Isso não acontece da mesma maneira com todos os bebês, e muitos passam '
    + 'por esta fase sem nada disso — não é um evento médico nem um calendário exato.'));
  mais.append(el('b', 'guia-sub', 'O que você pode perceber'));
  mais.append(listaGuia(salto.perceber));
  mais.append(el('b', 'guia-sub', 'O que pode estar acontecendo'));
  mais.append(el('p', 'guia-p', salto.amadurecendo));
  card.append(mais);
  return card;
}

/** "O que seu bebê pode estar sentindo": cards curtos, linguagem de cuidado. */
function cardsSentindo(fase) {
  const grade = el('div', 'guia-sent-grid');
  const icones = [['💭', 'tint-sleep'], ['🤍', 'tint-lamp'], ['🌙', 'tint-med']];
  fase.sentindo.forEach((s, i) => {
    const c = el('div', 'card guia-sent');
    const [emoji, tint] = icones[i % icones.length];
    c.append(topoGuia(emoji, tint, s.titulo));
    c.append(el('p', 'guia-p', s.texto));
    grade.append(c);
  });
  return [el('h2', 'section-title', 'O que seu bebê pode estar sentindo'), grade];
}

/** Categorias em sanfona: a primeira já aberta, as outras com uma prévia. */
function cardsCategorias(fase) {
  const stack = el('div', 'stack');
  GUIA.CATEGORIAS.forEach((cat, i) => {
    const itens = fase.blocos[cat.id] || [];
    if (!itens.length) return;
    const acc = el('details', 'guia-acc');
    acc.open = false; // o resumo do topo já traz o principal; aqui é para quem quer mais
    const sum = document.createElement('summary');
    sum.append(el('span', `guia-ic ${cat.tint}`, cat.emoji));
    const txt = el('div', 'guia-card-txt');
    txt.append(el('b', null, cat.rotulo));
    txt.append(el('span', 'guia-prev', itens[0].texto));
    sum.append(txt);
    sum.append(el('span', 'guia-seta', '›'));
    acc.append(sum, listaGuia(itens));
    stack.append(acc);
  });
  return [el('h2', 'section-title', 'Nesta fase, por área'), stack];
}

/** "O que você pode fazer" — sugestões da idade, nunca prescrição. */
function cardFazer(fase) {
  const card = el('div', 'card guia-fazer');
  card.append(topoGuia('🤲', 'tint-lamp', 'Você pode ajudar assim', 'Ideias simples para esta fase'));
  card.append(listaGuia(fase.fazer, 'is-check'));
  card.append(el('p', 'muted small', 'São sugestões gerais para a idade e não substituem a orientação do pediatra.'));
  return card;
}

/** "Quando procurar orientação" — separa "pode ser normal" de "converse com o pediatra". */
function cardAtencao(fase, dias) {
  const card = el('div', 'card guia-alerta');
  card.append(topoGuia('🩺', 'tint-med', 'Quando procurar orientação',
    'Esta aba não diagnostica nada — ela ajuda a saber a hora de perguntar.'));
  card.append(el('p', 'guia-ok',
    'Tudo o que está acima é o que costuma ser comum nesta fase e varia bastante de bebê para bebê.'));
  // O que pede atendimento no mesmo dia vem antes e em caixa própria: é o que
  // não pode passar batido numa leitura rápida.
  const urgente = GUIA.urgenteParaIdade(dias);
  if (urgente) {
    const caixa = el('div', 'guia-urgente');
    caixa.append(el('b', 'guia-sub is-urgente', `⚠️ ${urgente.titulo}`));
    caixa.append(listaGuia(urgente.itens, 'is-urgente'));
    card.append(caixa);
  }
  card.append(el('b', 'guia-sub', 'Converse com o pediatra se'));
  card.append(listaGuia(fase.atencao));
  return card;
}

/** Rodapé: em que fontes cada coisa foi baseada. */
function cardFontes(fase) {
  const det = el('details', 'guia-fontes');
  const sum = document.createElement('summary');
  sum.textContent = 'De onde vem esta informação';
  det.append(sum);
  const ul = el('ul', 'guia-lista');
  GUIA.fontesDaFase(fase).forEach((sigla) => {
    const fonte = GUIA.FONTES[sigla];
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = fonte.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = fonte.nome;
    li.append(a);
    ul.append(li);
  });
  det.append(ul);
  det.append(el('p', 'muted small',
    'Os textos são escritos por nós a partir dessas fontes, nunca copiados delas. Referências de '
    + 'aplicativos como BabyCenter e The Wonder Weeks serviram só para pensar o formato da tela.'));
  return det;
}

/**
 * Monta (ou reaproveita) o guia da fase na aba Evolução.
 *
 * Os blocos entram como FILHOS DIRETOS da tela, antes da âncora "Crescimento",
 * e não dentro de uma div de embrulho: o ritmo vertical do app
 * (`#main .view > * + *`) só alcança filho direto, então com wrapper os cards
 * e os títulos de seção ficariam colados uns nos outros. Cada nó do guia leva
 * `data-guia` para o próximo render saber o que é dele e o que é da tela.
 */
function renderGuia() {
  const view = $('#view-evolucao');
  const ancora = $('#guiaAncora');
  const dias = idadeGuia();
  const faseHoje = dias == null ? null : GUIA.faseParaIdade(dias);
  const fase = (faseEspiada && GUIA.FASES.find((f) => f.id === faseEspiada)) || faseHoje;

  // Redesenhar a cada mamada registrada fecharia as sanfonas que o pai abriu.
  const chave = fase ? `${fase.id}|${faseHoje.id}|${dias}` : 'sem-data';
  if (guiaDesenhado === chave) return;
  guiaDesenhado = chave;

  view.querySelectorAll('[data-guia]').forEach((n) => n.remove());

  const blocos = [];
  let regua = null;
  if (!fase) {
    blocos.push(...guiaSemData());
  } else {
    blocos.push(cardIdade(dias, fase, faseHoje));
    regua = cardRegua(fase, faseHoje);
    blocos.push(regua);

    // Espiando outra fase, o salto mostrado é o daquela fase, não o de hoje.
    const refSalto = fase.id === faseHoje.id ? dias : Math.min(fase.de + 3, fase.ate);
    const salto = GUIA.saltoParaIdade(refSalto);
    if (salto) blocos.push(cardSalto(salto));

    blocos.push(...cardsSentindo(fase));
    blocos.push(...cardsCategorias(fase));
    blocos.push(cardFazer(fase));
    blocos.push(cardAtencao(fase, fase.id === faseHoje.id ? dias : fase.de));
    blocos.push(cardFontes(fase));
  }

  blocos.forEach((no) => {
    no.dataset.guia = '';
    view.insertBefore(no, ancora);
  });
  if (regua) centralizarRegua(regua);
}

/* ================================================================ ATIVIDADES */

let musicasDesenhadas = false;

/**
 * Botão que troca por um player do Spotify embutido, sem sair do app. O iframe só
 * entra no toque: 15 players carregando de cara pesariam a tela e gastariam dados.
 * Sem login Premium no navegador, o Spotify toca só uma prévia de 30 segundos.
 */
function playerMusica(m) {
  const btn = el('button', 'btn btn-ghost block musica-play', `▶ Ouvir no Spotify · ${m.artista}`);
  btn.type = 'button';
  btn.addEventListener('click', () => {
    vibrar();
    const frame = el('iframe', 'musica-spotify');
    frame.src = `https://open.spotify.com/embed/track/${m.spotify}?utm_source=generator`;
    frame.title = `${m.titulo} — ${m.artista} no Spotify`;
    frame.loading = 'lazy';
    frame.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
    btn.replaceWith(frame);
  });
  return btn;
}

/** Mostra só as músicas do momento escolhido (null = todas), sem redesenhar. */
function filtrarMusicas(momento) {
  $$('#musicasFiltro .guia-chip').forEach((c) => {
    const on = (c.dataset.momento || null) === momento;
    c.classList.toggle('is-on', on);
    c.setAttribute('aria-pressed', String(on));
  });
  $$('#musicasLista .musica').forEach((acc) => {
    acc.hidden = Boolean(momento) && !acc.dataset.momentos.split(' ').includes(momento);
  });
}

/**
 * Músicas em sanfona (mesmo visual das categorias do Guia), desenhadas uma vez,
 * com chips de momento no topo. Filtrar só esconde cards: player aberto e letra
 * expandida continuam onde estavam.
 */
function renderAtividades() {
  if (musicasDesenhadas) return;
  musicasDesenhadas = true;
  const filtro = $('#musicasFiltro');
  [{ id: null, rotulo: 'Todas' }, ...MOMENTOS].forEach((mo) => {
    const chip = el('button', 'guia-chip', mo.emoji ? `${mo.emoji} ${mo.rotulo}` : mo.rotulo);
    chip.type = 'button';
    if (mo.id) chip.dataset.momento = mo.id;
    chip.addEventListener('click', () => { vibrar(); filtrarMusicas(mo.id); });
    filtro.append(chip);
  });
  const lista = $('#musicasLista');
  MUSICAS.forEach((m) => {
    const principal = MOMENTOS.find((mo) => mo.id === m.momentos[0]);
    const acc = el('details', 'guia-acc musica');
    acc.dataset.momentos = m.momentos.join(' ');
    const sum = document.createElement('summary');
    sum.append(el('span', `guia-ic ${principal.tint}`, principal.emoji));
    const txt = el('div', 'guia-card-txt');
    const titulo = el('b');
    titulo.textContent = m.titulo;
    const rotulos = m.momentos.map((id) => MOMENTOS.find((mo) => mo.id === id).rotulo);
    if (m.lingua === 'en') rotulos.push('em inglês');
    txt.append(titulo, el('span', 'guia-prev', rotulos.join(' · ')));
    sum.append(txt, el('span', 'guia-seta', '›'));
    const letra = el('p', 'musica-letra');
    letra.textContent = m.letra;
    acc.append(sum, playerMusica(m), letra);
    lista.append(acc);
  });
  // De noite (19h às 6h) a lista já abre nas músicas de dormir.
  const h = new Date().getHours();
  filtrarMusicas(h >= 19 || h < 6 ? 'dormir' : null);
}

/* ================================================================ EVOLUÇÃO */

/**
 * Medidor da faixa da OMS: a trilha mostra a faixa esperada (P3–P97) e a
 * bolinha marca onde a medida caiu. Os números ficam em texto embaixo, então
 * a cor nunca é a única informação.
 */
function medidorFaixa(valor, r, m) {
  const span = r.p97 - r.p3;
  const lo = r.p3 - span * 0.25;
  const hi = r.p97 + span * 0.25;
  const pos = (v) => `${Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100)).toFixed(1)}%`;
  const wrap = el('div', 'faixa');
  const trilha = el('div', 'faixa-trilha');
  const zona = el('span', 'faixa-zona');
  zona.style.left = pos(r.p3);
  zona.style.right = `calc(100% - ${pos(r.p97)})`;
  const ponto = el('span', `faixa-ponto is-${r.faixa}`);
  ponto.style.left = pos(valor);
  trilha.append(zona, ponto);
  const eixo = el('div', 'faixa-eixo');
  eixo.append(el('span', null, `${num(r.p3, m.faixa)}${m.unidade}`), el('span', null, 'esperado'),
    el('span', null, `${num(r.p97, m.faixa)}${m.unidade}`));
  wrap.append(trilha, eixo);
  return wrap;
}

const MEDIDAS = [
  // casas: o valor medido (a balança dá gramas); faixa: a curva, onde 1 casa basta.
  { campo: 'weightKg', ind: 'peso', emoji: '⚖️', rotulo: 'Peso', unidade: 'kg', casas: 2, faixa: 1 },
  { campo: 'heightCm', ind: 'altura', emoji: '📏', rotulo: 'Altura', unidade: 'cm', casas: 1, faixa: 1 },
];

const FAIXA_TEXTO = {
  esperado: 'dentro do esperado',
  atencao: 'fora da faixa usual',
  alerta: 'bem fora da faixa usual',
};

const num = (v, casas = 1) => v.toLocaleString('pt-BR', { maximumFractionDigits: casas });

function renderEvolucao() {
  $('#view-evolucao').dataset.sub = evoAba;
  $$('.subtab').forEach((b) => {
    const ativa = b.dataset.evo === evoAba;
    b.classList.toggle('is-active', ativa);
    b.setAttribute('aria-selected', String(ativa));
  });

  const { sex, birth } = state.baby;
  const grid = $('#medidaGrid');
  grid.innerHTML = '';

  MEDIDAS.forEach((m) => {
    const ev = S.ultimaMedida(m.campo);
    const card = el('div', 'measure');
    card.append(el('span', 'measure-top', `${m.emoji} ${m.rotulo}`));
    if (!ev) {
      card.append(el('b', 'measure-val', '—'), el('span', 'measure-sub', 'sem registro'));
      grid.append(card);
      return;
    }
    card.append(el('b', 'measure-val', `${num(ev[m.campo], m.casas)}${m.unidade}`));
    card.append(el('span', 'measure-sub', fmtDate(ev.at)));

    // A curva compara na idade que ela tinha no dia da medição, não hoje.
    const r = CRESC.avaliar(m.ind, ev[m.campo], sex, S.ageDays(ev.at));
    if (r) {
      card.append(el('span', `chip-faixa is-${r.faixa}`, `P${Math.round(r.percentil)} · ${FAIXA_TEXTO[r.faixa]}`));
      card.append(medidorFaixa(ev[m.campo], r, m));
    }
    grid.append(card);
  });

  // Sem sexo ou sem nascimento não existe curva — diga qual falta, não some.
  const falta = [];
  if (!birth) falta.push('a data de nascimento');
  if (!sex) falta.push('o sexo');
  $('#evolucaoNota').textContent = falta.length
    ? `Informe ${falta.join(' e ')} nos Ajustes (⚙️) para comparar com as curvas da OMS.`
    : 'Curvas de crescimento da OMS e referências gerais por idade — não é conselho médico.';

  renderEvolucaoRotina($('#evolucaoRotina'));
  renderGuia();
  if (evoAba === 'diario') { renderConquistas(); renderDiario(); }
  if (evoAba === 'comida') renderComida();
}

/** Como a rotina dos últimos 7 dias se compara com o esperado para a idade. */
function renderEvolucaoRotina(container) {
  container.innerHTML = '';
  const dias = S.ageDays();
  if (dias == null) return;

  const media = (ler) => {
    let total = 0;
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      total += ler(S.daySummary(d));
    }
    return total / 7;
  };

  const sono = S.recommendedSleepH();
  const linhas = [
    ['💧', 'Xixis por dia', media((r) => r.xixis), CRESC.refXixi(dias), (v) => num(v, 1)],
    ['💩', 'Cocôs por dia', media((r) => r.cocos), CRESC.refCoco(dias), (v) => num(v, 1)],
    ['😴', 'Sono por dia', media((r) => r.minutosDormindo) / 60,
      sono ? { min: sono.min, max: sono.max } : null, (v) => fmtMin(v * 60)],
  ];

  const card = el('div', 'card');
  card.append(el('div', 'sleepbar-top', '<span>Média dos últimos 7 dias</span>'));
  let semMeta = false;
  const abaixo = [];
  linhas.forEach(([emoji, rotulo, valor, ref, fmt]) => {
    const linha = el('div', 'evo-line');
    linha.append(el('span', null, `${emoji} ${rotulo}`));
    linha.append(el('b', null, fmt(valor)));
    if (!ref) {
      linha.append(el('span', 'chip-faixa', 'sem meta'));
      semMeta = true;
    } else {
      const alvo = ref.max ? `${fmt(ref.min)}–${fmt(ref.max)}` : `mín. ${fmt(ref.min)}`;
      const ok = valor >= ref.min - 0.05 && (!ref.max || valor <= ref.max + 0.05);
      if (valor < ref.min - 0.05) abaixo.push(rotulo);
      linha.append(el('span', `chip-faixa is-${ok ? 'esperado' : 'atencao'}`, alvo));
      // Barrinha: quanto da meta o dia médio alcança (a marca é o mínimo/faixa).
      const teto = Math.max(valor, ref.max ? ref.max * 1.15 : ref.min * 1.6) || 1;
      const barra = el('div', 'evo-barra');
      const meta = el('span', 'evo-meta');
      meta.style.left = `${(ref.min / teto) * 100}%`;
      meta.style.right = ref.max ? `${100 - (ref.max / teto) * 100}%` : '0';
      const fill = el('span', `evo-fill is-${ok ? 'esperado' : 'atencao'}`);
      fill.style.width = `${Math.min(100, (valor / teto) * 100)}%`;
      barra.append(meta, fill);
      card.append(linha, barra);
      return;
    }
    card.append(linha);
  });
  if (semMeta) {
    card.append(el('p', 'muted small', 'Depois das primeiras semanas, a frequência de cocô '
      + 'varia demais entre bebês saudáveis para virar meta.'));
  }
  // Âmbar sem explicação só preocupa: diga o que costuma ser e quando ligar.
  if (abaixo.includes('Xixis por dia')) {
    card.append(el('p', 'evo-dica', 'Xixis abaixo da referência. Se as fraldas estão pesadas e '
      + `${gen('ele', 'ela')} mama bem, costuma ser só registro incompleto. Fralda seca por 6 horas ou mais, `
      + 'boca seca ou moleza: fale com o pediatra.'));
  }
  if (abaixo.includes('Sono por dia')) {
    card.append(el('p', 'evo-dica', 'Sono abaixo da referência. A faixa é uma média e muitos bebês '
      + 'saudáveis dormem menos; confira se as sonecas curtas estão sendo registradas. Se '
      + `${gen('ele parece irritado', 'ela parece irritada')} demais ou difícil de acalmar, comente na próxima consulta.`));
  }
  container.append(card);
}

/** Registrar (ev = null) ou editar uma medição de peso/altura. */
function sheetMedida(ev = null) {
  const form = el('form');
  const ultimoPeso = S.ultimaMedida('weightKg');
  const ultimaAltura = S.ultimaMedida('heightCm');
  form.innerHTML = `
    <label class="field"><span>Quando</span>
      <input type="datetime-local" name="at" value="${toLocalInput(ev ? ev.at : Date.now())}" required></label>
    <label class="field"><span>Peso (kg)</span>
      <input type="number" name="peso" step="0.005" min="0.5" max="40" inputmode="decimal"
        value="${ev && ev.weightKg > 0 ? ev.weightKg : ''}"
        placeholder="${ultimoPeso ? num(ultimoPeso.weightKg, 3) : 'Ex.: 4,25'}"></label>
    <label class="field"><span>Altura (cm)</span>
      <input type="number" name="altura" step="0.1" min="20" max="150" inputmode="decimal"
        value="${ev && ev.heightCm > 0 ? ev.heightCm : ''}"
        placeholder="${ultimaAltura ? num(ultimaAltura.heightCm, 1) : 'Ex.: 54,5'}"></label>
    <p class="muted small">Pode preencher só um dos dois.</p>
    <button class="btn btn-primary block" type="submit">Salvar medida</button>
    ${ev ? '<button class="btn btn-ghost block" type="button" id="medidaDel">Apagar registro</button>' : ''}`;

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const at = fromLocalInput(form.at.value);
    const peso = Number(form.peso.value);
    const altura = Number(form.altura.value);
    if (!at) { toast('Confira a data'); return; }
    if (!(peso > 0) && !(altura > 0)) { toast('Informe o peso ou a altura'); return; }
    // Campo em branco vira null (e não "sem alteração") para dar para corrigir
    // uma medida que foi lançada com o valor errado.
    const campos = { at, weightKg: peso > 0 ? peso : null, heightCm: altura > 0 ? altura : null };
    if (ev) S.updateEvent(ev.id, campos);
    else S.addEvent({ type: 'measure', ...campos });
    closeSheet();
    toast(ev ? 'Medida atualizada' : 'Medida registrada');
  });
  const del = form.querySelector('#medidaDel');
  if (del) del.addEventListener('click', () => {
    apagarRegistro(ev);
  });
  openSheet(ev ? 'Editar peso e altura' : 'Peso e altura', form);
}

function textoResumo() {
  const ref = refDia();
  const resumo = S.daySummary(ref);
  const nome = state.baby.name || 'Bebê';
  const linhas = [
    `${nome} — ${ref.toLocaleDateString('pt-BR')}`,
    `Mamadas: ${resumo.mamadas} (${fmtMin(resumo.minutosMamando)} no total)`,
    `Fraldas: ${resumo.xixis} xixi · ${resumo.cocos} cocô`,
    `Sono registrado: ${fmtMin(resumo.minutosDormindo)}`,
    `Alertas: ${resumo.remedios} registros`,
    '',
  ];
  resumo.eventos.filter((ev) => ev.type !== 'question').forEach((ev) => {
    const sub = subtituloEvento(ev);
    const marca = ev.ongoing ? ' (em andamento)' : '';
    linhas.push(`${fmtTime(ev.at)}  ${tituloEvento(ev)}${marca}${sub ? ` — ${sub}` : ''}`);
  });
  return linhas.join('\n');
}

function sheetAgenda() {
  const wrap = el('div');
  const linhas = S.agenda(24);
  if (!linhas.length) {
    wrap.append(el('p', 'empty', 'Registre uma mamada e a primeira dose de cada remédio para o app projetar os horários.'));
  } else {
    linhas.forEach((l) => {
      const linha = el('div', 'agenda-line');
      linha.append(el('b', null, `~${fmtTime(l.at)}`), el('span', null, `${l.emoji} ${l.text}`));
      if (new Date(l.at).getDate() !== new Date().getDate()) {
        linha.append(el('span', 'muted small', fmtDate(l.at)));
      }
      wrap.append(linha);
    });
    const copiarBtn = el('button', 'btn btn-primary block', 'Copiar horários');
    copiarBtn.addEventListener('click', () => {
      copiar(linhas.map((l) => `${fmtTime(l.at)} ${l.text}`).join('\n'));
    });
    wrap.append(copiarBtn);
    wrap.append(el('p', 'muted small', 'São estimativas pelo padrão do bebê e mudam a cada registro. '
      + 'Com as notificações ativas (aba Alertas), o celular avisa 10 min antes sozinho.'));
  }
  openSheet('Próximas 24 horas', wrap);
}


/* ================================================================ passagem de turno */

/*
 * Quando o app volta depois de 2h ou mais longe deste aparelho (o outro
 * cuidador ficou com o bebê), o Início abre com um resumo do que foi
 * registrado nesse tempo. Usa o `updatedAt` dos registros, que a sincronização
 * carimba quando eles chegam, então pega o que veio do outro celular.
 */
const VISTO_KEY = 'rotina-bebe:visto';
let turnoDesde = null;

function marcarVisto() {
  if (!document.hidden) localStorage.setItem(VISTO_KEY, String(Date.now()));
}

function checarTurno() {
  const visto = Number(localStorage.getItem(VISTO_KEY)) || 0;
  if (visto && Date.now() - visto >= 2 * MS_HOUR) turnoDesde = visto;
  marcarVisto();
}

function cardTurno() {
  if (!turnoDesde) return null;
  const desde = turnoDesde;
  const novos = state.events.filter((e) => !e.deleted && e.type !== 'question'
    && (e.at > desde || (e.updatedAt || 0) > desde) && e.at > desde - 24 * MS_HOUR);
  if (!novos.length) return null;
  const feeds = novos.filter((e) => e.type === 'feed');
  const fraldas = novos.filter((e) => e.type === 'diaper');
  const sonos = novos.filter((e) => e.type === 'sleep' && e.endAt);
  const meds = novos.filter((e) => e.type === 'med');
  const itens = [];
  if (feeds.length) {
    const ult = feeds[feeds.length - 1];
    const lado = ult.lastSide ? `, lado ${SIDE_LABEL[ult.lastSide]}` : '';
    itens.push(`🍼 ${feeds.length} mamada${feeds.length > 1 ? 's' : ''} · última às ${fmtTime(ult.at)}${lado}`);
  }
  if (fraldas.length) {
    const xixi = fraldas.filter((e) => e.kind !== 'cocô').length;
    const coco = fraldas.filter((e) => e.kind !== 'xixi').length;
    itens.push(`💧 ${fraldas.length} fralda${fraldas.length > 1 ? 's' : ''} · ${xixi} com xixi, ${coco} com cocô`);
  }
  if (sonos.length) {
    const min = sonos.reduce((t, e) => t + (e.endAt - e.at) / MS_MIN, 0);
    itens.push(`😴 dormiu ${fmtMin(min)} em ${sonos.length} soneca${sonos.length > 1 ? 's' : ''}`);
  }
  if (meds.length) itens.push(`💊 ${[...new Set(meds.map((e) => e.name))].join(', ')} dado${meds.length > 1 ? 's' : ''}`);
  const outros = novos.length - feeds.length - fraldas.length - sonos.length - meds.length;
  if (outros > 0) itens.push(`📝 mais ${outros} registro${outros > 1 ? 's' : ''}`);

  const card = el('div', 'card turno');
  card.append(el('h3', null, `Enquanto você estava fora · desde ${fmtTime(desde)}`));
  const lista = el('ul');
  itens.forEach((t) => lista.append(el('li', null, t)));
  card.append(lista);
  const ok = el('button', 'link-btn', 'Entendi');
  ok.type = 'button';
  ok.addEventListener('click', () => { turnoDesde = null; render(); });
  card.append(ok);
  return card;
}

/* ================================================================ conquistas da semana */

/** Só o que melhorou: a semana (7 dias até ontem) contra a anterior. */
function conquistasSemana() {
  const hoje0 = S.dayBounds()[0];
  const semana = (ini, fim) => state.events.filter((e) => !e.deleted && e.at >= ini && e.at < fim);
  const atual = semana(hoje0 - 7 * 24 * MS_HOUR, hoje0);
  const anterior = semana(hoje0 - 14 * 24 * MS_HOUR, hoje0 - 7 * 24 * MS_HOUR);
  const maiorSono = (evs) => Math.max(0, ...evs.filter((e) => e.type === 'sleep' && e.endAt).map((e) => (e.endAt - e.at) / MS_MIN));
  const sonoTotal = (evs) => evs.filter((e) => e.type === 'sleep' && e.endAt).reduce((t, e) => t + (e.endAt - e.at) / MS_MIN, 0) / 7;
  const out = [];
  const m1 = maiorSono(atual); const m0 = maiorSono(anterior);
  if (m1 >= 60 && m0 > 0 && m1 - m0 >= 10) out.push(`Maior sono seguido: ${fmtMin(m1)}, ${fmtMin(m1 - m0)} a mais que na semana anterior`);
  else if (m1 >= 60 && !m0) out.push(`Maior sono seguido da semana: ${fmtMin(m1)}`);
  const t1 = sonoTotal(atual); const t0 = sonoTotal(anterior);
  if (t0 > 0 && t1 - t0 >= 20) out.push(`Dormiu em média ${fmtMin(t1 - t0)} a mais por dia`);
  const pesos = S.medidas().filter((e) => e.weightKg > 0);
  if (pesos.length >= 2) {
    const [a, b] = pesos.slice(-2);
    const g = Math.round((b.weightKg - a.weightKg) * 1000);
    if (g > 0 && Date.now() - b.at < 30 * 24 * MS_HOUR) out.push(`Ganhou ${g} g desde ${fmtDate(a.at)}`);
  }
  return out;
}

function renderConquistas() {
  const caixa = $('#conquistas');
  caixa.innerHTML = '';
  const itens = conquistasSemana();
  if (!itens.length) return;
  const card = el('div', 'card conquistas');
  card.append(el('div', 'sleepbar-top', '<span>🏆 Conquistas da semana</span>'));
  const lista = el('ul');
  itens.forEach((t) => lista.append(el('li', null, t)));
  card.append(lista);
  caixa.append(card);
}

/** Aos domingos, a primeira conquista aparece no Início (dá para dispensar). */
function cardConquistaInicio() {
  if (new Date().getDay() !== 0) return null;
  const chave = `rotina-bebe:conquista:${new Date().toDateString()}`;
  if (localStorage.getItem(chave)) return null;
  const [primeira] = conquistasSemana();
  if (!primeira) return null;
  const card = el('div', 'card conquista');
  card.append(el('div', 'chip tint-lamp', '🏆'));
  const corpo = el('div', 'prox-b');
  corpo.append(el('b', null, 'Conquista da semana'), el('p', null, primeira));
  card.append(corpo);
  const fechar = el('button', 'icon-btn', '✕');
  fechar.type = 'button';
  fechar.setAttribute('aria-label', 'Dispensar');
  fechar.addEventListener('click', () => { localStorage.setItem(chave, '1'); render(); });
  card.append(fechar);
  return card;
}

/* ================================================================ vacinas */

function vacinasTomadas() {
  const mapa = new Map();
  state.events.filter((e) => e.type === 'vaccine' && !e.deleted).forEach((e) => mapa.set(e.vacina, e.at));
  return mapa;
}

function vacinasPorGrupo() {
  if (!state.baby.birth) return [];
  const lista = VAC.situacao(state.baby.birth, vacinasTomadas());
  const grupos = [];
  lista.forEach((v) => {
    let g = grupos.find((x) => x.meses === v.meses);
    if (!g) { g = { meses: v.meses, quando: v.quando, itens: [] }; grupos.push(g); }
    g.itens.push(v);
  });
  return grupos;
}

function eventoVacina(id) {
  return state.events.find((e) => e.type === 'vaccine' && !e.deleted && e.vacina === id);
}

/** Marcar (ou corrigir/desmarcar) uma dose. */
function sheetVacina(v, ev = eventoVacina(v?.id)) {
  if (!v) return;
  const padrao = ev ? ev.at : Math.min(Date.now(), v.quando ?? VAC.dataDaIdade(state.baby.birth, v.meses) ?? Date.now());
  const form = el('form');
  form.innerHTML = `
    <p class="muted small">${v.dose} · indicada ${v.meses === 0 ? 'ao nascer' : `aos ${VAC.rotuloIdade(v.meses)}`}. Confira a data na caderneta.</p>
    <label class="field"><span>Tomou em</span>
      <input type="date" name="dia" value="${new Date(padrao - new Date(padrao).getTimezoneOffset() * MS_MIN).toISOString().slice(0, 10)}" required></label>
    <button class="btn btn-primary block" type="submit">${ev ? 'Salvar' : 'Marcar como tomada'}</button>
    ${ev ? '<button class="btn btn-ghost block" type="button" id="vacDel">Desmarcar</button>' : ''}`;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const at = new Date(`${form.dia.value}T12:00:00`).getTime();
    if (!Number.isFinite(at)) { toast('Confira a data'); return; }
    if (ev) S.updateEvent(ev.id, { at });
    else S.addEvent({ type: 'vaccine', vacina: v.id, at });
    closeSheet();
    toast(`${v.nome.split(' (')[0]} marcada`);
  });
  const del = form.querySelector('#vacDel');
  if (del) del.addEventListener('click', () => apagarRegistro(ev, 'Vacina desmarcada'));
  openSheet(v.nome, form);
}

function renderVacinas() {
  const caixa = $('#vacinas');
  caixa.innerHTML = '';
  if (!state.baby.birth) {
    caixa.append(el('p', 'muted small', 'Informe a data de nascimento nos Ajustes (⚙️) para ver o calendário de vacinas.'));
    return;
  }
  const grupos = vacinasPorGrupo();
  const nenhumaMarcada = !grupos.some((g) => g.itens.some((v) => v.estado === 'tomada'));
  if (nenhumaMarcada) {
    caixa.append(el('p', 'muted small', 'Marque as que já foram tomadas olhando a caderneta. Depois o app avisa no Início quando chegar a idade da próxima.'));
  }
  // Até a próxima idade com dose pendente, mais uma; o resto fica no "ver tudo".
  const iProx = grupos.findIndex((g) => g.itens.some((v) => v.estado !== 'tomada'));
  const limite = iProx < 0 ? grupos.length : iProx + 2;
  const mais = el('details', 'guia-acc vac-mais');
  const sum = document.createElement('summary');
  sum.append(el('div', 'guia-card-txt', '<b>Ver o calendário até 15 meses</b>'), el('span', 'guia-seta', '›'));
  mais.append(sum);
  grupos.forEach((g, i) => {
    const feitas = g.itens.filter((v) => v.estado === 'tomada').length;
    const card = el('div', `card vac-grupo${g.itens.some((v) => v.estado === 'agora') ? ' is-agora' : ''}`);
    const topo = el('div', 'vac-topo');
    topo.append(el('b', null, VAC.rotuloIdade(g.meses)), el('span', null, `${fmtDate(g.quando)} · ${feitas} de ${g.itens.length}`));
    card.append(topo);
    if (feitas === g.itens.length && i < iProx) {
      card.append(el('p', 'vac-resumo', `✓ ${g.itens.map((v) => v.nome.split(' (')[0]).join(', ')}`));
    } else {
      g.itens.forEach((v) => {
        const b = el('button', `vac is-${v.estado}`);
        b.type = 'button';
        const sub = v.estado === 'tomada' ? `${v.dose} · tomada em ${fmtDate(v.tomadaEm)}`
          : v.estado === 'atrasada' ? `${v.dose} · não marcada; confira a caderneta`
            : v.dose;
        b.innerHTML = `<span class="vac-check" aria-hidden="true">${v.estado === 'tomada' ? '✓' : ''}</span>`;
        const corpo = el('span', 'vac-b');
        corpo.append(el('b', null, v.nome), el('span', null, sub));
        b.append(corpo);
        b.setAttribute('aria-label', `${v.nome}, ${sub}`);
        b.addEventListener('click', () => sheetVacina(v));
        card.append(b);
      });
      const pendentes = g.itens.filter((v) => v.estado !== 'tomada' && (v.quando ?? g.quando) <= Date.now());
      if (pendentes.length > 1 && g.quando <= Date.now()) {
        const todas = el('button', 'link-btn', `Marcar as ${pendentes.length} como tomadas em ${fmtDate(g.quando)}`);
        todas.type = 'button';
        todas.addEventListener('click', () => {
          pendentes.forEach((v) => S.addEvent({ type: 'vaccine', vacina: v.id, at: Math.min(Date.now(), (v.quando ?? g.quando) + 12 * MS_HOUR) }));
          toast(`${pendentes.length} vacinas marcadas`);
        });
        card.append(todas);
      }
    }
    (i < limite ? caixa : mais).append(card);
  });
  if (mais.children.length > 1) caixa.append(mais);
  const fonte = el('p', 'disclaimer', `Calendário do SUS conferido em dez/2026 (<a href="${VAC.FONTE_VACINAS}" target="_blank" rel="noopener">gov.br</a>). A caderneta e a unidade de saúde mandam; o calendário muda quase todo ano.`);
  caixa.append(fonte);
}

/* ================================================================ relatório de consulta */

function perguntas() {
  return state.events.filter((e) => e.type === 'question' && !e.deleted);
}

function dadosConsulta() {
  const dias = [];
  for (let i = 1; i <= 14; i += 1) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    dias.push(S.daySummary(d));
  }
  const media = (f) => dias.reduce((t, r) => t + f(r), 0) / dias.length;
  const mamadas = media((r) => r.mamadas);
  const minMamando = media((r) => r.minutosMamando);
  return {
    mamadas, porMamada: mamadas ? minMamando / mamadas : 0,
    sono: media((r) => r.minutosDormindo), xixis: media((r) => r.xixis), cocos: media((r) => r.cocos),
  };
}

function textoConsulta() {
  const d = dadosConsulta();
  const nome = state.baby.name || 'Bebê';
  const idade = fmtAge(state.baby.birth);
  const linhas = [`${nome}${idade ? ` · ${idade}` : ''} — resumo para a consulta (${new Date().toLocaleDateString('pt-BR')})`, '',
    'Média dos últimos 14 dias:',
    `• Mamadas: ${num(d.mamadas, 1)} por dia, ~${fmtMin(d.porMamada)} cada`,
    `• Sono: ${fmtMin(d.sono)} por dia`,
    `• Fraldas: ${num(d.xixis, 1)} com xixi e ${num(d.cocos, 1)} com cocô por dia`];
  const medidas = S.medidas();
  if (medidas.length) {
    linhas.push('', 'Crescimento:');
    medidas.slice(-4).forEach((m) => {
      const p = m.weightKg > 0 ? CRESC.avaliar('peso', m.weightKg, state.baby.sex, S.ageDays(m.at)) : null;
      linhas.push(`• ${fmtDate(m.at)}: ${juntar(m.weightKg > 0 ? `${num(m.weightKg, 2)} kg${p ? ` (P${Math.round(p.percentil)})` : ''}` : '', m.heightCm > 0 ? `${num(m.heightCm, 1)} cm` : '')}`);
    });
  }
  const vac = vacinasPorGrupo().flatMap((g) => g.itens);
  const proxVac = vac.find((v) => v.estado !== 'tomada');
  if (vac.length) {
    linhas.push('', `Vacinas marcadas: ${vac.filter((v) => v.estado === 'tomada').length} de ${vac.length} do calendário até 15 meses`);
    if (proxVac) linhas.push(`Próxima: ${proxVac.nome} (${proxVac.dose}) · ${VAC.rotuloIdade(proxVac.meses)}`);
  }
  const abertas = perguntas().filter((q) => !q.done);
  if (abertas.length) {
    linhas.push('', 'Perguntas:');
    abertas.forEach((q) => linhas.push(`• ${q.text}`));
  }
  return linhas.join('\n');
}

function sheetConsulta() {
  const wrap = el('div', 'consulta');
  const pre = el('div');
  const desenhar = () => {
    pre.innerHTML = '';
    const d = dadosConsulta();
    pre.append(el('h4', null, 'Média dos últimos 14 dias'));
    const ul = el('ul');
    [`Mamadas: ${num(d.mamadas, 1)} por dia, ~${fmtMin(d.porMamada)} cada`, `Sono: ${fmtMin(d.sono)} por dia`,
      `Fraldas: ${num(d.xixis, 1)} com xixi e ${num(d.cocos, 1)} com cocô por dia`].forEach((t) => ul.append(el('li', null, t)));
    pre.append(ul);
    const peso = S.ultimaMedida('weightKg');
    if (peso) {
      const p = CRESC.avaliar('peso', peso.weightKg, state.baby.sex, S.ageDays(peso.at));
      pre.append(el('h4', null, 'Último peso'));
      pre.append(el('p', 'small', `${num(peso.weightKg, 2)} kg em ${fmtDate(peso.at)}${p ? ` · P${Math.round(p.percentil)}` : ''}`));
    }
    pre.append(el('h4', null, 'Perguntas para o pediatra'));
    const lista = perguntas();
    if (!lista.length) pre.append(el('p', 'muted small', 'Anote aqui as dúvidas que surgem durante a semana.'));
    lista.forEach((q) => {
      const linha = el('label', `pergunta${q.done ? ' is-feita' : ''}`);
      const chk = el('input'); chk.type = 'checkbox'; chk.checked = !!q.done;
      chk.addEventListener('change', () => { S.updateEvent(q.id, { done: chk.checked }); desenhar(); });
      const txt = el('span'); txt.textContent = q.text;
      const del = el('button', 'del', '✕'); del.type = 'button'; del.setAttribute('aria-label', 'Apagar pergunta');
      del.addEventListener('click', (e) => { e.preventDefault(); S.removeEvent(q.id); desenhar(); toast('Pergunta apagada', () => { S.restoreEvent(q.id); desenhar(); }); });
      linha.append(chk, txt, del);
      pre.append(linha);
    });
  };
  const nova = el('form', 'nova-pergunta');
  nova.innerHTML = '<input type="text" name="q" placeholder="Ex.: quando começar a dar água?" maxlength="200" aria-label="Nova pergunta"><button class="btn btn-ghost" type="submit">Anotar</button>';
  nova.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = nova.q.value.trim();
    if (!t) return;
    S.addEvent({ type: 'question', text: t, done: false });
    nova.q.value = '';
    desenhar();
  });
  const compartilhar = el('button', 'btn btn-primary block', 'Compartilhar resumo');
  compartilhar.type = 'button';
  compartilhar.addEventListener('click', async () => {
    const texto = textoConsulta();
    if (navigator.share) {
      try { await navigator.share({ text: texto }); return; } catch { /* cancelou: cai no copiar */ }
    }
    copiar(texto);
  });
  desenhar();
  wrap.append(pre, nova, compartilhar,
    el('p', 'muted small', 'Mostre na consulta ou mande para o pediatra. Médias de registros; não é diagnóstico.'));
  openSheet('Relatório para a consulta', wrap);
}

/* ================================================================ comida (introdução alimentar) */

const ACEITE = { gostou: '😋 gostou', pouco: '🤏 comeu pouco', recusou: '🙅 recusou' };
const ALERGENOS = [
  ['ovo', 'Ovo'], ['leite', 'Leite de vaca'], ['trigo', 'Trigo'], ['amendoim', 'Amendoim'],
  ['castanhas', 'Castanhas'], ['peixe', 'Peixe'], ['soja', 'Soja'], ['frutos-do-mar', 'Frutos do mar'],
];
const ALIMENTOS_SUGERIDOS = ['banana', 'abacate', 'maçã', 'pera', 'mamão', 'manga', 'batata-doce', 'abóbora', 'cenoura',
  'chuchu', 'abobrinha', 'brócolis', 'feijão', 'arroz', 'carne', 'frango', 'ovo', 'peixe', 'mandioquinha', 'inhame'];

function comidas() {
  return state.events.filter((e) => e.type === 'food' && !e.deleted);
}

function sheetComida(ev = null) {
  const form = el('form');
  const marcados = new Set(ev?.alergenos || []);
  form.innerHTML = `
    <label class="field"><span>Alimento</span>
      <input type="text" name="food" list="sugestoesComida" value="${ev ? ev.food.replace(/"/g, '&quot;') : ''}" placeholder="Ex.: banana" required autocomplete="off"></label>
    <datalist id="sugestoesComida">${ALIMENTOS_SUGERIDOS.map((a) => `<option value="${a}">`).join('')}</datalist>
    <div class="field"><span>Como foi</span>
      <div class="seg seg-3" role="radiogroup" aria-label="Como foi">
        ${Object.entries(ACEITE).map(([k, v]) => `<label class="seg-opt"><input type="radio" name="aceitou" value="${k}"${(ev ? ev.aceitou : 'gostou') === k ? ' checked' : ''}><span>${v}</span></label>`).join('')}
      </div></div>
    <div class="field"><span>Tem algum destes? (alergênicos)</span>
      <div class="chips-escolha">${ALERGENOS.map(([k, v]) => `<label><input type="checkbox" name="al" value="${k}"${marcados.has(k) ? ' checked' : ''}><span>${v}</span></label>`).join('')}</div></div>
    <label class="switch"><span>Teve alguma reação (manchas, inchaço, vômito)?</span>
      <input type="checkbox" name="reacao"${ev?.reacao ? ' checked' : ''}></label>
    <label class="field"><span>Observação</span><input type="text" name="nota" value="${ev?.nota ? ev.nota.replace(/"/g, '&quot;') : ''}" maxlength="140" autocomplete="off"></label>
    <button class="btn btn-primary block" type="submit">Salvar</button>
    ${ev ? '<button class="btn btn-ghost block" type="button" id="comidaDel">Apagar registro</button>' : ''}`;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const dados = new FormData(form);
    const campos = {
      food: String(dados.get('food') || '').trim().toLowerCase(),
      aceitou: dados.get('aceitou') || 'gostou',
      alergenos: dados.getAll('al'),
      reacao: dados.get('reacao') === 'on',
      nota: String(dados.get('nota') || '').trim(),
    };
    if (!campos.food) { toast('Qual foi o alimento?'); return; }
    if (ev) S.updateEvent(ev.id, campos);
    else S.addEvent({ type: 'food', ...campos });
    closeSheet();
    toast(campos.reacao ? 'Registrado. Reação: fale com o pediatra antes de oferecer de novo' : 'Alimento registrado');
  });
  const del = form.querySelector('#comidaDel');
  if (del) del.addEventListener('click', () => apagarRegistro(ev));
  openSheet(ev ? 'Editar alimento' : 'Registrar alimento', form);
}

function renderComida() {
  const dias = S.ageDays();
  const intro = $('#comidaIntro');
  intro.innerHTML = '';
  const card = el('div', 'card');
  const antes = dias != null && dias < 165;
  card.innerHTML = `<div class="sleepbar-top"><span>🥄 Introdução alimentar</span></div>
    <p class="small">${antes ? 'Costuma começar por volta dos <strong>6 meses</strong>, com orientação do pediatra. Até lá, leite materno ou fórmula bastam.' : 'Ofereça um alimento novo por vez e observe por alguns dias.'}
    Comida de verdade, amassada ou em pedaços macios; até 2 anos, nada de açúcar nem mel.</p>
    <p class="muted small">Base: <a href="https://www.gov.br/saude/pt-br/assuntos/saude-brasil/eu-quero-me-alimentar-melhor/Documentos/pdf/guia-alimentar-para-criancas-brasileiras-menores-de-2-anos.pdf" target="_blank" rel="noopener">Guia Alimentar para Crianças Brasileiras Menores de 2 Anos</a> (Ministério da Saúde). Não é conselho médico.</p>`;
  intro.append(card);

  const lista = comidas();
  const al = $('#comidaAlergenos');
  al.innerHTML = '';
  const caixa = el('div', 'alergenos');
  ALERGENOS.forEach(([k, v]) => {
    const com = lista.filter((e) => (e.alergenos || []).includes(k));
    const reacao = com.some((e) => e.reacao);
    const chip = el('span', `alergeno${reacao ? ' is-reacao' : com.length ? ' is-ok' : ''}`, `${reacao ? '⚠️' : com.length ? '✓' : '○'} ${v}`);
    caixa.append(chip);
  });
  al.append(caixa);

  const grupo = new Map();
  lista.forEach((e) => {
    const g = grupo.get(e.food) || { vezes: 0, ultimo: e, reacao: false };
    g.vezes += 1;
    if (e.at >= g.ultimo.at) g.ultimo = e;
    g.reacao = g.reacao || !!e.reacao;
    grupo.set(e.food, g);
  });
  const caixaLista = $('#comidaLista');
  caixaLista.innerHTML = '';
  if (!grupo.size) caixaLista.append(el('p', 'empty', 'Nenhum alimento registrado ainda.'));
  [...grupo.entries()].sort((a, b) => b[1].ultimo.at - a[1].ultimo.at).forEach(([food, g]) => {
    const item = el('div', 'item editavel');
    item.setAttribute('role', 'button');
    item.setAttribute('tabindex', '0');
    item.append(el('div', `emoji tint-${g.reacao ? 'med' : 'leaf'}`, g.reacao ? '⚠️' : '🥄'));
    const corpo = el('div', 'item-body');
    const t = el('div', 'item-title'); t.textContent = food;
    const sub = el('div', 'item-sub');
    sub.textContent = juntar(`${g.vezes}×`, ACEITE[g.ultimo.aceitou], g.reacao ? 'teve reação' : '');
    corpo.append(t, sub);
    item.append(corpo, el('div', 'item-time', fmtDate(g.ultimo.at)));
    item.addEventListener('click', () => sheetComida(g.ultimo));
    caixaLista.append(item);
  });
}

/* ================================================================ AJUSTES */

// Preenche um campo sem pisar no que o usuário está digitando (evita que um
// render disparado por sync/save sobrescreva a caixa em foco).
function setVal(sel, val) {
  const elm = $(sel);
  if (elm && document.activeElement !== elm) elm.value = val;
}

function renderAjustes() {
  setVal('#setName', state.baby.name || '');
  setVal('#setBirth', state.baby.birth || '');
  setVal('#setSex', state.baby.sex || '');
  $('#setInterval').value = String(state.settings.feedIntervalMin);
  renderModoMamada();
  const totalRegistros = state.events.filter((e) => !e.deleted).length;
  $('#version').textContent = `Rotina do Bebê · ${totalRegistros} registros`;

  $('#syncEnabled').checked = SYNC.isEnabled();
  $('#syncFields').hidden = !SYNC.isEnabled();
  setVal('#syncCode', SYNC.getCode());
  setVal('#syncDevice', S.deviceName());
  renderSyncStatus();

}

/** Texto do modo de previsão da mamada (média × intervalo fixo) nos Ajustes. */
const MODO_MAMADA = {
  media: {
    rotulo: 'Intervalo enquanto não há histórico',
    dica: 'Segue o ritmo real do bebê: a mediana dos intervalos entre mamadas dos últimos 7 dias, separada por período (dia, noite e madrugada). Até haver registros suficientes, vale o intervalo abaixo.',
  },
  intervalo: {
    rotulo: 'Intervalo entre mamadas',
    dica: 'Conta um intervalo fixo a partir do fim da última mamada, sem olhar o histórico. Útil nos primeiros dias, quando é preciso acordar o bebê para mamar.',
  },
};

function renderModoMamada() {
  const modo = S.feedMode();
  document.querySelectorAll('input[name="feedMode"]').forEach((r) => { r.checked = r.value === modo; });
  $('#feedModeHint').textContent = MODO_MAMADA[modo].dica;
  $('#setIntervalLabel').textContent = MODO_MAMADA[modo].rotulo;
}

function renderSyncStatus() {
  const el2 = $('#syncStatus');
  if (!el2) return;
  if (!SYNC.isEnabled()) { el2.textContent = 'Desligado — os dados ficam só neste aparelho.'; return; }
  const s = SYNC.status();
  const quando = s.em ? fmtTime(s.em) : '—';
  const mapa = {
    ok: s.pendentes ? `Sincronizado ${quando} · ${s.pendentes} a enviar` : `Tudo sincronizado · ${quando}`,
    sync: 'Sincronizando…',
    erro: `Sem conexão com o servidor (${s.erro || 'erro'}) — tentando de novo`,
    off: 'Desligado',
  };
  el2.textContent = mapa[s.estado] || '—';
}

function baixarBackup() {
  const blob = new Blob([S.exportData()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  const hoje = new Date();
  a.download = `rotina-bebe-${hoje.getFullYear()}-${pad(hoje.getMonth() + 1)}-${pad(hoje.getDate())}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Backup gerado');
}

/* ================================================================ ciclo */

function render() {
  const nome = state.baby.name?.trim();
  const idade = fmtAge(state.baby.birth);
  $('#topSub').textContent = [nome, idade].filter(Boolean).join(' · ') || 'Rotina do bebê';

  if (viewAtual === 'agora') renderAgora();
  else if (viewAtual === 'remedios') { renderRemedios(); renderVacinas(); }
  else if (viewAtual === 'atividades') renderAtividades();
  else if (viewAtual === 'evolucao') renderEvolucao();
  else if (viewAtual === 'ajustes') renderAjustes();
}

/** Avisa (uma vez) quando o cronômetro de arroto atinge a meta de 20 min. */
function checarMetaArroto() {
  if (!state.activeBurp) { burpAvisado = false; return; }
  const min = (Date.now() - state.activeBurp.startAt) / MS_MIN;
  if (min >= BURP_TARGET_MIN && !burpAvisado) {
    burpAvisado = true;
    vibrar([120, 80, 120]);
    toast('Arroto: 20 min atingidos ✅');
  }
}

function tick() {
  if (viewAtual === 'agora' || viewAtual === 'remedios') render();
  checarMetaArroto();
}

/* ================================================================ sincronização (UI) */

/** O que dizer quando um cronômetro começa/encerra no OUTRO celular. */
const AVISO_REMOTO = {
  feed: { inicio: '🍼 Mamada iniciada', fim: '🍼 Mamada encerrada' },
  sleep: { inicio: '😴 Soneca iniciada', fim: '🌞 Bebê acordou' },
  burp: { inicio: '💨 Arroto iniciado', fim: '💨 Arroto encerrado' },
};

function ligarEventosSync() {
  SYNC.onStatus(() => { if (viewAtual === 'ajustes') renderSyncStatus(); });

  // Quem está no outro celular precisa SABER que a soneca começou, não só ver
  // o card mudar sozinho na próxima vez que olhar.
  SYNC.onRemoteActive((mudancas) => {
    const frases = mudancas.map(({ kind, data, by }) => {
      const texto = AVISO_REMOTO[kind];
      if (!texto) return null;
      const quem = by ? `por ${by}` : 'no outro celular';
      return `${data ? texto.inicio : texto.fim} ${quem}`;
    }).filter(Boolean);
    if (!frases.length) return;
    vibrar([60, 40, 60]);
    toast(frases.join(' · '));
  });

  $('#syncDevice').addEventListener('input', (e) => { S.setDeviceName(e.target.value); });

  $('#syncEnabled').addEventListener('change', async (e) => {
    if (e.target.checked) {
      $('#syncFields').hidden = false;
      let code = $('#syncCode').value.trim() || SYNC.getCode();
      if (!code) { code = SYNC.sugerirCodigo(); $('#syncCode').value = code; }
      toast('Sincronização ligada');
      await SYNC.enable(code);
      renderSyncStatus();
      renovarPush();
    } else {
      SYNC.disable();
      $('#syncFields').hidden = true;
    }
  });

  $('#syncGen').addEventListener('click', () => {
    $('#syncCode').value = SYNC.sugerirCodigo();
    toast('Código gerado — use o mesmo no outro celular');
  });

  $('#syncCode').addEventListener('change', async (e) => {
    const code = e.target.value.trim();
    if (code.length >= 4) { await SYNC.enable(code); renderSyncStatus(); renovarPush(); }
  });

  $('#syncNow').addEventListener('click', async () => {
    if (!SYNC.isEnabled()) { toast('Ligue a sincronização e informe um código'); return; }
    toast('Sincronizando…');
    await SYNC.syncOnce();
    renderSyncStatus();
  });
}

/* ================================================================ notificações (UI) */

let pushLigado = false;

/**
 * Card de notificações conforme o estado real: ativas, desligadas, bloqueadas no
 * iPhone, sem sincronização ou fora do app da Tela de Início. Bloqueadas não
 * mostram mais o botão "Ativar" (que não fazia nada) nem caixas marcadas.
 */
async function renderPush() {
  const sup = PUSH.suporte();
  const status = $('#pushStatus');
  const card = $('#pushCard');
  const marcar = (estado, texto) => {
    card.dataset.estado = estado;
    status.textContent = texto;
    const travar = ['bloqueado', 'ios', 'sem-suporte'].includes(estado);
    $$('#pushTipos input').forEach((i) => { i.disabled = travar; });
    $('#pushTipos').classList.toggle('is-off', travar);
    $('#pushBloqueado').hidden = estado !== 'bloqueado';
  };
  $('#pushIOS').hidden = sup !== 'ios-instalar';
  $('#pushBotoes').hidden = sup !== 'ok';
  if (sup === 'ios-instalar') { marcar('ios', 'Só funcionam com o app aberto pelo ícone da Tela de Início.'); return; }
  if (sup === 'sem-suporte') { marcar('sem-suporte', 'Este navegador não suporta notificações.'); return; }
  PUSH.prepararChave();
  pushLigado = await PUSH.ativo();
  const toggle = $('#pushToggle');
  $('#pushTest').hidden = !pushLigado;
  if (PUSH.permissao() === 'denied') {
    toggle.textContent = 'Verificar de novo';
    toggle.className = 'btn btn-ghost';
    toggle.dataset.acao = 'verificar';
    marcar('bloqueado', 'Bloqueadas no iPhone. Siga os passos abaixo para liberar.');
    return;
  }
  toggle.dataset.acao = pushLigado ? 'desligar' : 'ligar';
  toggle.textContent = pushLigado ? 'Desativar neste aparelho' : 'Ativar notificações';
  toggle.className = pushLigado ? 'btn btn-ghost' : 'btn btn-primary';
  if (!SYNC.isEnabled()) {
    marcar('sem-sync', 'Ligue a sincronização em Ajustes (⚙️): os avisos saem dela.');
  } else if (pushLigado) {
    marcar('ativo', 'Ativas neste aparelho: os avisos marcados chegam mesmo com o app fechado.');
  } else {
    marcar('desligado', 'Desligadas neste aparelho.');
  }
}

function ligarEventosPush() {
  $('#pushToggle').addEventListener('click', async (e) => {
    if (e.target.dataset.acao === 'verificar') {
      await renderPush();
      toast(PUSH.permissao() === 'denied' ? 'Ainda bloqueadas nos ajustes do iPhone' : 'Liberadas! Agora é só ativar');
      return;
    }
    e.target.disabled = true;
    try {
      if (pushLigado) {
        await PUSH.desativar();
        toast('Notificações desligadas neste aparelho');
      } else {
        if (!SYNC.isEnabled()) { toast('Ligue a sincronização em Ajustes primeiro'); return; }
        await PUSH.ativar({ familyCode: SYNC.getCode(), device: S.deviceName() });
        toast('Notificações ativadas ✅');
      }
    } catch (err) {
      alert(`Não deu para ativar: ${err.message}`);
    } finally {
      e.target.disabled = false;
      renderPush();
    }
  });

  $('#pushTest').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await PUSH.testar({ familyCode: SYNC.getCode() });
      toast('Teste enviado, deve chegar em instantes');
    } catch (err) {
      alert(`Falha no teste: ${err.message}`);
    } finally {
      e.target.disabled = false;
      renderPush();
    }
  });

}

/** Checkboxes dos três tipos de aviso (preferência deste aparelho). */
function renderPushTipos() {
  const caixa = $('#pushTipos');
  if (!caixa || caixa.dataset.pronto) return;
  caixa.dataset.pronto = '1';
  const atuais = PUSH.prefs();
  PUSH.TIPOS.forEach((t) => {
    const linha = el('label', 'switch push-tipo');
    const texto = el('span', null, `${t.rotulo}<em class="muted small">${t.detalhe}</em>`);
    const caixaMarca = document.createElement('input');
    caixaMarca.type = 'checkbox';
    caixaMarca.id = `pushPref-${t.id}`;
    caixaMarca.checked = atuais[t.id];
    caixaMarca.addEventListener('change', () => {
      PUSH.definirPref(t.id, caixaMarca.checked, { familyCode: SYNC.getCode(), device: S.deviceName() })
        .then(() => toast(caixaMarca.checked ? 'Aviso ligado neste aparelho' : 'Aviso desligado neste aparelho'))
        .catch(() => toast('Salvo aqui; vai pro servidor na próxima sincronização'));
    });
    linha.append(texto, caixaMarca);
    caixa.append(linha);
  });
}

/** Mantém a inscrição do aparelho apontando para a família atual. */
function renovarPush() {
  if (!SYNC.isEnabled()) return;
  PUSH.renovar({ familyCode: SYNC.getCode(), device: S.deviceName() }).catch(() => {});
}


/* ================================================================ eventos de UI */

function ligarEventos() {
  $$('.tab').forEach((tab) => tab.addEventListener('click', () => { vibrar(); irPara(tab.dataset.view); }));
  $('#btnAjustes').addEventListener('click', () => { vibrar(); irPara('ajustes'); });
  $('#btnVoltar').addEventListener('click', () => { vibrar(); irPara(viewAntesAjustes); });
  $$('.subtab').forEach((b) => b.addEventListener('click', () => {
    if (evoAba === b.dataset.evo) return;
    vibrar();
    evoAba = b.dataset.evo;
    window.scrollTo({ top: 0 });
    render();
  }));

  $$('#dock .quick').forEach((btn) => btn.addEventListener('click', () => {
    vibrar();
    const acao = btn.dataset.quick;
    if (acao === 'mamada') {
      if (state.activeFeed) finalizarMamada();
      else iniciarMamada();
    } else if (acao === 'fralda') {
      sheetNovaFralda();
    } else if (acao === 'sono') {
      const fim = S.toggleSleep();
      if (!fim) window.scrollTo({ top: 0, behavior: 'smooth' });
      toast(fim ? `Acordou · dormiu ${fmtMin((fim.endAt - fim.at) / MS_MIN)}` : 'Sono iniciado');
    }
  }));
  $('#btnArroto').addEventListener('click', () => {
    vibrar();
    if (state.activeBurp) {
      const ev = S.finishBurp();
      burpAvisado = false;
      if (ev) toast(`Arroto de ${fmtMin(ev.durationMin)} registrado`);
    } else {
      S.startBurp();
      burpAvisado = false;
      toast(`Cronômetro de arroto iniciado — meta ${BURP_TARGET_MIN} min`);
    }
  });

  $('#btnFeedManual').addEventListener('click', () => sheetMamada());
  $('#btnSleepManual').addEventListener('click', () => sheetSono());
  $('#btnAddMed').addEventListener('click', () => sheetMed());

  $('#dayPrev').addEventListener('click', () => { diaDiario -= 1; render(); });
  $('#dayNext').addEventListener('click', () => { if (diaDiario < 0) { diaDiario += 1; render(); } });
  $('#btnAgenda').addEventListener('click', sheetAgenda);
  $('#btnResumo').addEventListener('click', () => copiar(textoResumo()));

  ligarEventosSync();
  ligarEventosPush();

  $('#setName').addEventListener('input', (e) => { state.baby.name = e.target.value; S.save(); });
  $('#setBirth').addEventListener('change', (e) => { state.baby.birth = e.target.value; S.save(); });
  $('#setSex').addEventListener('change', (e) => { state.baby.sex = e.target.value; S.save(); });
  $('#btnMedida').addEventListener('click', () => sheetMedida());
  $('#btnConsulta').addEventListener('click', () => sheetConsulta());
  $('#btnComida').addEventListener('click', () => sheetComida());
  $('#setInterval').addEventListener('change', (e) => {
    state.settings.feedIntervalMin = Number(e.target.value);
    S.save();
  });
  document.querySelectorAll('input[name="feedMode"]').forEach((r) => r.addEventListener('change', (e) => {
    if (!e.target.checked) return;
    state.settings.feedMode = e.target.value === 'intervalo' ? 'intervalo' : 'media';
    S.save();
    renderModoMamada();
  }));
  $('#btnExport').addEventListener('click', baixarBackup);
  $('#btnImport').addEventListener('click', () => $('#fileImport').click());
  $('#fileImport').addEventListener('change', async (e) => {
    const arquivo = e.target.files[0];
    if (!arquivo) return;
    try {
      S.importData(await arquivo.text());
      toast('Backup restaurado');
    } catch (err) {
      alert(`Não deu para importar: ${err.message}`);
    }
    e.target.value = '';
  });
  $('#btnWipe').addEventListener('click', () => {
    if (confirm('Apagar TODOS os registros deste aparelho? Não dá para desfazer.')) {
      S.wipe();
      toast('Tudo apagado');
    }
  });

  $('#sheetClose').addEventListener('click', closeSheet);
  $('#sheetBackdrop').addEventListener('click', (e) => { if (e.target.id === 'sheetBackdrop') closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { localStorage.setItem(VISTO_KEY, String(Date.now())); return; }
    checarTurno();
    render();
  });
  setInterval(marcarVisto, 60000);
}

/* ================================================================ boot */

S.onChange(render);
S.onChange(() => SYNC.triggerSoon());
ligarEventos();
checarTurno();
irPara('agora');
setInterval(tick, 1000);
SYNC.start();
renovarPush();

if ('serviceWorker' in navigator) {
  // Quando sai uma versão nova, o HTML vem da rede mas JS/CSS ainda vêm do
  // cache antigo até o service worker novo assumir — a tela fica misturada
  // (ex.: Evolução sem as abas). Assim que o novo assume, recarrega uma vez.
  const tinhaVersao = !!navigator.serviceWorker.controller;
  let recarregando = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!tinhaVersao || recarregando) return;
    recarregando = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      // App instalado quase nunca é "aberto de novo": confere versão ao voltar ao primeiro plano.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch((err) => console.warn('SW falhou:', err));
  });
}
