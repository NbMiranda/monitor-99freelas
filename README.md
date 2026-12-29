# Monitor 99Freelas → WhatsApp (+ propostas com IA)

Olha a listagem do 99Freelas a cada X minutos. Quando aparece projeto novo com as
suas palavras-chave, lê a página do projeto, pede ao **Groq** uma proposta
(mensagem + prazo + valor) e manda no seu WhatsApp para você aprovar.

## Como funciona

```
99Freelas ──(a cada 1 min)──► monitor ──► página do projeto ──► Groq (proposta em JSON)
                                                                     │
           você no WhatsApp ◄──── proposta para aprovar ◄────────────┘
                │
                ├─ "ok"            → manda o texto limpo + oferta + prazo + link para colar
                ├─ "reformule ..." → Groq refaz com o seu pedido e manda a versão nova
                ├─ "ignorar"       → descarta
                └─ "ganhei"/"perdi"→ marca o resultado (para o estudo do dia)

WuzAPI ──(webhook em 127.0.0.1:3099)──► monitor   (é assim que ele lê as suas respostas)
```

- **Valor:** a IA estima o valor de mercado e o sistema multiplica por
  `PRICE_FACTOR` (0.5 = metade). Nunca fica abaixo do "Valor Mínimo" do projeto
  e respeita a faixa de orçamento, quando existe.
- **Prazo:** a IA estima. A média de dias das outras propostas só aparece logado,
  então você informa: _reformule, a média é 10 dias_.
- **Reformular:** responda (arrastar para o lado) a mensagem da proposta com o que
  quer mudar. Sem responder, use o número: _reformule 2 ..._ (veja abaixo).
- A mensagem muda conforme o tipo de projeto (site, sistema, integração, IA,
  manutenção, automação, mobile, fora do perfil): começa pelo problema do cliente,
  responde as perguntas que ele fez, plano em passos, uma prova real, fecha com
  pergunta. Sem telefone, e-mail ou **qualquer link** (proibido no 99Freelas).
  Prompt e perfil em `src/prompt.ts`; o porquê de cada regra em `docs/estudo-propostas.md`.

## Comandos no WhatsApp

Cada proposta aberta ganha um número: **Proposta 1, 2, 3...** Quando uma sai
(enviada ou ignorada), o número fica livre de novo. Com só uma aberta, não
precisa do número; com várias, o robô pergunta "qual?". Responder (arrastar)
a mensagem da proposta também vale.

**Nada vai para o cliente sem o seu `ok`**, menos no modo `AUTO_SEND=auto`, em que
encaixe ≥ `AUTO_MIN_FIT` vai sozinha. Reformular, editar, mudar valor ou
prazo gera uma versão nova, que chega para você confirmar de novo.

| Mensagem | O que faz |
|---|---|
| `ok 1` | aprova: envia no 99Freelas (se `AUTO_SEND=aprovar`) ou manda o texto para colar |
| `reformule 1 mais curto` | a IA refaz com o seu pedido (valor dito por você não sofre o corte) |
| `editar 1 Olá! ...` | troca a mensagem pelo seu texto, sem IA (links/contatos são removidos) |
| `valor 1 800` · `prazo 1 10` | muda só o valor ou os dias |
| `ignorar 1` | descarta |
| `enviar 1` | envia agora no 99Freelas |
| `ganhei 1` / `perdi 1` | marca o resultado (entra no estudo do dia) |
| `pendentes` | lista as abertas com o número |
| `hoje` | números do dia |
| `login` | testa/refaz o login |
| `cookie a=1; b=2` | troca a sessão pelo cookie do navegador |
| `ajuda` | lista os comandos |

## Deploy automático

`git push` → o celular puxa sozinho em até 5 min, testa, compila e reinicia
(e volta atrás se falhar). Passo a passo em `deploy/SETUP.md`.

## Envio automático no 99Freelas

Sem navegador: o robô faz as mesmas requisições que o navegador (`src/noventa9.ts`).

- **Sessão:** usa o cookie (do `.env` na 1ª vez, depois de `session.json`). O login
  do 99Freelas tem reCAPTCHA, então quando a sessão expira o robô **não** reloga
  sozinho: avisa no WhatsApp (1x por hora), as propostas voltam a vir para colar,
  e você manda `cookie a=1; b=2` com o cookie novo do navegador.
  (Se um dia o captcha sair, `NOVENTA9_EMAIL`/`NOVENTA9_SENHA` fazem o relogin.)
- **Médias:** logado, lê a média de dias e de valor das outras propostas e passa
  para o Groq; aparecem na mensagem como 📊.
- **Modos (`AUTO_SEND`):** `off` (cola na mão) · `aprovar` (envia no seu "ok") ·
  `auto` (envia sozinho com encaixe ≥ `AUTO_MIN_FIT`, depois de `AUTO_GRACE_SEC`
  para você dizer "ignorar"; se o texto falar de experiência inventada, espera o `ok`).
- **Mensagens:** a cada `INBOX_MINUTES` olha a caixa do 99Freelas e avisa no WhatsApp
  o que chegou de cliente, sem marcar como lido (`src/inbox.ts`).
- **Proteções:** `BID_DRY_RUN=1` só simula; `BID_DAILY_LIMIT` por dia;
  `BID_MIN_GAP_SEC` entre envios; nunca envia o que você ignorou/mandou reformular.

### Ligar com segurança

```bash
npm run bid-check -- --login                       # 1. a sessão (cookie) está logada?
npm run bid-check -- https://www.99freelas.com.br/project/<algum-projeto>   # 2. campos e médias (não envia)
# 3. AUTO_SEND=aprovar e BID_DRY_RUN=1: responda "ok" e veja a simulação no WhatsApp
# 4. tudo certo → BID_DRY_RUN=0
```

Os termos do 99Freelas podem não permitir automação: risco de bloqueio da conta.

## Arquivos de dados

- `seen.json`: projetos já vistos
- `proposals.json`: propostas, versões e status
- `inbox.json`: última mensagem de cliente já avisada
- `history.jsonl`: diário de tudo (base do estudo do fim do dia)

## Estudo do fim do dia

```bash
npm run report            # JSON com tudo de hoje
npm run report 2026-12-18 # de outro dia
echo "texto" | npm run send --silent   # manda um texto no seu WhatsApp
```

O estudo é feito pelo Claude (tarefa agendada no PC): ele lê o `report` por SSH,
escreve a análise e manda pelo `send`. Veja `estudo-diario.md`.

## Rodar

```bash
npm install
cp .env.example .env     # preencha telefone, WuzAPI e GROQ_API_KEY
npm test                 # testes sem rede (Groq falso)
DRY_RUN=1 npm run dev    # mostra no terminal, não manda WhatsApp
npm run build && npm start
```

Seja educado com o site: o intervalo baixo aumenta o risco de bloqueio de IP.
