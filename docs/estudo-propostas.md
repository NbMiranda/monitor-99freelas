# Estudo: o que mandar nas propostas do 99Freelas

Base: termos de uso do 99Freelas, guias de proposta (99Freelas, Workana, Upwork),
e 30 projetos reais de "Web, Mobile & Software" lidos em 18/12/2026.
É isto que o prompt (`src/prompt.ts`) aplica.

## 1. Como a proposta funciona

| Campo | O que é | Como o robô preenche |
|---|---|---|
| **Oferta** | O que **você recebe**. O cliente vê a oferta + taxa da plataforma (10% a 20% no plano grátis) | IA estima o valor cheio → corta 50% → nunca abaixo do "Valor Mínimo" |
| **Duração estimada** | Dias **corridos** | IA estima com folga; se souber a média das outras, fica igual ou abaixo |
| **Mensagem** | Texto livre | Prompt por tipo de projeto (seção 4) |

- **Conexões:** cada proposta gasta conexões (o plano grátis tem 10/mês e só deixa
  propor 24h depois da publicação; o Pro tem 120). Projeto mais disputado custa mais.
  Por isso o `MIN_FIT`/`AUTO_MIN_FIT` importa: não gastar conexão em projeto fraco.
- **Punições:** violação deixa as suas propostas **por último** na lista; penalização
  bloqueia o envio; banimento encerra a conta.

## 2. Proibido na mensagem (o robô remove sozinho)

- Telefone, e-mail, WhatsApp, redes sociais.
- **Qualquer link**, inclusive portfólio e GitHub. Para mostrar trabalhos: "estão no
  meu perfil aqui no 99Freelas". → coloque seus melhores trabalhos no **portfólio do
  perfil do 99Freelas** (3 no plano grátis), porque é lá que o cliente vai olhar.
- Falar da comissão/taxa do 99Freelas.
- Pedir contato ou pagamento por fora.

## 3. O que os projetos reais mostram

- **Concorrência alta:** de 60 a 200 propostas por projeto, quase sempre com orçamento
  "Aberto" e mínimo de R$ 50. O cliente lê as primeiras linhas de cada uma: a abertura
  decide.
- **Perguntas diretas na descrição** ("Qual o valor total de implantação e qual será o
  meu custo mensal de ferramentas depois?"). Quem responde sai na frente: o prompt
  obriga a responder todas e mostra para você no WhatsApp (❓).
- **Requisitos que você atende** aparecem no meio do texto ("Diferencial: residir em
  Curitiba!"). O prompt manda citar cedo.
- **Dois públicos:** leigo (psicóloga com planilha no Excel, loja de materiais) e
  técnico (especificação de integração ERP × Olist com NF-e e etiquetas). Linguagem muda.
- **Projetos em etapas** ("Projeto em 6 etapas", "primeira etapa por preço fixo"): a
  oferta vale para a 1ª etapa e a mensagem explica as próximas.
- **Armadilhas:** aposta (Par/Ímpar), venda de contas de jogo, "15 testadores Android",
  WordPress/Elementor → tipo "fora", encaixe baixo.

## 4. Estrutura da mensagem

1. **Abertura** com o problema do cliente e um detalhe concreto da descrição.
   Nunca "Olá, me chamo…", "Sou desenvolvedor com X anos…", "Li seu projeto…".
2. **Responder as perguntas** que o cliente fez.
3. **Requisito atendido** (cidade, stack, experiência pedida), se houver.
4. **Plano em 2 a 4 passos**, cada um com o que o cliente recebe.
5. **Uma prova** real e parecida (só as do perfil; nada inventado).
6. **Uma pergunta** que mude escopo/preço/prazo e seja fácil de responder.

Tamanho: site/automação 400–700 caracteres · sistema/integração/IA 700–1300 ·
especificação longa até 1600. (Dados de mercado divergem sobre tamanho; o que todos
concordam é que **especificidade** pesa mais que tamanho. O estudo diário vai medir
o que funciona para você.)

### Por tipo

| Tipo | Foco | Prova |
|---|---|---|
| site | resultado (contato no WhatsApp, celular, Google), o que está incluso, pergunta sobre domínio/textos | PORTFOLIO |
| sistema | citar 2–3 módulos com o nome do cliente, entregar em etapas, celular + login + backup, LGPD | CLINICAS, PEDBOT_PLATAFORMA |
| integracao | fluxo (o que, sentido, quando), falhas/reenvio/duplicidade/logs, pedir sandbox e docs | PEDBOT_PLATAFORMA, WHATSAPP_IA |
| ia | o que o agente faz, quando passa p/ humano, API oficial × não oficial, custo mensal | WHATSAPP_IA, CLINICAS, PEDBOT_IA |
| manutencao | diagnóstico primeiro (acesso ao código e servidor), honestidade sobre stack | PEDBOT_PLATAFORMA |
| automacao | o que roda sozinho, frequência, aviso quando falha, risco de bloqueio na plataforma alvo | MONITOR |
| mobile | PWA/web responsivo se resolver; sem fingir app nativo | — |
| fora | encaixe 0–3, sem fingir experiência | — |

## 5. Exemplos (projetos reais de 18/12)

Valores ilustrativos: a IA calcula o valor cheio e o robô corta 50%.

**Agente de IA para WhatsApp** (175 propostas; cliente perguntou valor e custo mensal)

> Seu atendimento no WhatsApp pode responder as dúvidas frequentes, passar valores e
> qualificar o cliente sozinho, e chamar você só quando precisar de uma pessoa.
>
> Respondendo suas perguntas: o valor da proposta é a implantação completa, entregue
> funcionando no seu número. Depois, o custo mensal fica em servidor e IA (uns R$ 50 a
> R$ 100, conforme o volume) mais o que a Meta cobra por conversa, se usarmos a API
> oficial, que é a opção que não arrisca bloquear seu número.
>
> 1) Levanto com você as perguntas frequentes, preços e regras de qualificação. 2) Monto
> o agente e testo com conversas reais. 3) Conecto no seu número e acompanho a 1ª semana.
>
> Tenho uma assistente de IA própria rodando no WhatsApp, que entende texto livre, guarda
> o contexto e aciona agenda e lembretes, e um sistema de clínicas que agenda pacientes
> pelo WhatsApp a qualquer hora.
>
> Quantas conversas por dia você recebe hoje, mais ou menos?

**Sistema financeiro para consultório de psicologia** (181 propostas; leiga; dados de saúde)

> Trocar as planilhas do Excel por um sistema que mostre, no computador e no celular,
> quem pagou, quem está em atraso e quantas sessões cada paciente teve, separado por
> particular, avaliação neuropsicológica e convênios.
>
> Eu faria em duas entregas: primeiro cadastro de pacientes e controle de sessões, para
> você já parar de usar a planilha; depois o financeiro com vencimentos e relatórios.
> Acesso com login seguro, backup automático e cuidado com os dados dos pacientes (LGPD).
>
> Já desenvolvi um sistema para clínicas com prontuário, agenda por profissional e
> acesso por perfil, do banco de dados à tela.
>
> Hoje você precisa emitir recibo ou nota para os pacientes, ou só controlar os pagamentos?

**Full stack PHP/MySQL, APIs e IA** (82 propostas; "Diferencial: residir em Curitiba!")

> Moro em Curitiba, então dá para alinhar presencialmente quando precisar evoluir o
> Sheep Flow e o Sheep View.
>
> Como os sistemas já existem, eu começaria por um diagnóstico de uma semana: acesso
> ao código e ao servidor, mapa do que está em homologação e uma lista de riscos de
> segurança por prioridade. A partir daí, entregas pequenas e testadas.
>
> Sou desenvolvedor full stack sênior na Pedbot, onde mantenho uma plataforma usada por
> clientes reais e integrada a sistemas externos, em PHP/Laravel e Node, com IA em
> produção.
>
> Os dois sistemas estão em PHP puro ou em algum framework, como Laravel?

## 6. O que o estudo diário vai medir

- Taxa de resposta/ganho por **tipo**, **encaixe**, **faixa de valor** e **tamanho** da mensagem.
- O que você mais pede no "reformule" (vira regra fixa no prompt).
- Valor da IA × valor final × média das outras propostas: se o corte de 50% está certo.
