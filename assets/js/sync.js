/**
 * Sincronização entre celulares via "código de família".
 *
 * Local-first: o localStorage continua sendo a verdade no aparelho; o sync
 * concilia com o servidor (Vercel + Neon) por polling. Se não houver código
 * configurado (ou o servidor não existir), o app funciona igual, offline.
 *
 * Três canais, cada um com sua regra:
 *  - Eventos: cada um carrega `updatedAt` e `_dirty`; exclusão é tombstone
 *    (`deleted`). Empurramos os `_dirty`, puxamos o que mudou desde o cursor, e
 *    mesclamos por id — nada é sobrescrito quando os dois registram ao mesmo tempo.
 *  - Perfil (bebê/ajustes/remédios): última-edição-vence, no todo.
 *  - EM ANDAMENTO (mamada, sono, arroto): última-edição-vence por tipo. É o que
 *    faz a soneca que ela começou no celular dela aparecer no celular dele —
 *    e sumir dos dois quando qualquer um encerrar.
 */
import { state, save, ACTIVE_KINDS, activeTimer, activeTimers, applyRemoteActive } from './store.js';

// Mesma chave que push.js grava (lida direto para o sync não depender do módulo de push).
const endpointPush = () => { try { return localStorage.getItem('rotina-bebe:push-endpoint'); } catch { return null; } };

const BK_KEY = 'rotina-bebe:sync';
const ENDPOINT = './api/sync';

/**
 * De quanto em quanto tempo perguntamos ao servidor o que mudou.
 *
 * O relógio de um cronômetro NÃO depende da rede: os dois celulares contam a
 * partir do mesmo `startAt` (epoch), cada um no seu `setInterval` de 1s. O que
 * precisa viajar é só a virada — começou, encerrou, corrigi o início —, e é
 * por isso que dá para perguntar de segundo em segundo só quando alguém está
 * de fato olhando: com a tela apagada o navegador marca a aba como oculta.
 */
export const INTERVALO = {
  andamento: 1500,   // app aberto com cronômetro rodando: o outro lado vê quase na hora
  normal: 5000,      // app aberto e parado: é aqui que chega a soneca que o outro acabou de começar
  oculto: 30000,     // segundo plano/tela apagada: economiza bateria e dados
};

/** Espera antes de empurrar uma alteração local. */
export const ATRASO_PUSH = {
  andamento: 150,    // começou/encerrou/corrigiu um cronômetro: vai na hora
  normal: 1500,      // digitação nos ajustes: espera a pessoa terminar
};

/**
 * Versão do pull. Até a v1 o servidor devolvia no máximo 3000 eventos (os mais
 * velhos) e o cursor pulava para "agora": um celular novo ficava sem os
 * registros mais recentes. Quem vem de antes refaz o pull completo uma vez.
 */
export const PULL_VERSION = 2;

let bk = carregarBk();       // { enabled, familyCode, since, after, v, profileHash, activeHash }
let sincronizando = false;
let pedidoDuranteVoo = false; // mexeram no app enquanto a requisição corria
let aplicando = false;       // evita que o save() do próprio sync agende outro sync
let continuarPull = false;   // o servidor avisou que há mais páginas de eventos
let ultimoStatus = { estado: 'off', em: 0, pendentes: 0, erro: '' };
const ouvintes = new Set();
const ouvintesRemoto = new Set();

export function onStatus(fn) { ouvintes.add(fn); }
function emitir() { ouvintes.forEach((fn) => fn(ultimoStatus)); }

/** Avisa a UI que um cronômetro mudou no OUTRO celular: [{ kind, data, by }]. */
export function onRemoteActive(fn) { ouvintesRemoto.add(fn); }
function emitirRemoto(mudancas) {
  if (mudancas.length) ouvintesRemoto.forEach((fn) => fn(mudancas));
}

export function migrarBk(salvo) {
  const base = { enabled: false, familyCode: '', since: 0, after: null, v: PULL_VERSION, profileHash: '', activeHash: {} };
  const out = { ...base, ...(salvo || {}) };
  if ((Number(salvo?.v) || 1) < PULL_VERSION) {
    out.since = 0;
    out.after = null;
    out.v = PULL_VERSION;
  }
  return out;
}

function carregarBk() {
  try {
    return migrarBk(JSON.parse(localStorage.getItem(BK_KEY) || '{}'));
  } catch {
    return migrarBk({});
  }
}
function salvarBk() {
  try { localStorage.setItem(BK_KEY, JSON.stringify(bk)); } catch { /* ignora */ }
}

/* ------------------------------------------------------------------ helpers puros */

export function hashObj(obj) {
  const s = JSON.stringify(obj ?? null);
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h >>> 0);
}

/** O "perfil" que sincroniza por última-edição-vence. */
export function profileData(st = state) {
  return { baby: st.baby, settings: st.settings, meds: st.meds };
}

/** Eventos alterados localmente e ainda não enviados. */
export function collectDirty(st = state) {
  return st.events.filter((e) => e._dirty).map((e) => {
    const { _dirty, ...limpo } = e;
    return limpo;
  });
}

/**
 * Mescla eventos vindos do servidor no array local (em lugar).
 * Regra: sem conflito de clock — o local sujo (pendente) sempre vence e será
 * reenviado; caso contrário o servidor é a fonte da verdade para aquele id.
 * Retorna quantos foram aplicados.
 */
export function mergeIncoming(localEvents, incoming) {
  const porId = new Map(localEvents.map((e) => [e.id, e]));
  let aplicados = 0;
  for (const inc of incoming) {
    const local = porId.get(inc.id);
    const merged = { ...inc.data, id: inc.id, deleted: !!inc.deleted, updatedAt: inc.updatedMs, _dirty: false };
    if (!local) {
      localEvents.push(merged);
      porId.set(inc.id, merged);
      aplicados += 1;
    } else if (!local._dirty) {
      Object.keys(local).forEach((k) => delete local[k]);
      Object.assign(local, merged);
      aplicados += 1;
    } // local._dirty => mantém o local (vai reenviar)
  }
  if (aplicados) localEvents.sort((a, b) => a.at - b.at);
  return aplicados;
}

/* ------------------------------------------------- em andamento (cronômetros) */

function hashAtivos() {
  const atuais = activeTimers();
  return Object.fromEntries(ACTIVE_KINDS.map((k) => [k, hashObj(atuais[k])]));
}

/**
 * Este cronômetro mudou aqui e o servidor ainda não sabe?
 * Um tipo que nunca sincronizou e está parado NÃO conta como mudança: senão o
 * celular que acabou de ligar o sync mandaria "não tem nada rodando" e apagaria
 * a soneca que o parceiro já tinha começado.
 */
export function ativoPendente(kind, hashes = hashAtivos()) {
  const conhecido = bk.activeHash[kind];
  if (conhecido === undefined) return activeTimer(kind) != null;
  return hashes[kind] !== conhecido;
}

/** Os cronômetros a empurrar neste sync ({} se nenhum mudou). `null` = encerrei. */
export function collectActive(hashes = hashAtivos()) {
  const atuais = activeTimers();
  const payload = {};
  for (const kind of ACTIVE_KINDS) {
    if (ativoPendente(kind, hashes)) payload[kind] = atuais[kind];
  }
  return payload;
}

/* ------------------------------------------------------------------ ciclo de sync */

function setStatus(estado, extra = {}) {
  ultimoStatus = { ...ultimoStatus, estado, em: Date.now(), ...extra };
  emitir();
}

export function isEnabled() { return !!bk.enabled && !!bk.familyCode; }
export function getCode() { return bk.familyCode; }
export function status() { return ultimoStatus; }

export function sugerirCodigo() {
  const parte = () => Math.random().toString(36).slice(2, 6);
  return `${parte()}-${parte()}-${parte()}`;
}

/**
 * Liga o sync com um código; marca os eventos como pendentes para o 1º envio
 * (o servidor só aceita a cópia se ela não for mais velha que a dele).
 * O perfil NÃO vai junto: quem entra (ou religa) adota o perfil da família,
 * senão os ajustes/remédios velhos deste celular apagariam os do outro.
 * Se a família ainda não tem perfil, o deste celular sobe no ciclo seguinte.
 */
export function enable(codigo) {
  bk.enabled = true;
  bk.familyCode = String(codigo || '').trim();
  bk.since = 0;
  bk.after = null;
  bk.profileHash = hashObj(profileData());
  bk.activeHash = {}; // desconhecido: empurra só o que estiver rodando aqui
  state.events.forEach((e) => { e._dirty = true; });
  salvarBk();
  save();
  return syncOnce();
}

export function disable() {
  bk.enabled = false;
  salvarBk();
  setStatus('off');
}

function pendentes() {
  return state.events.filter((e) => e._dirty).length;
}

export async function syncOnce() {
  if (!isEnabled()) return;
  // Encerrar a soneca no meio de uma requisição não pode ficar esperando o
  // próximo polling: assim que esta terminar, a gente manda de novo.
  if (sincronizando) { pedidoDuranteVoo = true; return; }
  sincronizando = true;
  setStatus('sync');
  const codigoNoInicio = bk.familyCode; // se mudar no meio do voo, descartamos a resposta
  const cursorNoInicio = bk.since;
  const afterNoInicio = JSON.stringify(bk.after ?? null);
  const dirty = collectDirty();
  const perfilHashEnviado = hashObj(profileData());
  const perfilMudou = perfilHashEnviado !== bk.profileHash;
  const hashesAoEnviar = hashAtivos();
  const ativosEnviados = collectActive(hashesAoEnviar);
  const payload = {
    familyCode: bk.familyCode,
    since: bk.since,
    after: bk.after ?? null,
    events: dirty,
    profile: perfilMudou ? { data: profileData() } : null,
    active: Object.keys(ativosEnviados).length ? ativosEnviados : null,
    // Quem começou a mamada/soneca não recebe o próprio aviso de "começou".
    pushEndpoint: Object.keys(ativosEnviados).length ? endpointPush() : null,
  };
  const idsEnviados = new Map(dirty.map((e) => [e.id, e.updatedAt]));

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    // O código de família (ou o cursor) mudou enquanto esta requisição corria
    // (ex.: usuário trocou o código). Descarta a resposta; outro sync assume.
    if (bk.familyCode !== codigoNoInicio || bk.since !== cursorNoInicio
        || JSON.stringify(bk.after ?? null) !== afterNoInicio) {
      setStatus('sync');
      triggerSoon(200);
      return;
    }

    // Confirma o envio: limpa _dirty dos que não mudaram no meio-tempo.
    state.events.forEach((e) => {
      if (idsEnviados.has(e.id) && e.updatedAt === idsEnviados.get(e.id)) e._dirty = false;
    });

    if (Array.isArray(data.events) && data.events.length) mergeIncoming(state.events, data.events);

    // Perfil: o servidor já tem o que enviamos, então é isso que passa a ser o
    // "sincronizado". Se o usuário editou no meio do voo, o hash local fica
    // diferente e a edição é empurrada no próximo ciclo (em vez de se perder).
    if (perfilMudou) bk.profileHash = perfilHashEnviado;
    else if (!data.profile) bk.profileHash = ''; // família sem perfil ainda: o nosso sobe no próximo ciclo
    if (data.profile && data.profile.data) {
      const localHash = hashObj(profileData());
      const localPendente = localHash !== bk.profileHash;
      if (!localPendente && hashObj(data.profile.data) !== localHash) {
        Object.assign(state, {
          baby: data.profile.data.baby ?? state.baby,
          settings: data.profile.data.settings ?? state.settings,
          meds: data.profile.data.meds ?? state.meds,
        });
        bk.profileHash = hashObj(profileData());
      }
    }

    // Em andamento: confirma o que empurramos e aplica o que o outro celular fez.
    const hashesAgora = hashAtivos();
    for (const kind of Object.keys(ativosEnviados)) {
      if (hashesAgora[kind] === hashesAoEnviar[kind]) bk.activeHash[kind] = hashesAoEnviar[kind];
    }
    const mudancasRemotas = [];
    for (const inc of (Array.isArray(data.active) ? data.active : [])) {
      if (!ACTIVE_KINDS.includes(inc.kind)) continue;
      if (ativoPendente(inc.kind)) continue; // mexeram aqui depois: o local vence e reenvia
      const mudou = applyRemoteActive(inc.kind, inc.data);
      bk.activeHash[inc.kind] = hashObj(activeTimer(inc.kind));
      if (mudou) mudancasRemotas.push({ kind: inc.kind, data: inc.data ?? null, by: inc.data?.by || '' });
    }

    if (data.more && data.after) {
      // Ainda há eventos no servidor: guarda onde parou e pede a próxima página
      // já, sem avançar o cursor (senão o resto do histórico se perderia).
      bk.after = data.after;
      continuarPull = true;
    } else {
      bk.since = Number(data.now) || bk.since;
      bk.after = null;
    }
    salvarBk();
    aplicando = true;
    save();            // persiste + re-renderiza, sem reagendar outro sync
    aplicando = false;
    emitirRemoto(mudancasRemotas);
    setStatus('ok', { pendentes: pendentes(), erro: '' });
  } catch (err) {
    setStatus('erro', { pendentes: pendentes(), erro: err.message });
  } finally {
    sincronizando = false;
    agendarProximo(); // a cadência muda conforme o que está rodando agora
    if (continuarPull) { continuarPull = false; pedidoDuranteVoo = false; setTimeout(syncOnce, 0); }
    else if (pedidoDuranteVoo) { pedidoDuranteVoo = false; triggerSoon(); }
  }
}

/**
 * Quanto esperar antes de empurrar. Ligar/desligar/corrigir um cronômetro é a
 * virada que o outro celular está esperando, então vai quase sem espera; o
 * debounce maior existe para não mandar uma requisição por tecla digitada nos
 * ajustes.
 */
export function atrasoDoPush(ms = ATRASO_PUSH.normal) {
  return ACTIVE_KINDS.some((k) => ativoPendente(k)) ? ATRASO_PUSH.andamento : ms;
}

let debounce = null;
export function triggerSoon(ms = ATRASO_PUSH.normal) {
  if (!isEnabled() || aplicando) return; // não reagenda a partir do save() do próprio sync
  clearTimeout(debounce);
  debounce = setTimeout(syncOnce, atrasoDoPush(ms));
}

/**
 * De quanto em quanto tempo vale a pena perguntar de novo. Enquanto alguém
 * está mamando/dormindo (aqui ou no outro celular) a gente acelera: é justo
 * o momento em que os dois precisam estar vendo a mesma coisa.
 */
export function intervaloAtual() {
  if (typeof document !== 'undefined' && document.hidden) return INTERVALO.oculto;
  const rodando = ACTIVE_KINDS.some((k) => activeTimer(k) != null);
  return rodando || pendentes() ? INTERVALO.andamento : INTERVALO.normal;
}

let proximo = null;
let loopLigado = false;
function agendarProximo() {
  if (!loopLigado) return;
  clearTimeout(proximo);
  proximo = setTimeout(async () => {
    if (isEnabled()) await syncOnce();
    agendarProximo();
  }, intervaloAtual());
}

/** Liga o loop: intervalo adaptativo + ao focar o app. Chamado uma vez no boot. */
export function start() {
  loopLigado = true;
  if (isEnabled()) { setStatus('sync'); syncOnce(); }
  agendarProximo();
  document.addEventListener('visibilitychange', () => {
    agendarProximo();                       // volta para a cadência de app aberto
    if (!document.hidden) syncOnce();
  });
}
