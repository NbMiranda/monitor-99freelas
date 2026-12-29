// Testes sem rede e sem WhatsApp: Groq falso local + DRY_RUN.
// Uso: npm test
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

// ---- ambiente isolado (antes de importar qualquer módulo do projeto) ----
const dir = mkdtempSync(join(tmpdir(), 'monitor99-'));
let groqCalls: any[] = [];
const groq = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const body = JSON.parse(b);
    groqCalls.push(body);
    const last = body.messages[body.messages.length - 1].content as string;
    const refazer = last.startsWith('PEDIDO DO NATHAN');
    const out = {
      mensagem: refazer
        ? 'Versão curta: seu blog na HostGator pronto em poucos dias. [PROVA] Qual tema você prefere?'
        : '**Seu blog** na HostGator precisa sair do zero e ficar pronto para publicar. Me chama em nathan@x.com ou (14) 99756-0495. [PROVA] Qual o assunto principal do blog?',
      prova: 'PORTFOLIO',
      prazo_dias: refazer ? 3 : 5,
      prazo_fixo: null,
      valor_cheio: 900,
      valor_fixo: /valor 600/.test(last) ? 600 : null,
      encaixe: 6,
      resumo: 'Criar e configurar um blog na HostGator',
      duvidas: 'Não diz se já tem domínio',
      justificativa: 'Escopo pequeno',
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
  });
});
await new Promise<void>((r) => groq.listen(0, '127.0.0.1', () => r()));
const port = (groq.address() as any).port;

// ---- 99Freelas falso: login com token, sessão por cookie, página e envio de proposta ----
const fixture = readFileSync(new URL('./fixture-projeto.html', import.meta.url), 'utf8');
const site = { posts: [] as any[], logins: 0, sent: false };
const fake = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const logged = /sess=ok/.test(req.headers.cookie ?? '');
    const path = (req.url ?? '').split('?')[0];
    const html = (s: string) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(s); };
    const go = (to: string, cookie?: string) => {
      res.writeHead(302, { Location: to, ...(cookie ? { 'Set-Cookie': cookie } : {}) });
      res.end();
    };
    const sair = '<a href="/logout">Sair</a>';
    if (path === '/login' && req.method === 'GET') {
      return html('<form action="/login" method="post"><input type="hidden" name="_token" value="abc">' +
        '<input type="email" name="email"><input type="password" name="senha"><button>Entrar</button></form>');
    }
    if (path === '/login' && req.method === 'POST') {
      const f = new URLSearchParams(b);
      site.logins++;
      if (f.get('_token') === 'abc' && f.get('email') === 'eu@teste.com' && f.get('senha') === 'segredo') {
        return go('/dashboard', 'sess=ok; Path=/; HttpOnly');
      }
      return html('<form><input type="password" name="senha"></form>Senha incorreta');
    }
    if (path === '/dashboard') return logged ? html(`<p>Painel</p>${sair}`) : go('/login');
    if (path === '/project/blog-806002') {
      const extra = !logged ? '' : sair + (site.sent
        ? '<p>Você já enviou uma proposta para este projeto.</p>'
        : '<a href="/project/bid/blog-806002">Enviar proposta</a>');
      return html(fixture.replace('</body>', extra + '</body>'));
    }
    // Igual à página real (18/12/2026): sem <form>, o JS manda JSON para /services/project/enviarProposta
    if (/^\/project\/bid\/[^/]*-806002$/.test(path) && req.method === 'GET') {
      if (!logged) return go('/login');
      return html(`${sair}<div class="box-project-bid"><div class="general-info">
          <input class="tem-proposta" type="hidden" value="${site.sent ? 1 : 0}">
          <input class="id-projeto" type="hidden" value="806002">
          <input class="percentual-taxa" type="hidden" value="15"></div>
        <div>Valor médio das propostas: R$ 800,00 Duração média estimada: 12 dias</div>
        <input id="oferta" name="oferta" value="0,00"><input id="duracao-estimada" name="duracao-estimada">
        <textarea id="proposta" maxlength="3000" data-min="5000"></textarea>
        <p>Esta proposta requer 1 conexão. Após enviar esta proposta, você terá 116 conexões restantes.</p>
        <button id="btnConcluirEnvioProposta">Enviar proposta</button></div>`);
    }
    if (path === '/services/project/enviarProposta' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (!logged) return res.end(JSON.stringify({ status: { id: 8 } }));
      if (req.headers['content-type']?.startsWith('application/json') !== true) return res.end(JSON.stringify({ status: { id: 3 } }));
      const j = JSON.parse(b);
      site.posts.push(j);
      if (/\(14\)/.test(j.proposta)) return res.end(JSON.stringify({ status: { id: 2 }, failInfo: { key: 'SUSPECT_PATTERN_REQUIRE_CONFIRMATION' } }));
      site.sent = true;
      return res.end(encodeURIComponent(JSON.stringify({ status: { id: 1 }, directResult: false }))); // o site codifica
    }
    res.writeHead(404).end();
  });
});
await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
const SITE = `http://127.0.0.1:${(fake.address() as any).port}`;

Object.assign(process.env, {
  DRY_RUN: '1',
  GROQ_API_KEY: 'teste',
  GROQ_BASE_URL: `http://127.0.0.1:${port}`,
  NOVENTA9_EMAIL: 'eu@teste.com',
  NOVENTA9_SENHA: 'segredo',
  NOVENTA9_LOGIN_URL: `${SITE}/login`,
  NOVENTA9_CHECK_URL: `${SITE}/dashboard`,
  BID_ENDPOINT: `${SITE}/services/project/enviarProposta`,
  SESSION_FILE: join(dir, 'session.json'),
  AUTO_SEND: 'off',
  BID_DRY_RUN: '0',
  CALLMEBOT_PHONES: '5514997560495,5514888887777',
  KEYWORDS: 'laravel,ia,bot',
  BLOCKLIST: 'wordpress',
  PROPOSALS_FILE: join(dir, 'proposals.json'),
  HISTORY_FILE: join(dir, 'history.jsonl'),
  SEEN_FILE: join(dir, 'seen.json'),
});

const { parseProjects, matches } = await import('./monitor.ts');
const { parseProjectPage, parseBRL } = await import('./details.ts');
const P = await import('./proposal.ts');
const { parseWuzapiEvent, isOwner } = await import('./webhook.ts');
const N9 = await import('./noventa9.ts');

// Captura o que seria enviado ao WhatsApp
const sent: string[] = [];
const origLog = console.log;
console.log = (...a: unknown[]) => {
  const s = a.join(' ');
  if (s.startsWith('[dry-run')) sent.push(s);
  else origLog(...a);
};

let ok = 0;
const test = async (name: string, fn: () => unknown) => {
  try { await fn(); ok++; origLog('✔', name); }
  catch (e) { origLog('✘', name, '\n ', (e as Error).message); process.exitCode = 1; }
};

// ---- listagem (testes antigos) ----
await test('listagem: lê id, propostas e flags', () => {
  const html = `<ul>
<li><h1><a href="/project/integracao-laravel-com-erp-805001?fs=t">Integração Laravel com ERP</a></h1>
<p>Web, Mobile & Software | Especialista | Propostas: 2 | Interessados: 4</p><span>Projeto urgente</span></li>
<li><h1><a href="/project/prospeccao-de-influenciadores-803622">Prospecção de influenciadores</a></h1>
<p>Marketing Digital | Propostas: 178</p></li></ul>`;
  const ps = parseProjects(html);
  assert.equal(ps.length, 2);
  assert.equal(ps[0].id, '805001');
  assert.equal(ps[0].proposals, 2);
  assert.deepEqual(ps[0].flags, ['urgente']);
});

await test('filtro: palavra inteira e blocklist', () => {
  const base = { id: '1', url: '', proposals: 3, category: '', flags: [] as string[], publishedAt: null };
  const t = (title: string) => matches({ ...base, title, text: title.toLowerCase() });
  assert.equal(t('Assistente com IA para atendimento'), true);
  assert.equal(t('Social media 3 posts por dia'), false);
  assert.equal(t('Site WordPress com IA'), false);
});

// ---- página do projeto (HTML real salvo) ----
const details = parseProjectPage(fixture);

await test('página do projeto: descrição e tabela', () => {
  assert.match(details.description, /blog na HostGator/);
  assert.ok(details.description.includes('\n'), 'quebra de linha do <br/> preservada');
  assert.equal(details.budget, 'Aberto');
  assert.equal(details.minValue, 50);
  assert.equal(details.level, 'Iniciante');
  assert.equal(details.proposals, 72);
  assert.equal(details.interested, 79);
  assert.ok(details.deadlineAt && details.deadlineAt > 1.7e12);
});

await test('BRL', () => {
  assert.deepEqual(parseBRL('R$ 1.500,00 - R$ 3.000,00'), [1500, 3000]);
});

// ---- preço ----
await test('preço: corta 50%, arredonda e respeita mínimo/orçamento', () => {
  const d = { ...details, budgetMin: null, budgetMax: null, minValue: 50 };
  assert.equal(P.computePrice({ valor_cheio: 900, valor_fixo: null }, d).valor, 450);
  assert.equal(P.computePrice({ valor_cheio: 60, valor_fixo: null }, d).valor, 50);
  assert.equal(P.computePrice({ valor_cheio: 5000, valor_fixo: null }, { ...d, budgetMin: 500, budgetMax: 1000 }).valor, 1000);
  assert.equal(P.computePrice({ valor_cheio: 400, valor_fixo: null }, { ...d, budgetMin: 500, budgetMax: 1000 }).valor, 500);
  assert.deepEqual(P.computePrice({ valor_cheio: 900, valor_fixo: 777 }, d), { valor: 777, fixado: true });
});

await test('limpeza: tira markdown, e-mail e telefone', () => {
  const s = P.cleanMessage('**Oi** fala em a@b.com ou (14) 99756-0495 ok, veja https://x.com/a e nbmiranda.github.io. Uso Node.js e Vue.js');
  assert.ok(!/\*|@|99756|http|github\.io/.test(s), s);
  assert.match(s, /Node\.js e Vue\.js/);
});

await test('prova: só entra a frase pronta, e invenção é detectada', () => {
  const m = P.insertProva('Faço o seu CRM. [PROVA] Qual o prazo ideal?', 'CLINICAS');
  assert.match(m, /^Faço o seu CRM\. Desenvolvi um sistema para clínicas/);
  assert.match(P.insertProva('Faço isso.\n\nQual o prazo?', 'xyz'), /Faço isso\.\n\nSou desenvolvedor full stack sênior.*\n\nQual o prazo\?$/s);
  const probs = P.messageProblems('Na Pedbot desenvolvi integrações com WhatsApp. [PROVA] Ok? Valor R$ 1.200 em 7 dias úteis, solução robusta.', { valor_cheio: 1200, valor_fixo: null, prazo_dias: 7 });
  assert.ok(probs.some((p) => p.includes('experiência fora')), probs.join('|'));
  assert.ok(probs.some((p) => p.includes('valor da oferta')));
  assert.ok(probs.some((p) => p.includes('dias úteis')));
  assert.ok(probs.some((p) => p.includes('robusta')));
  assert.deepEqual(P.messageProblems('Faço seu site. [PROVA] Tem domínio?', { valor_cheio: 900, valor_fixo: null, prazo_dias: 5 }), []);
});

// ---- webhook do WuzAPI ----
const evento = (msg: object, info: object = {}) => ({
  type: 'Message',
  event: { Info: { ID: 'ABC1', Sender: '551497560495@s.whatsapp.net', Chat: '551497560495@s.whatsapp.net', IsFromMe: false, IsGroup: false, ...info }, Message: msg },
});

await test('webhook: formato form (padrão do WuzAPI)', () => {
  const body = new URLSearchParams({ jsonData: JSON.stringify(evento({ conversation: 'ok' })), instanceName: 'x' }).toString();
  const ev = parseWuzapiEvent('application/x-www-form-urlencoded', body)!;
  assert.equal(ev.text, 'ok');
  assert.equal(ev.quotedId, null);
});

await test('webhook: JSON com resposta citada', () => {
  const body = JSON.stringify(evento({ extendedTextMessage: { text: 'reformule', contextInfo: { stanzaID: 'MSG9' } } }));
  const ev = parseWuzapiEvent('application/json', body)!;
  assert.equal(ev.text, 'reformule');
  assert.equal(ev.quotedId, 'MSG9');
});

await test('webhook: ignora mensagens do próprio bot', () => {
  const body = JSON.stringify(evento({ conversation: 'x' }, { IsFromMe: true }));
  assert.equal(parseWuzapiEvent('application/json', body), null);
});

await test('dono: com e sem o 9, e LID com número no SenderAlt', () => {
  assert.equal(isOwner('551497560495@s.whatsapp.net', '5514997560495'), true);
  assert.equal(isOwner('5514997560495@s.whatsapp.net', '5514997560495'), true);
  assert.equal(isOwner('123456789@lid 551497560495@s.whatsapp.net', '5514997560495'), true);
  assert.equal(isOwner('5511912345678@s.whatsapp.net', '5514997560495'), false);
});

// ---- sessão no 99Freelas (site falso) ----
const projUrl = `${SITE}/project/blog-806002`;

await test('sessão: sem cookie faz login sozinho e lê as médias', async () => {
  const info = await N9.getBidInfo(projUrl);
  assert.equal(site.logins, 1);
  assert.equal(info.mediaDias, 12);
  assert.equal(info.mediaValor, 800);
  assert.equal(info.projectId, '806002');
  assert.equal(info.minCents, 5000);
  assert.equal(info.taxPct, 15);
  assert.equal(info.conexoesCusto, 1);
  assert.equal(info.conexoesRestantes, 116);
  assert.equal(info.hasForm, true);
  assert.equal(info.alreadySent, false);
});

await test('sessão: simulação não envia e mostra o JSON', async () => {
  const r = await N9.submitBid(projUrl, 450, 7, 'teste', true);
  assert.equal(r.dry, true);
  assert.match(r.detail, /SIMULAÇÃO/);
  assert.match(r.detail, /"oferta": "450.00"/);
  assert.match(r.detail, /"duracaoEstimada": 7/);
  assert.match(r.detail, /"idProjeto": "806002"/);
  assert.equal(site.posts.length, 0);
});

await test('sessão: abaixo do mínimo, texto longo e padrão suspeito são barrados', async () => {
  assert.match((await N9.submitBid(projUrl, 30, 7, 'teste', false)).detail, /abaixo do mínimo/);
  assert.match((await N9.submitBid(projUrl, 450, 7, 'x'.repeat(3001), false)).detail, /máximo 3000/);
  const r = await N9.submitBid(projUrl, 450, 7, 'me liga (14) 9999', false);
  assert.equal(r.ok, false);
  assert.match(r.detail, /padrão suspeito/);
  assert.equal(site.sent, false);
  site.posts.length = 0;
});

await test('sessão: cookie expirou → reloga sozinho', async () => {
  const before = site.logins;
  N9.forgetSession();
  const p = await N9.getLogged(`${SITE}/dashboard`);
  assert.match(p.html, /Painel/);
  assert.equal(site.logins, before + 1);
});

await test('sessão: "cookie ..." pelo WhatsApp troca a sessão', async () => {
  N9.forgetSession();
  await P.handleOwnerMessage('cookie sess=ok; outro=1', null);
  assert.match(sent.at(-1)!, /Cookie atualizado \(2 valores\) e sessão logada/);
  await P.handleOwnerMessage('cookie sess=velho', null);
  assert.match(sent.at(-1)!, /não aparece logada/);
  await P.handleOwnerMessage('cookie sess=ok', null);
});

// ---- fluxo completo: projeto → proposta → reformular → ok → enviar → ganhei ----
const ref = { id: '806002', title: 'Criação e configuração de blog na HostGator', url: projUrl, category: 'Web, Mobile & Software', flags: [], proposals: 72 };

await test('fluxo: gera (com as médias) e manda para aprovação', async () => {
  assert.equal(await P.handleNewProject(ref), true);
  const msg = sent.at(-1)!;
  assert.match(msg, /5514997560495/, 'vai só para o dono');
  assert.match(msg, /R\$ 450/);
  assert.match(msg, /5 dias/);
  assert.match(msg, /Média das outras: R\$ 800 · 12 dias/);
  assert.match(msg, /#806002/);
  assert.ok(!msg.includes('nathan@x.com') && !msg.includes('99756-0495'), 'contato removido');
  const prompt = groqCalls[0].messages[1].content as string;
  assert.match(prompt, /Propostas já enviadas: 72/);
  assert.match(prompt, /Valor mínimo/);
  assert.match(prompt, /Média de dias das outras propostas: 12 dias/);
  assert.match(prompt, /Média de valor das outras propostas: R\$ 800/);
  assert.equal(groqCalls[0].response_format.type, 'json_object');
});

await test('fluxo: reformular respondendo a mensagem', async () => {
  const quoted = P.loadStore()['806002'].waIds[0];
  await P.handleOwnerMessage('Reformule mais curto, valor 600, a média é 4 dias', quoted);
  const p = P.loadStore()['806002'];
  assert.equal(p.versions.length, 2);
  assert.equal(p.versions[1].valor, 600);
  assert.equal(p.mediaDias, 4);
  assert.match(groqCalls.at(-1).messages.at(-1).content, /Média de dias das outras propostas no 99Freelas: 4/);
  assert.match(sent.at(-1)!, /versão 2/);
});

await test('fluxo: ok (AUTO_SEND=off) manda o texto limpo para colar', async () => {
  await P.handleOwnerMessage('ok', null);
  assert.equal(P.loadStore()['806002'].status, 'aprovada');
  assert.match(sent.at(-2)!, /Oferta: \*R\$ 600\* · Duração: \*3 dias\*/);
  assert.match(sent.at(-1)!, /^\[dry-run → 5514997560495\]\nVersão curta/);
  assert.equal(site.posts.length, 0);
});

await test('fluxo: enviar posta no 99Freelas e confirma', async () => {
  await P.handleOwnerMessage('enviar', null);
  await P.idleBids();
  assert.equal(site.posts.length, 1);
  const f = site.posts[0];
  assert.equal(f.idProjeto, '806002');
  assert.match(f.proposta, /^Versão curta/);
  assert.equal(f.oferta, '600.00');
  assert.equal(f.duracaoEstimada, 3);
  assert.equal(f.promover, false);
  assert.equal(f.novaProposta, true);
  assert.equal(P.loadStore()['806002'].status, 'enviada');
  assert.match(sent.at(-1)!, /🚀 Proposta 1 enviada/);
  assert.doesNotMatch(sent.at(-1)!, /não consegui confirmar/);
});

await test('fluxo: ganhei marca a última enviada', async () => {
  await P.handleOwnerMessage('ganhei!', null);
  assert.equal(P.loadStore()['806002'].status, 'ganha');
});

await test('fluxo: texto solto sem proposta citada pede ajuda', async () => {
  await P.handleOwnerMessage('valeu', null);
  assert.match(sent.at(-1)!, /Não tem proposta pendente|Não entendi/);
});

await test('histórico do dia', () => {
  const tipos = P.readHistory(new Date().toLocaleDateString('sv-SE')).map((e) => e.type).filter((t) => t !== 'cookie');
  assert.deepEqual(tipos, ['proposta', 'reformulada', 'aprovada', 'enviada', 'ganha']);
});

// ---- várias abertas ao mesmo tempo: Proposta 1, 2, 3 ----
const mk = (id: string) => ({ ...ref, id, title: `Projeto ${id}`, url: `${SITE}/project/outro-${id}` });

await test('numeração: o número entende "ok 2", "proposta 1", "2 mais curto" e ignora "3 dias"', () => {
  assert.equal(P.refNum('ok 2'), 2);
  assert.equal(P.refNum('reformule a 1 mais curto'), 1);
  assert.equal(P.refNum('na proposta 3 tira o prazo'), 3);
  assert.equal(P.refNum('2 mais direto'), 2);
  assert.equal(P.refNum('valor 2 800'), 2);
  assert.equal(P.refNum('valor 800'), null);
  assert.equal(P.refNum('prazo 10'), null);
  assert.equal(P.refNum('reformule 3 etapas no texto'), null);
  assert.equal(P.refNum('reformule mais curto, valor 600'), null);
});

await test('numeração: duas abertas viram Proposta 1 e 2, e "ok" sem número pergunta qual', async () => {
  await P.handleNewProject(mk('900001'));
  assert.match(sent.at(-1)!, /PROPOSTA 1/);
  assert.match(sent.at(-1)!, /Responda: \*ok 1\*/);
  await P.handleNewProject(mk('900002'));
  assert.match(sent.at(-1)!, /PROPOSTA 2/);
  await P.handleOwnerMessage('ok', null);
  assert.match(sent.at(-1)!, /Tem 2 propostas abertas\. Qual/);
  assert.match(sent.at(-1)!, /\*1\* · Projeto 900001/);
  assert.equal(P.loadStore()['900001'].status, 'pendente');
});

await test('numeração: reformule 2 / editar 1 / valor e prazo mandam versão nova para confirmar', async () => {
  await P.handleOwnerMessage('reformule 2 mais curto', null);
  assert.equal(P.loadStore()['900002'].versions.length, 2);
  assert.match(groqCalls.at(-1).messages.at(-1).content, /PEDIDO DO NATHAN PARA REFAZER: reformule mais curto/);
  assert.match(sent.at(-1)!, /PROPOSTA 2[\s\S]*versão 2/);

  await P.handleOwnerMessage('editar 1 Olá! Monto seu blog do zero, me chama em www.x.com. Qual o tema?', null);
  const p1 = P.loadStore()['900001'];
  assert.match(p1.versions.at(-1)!.mensagem, /^Olá! Monto seu blog do zero, .*Qual o tema\?$/);
  assert.doesNotMatch(p1.versions.at(-1)!.mensagem, /www|x\.com/);
  assert.match(sent.at(-1)!, /Tirei link/);
  assert.equal(p1.status, 'pendente', 'editar não aprova sozinho');

  await P.handleOwnerMessage('valor 1 1.200', null);
  await P.handleOwnerMessage('prazo 1 9', null);
  const v = P.loadStore()['900001'].versions.at(-1)!;
  assert.equal(v.valor, 1200);
  assert.equal(v.prazoDias, 9);
  assert.match(v.mensagem, /^Olá! Monto/, 'mantém o texto editado');
  assert.match(sent.at(-1)!, /R\$ 1\.200\* \(definido por você\)/);
});

await test('numeração: ok 1 aprova só a 1; número livre é reaproveitado', async () => {
  await P.handleOwnerMessage('ok 1', null);
  assert.equal(P.loadStore()['900001'].status, 'aprovada');
  assert.equal(P.loadStore()['900002'].status, 'pendente');
  await P.handleOwnerMessage('ok 7', null);
  assert.match(sent.at(-1)!, /Não achei a Proposta 7/);
  await P.handleOwnerMessage('ignorar 2', null);
  assert.equal(P.loadStore()['900002'].status, 'ignorada');
  await P.handleNewProject(mk('900003'));
  assert.match(sent.at(-1)!, /PROPOSTA 2/, 'a 2 ficou livre');
  await P.handleOwnerMessage('ok', null); // só a 2 está pendente agora
  assert.equal(P.loadStore()['900003'].status, 'aprovada');
});

await test('confirmação: frases reais ("Proposta pode enviar", "Confirmo envie") são ok, não reformulação', () => {
  const cmdOf = (s: string) => P.commandText(s, P.refNum(s));
  for (const s of ['proposta pode enviar', 'confirmo envie', 'pode enviar', 'confirmado', 'sim', 'blz pode mandar', 'proposta 1 pode enviar', 'confirmo 1']) {
    assert.match(cmdOf(s), /^(pode|confirm|sim|blz)/, s);
  }
  assert.equal(P.refNum('proposta 1 pode enviar'), 1);
  assert.equal(P.refNum('confirmo 1'), 1);
  assert.equal(cmdOf('1'), '');
});

await test('confirmação: "ok" → "qual delas?" → "1" aprova a 1 (não reformula)', async () => {
  await P.handleNewProject(mk('900010')); // fica pendente junto com outra
  const pend = Object.values(P.loadStore()).filter((p) => p.status === 'pendente');
  assert.equal(pend.length, 1);
  await P.handleNewProject(mk('900011'));
  const n1 = P.loadStore()['900010'].num!;
  const calls = groqCalls.length;
  await P.handleOwnerMessage('Ok', null);
  assert.match(sent.at(-1)!, /Qual delas\?/);
  await P.handleOwnerMessage(String(n1), null);
  assert.equal(groqCalls.length, calls, 'não chamou a IA');
  assert.equal(P.loadStore()['900010'].status, 'aprovada');
  assert.equal(P.loadStore()['900011'].status, 'pendente');
});

await test('confirmação: respondendo a mensagem, "Proposta pode enviar" aprova; "obrigado" pergunta', async () => {
  const quoted = P.loadStore()['900011'].waIds.at(-1)!;
  const calls = groqCalls.length;
  await P.handleOwnerMessage('obrigado', quoted);
  assert.match(sent.at(-1)!, /Não entendi/);
  await P.handleOwnerMessage('Proposta pode enviar', quoted);
  assert.equal(groqCalls.length, calls, 'não chamou a IA');
  assert.equal(P.loadStore()['900011'].status, 'aprovada');
});

await test('reformular não perde o valor que você definiu', async () => {
  await P.handleNewProject(mk('900020'));
  const n = P.loadStore()['900020'].num!;
  await P.handleOwnerMessage(`valor ${n} 200`, null);
  await P.handleOwnerMessage(`reformule ${n} mais curto`, null);
  const v = P.loadStore()['900020'].versions.at(-1)!;
  assert.equal(v.valor, 200);
  assert.equal(P.loadStore()['900020'].versions.length, 3);
});

await test('limpeza: hífen/aspas/espaço especiais viram comuns (o 99Freelas mostrava "check?in")', () => {
  const out = P.cleanMessage('O check‑in diário — com “formulário” simples…');
  assert.equal(out, 'O check-in diário - com "formulário" simples...');
  assert.ok(!/[^\x00-\x7FÀ-ÿ]/.test(out), 'só caracteres comuns');
});

await test('formatação: bloco único vira parágrafos, um passo por linha, pergunta separada', () => {
  const a = 'Você quer um site de check‑in diário. 1) Faço a página com o formulário; funciona no celular. 2) Os registros caem numa planilha. 3) Publico e te mostro como usar. Meu portfólio tem projetos parecidos. Quais dados cada pessoa informa?';
  const out = P.cleanMessage(a);
  origLog(out);
  assert.equal(out, 'Você quer um site de check-in diário.\n\n1) Faço a página com o formulário; funciona no celular.\n2) Os registros caem numa planilha.\n3) Publico e te mostro como usar.\n\nMeu portfólio tem projetos parecidos.\n\nQuais dados cada pessoa informa?');
  assert.equal(P.cleanMessage('Já veio\n\nformatado. Ok?'), 'Já veio\n\nformatado. Ok?', 'não mexe no que já tem quebra');
  assert.equal(P.cleanMessage('Faço o site simples com formulário e painel para você acompanhar. Qual o prazo?'),
    'Faço o site simples com formulário e painel para você acompanhar.\n\nQual o prazo?');
  assert.equal(P.cleanMessage('Olá! Curto. Qual o tema?'), 'Olá! Curto. Qual o tema?', 'texto curto fica como está');
  assert.equal(P.cleanMessage('Usa Node.js 2) não é passo e o resto segue normal no mesmo parágrafo. Ok?'),
    'Usa Node.js 2) não é passo e o resto segue normal no mesmo parágrafo.\n\nOk?', 'um "2)" solto não vira lista');
});

await test('expira: pendente sem resposta em 5 min solta o número; aprovada não expira; citar recupera', async () => {
  const now = Date.now();
  // tira as pendentes dos testes anteriores do caminho
  P.expireStale(now + 6 * 60_000);
  assert.equal(Object.values(P.loadStore()).filter((p) => p.status === 'pendente').length, 0);

  await P.handleNewProject(mk('900030'));
  await P.handleNewProject(mk('900031'));
  await P.handleOwnerMessage(`ok ${P.loadStore()['900031'].num}`, null);
  const n0 = P.loadStore()['900030'].num!;

  assert.equal(P.expireStale(now + 4 * 60_000).length, 0, '4 min ainda não');
  const gone = P.expireStale(now + 5 * 60_000 + 1000);
  assert.deepEqual(gone.map((p) => p.id), ['900030']);
  assert.equal(P.loadStore()['900030'].status, 'expirada');
  assert.equal(P.loadStore()['900030'].num, undefined);
  assert.equal(P.loadStore()['900031'].status, 'aprovada', 'aprovada não expira');

  await P.handleNewProject(mk('900032'));
  assert.equal(P.loadStore()['900032'].num, n0, 'reaproveitou o número liberado');

  await P.handleOwnerMessage('ok 19', null);
  assert.match(sent.at(-1)!, /expiram em 5 min/);

  // citar a mensagem da expirada: volta a ser pendente com número novo e aceita o comando
  const quoted = P.loadStore()['900030'].waIds.at(-1)!;
  await P.handleOwnerMessage('ok', quoted);
  assert.equal(P.loadStore()['900030'].status, 'aprovada');
  assert.ok(P.loadStore()['900030'].num! > n0);
});

origLog(`\n${ok} testes ok`);
groq.close();
fake.close();

