// Testes do modo AUTO_SEND=auto e da caixa de mensagens (processo separado: o modo é lido do .env no início).
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(tmpdir(), 'monitor99-auto-'));
const site = { logged: true, posts: [] as any[], sent: new Set<string>(), inbox: [] as any[], inboxUrls: [] as string[] };
const ai = { encaixe: 7, mensagem: 'Seu site precisa ficar pronto para vender. [PROVA] Qual o produto principal?' };

const server = createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const url = req.url ?? '';
    const path = url.split('?')[0];
    // o site real devolve o JSON codificado (encodeURIComponent)
    const service = (o: unknown) => res.end(encodeURIComponent(JSON.stringify(o)));
    if (path === '/chat/completions') {
      const out = { ...ai, prova: 'PORTFOLIO', prazo_dias: 5, valor_cheio: 900, resumo: 'Site' };
      return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
    }
    if (path === '/login') return res.end('<form><input type="password" name="senha"></form>');
    if (path === '/inbox') {
      site.inboxUrls.push(url);
      return service(site.logged ? { status: { id: 1 }, result: site.inbox } : { status: { id: 8 } });
    }
    if (path === '/bid') {
      const j = JSON.parse(b);
      site.posts.push(j);
      site.sent.add(j.idProjeto);
      return service({ status: { id: 1 }, directResult: false });
    }
    if (!site.logged) { res.writeHead(302, { Location: '/login' }); return res.end(); }
    const sair = '<a href="/logout">Sair</a>';
    if (path === '/dashboard') return res.end(`${sair}<script>NineNineFreelas.constants.Usuario.ID_PESSOA    = '4242';</script>`);
    const id = path.match(/-(\d+)$/)?.[1] ?? '';
    if (path.startsWith('/project/bid/')) {
      return res.end(`${sair}<div class="box-project-bid"><div class="general-info">
        <input class="tem-proposta" value="${site.sent.has(id) ? 1 : 0}"><input class="id-projeto" value="${id}"></div></div>
        <textarea id="proposta" maxlength="3000"></textarea><button id="btnConcluirEnvioProposta"></button>`);
    }
    return res.end(`${sair}<a href="/project/bid/site-${id}">Enviar proposta</a>`);
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const SITE = `http://127.0.0.1:${(server.address() as any).port}`;
const INBOX_FILE = join(dir, 'inbox.json');

Object.assign(process.env, {
  DRY_RUN: '1', GROQ_API_KEY: 'teste', GROQ_BASE_URL: SITE,
  NOVENTA9_EMAIL: '', NOVENTA9_SENHA: '', NOVENTA9_COOKIE: 'sess=ok',
  NOVENTA9_LOGIN_URL: `${SITE}/login`, NOVENTA9_CHECK_URL: `${SITE}/dashboard`, NOVENTA9_LOGGED_MARKER: '',
  BID_ENDPOINT: `${SITE}/bid`, INBOX_ENDPOINT: `${SITE}/inbox`, INBOX_FILE,
  SESSION_FILE: join(dir, 'session.json'), PROPOSALS_FILE: join(dir, 'proposals.json'),
  HISTORY_FILE: join(dir, 'history.jsonl'), SEEN_FILE: join(dir, 'seen.json'),
  AUTO_SEND: 'auto', AUTO_MIN_FIT: '7', MIN_FIT: '0',
  BID_DRY_RUN: '0', BID_DAILY_LIMIT: '4', BID_MIN_GAP_SEC: '0',
  CALLMEBOT_PHONES: '5514997560495',
});

const P = await import('./proposal.ts');
const { checkInbox } = await import('./inbox.ts');

const sent: string[] = [];
const origLog = console.log;
console.log = (...a: unknown[]) => { const s = a.join(' '); if (s.startsWith('[dry-run')) sent.push(s); };

let ok = 0;
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); ok++; origLog('✔', name); } catch (e) { origLog('✘', name, '\n ', (e as Error).message); process.exitCode = 1; }
}
const novo = (id: string) => P.handleNewProject({ id, title: `Projeto ${id}`, url: `${SITE}/project/site-${id}`, category: 'Web', flags: [], proposals: 3 } as any);
const status = (id: string) => P.loadStore()[id].status;

await test('auto: encaixe 7 envia sozinho e marca como enviada (resposta codificada)', async () => {
  await novo('1001');
  await P.idleBids();
  assert.equal(sent.length, 1, 'só a confirmação, sem aviso antes');
  assert.equal(site.posts.length, 1);
  assert.equal(status('1001'), 'enviada');
  assert.match(sent.at(-1)!, /🚀 Proposta 1 enviada/);
  assert.match(sent.at(-1)!, /Projeto 1001/);
  assert.match(sent.at(-1)!, /Mensagem enviada:\*\nSeu site precisa/);
  assert.equal(P.loadStore()['1001'].autoPendente, undefined);
});

await test('auto: encaixe 6 espera o ok', async () => {
  ai.encaixe = 6;
  await novo('1002');
  await P.idleBids();
  assert.equal(site.posts.length, 1);
  assert.equal(status('1002'), 'pendente');
  ai.encaixe = 9;
});

await test('auto: frase de experiência inventada é cortada antes de enviar', async () => {
  const boa = ai.mensagem;
  ai.mensagem = 'Já desenvolvi dez lojas iguais. Seu site fica pronto para vender. [PROVA] Qual o produto?';
  await novo('1004');
  await P.idleBids();
  assert.equal(site.posts.length, 2);
  assert.doesNotMatch(site.posts[1].proposta, /dez lojas/);
  assert.match(site.posts[1].proposta, /^Seu site fica pronto/);
  ai.mensagem = boa;
});

await test('auto: reiniciou com envio na fila → retoma; não mexe nas aprovadas antigas', async () => {
  const s = P.loadStore();
  Object.assign(s['1002'], { status: 'aprovada', autoPendente: true });
  assert.equal(P.resumeAuto(), 1);
  await P.idleBids();
  assert.equal(status('1002'), 'enviada');
  assert.equal(P.resumeAuto(), 0);
});

await test('auto: respeita o limite por dia', async () => {
  await novo('1005');
  await novo('1006');
  await P.idleBids();
  assert.equal(site.posts.length, 4);
  assert.equal(status('1005'), 'enviada');
  assert.equal(status('1006'), 'aprovada');
  assert.ok(sent.some((s) => /Limite de 4 envios/.test(s)));
});

const msg = (id: number, x: object = {}) => ({
  id, idConversa: id * 10, nomeRemetente: 'Jo&atilde;o B.', nomeProjeto: 'Loja', idProjeto: 5,
  descricaoCurta: 'Podemos conversar?', visualizada: true, enviadaPorMim: false, ...x,
});

await test('mensagens: 1ª vez só avisa as não lidas', async () => {
  site.inbox = [msg(12, { enviadaPorMim: true }), msg(11, { visualizada: false }), msg(10)];
  const n = sent.length;
  assert.equal(await checkInbox(), 1);
  assert.equal(sent.length, n + 1);
  assert.match(sent.at(-1)!, /Mensagem no 99Freelas\* de \*João B\.\*/);
  assert.match(sent.at(-1)!, /Podemos conversar\?/);
  assert.match(sent.at(-1)!, /\/talk\/110/);
  assert.match(site.inboxUrls[0], /idPessoa=4242/);
  assert.equal(JSON.parse(readFileSync(INBOX_FILE, 'utf8')).lastId, 12);
});

await test('mensagens: não repete, avisa a nova (mesmo já lida) e ignora as minhas', async () => {
  assert.equal(await checkInbox(), 0);
  site.inbox = [msg(15, { enviadaPorMim: true }), msg(14), msg(13), ...site.inbox];
  assert.equal(await checkInbox(), 2);
  assert.match(sent.at(-1)!, /\/talk\/140/);
  assert.equal(await checkInbox(), 0);
});

await test('mensagens: sessão caída avisa uma vez e não perde a mensagem', async () => {
  site.logged = false;
  site.inbox = [msg(20), ...site.inbox];
  const n = sent.length;
  assert.equal(await checkInbox(), 0);
  assert.equal(await checkInbox(), 0);
  assert.equal(sent.length, n + 1);
  assert.match(sent.at(-1)!, /🔑/);
  site.logged = true;
  assert.equal(await checkInbox(), 1);
});

await test('mensagens: arquivo de estado quebrado não derruba', async () => {
  site.inbox = [msg(20)];
  writeFileSync(INBOX_FILE, '{');
  assert.equal(await checkInbox(), 0);
  assert.ok(existsSync(INBOX_FILE));
  assert.equal(JSON.parse(readFileSync(INBOX_FILE, 'utf8')).lastId, 20);
});

origLog(`\n${ok} testes ok (auto + mensagens)`);
server.close();
