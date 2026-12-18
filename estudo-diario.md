# Estudo diário das propostas (tarefa agendada do Claude)

Roda todo dia às 22h no PC (o PC precisa estar ligado e na mesma rede do Moto G).

## Passos

1. Pegar os dados do dia no celular:
   `ssh -i ~/.ssh/g8_termux -p 8022 192.168.15.51 "cd ~/monitor-99freelas && node dist/report.js"`
   Se o celular não responder, avise o Nathan aqui e pare.
2. Se `numeros.propostasGeradas` for 0, mande só uma linha ("Hoje não teve proposta: N projetos lidos, M com suas palavras") e pare.
3. Escreva o estudo em português, para ler no WhatsApp (negrito com *asterisco*, sem tabelas, no máximo ~2500 caracteres):
   - *Números do dia*: lidos, com palavras-chave, geradas, aprovadas, ignoradas, ganhas/perdidas, valor total aprovado.
   - *O que funcionou*: padrões nas aprovadas/ganhas por `tipo` (site, sistema, integracao, ia, manutencao, automacao, mobile, fora), faixa de valor, encaixe e tamanho da mensagem.
   - *Regras do 99Freelas*: confira se alguma mensagem tem link, contato ou fala da taxa (não pode; ver docs/estudo-propostas.md).
   - *O que você ignorou e por quê* (pelo padrão dos projetos/encaixe).
   - *Reformulações*: o que você mais pediu para mudar. Se o mesmo pedido se repete (ex.: "mais curto", "valor menor"), sugira a mudança fixa no prompt ou no PRICE_FACTOR.
   - *Mensagens*: 2 ou 3 críticas concretas ao texto das propostas do dia (abertura, prova citada, pergunta final, tamanho), citando o #id.
   - *Preço e prazo*: compare valor da IA × valor final, o corte de 50% e as médias de dias informadas.
   - *Palavras-chave*: projetos que passaram sem aviso (`naoAvisados`) e parecem do perfil, e palavras que só trouxeram projeto ruim.
   - *Amanhã*: 1 a 3 ajustes práticos.
4. Enviar pelo WhatsApp:
   salvar o texto num arquivo e rodar
   `ssh ... "cd ~/monitor-99freelas && node dist/send.js" < estudo.txt`
5. Guardar uma cópia em `estudos/AAAA-MM-DD.md` na pasta do projeto no PC.
