# 🍼 Rotina do Bebê

App para dar conta da rotina de recém-nascido: **mamadas de 3 em 3h, remédios com
intervalos diferentes (6h, 8h, 12h), fraldas e sono** — tudo em uma tela só, com
contagem regressiva, para não precisar fazer conta às 3 da manhã.

É um site que funciona como app: **instala na tela de início, abre offline e salva
tudo no próprio celular**. Sem conta e sem servidor obrigatório: sincronização entre
celulares e avisos automáticos são opcionais.

**No ar:** https://baby-routine-three.vercel.app

  <tr>
    <td>
      <img height="600" alt="Rotina Bebe" src="https://github.com/user-attachments/assets/9b04d3a8-4c2f-4fc3-a009-d644084e8e35" />
    </td>
    <td>
      <img height="600" alt="Rotina Bebe 2" src="https://github.com/user-attachments/assets/536acd40-8f33-4603-913f-fb45e1631057" />
    </td>
  </tr>

## O que ele faz

| Tela | Para quê |
|---|---|
| **Início** | Próxima mamada e próximas doses com contagem regressiva; **janela de sono / próxima soneca** por idade; e o **sono do dia vs. recomendado**. **Barra de registro fixa acima das abas**, na altura do polegar: Mamada (vira "Finalizar" com o tempo correndo), Fralda (xixi, cocô ou os dois) e Dormiu/Acordou. Durante a mamada ou a soneca, o centro do relógio vira o cronômetro. Alertas só aparecem quando vencem nas próximas 2h. Embaixo, os **registros** do dia com navegação entre dias, **"Agenda do dia"** (projeta os horários das próximas 24h) e **"Copiar resumo"** para mandar no WhatsApp ou mostrar no pediatra. Mamada, sono e arroto aparecem na lista **em andamento** desde que o cronômetro começa (e já contam nos números do dia — mamadas, tempo mamando, xixis, cocôs e sono —, que vão se ajustando). **Todo registro é editável** — no que está em andamento, só o início (e, na mamada, a relactação); cancelar o cronômetro ou apagar um registro mostra **"Desfazer"** no aviso, em vez de perguntar "tem certeza?". |
| **Mamada** | Cronômetro com lado esquerdo/direito, troca de lado no meio da mamada e sugestão de qual peito oferecer na próxima. Um interruptor de **relactação** marca a mamada feita com sonda no peito — ela ganha uma etiqueta na lista de registros e dá para ligar/desligar ao editar. Também dá para registrar uma mamada que já passou. |
| **Sono** | Cronômetro dedicado; janela de sono por idade prevê a próxima soneca; **relógio do dia (24h)** na Início mostra sono × mamadas ao voltar para um dia anterior. O **total recomendado por 24h** segue o consenso da **AASM 2016** (endossado pela AAP), com a faixa de 0–3 meses vinda da **NSF 2015** — a AASM não recomenda abaixo de 4 meses. Já a **janela de sono não tem fonte oficial**: nenhuma diretriz define "wake window", então ela é uma heurística conferida contra o sono total recomendado e contra as médias de sonecas de **Galland 2012**. As fontes e o invariante estão no topo do bloco de sono em `assets/js/store.js`. **Referências gerais por idade — não é conselho médico.** |
| **Remédios** | Cada remédio com seu intervalo. "Tomei agora" recalcula a próxima dose sozinho. Já vem com Cefalexina 6h, Paracetamol 8h e Profenid 12h — é só editar ou apagar. |
| **Diário** | Só gráficos: os números de hoje e três barras dos **últimos 7 dias** — sono, xixis e cocôs — com o valor de cada dia rotulado. |
| **Evolução** | Um **guia personalizado da fase do bebê**, calculado pela data de nascimento: "hoje seu bebê está com 5 semanas" e, embaixo, o que costuma acontecer agora em **seis áreas** (desenvolvimento, sono, comportamento, corpo e aparência, alimentação e sentidos), **o que ele pode estar sentindo**, **o que você pode fazer** e **quando procurar orientação** — com a rede de segurança de urgência enquanto o bebê é pequeno. Nas primeiras 8 semanas o guia é **semana a semana**; depois abre em meses e faixas. Uma **régua de fases** deixa espiar o que vem antes e depois. Quando a idade cai numa janela de **salto de desenvolvimento**, entra um card explicando o que os pais podem perceber — sempre como possibilidade, nunca como calendário exato (veja abaixo). Mais abaixo continuam **peso e altura** com o **percentil da curva da OMS** para a idade e o sexo, e a média de xixis, cocôs e sono dos últimos 7 dias comparada com a referência da idade. Onde não há referência honesta — a frequência de cocô depois das primeiras semanas — o app diz "sem meta" em vez de inventar uma. **Referências gerais: não é conselho médico.** |
| **Ajustes** | Na **engrenagem do canto superior direito**, disponível em qualquer aba: nome e nascimento do bebê, **como prever a próxima mamada** (pelo padrão do bebê naquele horário do dia — a mamada de dormir das 20h segura bem mais que as da tarde — ou por intervalo fixo; ver `assets/js/previsao.js`), notificações, sincronização e backup dos dados. |

## De onde vem o conteúdo do guia de fases

O texto da aba Evolução é escrito por nós, nunca copiado, e cada informação guarda
**internamente a fonte em que foi baseada** (campo `fonte` em
[`assets/js/fases.js`](assets/js/fases.js), resolvido em `FONTES`). A ordem de prioridade é:

1. **[AAP / HealthyChildren.org](https://www.healthychildren.org)** — desenvolvimento, pele do
   recém-nascido, choro, sono, mamada;
2. **[NHS](https://www.nhs.uk/baby/)** — rotina do recém-nascido e sinais de alerta;
3. **[CDC — Learn the Signs. Act Early.](https://www.cdc.gov/act-early/milestones/)** — marcos por
   idade e as listas de "converse com o médico se";
4. **AASM 2016 / NSF 2015** — horas de sono por 24h (as mesmas já usadas na aba Início) e a
   **[política de sono seguro da AAP (2022)](https://publications.aap.org/pediatrics/article/150/1/e2022057990/188304/)**;
5. **BabyCenter** e **The Wonder Weeks** — referência de **produto** (como organizar a informação por
   idade), **nunca** de autoridade médica.

Três regras estão travadas em teste (`tests/fases.test.mjs`), porque aqui o risco não é o código
quebrar — é o conteúdo mentir:

- **Nenhuma faixa de idade fica sem guia**, do dia 0 em diante, sem buracos nem sobreposição.
- **Todo sinal de alerta vem de fonte médica.** Nada de "converse com o pediatra se" inventado, e o
  Wonder Weeks é recusado como fonte de qualquer fato de saúde.
- **Desenvolvimento não vira checklist.** Toda frase sobre habilidade aparecendo precisa carregar uma
  marca de janela ("é comum", "alguns bebês", "pode começar", "por volta de"…) — a lista permitida é
  `HEDGES` — e nenhum texto pode prometer marco em data fixa.

Sobre os **saltos**: o calendário fixo de 10 saltos do Wonder Weeks **não é consenso científico** (a
tentativa de replicação de de Weerth & van Geert, 1998, não encontrou o padrão de semanas descrito).
Por isso o app nunca apresenta salto como evento médico: é uma lente para entender uma fase mais
difícil, com a ressalva explícita de que não acontece do mesmo jeito com todos os bebês. O que está
em "o que pode estar acontecendo" é descrito a partir de desenvolvimento infantil (AAP/CDC), não do
livro.

## Notificações (Web Push)

Os avisos chegam como **notificação nativa do celular**, mesmo com o app fechado.
Quem decide a hora é o servidor (`/api/cron`), a partir da rotina sincronizada.

1. Ligue a **sincronização** (Ajustes).
2. **iPhone (iOS 16.4+):** abra o endereço no **Safari** → Compartilhar →
   *Adicionar à Tela de Início* e abra o app pelo ícone. Numa aba do Safari ou do
   Chrome, ou num atalho criado pelo Chrome, o iOS não libera notificações.
3. Ajustes → **Notificações** → *Ativar notificações* → permitir. *Enviar teste* confere.
4. Cada aparelho da família ativa no próprio celular; todos recebem os avisos.

## Como usar no celular

1. Publique o app (veja abaixo) ou abra o `index.html` de um servidor local.
2. **iPhone:** abra no Safari → botão compartilhar → *Adicionar à Tela de Início*.
   **Android:** Chrome → menu → *Instalar app*.
3. Abra pelo ícone. A partir daí funciona offline.

### Sobre os avisos ⚠️

Os avisos dependem do despertador do servidor (veja *Avisos automáticos*), que pode
atrasar alguns minutos. Como rede de segurança, vale manter também os **alarmes do
celular**; a *Agenda do dia* ajuda a acertar os horários.

> ⚠️ Quem tiver o código acessa os dados da família — use um código difícil de
> adivinhar e não o compartilhe fora do casal.

A cada `git push` na branch principal, a Vercel republica sozinha.

## Atalho do iPhone: começar a mamada sem abrir o app

`POST /api/atalho` com `{"familyCode": "...", "quem": "Matheus"}` começa uma mamada
(igual ao botão da Início, já no lado sugerido) e responde um texto curto para o Atalho
mostrar numa notificação. Se já tem mamada rodando, não reinicia: só diz desde quando.
Os outros aparelhos recebem o aviso "começou uma mamada" e veem o cronômetro ao abrir o app.
O código da família vai no corpo e fica guardado só no Atalho, no iPhone; nunca no repositório.
Para disparar com dois toques nas costas: Ajustes → Acessibilidade → Toque → Toque Atrás.

## Avisos automáticos (cron)

A função `api/cron.js` calcula, a partir do estado sincronizado da rotina, quais
avisos estão na hora e os envia por Web Push a todos os aparelhos inscritos da família. Quem a dispara é o workflow
[`.github/workflows/push-cron.yml`](.github/workflows/push-cron.yml), que "cutuca"
o endpoint periodicamente.

| Onde | Variável | Valor |
|---|---|---|
| Vercel | `PUSH_CRON_SECRET` | segredo compartilhado com o despertador |
| Vercel | `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | par do Web Push (`npx web-push generate-vapid-keys`) |
| GitHub → Secrets and variables → Actions | `PUSH_CRON_SECRET` | o mesmo valor |
| GitHub (opcional) | `PUSH_CRON_URL` | se o domínio da Vercel mudar |

O agendamento do GitHub atrasa bastante; para cadência precisa, aponte um pinger
externo gratuito (ex.: cron-job.org) para a mesma URL com o header
`Authorization: Bearer <PUSH_CRON_SECRET>`.

## Hospedagem só estática

Sem sincronização e sem cron, o app é só arquivos estáticos e funciona em qualquer
hospedagem (GitHub Pages, Netlify etc.).

## Rodar e testar localmente

```bash
npm start          # serve em http://localhost:8080
npm install        # só para os testes (baixa o Playwright)
npm test           # abre um Chromium e percorre os fluxos principais
SHOTS=1 npm test   # o mesmo, salvando telas em tests/screenshots/
npm run icons      # regera os ícones PNG (script Python sem dependências)
```

## Estrutura

```
index.html                 telas (uma <section> por aba)
assets/css/style.css       tema escuro, botões grandes para uso com uma mão
assets/js/store.js         estado + localStorage; eventos são a fonte da verdade
assets/js/format.js        formatação de horas, durações e contagens regressivas
assets/js/fases.js         guia por fase: conteúdo por idade, saltos e fontes
assets/js/app.js           renderização das telas, interações e avisos
assets/js/push.js          ativa a notificação nativa (Web Push) no aparelho
assets/js/sync.js          sincronização entre celulares (cliente do /api/sync)
api/sync.js                função serverless da Vercel (sincroniza via Neon)
api/push.js                inscreve/desinscreve aparelhos no Web Push
api/cron.js                função serverless que envia os avisos automáticos
lib/sync-core.mjs          núcleo do sync (sem dependências, testável)
lib/agenda-core.mjs        cálculo da agenda de mamadas e doses
lib/cron-core.mjs          núcleo dos avisos automáticos
db/schema.sql              esquema do Postgres (Neon)
vercel.json                config da Vercel
sw.js                      service worker (abre offline)
tools/make_icons.py        gera os ícones PNG sem dependências
tests/smoke.mjs            teste de fumaça ponta a ponta (UI no navegador)
tests/fases.test.mjs       cobertura por idade, fontes e linguagem do guia de fases
tests/sync.test.mjs        testes do sync (núcleo + helpers do cliente)
tests/sync-e2e.mjs         dois "celulares" sincronizando ponta a ponta
```

A próxima mamada tem **dois modos**, escolhidos em Ajustes → Mamadas:

- **Pela média** (padrão) — segue o ritmo real do bebê: a mediana dos intervalos
  entre o início das mamadas nos últimos 7 dias, separada por período (dia, noite e
  madrugada). Enquanto não há histórico suficiente, vale o intervalo configurado.
- **Intervalo fixo** — o intervalo configurado conta a partir do fim da última
  mamada, como no "acordar de 3 em 3 horas" dos primeiros dias.

O modo vale para tudo: o card da Início, a agenda do dia e os avisos (no app e pelo
servidor).

Os horários (próxima mamada, próxima dose) nunca são gravados: são sempre calculados
a partir do último registro. Assim, atrasar ou adiantar uma dose reajusta o resto sozinho.

## Backup

Tudo fica no `localStorage` **deste aparelho**. Em *Ajustes → Exportar* sai um `.json`
que pode ser importado no celular do parceiro(a) ou depois de trocar de telefone.
Limpar os dados do site apaga os registros.

---

Este app apenas lembra os horários que você configurou. Dose, intervalo e duração do
tratamento são sempre os da prescrição médica.
