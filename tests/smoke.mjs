/**
 * Teste de fumaça: sobe o app num servidor local, percorre os fluxos principais
 * num Chromium e falha se algo quebrar no console ou não persistir.
 *
 *   npm install && npm test
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SHOTS = process.env.SHOTS ? path.join(RAIZ, 'tests', 'screenshots') : null;
const PORTA = 8791;
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

const servidor = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  const arquivo = path.join(RAIZ, rel);
  if (!arquivo.startsWith(RAIZ) || !fs.existsSync(arquivo) || fs.statSync(arquivo).isDirectory()) {
    res.writeHead(404).end('não encontrado');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(arquivo)] || 'application/octet-stream' });
  res.end(fs.readFileSync(arquivo));
});

const falhas = [];
const checar = (cond, msg) => { if (!cond) falhas.push(msg); };

await new Promise((r) => servidor.listen(PORTA, r));
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const executavel = ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium']
  .find((p) => fs.existsSync(p));
const browser = await chromium.launch(executavel ? { executablePath: executavel } : {});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-BR' });
const page = await ctx.newPage();
const erros = [];
// Ignora falhas de rede de recursos externos (ex.: Google Fonts bloqueado no
// sandbox de teste) — não são erros do app; a fonte tem fallback do sistema.
const externo = (t) => /Failed to load resource|net::ERR|googleapis|gstatic/i.test(t);
page.on('console', (m) => { if (m.type() === 'error' && !externo(m.text())) erros.push(m.text()); });
page.on('pageerror', (e) => erros.push(`PAGEERROR: ${e.message}`));
const shot = (nome) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, nome), fullPage: true }) : Promise.resolve());

try {
  await page.goto(`http://localhost:${PORTA}/index.html`, { waitUntil: 'networkidle' });

  // ajustes — saiu da tabbar e agora é a engrenagem do topo, presente em toda aba
  checar(await page.locator('.tab[data-view="ajustes"]').count() === 0, 'Ajustes não deveria mais ser uma aba');
  checar(await page.locator('.tab[data-view="evolucao"]').count() === 1, 'aba Evolução não apareceu na tabbar');
  await page.click('#btnAjustes');
  checar(!(await page.locator('#view-ajustes').isHidden()), 'engrenagem do topo não abriu os Ajustes');
  checar(await page.locator('#btnAjustes.is-on').count() === 1, 'engrenagem não marcou estado ativo em Ajustes');
  await page.fill('#setName', 'Teresa');
  await page.selectOption('#setInterval', '180');

  // evolução
  await page.click('.tab[data-view="evolucao"]');
  checar(!(await page.locator('#view-evolucao').isHidden()), 'aba Evolução não abriu');
  checar((await page.textContent('#topTitle')).trim() === 'Evolução', 'título do topo não virou "Evolução"');
  checar(await page.locator('#btnAjustes.is-on').count() === 0, 'engrenagem continuou ativa fora dos Ajustes');
  // Sem sexo informado não há curva da OMS — a tela precisa dizer o que falta.
  checar((await page.textContent('#evolucaoNota')).includes('o sexo'),
    'Evolução não avisou que falta o sexo para comparar com a OMS');
  checar((await page.locator('#medidaGrid .measure-val').allTextContents()).every((t) => t.trim() === '—'),
    'peso e altura deveriam estar vazios antes de qualquer medida');

  // mamada cronometrada com troca de lado (tudo na própria Home, sem trocar de tela)
  await page.click('.tab[data-view="agora"]');
  await page.click('.quick[data-quick="mamada"]');
  checar(await page.locator('#view-agora').isVisible(), 'iniciar mamada não deveria sair da Home');
  await page.waitForTimeout(1100);
  await page.click('.side-btn[data-side="D"]');
  await page.waitForTimeout(600);
  await shot('mamada.png');
  // o cronômetro mora no centro do relógio e o "Finalizar" na barra de registro
  checar(/^\d\d:\d\d$/.test((await page.textContent('#hero .hero-big')).trim()), 'o centro do relógio deveria mostrar o cronômetro da mamada');
  checar((await page.textContent('#quickMamadaLabel')).trim() === 'Finalizar', 'botão Mamada da barra não virou "Finalizar"');
  await page.click('#dock [data-quick="mamada"]');
  checar(await page.locator('#timeline .item', { hasText: 'Mamada' }).count() === 1, 'mamada cronometrada não entrou na lista');

  // mamada registrada à mão
  await page.click('#btnFeedManual');
  await page.fill('#sheetBody input[name="min"]', '18');
  await page.click('#sheetBody button[type="submit"]');
  checar(await page.locator('#timeline .item', { hasText: 'Mamada' }).count() === 2, 'mamada manual não entrou na lista');

  // registros rápidos
  await page.click('.tab[data-view="agora"]');
  // Fralda: um botão, três escolhas (xixi, cocô, os dois) — "os dois" é UMA fralda
  checar(await page.locator('#dock').isVisible(), 'barra de registro não apareceu no Início');
  for (const kind of ['xixi', 'cocô', 'xixi e cocô']) {
    await page.click('#dock [data-quick="fralda"]');
    await page.click(`#sheetBody .fralda-opt[data-kind="${kind}"]`);
  }
  const fraldas = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('rotina-bebe:v1')).events.filter((e) => e.type === 'diaper' && !e.deleted).map((e) => e.kind));
  checar(JSON.stringify(fraldas) === JSON.stringify(['xixi', 'cocô', 'xixi e cocô']), `fraldas erradas: ${JSON.stringify(fraldas)}`);
  // "Desfazer" no aviso apaga a última fralda; desfazer de novo não existe, então registra outra
  await page.click('#dock [data-quick="fralda"]');
  await page.click('#sheetBody .fralda-opt[data-kind="xixi"]');
  await page.click('#toastAcao');
  const fraldasDepois = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('rotina-bebe:v1')).events.filter((e) => e.type === 'diaper' && !e.deleted).length);
  checar(fraldasDepois === 3, `"Desfazer" não tirou a fralda (${fraldasDepois})`);
  await page.click('.quick[data-quick="sono"]');
  checar((await page.textContent('#quickSonoLabel')).trim() === 'Acordou', 'botão de sono não virou "Acordou"');
  await page.click('.quick[data-quick="sono"]');

  // arroto agora é um cronômetro: inicia -> mostra timer -> finaliza -> registra duração
  await page.click('#btnArroto');
  checar((await page.textContent('#btnArroto')).trim() === 'Encerrar arroto',
    'botão de arroto não virou "Encerrar arroto" ao iniciar o timer');
  checar(await page.locator('#view-agora .timer-card .timer').count() === 1, 'timer de arroto não apareceu');
  await page.waitForTimeout(1100);
  await page.click('#view-agora .timer-card .btn-primary'); // Finalizar arroto
  const burps = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('rotina-bebe:v1')).events.filter((e) => e.type === 'burp'));
  checar(burps.length === 1 && burps[0].durationMin >= 1 && burps[0].endAt > burps[0].at,
    `arroto não registrou duração: ${JSON.stringify(burps)}`);
  checar((await page.textContent('#btnArroto')).trim() === 'Arroto',
    'botão de arroto não voltou para "Arroto" após finalizar');
  const stats = await page.locator('#todayGrid .stat').allTextContents();
  checar(!stats.some((t) => t.includes('arrotos')), 'resumo do dia ainda mostra arrotos');
  checar(stats.some((t) => t.includes('mamando')), 'resumo do dia não mostra o tempo de mamada');

  // registros EM ANDAMENTO: entram na lista da Home antes de encerrar, já contam
  // no resumo do dia, marcam "em andamento" e só deixam mudar o início.
  const mamadasHoje = async () => Number((await page.textContent('#todayGrid .stat b')).trim());
  const mamadasAntes = await mamadasHoje();
  await page.click('.quick[data-quick="sono"]');   // sono em andamento
  await page.click('.quick[data-quick="mamada"]'); // mamada em andamento
  await page.click('.tab[data-view="agora"]');
  const emAndamento = page.locator('#timeline .item.is-live');
  const liveMamada = emAndamento.filter({ hasText: 'Mamada' });
  const liveSono = emAndamento.filter({ hasText: 'Sono' });
  checar(await emAndamento.count() === 2,
    `mamada e sono em andamento deveriam estar na lista de registros (achei ${await emAndamento.count()})`);
  checar(await liveMamada.count() === 1 && await liveSono.count() === 1,
    'faltou a mamada ou o sono em andamento na lista');
  checar((await liveMamada.locator('.live-pill').textContent()).includes('em andamento'),
    'registro em andamento sem a marca "em andamento"');
  checar(await mamadasHoje() === mamadasAntes + 1,
    'a contagem de mamadas do dia não subiu com a mamada em andamento');
  checar(await page.locator('#timeline .item[role="button"]').count() === await page.locator('#timeline .item').count(),
    'todo registro da lista deveria abrir a edição ao toque');
  checar(await page.locator('#timeline .item-del, #timeline .item-edit').count() === 0,
    'a lista não deveria mais ter os botões ✎/✕ minúsculos');

  // ficha do em andamento: só o início (sem duração, sem hora de fim)
  await liveMamada.click();
  checar(await page.locator('#sheetBody input[name="at"]').count() === 1,
    'ficha do registro em andamento deveria pedir o início');
  checar(await page.locator('#sheetBody input[name="min"], #sheetBody input[name="end"]').count() === 0,
    'em andamento não deveria deixar mudar duração nem hora de fim');
  const inicioNovo = await page.evaluate(() => {
    const d = new Date(Date.now() - 90 * 60000);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
  });
  await page.fill('#sheetBody input[name="at"]', inicioNovo);
  await page.click('#sheetBody button[type="submit"]');
  // O datetime-local não tem segundos: o início vira "90 min atrás, no minuto
  // cheio", então a duração exibida cai entre 1h30 e 1h31 conforme o segundo.
  checar(/1h3[01]/.test(await liveMamada.locator('.item-sub').textContent()),
    `mudar o início deveria esticar a duração em andamento: "${await liveMamada.locator('.item-sub').textContent()}"`);
  const feedSalvo = await page.evaluate(() => JSON.parse(localStorage.getItem('rotina-bebe:v1')).activeFeed);
  checar(Date.now() - feedSalvo.startAt > 80 * 60000, 'o novo início da mamada não persistiu');
  await shot('andamento.png');

  // registro concluído também é editável (fralda: horário + o que tinha)
  await page.locator('#timeline .item').filter({ hasText: 'Fralda' }).first().click();
  checar(await page.locator('#sheetBody select[name="kind"]').count() === 1,
    'fralda deveria abrir a ficha de edição');
  await page.click('#sheetBody button[type="submit"]');
  checar(await page.locator('#sheetBackdrop').isHidden(), 'a ficha da fralda não fechou ao salvar');

  // cancelar o em andamento (pela ficha) não vai pro histórico, e tem "Desfazer"
  const semFeed = () => page.waitForFunction(() => !JSON.parse(localStorage.getItem('rotina-bebe:v1')).activeFeed, { timeout: 4000 });
  await liveMamada.click();
  await page.click('#sheetBody #andCancel');
  await semFeed();
  await page.click('#toastAcao');
  checar(await page.evaluate(() => !!JSON.parse(localStorage.getItem('rotina-bebe:v1')).activeFeed),
    '"Desfazer" não trouxe a mamada cancelada de volta');
  await page.click('#nextCards .feed-card .link-btn'); // "Cancelar mamada" discreto no card
  await semFeed();
  checar(await liveMamada.count() === 0, 'a mamada cancelada continuou na lista');
  checar(await mamadasHoje() === mamadasAntes, 'a contagem do dia não voltou depois de cancelar');
  await page.click('.quick[data-quick="sono"]'); // encerra o sono em andamento
  checar(await emAndamento.count() === 0, 'não deveria sobrar registro em andamento');

  // remédios
  await page.click('.tab[data-view="remedios"]');
  // app novo começa sem remédios (os de pós-parto da mãe confundiam no Início do bebê)
  checar(await page.locator('.med').count() === 0, 'app novo não deveria vir com remédios cadastrados');
  await page.click('#btnAddMed');
  await page.fill('#sheetBody input[name="name"]', 'Vitamina D');
  await page.click('#sheetBody button[type="submit"]');
  const doses = page.locator('.med .btn-primary');
  const totalMeds = await doses.count();
  checar(totalMeds === 1, `esperava o remédio cadastrado, achei ${totalMeds}`);
  for (let i = 0; i < totalMeds; i += 1) await doses.nth(i).click();
  checar((await page.locator('.med-when').allTextContents()).every((t) => t.includes('Próximo')),
    'alerta sem próximo registro depois de registrar');
  await page.click('#btnAddMed');
  await page.selectOption('#sheetBody select[name="category"]', 'consulta');
  await page.fill('#sheetBody input[name="name"]', 'Consulta pediatra');
  await page.uncheck('#sheetBody input[name="repetir"]'); // data marcada, sem recorrência
  checar(await page.locator('#sheetBody #freqRow').isHidden(), 'frequência não some ao desmarcar Repetir');
  await page.click('#sheetBody button[type="submit"]'); // data/hora já vem preenchida com agora
  checar(await page.locator('.med').count() === 2, 'alerta novo não foi salvo');
  checar((await page.locator('.med .chip').allTextContents()).some((t) => t.includes('🩺')),
    'categoria (emoji) não apareceu no card do alerta');
  checar((await page.locator('.med-meta').allTextContents()).some((t) => t.includes('uma vez')),
    'alerta de data marcada deveria mostrar "uma vez"');
  // Sem `id` o alerta não dedupa o push, não liga as doses e não dá pra editar.
  const medsSemId = await page.evaluate(() =>
    (JSON.parse(localStorage.getItem('rotina-bebe:v1')) || {}).meds.filter((m) => !m.id).map((m) => m.name));
  checar(medsSemId.length === 0, `alerta salvo sem id: ${medsSemId.join(', ')}`);
  await shot('remedios.png');

  // agenda projetada e linha do tempo — vivem na Home
  await page.click('.tab[data-view="agora"]');
  await page.click('#btnAgenda');
  const linhas = await page.locator('.agenda-line').count();
  checar(linhas > 8, `agenda projetou poucas linhas (${linhas})`);
  await shot('agenda.png');
  await page.click('#sheetClose');
  checar(await page.locator('#timeline .item').count() >= 6, 'linha do tempo do dia veio incompleta');
  // Os totais ficam logo abaixo do seletor de dia e acompanham o dia escolhido; sem gráfico extra.
  const totalHoje = (await page.locator('#todayGrid .stat').allTextContents()).join('|');
  const ordem = await page.evaluate(() => {
    const nav = document.querySelector('.day-nav'); const grid = document.querySelector('#todayGrid');
    return !!(nav.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  checar(ordem, 'o seletor de dia deveria ficar acima dos totais');
  await page.click('#dayPrev');
  checar((await page.locator('#dayLabel').textContent()).trim() === 'Ontem', 'seletor não mostrou "Ontem"');
  const totalOntem = (await page.locator('#todayGrid .stat').allTextContents()).join('|');
  checar(totalOntem !== totalHoje && totalOntem.startsWith("0🍼"), `totais não acompanharam o dia anterior (${totalOntem})`);
  checar(await page.locator('.clock-wrap, #dayClock, .clock').count() === 0, 'o relógio antigo do dia não deveria existir');
  // Dia passado ganha a mesma órbita do topo, só que sem texto no centro e sem o "agora".
  checar(await page.locator('#dayOrbita .hero-ring').isVisible(), 'a órbita do dia passado não apareceu');
  checar(await page.locator('#dayOrbita .hero-big, #dayOrbita .hero-label, #dayOrbita .hero-now-g').count() === 0,
    'a órbita do dia passado não deveria ter texto no centro nem o marcador de agora');
  await page.click('#dayNext');
  checar(await page.locator('#dayOrbita').isHidden(), 'em "hoje" a órbita extra deveria sumir (o herói já mostra o dia)');
  await shot('agora.png');

  // com nascimento e sexo, as curvas da OMS entram e os gráficos ganham meta.
  // 43 dias: passou das 6 semanas, então cocô deixa de ter meta (variação normal).
  const nasc = new Date(Date.now() - 43 * 86400000).toISOString().slice(0, 10);
  await page.click('#btnAjustes');
  await page.fill('#setBirth', nasc);
  await page.selectOption('#setSex', 'female');

  await page.click('.tab[data-view="evolucao"]');
  checar(!(await page.textContent('#evolucaoNota')).includes('Informe'),
    'Evolução ainda pedia dados depois de nascimento e sexo preenchidos');
  // Evolução abre no Guia (explicativo); peso e altura ficam na aba Registros.
  checar(await page.locator('#view-evolucao > .guia-hero').isVisible(), 'Evolução deveria abrir no Guia');
  checar(!(await page.locator('#btnMedida').isVisible()), 'o registro de peso deveria ficar fora do Guia');
  await page.click('.subtab[data-evo="registro"]');
  checar(await page.locator('#btnMedida').isVisible(), 'a aba Registros não mostrou o registro de peso');
  checar(!(await page.locator('#view-evolucao > .guia-hero').isVisible()), 'o Guia deveria sumir na aba Registros');
  await page.click('#btnMedida');
  await page.fill('#sheetBody input[name="peso"]', '4.35');
  await page.fill('#sheetBody input[name="altura"]', '55.2');
  await page.click('#sheetBody button[type="submit"]');
  const chips = await page.locator('#medidaGrid .chip-faixa').allTextContents();
  checar(chips.length === 2, `esperava um percentil para peso e outro para altura, vieram ${chips.length}`);
  checar(chips.every((t) => /^P\d+/.test(t.trim())), `card sem percentil: ${JSON.stringify(chips)}`);
  checar(await page.locator('#medidaGrid .chip-faixa.is-esperado').count() === 2,
    '4,35kg e 55,2cm aos 43 dias caem dentro da faixa da OMS e deveriam vir como esperado');
  checar((await page.locator('#medidaGrid .measure-val').allTextContents()).some((t) => t.includes('4,35')),
    'card de peso não mostrou o valor registrado');

  // Voltar para a Evolução reabre no Guia.
  await page.click('.tab[data-view="agora"]');
  await page.click('.tab[data-view="evolucao"]');
  checar(await page.locator('#view-evolucao > .guia-hero').isVisible(), 'Evolução não voltou a abrir no Guia');

  // O guia da fase tem que entrar como FILHO DIRETO da tela. Dentro de uma div
  // de embrulho ele perderia o ritmo vertical do app (que só alcança filho
  // direto) e os cards ficariam colados — foi assim que esta tela nasceu, e o
  // bug não apareceu em nenhum teste até existir esta checagem.
  checar(await page.locator('#view-evolucao > .guia-hero').count() === 1,
    'o cartão de idade do guia não é filho direto da tela');
  const guiaAninhado = await page.locator('#view-evolucao [data-guia]:not(#view-evolucao > [data-guia])').count();
  checar(guiaAninhado === 0, `${guiaAninhado} bloco(s) do guia ficaram dentro de um wrapper`);

  // Ritmo vertical: a tela só pode usar os três valores da escala, como as
  // outras abas. Um quarto valor aqui significa margem própria em algum bloco.
  const ritmoEvo = await page.evaluate(() => [...document.querySelector('#view-evolucao').children]
    .filter((n) => getComputedStyle(n).display !== 'none')
    .map((n) => getComputedStyle(n).marginTop));
  const foraDaEscala = [...new Set(ritmoEvo)].filter((m) => !['10px', '16px', '26px'].includes(m));
  checar(foraDaEscala.length === 0,
    `Evolução usa espaçamento fora da escala do app: ${foraDaEscala.join(', ')}`);
  checar(ritmoEvo.length > 6, `Evolução deveria ter o guia na tela (veio ${ritmoEvo.length})`);

  await shot('evolucao.png');

  // diário: virou a terceira aba da Evolução — só gráficos de sono, xixis e cocôs
  checar(await page.locator('.tab[data-view="diario"]').count() === 0, 'Diário não deveria mais ser uma aba do menu');
  await page.click('.tab[data-view="evolucao"]');
  await page.click('.subtab[data-evo="diario"]');
  checar(!(await page.locator('#view-evolucao > .guia-hero').isVisible()), 'o Guia deveria sumir na aba Diário');
  checar(!(await page.locator('#medidaGrid').isVisible()), 'os Registros deveriam sumir na aba Diário');
  checar(await page.locator('#chartSono .wc-meta').count() === 2, 'sono deveria ter as duas linhas de meta (mín. e máx.)');
  checar(await page.locator('#chartXixi .wc-meta').count() === 1, 'xixi deveria ter uma linha de meta (mínimo)');
  checar(await page.locator('#chartCoco .wc-meta').count() === 0, 'aos 43 dias cocô não deveria ter linha de meta');
  // o sono deste teste dura menos de um minuto: arredonda para 0h, então o
  // gráfico de sono fica legitimamente sem nenhuma barra — só xixi e cocô têm contagem.
  for (const [id, nome, temDados] of [['#chartSono', 'sono', false], ['#chartXixi', 'xixis', true], ['#chartCoco', 'cocôs', true]]) {
    checar(await page.locator(`${id} .weekchart`).count() === 1, `gráfico de ${nome} não apareceu no Diário`);
    checar(await page.locator(`${id} .wc-day`).count() === 7, `gráfico de ${nome} não cobre os 7 dias`);
    const barras = await page.locator(`${id} .wc-bar`).count();
    if (temDados) {
      checar(barras >= 1, `gráfico de ${nome} não desenhou nenhuma barra`);
      checar(await page.locator(`${id} .wc-val`).count() >= 1, `gráfico de ${nome} não rotulou nenhum valor diário`);
    } else {
      checar(barras === 0, `dia zerado não deveria virar barra (${nome} desenhou ${barras})`);
    }
  }
  checar(await page.locator('#dayGrid').count() === 0, 'os quadros "Hoje" repetiam o Início e deveriam ter saído da Rotina');
  checar(await page.locator('#evolucaoRotina .evo-line').count() === 3, 'a Rotina deveria mostrar as médias de 7 dias');
  checar((await page.textContent('.subtab[data-evo="registro"]')).trim() === 'Crescimento', 'sub-aba deveria se chamar Crescimento');
  checar((await page.textContent('.subtab[data-evo="diario"]')).trim() === 'Rotina', 'sub-aba deveria se chamar Rotina');
  checar(await page.locator('#view-evolucao #timeline').count() === 0, 'Diário deveria ser 100% gráficos');
  await shot('diario.png');

  // Atividades: 21 músicas numa lista só, com filtro por momento
  await page.click('.tab[data-view="atividades"]');
  checar(!(await page.locator('#view-atividades').isHidden()), 'aba Atividades não abriu');
  checar((await page.textContent('#topTitle')) === 'Músicas', 'título do topo deveria ser Músicas');
  const visiveis = () => page.locator('#musicasLista .musica:visible').count();
  checar(await page.locator('#musicasLista .musica').count() === 21, 'deveria ter 21 músicas');
  // de noite a lista abre em "Dormir" (7 músicas); de dia, em "Todas" (21)
  const deNoite = await page.evaluate(() => { const h = new Date().getHours(); return h >= 19 || h < 6; });
  checar(await visiveis() === (deNoite ? 7 : 21), `a lista deveria abrir com ${deNoite ? 7 : 21} músicas`);
  checar(await page.locator('#musicasFiltro .guia-chip').count() === 5, 'deveria ter Todas + 4 momentos');
  // de noite a lista já abre em "Dormir"; de dia, em "Todas"
  const noite = await page.evaluate(() => { const h = new Date().getHours(); return h >= 19 || h < 6; });
  checar((await page.textContent('#musicasFiltro .guia-chip.is-on')).includes(noite ? 'Dormir' : 'Todas'),
    `o filtro deveria começar em ${noite ? 'Dormir' : 'Todas'}`);
  await page.click('#musicasFiltro .guia-chip >> nth=0');
  for (const [momento, n] of [['dormir', 7], ['acalmar', 6], ['brincar', 13], ['banho', 5]]) {
    await page.click(`#musicasFiltro [data-momento="${momento}"]`);
    checar(await visiveis() === n, `filtro ${momento} deveria mostrar ${n} músicas (mostrou ${await visiveis()})`);
  }
  await page.click('#musicasFiltro .guia-chip >> nth=0');
  checar(await visiveis() === 21, 'voltar para Todas deveria mostrar tudo');
  checar(!(await page.locator('#musicasLista .musica-letra').first().isVisible()), 'a letra deveria começar fechada');
  await page.click('#musicasLista .musica summary >> nth=0');
  checar((await page.locator('#musicasLista .musica-letra').first().textContent()).includes('Nana, neném'),
    'abrir a música deveria mostrar a letra');
  // o player do Spotify só entra no toque, com a faixa oficial daquela música
  checar(await page.locator('#view-atividades iframe').count() === 0, 'nenhum player deveria carregar antes do toque');
  checar(await page.locator('#view-atividades .musica-play').count() === 21, 'toda música deveria ter o botão de ouvir');
  await page.route('https://open.spotify.com/**', (r) => r.fulfill({ status: 200, body: '' }));
  await page.click('#musicasLista .musica-play >> nth=0');
  const src = await page.getAttribute('#musicasLista .musica-spotify', 'src');
  checar(/^https:\/\/open\.spotify\.com\/embed\/track\/[A-Za-z0-9]{22}/.test(src || ''), `player do Spotify com src errado: ${src}`);
  // trocar de aba e voltar não pode redesenhar (nem duplicar) a lista
  await page.click('.tab[data-view="agora"]');
  await page.click('.tab[data-view="atividades"]');
  checar(await page.locator('#view-atividades .musica').count() === 21, 'a lista de músicas duplicou');
  await shot('atividades.png');

  // Ajustes: a integração com WhatsApp saiu; a previsão da mamada tem dois modos
  await page.click('#btnAjustes');
  checar(await page.locator('#waEnabled').count() === 0, 'WhatsApp deveria ter saído dos Ajustes');
  checar(await page.locator('input[name="feedMode"][value="media"]').isChecked(), 'modo padrão deveria ser "Pela média"');
  await page.check('input[name="feedMode"][value="intervalo"]');
  const modoSalvo = await page.evaluate(() => JSON.parse(localStorage.getItem('rotina-bebe:v1')).settings);
  checar(modoSalvo.feedMode === 'intervalo', 'modo "Intervalo fixo" não persistiu');
  checar(!('wa' in modoSalvo), 'config antiga de WhatsApp deveria sumir do estado salvo');
  checar((await page.textContent('#setIntervalLabel')).trim() === 'Intervalo entre mamadas', 'rótulo do intervalo não acompanhou o modo');
  await page.click('.tab[data-view="agora"]');
  checar((await page.textContent('#nextCards')).includes('intervalo fixo'), 'Home não mostrou que está no intervalo fixo');
  await page.click('#btnAjustes');
  await page.check('input[name="feedMode"][value="media"]');

  // notificações: o ntfy e os avisos locais saíram; fica só o Web Push
  checar(await page.locator('#ntfyEnabled').count() === 0, 'ntfy deveria ter saído dos Ajustes');
  checar(await page.locator('#setNotify').count() === 0, 'aviso local deveria ter saído dos Ajustes');
  checar(await page.locator('#pushDiaper').count() === 0, 'horários de troca deveriam ter saído (não são mais avisados)');
  checar(await page.locator('#view-ajustes #pushToggle').count() === 0, 'notificações deveriam ter ido para a aba Alertas');
  await page.click('.tab[data-view="remedios"]');
  checar(await page.locator('#pushToggle').isVisible(), 'botão de ativar notificações não apareceu em Alertas');
  await page.waitForFunction(() => !document.querySelector('#pushStatus').textContent.includes('—'));
  // três tipos de aviso, um checkbox cada, todos marcados por padrão e salvos no aparelho
  const tipos = await page.$$eval('#pushTipos input[type="checkbox"]', (xs) => xs.map((x) => [x.id, x.checked]));
  checar(tipos.length === 3 && tipos.every(([, c]) => c), `esperava 3 checkboxes marcados: ${JSON.stringify(tipos)}`);
  await page.click('label:has(#pushPref-salto)');
  const prefsSalvas = await page.evaluate(() => JSON.parse(localStorage.getItem('rotina-bebe:push-prefs')));
  checar(prefsSalvas && prefsSalvas.salto === false && prefsSalvas.previsao === true, `preferência não salvou: ${JSON.stringify(prefsSalvas)}`);
  await page.click('label:has(#pushPref-salto)');
  await page.click('#btnAjustes');

  // sincronização entre celulares: liga (gera código) e empurra pro /api/sync (stubado)
  await page.evaluate(() => {
    window.__sync = [];
    window.fetch = async (url, opts) => {
      if (String(url).includes('/api/sync')) window.__sync.push({ url: String(url), body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async () => ({ now: 1000, events: [], profile: null }), text: async () => '' };
    };
  });
  await page.check('#syncEnabled');
  checar(!(await page.locator('#syncFields').isHidden()), 'campos de sincronização não apareceram');
  const codigo = await page.inputValue('#syncCode');
  checar(/^\w{4}-\w{4}-\w{4}$/.test(codigo), `código de família não foi gerado: "${codigo}"`);
  await page.waitForFunction(() => window.__sync && window.__sync.length > 0, { timeout: 4000 });
  const primeiraSync = await page.evaluate(() => window.__sync[0]);
  checar(primeiraSync.url.includes('/api/sync'), 'sync não chamou /api/sync');
  checar(primeiraSync.body.familyCode === codigo, 'sync não enviou o código de família');
  checar(Array.isArray(primeiraSync.body.events) && primeiraSync.body.events.length >= 1,
    'primeira sincronização deveria empurrar os eventos locais existentes');
  checar(primeiraSync.body.events.every((e) => !('_dirty' in e)), 'não deve enviar _dirty ao servidor');
  const syncBk = await page.evaluate(() => JSON.parse(localStorage.getItem('rotina-bebe:sync')));
  checar(syncBk.enabled === true && syncBk.familyCode === codigo, 'config de sync não persistiu');
  await page.uncheck('#syncEnabled'); // desliga para não interferir no teste de persistência

  // espaçamento padronizado: os blocos de cada tela seguem a mesma escala
  // (10px colado a um título, 16px entre blocos, 26px abrindo uma seção) — e
  // nenhum encosta no seguinte, como acontecia com a lista de registros.
  const ESCALA = [10, 16, 26];
  const espacos = () => page.evaluate(() => {
    const tela = document.querySelector('#main .view:not([hidden])');
    const blocos = [...tela.children].filter((b) => b.getBoundingClientRect().height > 0);
    const medidas = [];
    for (let i = 1; i < blocos.length; i += 1) {
      const a = blocos[i - 1].getBoundingClientRect();
      const b = blocos[i].getBoundingClientRect();
      medidas.push({ bloco: blocos[i].id || blocos[i].className || blocos[i].tagName, gap: Math.round(b.top - a.bottom) });
    }
    return medidas;
  });
  // o Diário agora é a terceira sub-aba da Evolução: mede ela também
  for (const [aba, sub] of [['agora'], ['remedios'], ['atividades'], ['evolucao'], ['evolucao', 'diario']]) {
    await page.click(`.tab[data-view="${aba}"]`);
    if (sub) await page.click(`.subtab[data-evo="${sub}"]`);
    await page.waitForTimeout(350); // deixa a animação de entrada da view terminar
    const medidas = await espacos();
    checar(medidas.length > 0, `não consegui medir o espaçamento da aba ${aba}`);
    const fora = medidas.filter((m) => !ESCALA.some((v) => Math.abs(m.gap - v) <= 1));
    checar(fora.length === 0,
      `aba ${aba} tem espaçamento fora do padrão: ${fora.map((m) => `${m.bloco}=${m.gap}px`).join(', ')}`);
  }
  await page.click('.tab[data-view="agora"]');

  // ---- Fase 3 ----
  // vacinas: bebê de 43 dias já passou da idade "ao nascer"; marcar as duas de uma vez.
  await page.click('.tab[data-view="remedios"]');
  checar(await page.locator('#vacinas .vac-grupo').count() >= 2, 'calendário de vacinas não apareceu em Alertas');
  const marcarTodas = page.locator('#vacinas .vac-grupo').first().locator('.link-btn');
  checar(await marcarTodas.count() === 1, 'faltou o atalho "Marcar as 2 como tomadas" das vacinas ao nascer');
  await marcarTodas.click();
  const vacinas = await page.evaluate(() => JSON.parse(localStorage.getItem('rotina-bebe:v1')).events
    .filter((e) => e.type === 'vaccine' && !e.deleted).map((e) => e.vacina).sort());
  checar(JSON.stringify(vacinas) === '["bcg","hepb-0"]', `vacinas ao nascer não foram marcadas: ${vacinas}`);
  checar((await page.textContent('#vacinas')).includes('gov.br'), 'vacinas sem a fonte do calendário');
  await shot('vacinas.png');

  // relatório de consulta: anotar uma pergunta (vira evento sincronizado, fora da linha do tempo).
  await page.click('.tab[data-view="evolucao"]');
  await page.click('.subtab[data-evo="registro"]');
  await page.click('#btnConsulta');
  checar((await page.textContent('.sheet')).includes('Média dos últimos 14 dias'), 'relatório de consulta não abriu');
  await page.fill('.nova-pergunta input', 'Quando começar a dar água?');
  await page.click('.nova-pergunta button');
  checar(await page.locator('.pergunta').count() === 1, 'pergunta para o pediatra não foi anotada');
  await shot('consulta.png');
  await page.click('#sheetClose');

  // comida: registrar um alimento com alergênico.
  await page.click('.tab[data-view="evolucao"]');
  await page.click('.subtab[data-evo="comida"]');
  checar((await page.textContent('#comidaIntro')).includes('6 meses'), 'Comida não explicou que começa por volta dos 6 meses');
  await page.click('#btnComida');
  await page.fill('.sheet input[name="food"]', 'Ovo');
  await page.click('.sheet .chips-escolha input[value="ovo"]', { force: true });
  await page.click('.sheet button[type="submit"]');
  checar((await page.textContent('#comidaLista')).includes('ovo'), 'alimento registrado não apareceu em "Já provou"');
  checar(await page.locator('#comidaAlergenos .alergeno.is-ok').count() === 1, 'alergênico ovo não ficou marcado como oferecido');
  await shot('comida.png');

  // passagem de turno: simula que este aparelho ficou 3h sem abrir o app.
  // (Fechar ou recarregar marca "visto agora", então o teste volta ao app pelo evento de visibilidade.)
  await page.click('.tab[data-view="agora"]');
  await page.evaluate(() => {
    localStorage.setItem('rotina-bebe:visto', String(Date.now() - 3 * 3600000));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  checar(await page.locator('#nextCards .turno').count() === 1, 'resumo "Enquanto você estava fora" não apareceu');
  await page.click('#nextCards .turno .link-btn');
  checar(await page.locator('#nextCards .turno').count() === 0, '"Entendi" não fechou o resumo do turno');
  const timeline = await page.textContent('#view-agora');
  checar(!timeline.includes('Quando começar a dar água'), 'pergunta ao pediatra não deveria aparecer na linha do tempo');

  // persistência e service worker
  const antes = await page.evaluate(() => JSON.parse(localStorage.getItem('rotina-bebe:v1')).events.length);
  await page.reload({ waitUntil: 'networkidle' });
  const depois = await page.evaluate(() => JSON.parse(localStorage.getItem('rotina-bebe:v1')).events.length);
  checar(antes === depois && depois > 0, `registros mudaram no reload (${antes} → ${depois})`);
  checar(await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !!r)),
    'service worker não registrou (app não abriria offline)');
  checar(erros.length === 0, `erros no console: ${erros.join(' | ')}`);
} finally {
  await browser.close();
  servidor.close();
}

if (falhas.length) {
  console.error('FALHOU:\n- ' + falhas.join('\n- '));
  process.exit(1);
}
console.log('OK — todos os fluxos passaram.');
