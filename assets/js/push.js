/**
 * Notificação nativa (Web Push) — lado do app.
 *
 * O aparelho se inscreve no push do sistema e manda a inscrição ao /api/push,
 * que a guarda junto da família (código da sincronização). Quem decide QUANDO
 * avisar é o servidor (/api/cron), então os avisos chegam com o app fechado.
 *
 * iPhone/iPad: só funciona com o app aberto pela Tela de Início (iOS 16.4+),
 * instalado pelo Safari em Compartilhar → Adicionar à Tela de Início. Numa aba
 * do Safari ou do Chrome o iOS nem oferece a API de push.
 */
const ENDPOINT = './api/push';
const KEY_CACHE = 'rotina-bebe:vapid';
const KEY_PREFS = 'rotina-bebe:push-prefs';
const KEY_ENDPOINT = 'rotina-bebe:push-endpoint';

/**
 * Os tipos de aviso; cada aparelho marca os que quer em Alertas.
 * A escolha fica neste aparelho e vai junto da inscrição para o servidor.
 */
export const TIPOS = [
  { id: 'previsao', rotulo: 'Mamada e soneca chegando', detalhe: '10 min antes da próxima mamada ou soneca prevista' },
  { id: 'inicio', rotulo: 'Início em outro celular', detalhe: 'quando alguém começa uma mamada ou soneca em outro aparelho' },
  { id: 'salto', rotulo: 'Saltos de desenvolvimento', detalhe: 'quando começa um período de salto' },
  { id: 'sono', rotulo: 'Sono profundo', detalhe: 'quando a soneca passa do tempo abaixo, boa hora de tirar do colo', minutos: true },
];

/** Minutos de sono até o aviso de 'sono' (igual a lib/web-push.mjs). */
export const SONO_MIN_PADRAO = 25;
export const SONO_MIN_MIN = 5;
export const SONO_MIN_MAX = 120;

export function minutosValidos(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= SONO_MIN_MIN && n <= SONO_MIN_MAX ? n : SONO_MIN_PADRAO;
}

export function prefs() {
  let salvas = {};
  try { salvas = JSON.parse(localStorage.getItem(KEY_PREFS) || '{}') || {}; } catch { /* ignora */ }
  const out = Object.fromEntries(TIPOS.map((t) => [t.id, salvas[t.id] !== false]));
  out.sonoMin = minutosValidos(salvas.sonoMin);
  return out;
}

/** Endpoint da inscrição deste aparelho (o sync manda, para o aviso de início pular quem começou). */
export function endpointLocal() {
  return localStorage.getItem(KEY_ENDPOINT) || null;
}

function lembrarEndpoint(sub) {
  if (sub?.endpoint) localStorage.setItem(KEY_ENDPOINT, sub.endpoint);
  else localStorage.removeItem(KEY_ENDPOINT);
}

export function isIOS() {
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
}

/**
 * 'ok'            — pode ativar
 * 'ios-instalar'  — iPhone fora do app da Tela de Início
 * 'sem-suporte'   — navegador sem Web Push
 */
export function suporte() {
  const temApi = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (isIOS() && !isStandalone()) return 'ios-instalar';
  return temApi ? 'ok' : 'sem-suporte';
}

export function permissao() {
  return 'Notification' in window ? Notification.permission : 'denied';
}

async function chavePublica() {
  const salva = localStorage.getItem(KEY_CACHE);
  if (salva) return salva;
  const res = await fetch(ENDPOINT);
  if (!res.ok) throw new Error('servidor sem chave de push');
  const { publicKey } = await res.json();
  localStorage.setItem(KEY_CACHE, publicKey);
  return publicKey;
}

/** Busca a chave antes do toque no botão: no iOS, esperar a rede depois do toque pode perder o gesto. */
export function prepararChave() { chavePublica().catch(() => {}); }

function base64ParaBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function inscricaoAtual() {
  if (suporte() !== 'ok') return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export async function ativo() {
  if (permissao() !== 'granted') return false;
  return !!(await inscricaoAtual().catch(() => null));
}

async function post(corpo) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  const dados = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(dados.error || `HTTP ${res.status}`);
  return dados;
}

/** Pede permissão, inscreve o aparelho e registra no servidor. Chame num toque do usuário. */
export async function ativar({ familyCode, device }) {
  if (!familyCode) throw new Error('Ligue a sincronização antes (os avisos saem do servidor).');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permissão negada. Libere em Ajustes do iPhone → Notificações → Rotina.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    let chave = await chavePublica();
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ParaBytes(chave) });
    } catch (err) {
      // Chave trocada no servidor: busca de novo e tenta uma vez.
      localStorage.removeItem(KEY_CACHE);
      chave = await chavePublica();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ParaBytes(chave) });
    }
  }
  lembrarEndpoint(sub);
  return post({ action: 'subscribe', familyCode, device, prefs: prefs(), subscription: sub.toJSON() });
}

/** Reafirma a inscrição no servidor (ao abrir o app ou trocar o código da família). */
export async function renovar({ familyCode, device }) {
  if (!familyCode || permissao() !== 'granted') return;
  const sub = await inscricaoAtual();
  lembrarEndpoint(sub);
  if (sub) await post({ action: 'subscribe', familyCode, device, prefs: prefs(), subscription: sub.toJSON() });
}

/** Grava a escolha de um tipo de aviso e manda ao servidor (se o aparelho estiver inscrito). */
export async function definirPref(id, valor, { familyCode, device }) {
  const atual = prefs();
  atual[id] = id === 'sonoMin' ? minutosValidos(valor) : !!valor;
  localStorage.setItem(KEY_PREFS, JSON.stringify(atual));
  await renovar({ familyCode, device });
}

export async function desativar() {
  const sub = await inscricaoAtual();
  lembrarEndpoint(null);
  if (!sub) return;
  await post({ action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

export async function testar({ familyCode }) {
  const sub = await inscricaoAtual();
  if (!sub) throw new Error('Este aparelho não está inscrito.');
  return post({ action: 'test', familyCode, endpoint: sub.endpoint });
}
