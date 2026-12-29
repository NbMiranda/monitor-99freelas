import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  AUTO_MIN_FIT, AUTO_SEND, BID_DAILY_LIMIT, BID_DRY_RUN, BID_MIN_GAP_SEC,
  HISTORY_FILE, HOURLY_RATE, PRICE_FACTOR, PROPOSALS_FILE, num,
} from './config.js';
import { fetchHtml, parseProjectPage, type ProjectDetails } from './details.js';
import { groqJson, type ChatMsg } from './groq.js';
import {
  CaptchaError, NotLoggedError, SESSION_ON, checkSession, getBidInfo, login, setCookieString, submitBid,
} from './noventa9.js';
import { PROVAS, SYSTEM, projectPrompt } from './prompt.js';
import { sendToOwner, sleep } from './whatsapp.js';

// Abaixo deste encaixe (0-10) não te manda a proposta, só o aviso simples. 0 = sempre manda.
const MIN_FIT = num('MIN_FIT', 0);
// Pendente sem resposta por X min expira e libera o número (a numeração volta para 1, 2...)
const EXPIRE_MIN = num('PROPOSAL_EXPIRE_MINUTES', 5);

export type ProjectRef = {
  id: string; title: string; url: string; category: string;
  flags: string[]; proposals: number | null;
};

type AiOut = {
  tipo?: string;
  prova?: string;
  custos_mensais?: string | null;
  perguntas_do_cliente?: string | null;
  mensagem: string;
  prazo_dias: number;
  prazo_fixo: number | null;
  horas?: number;
  valor_cheio: number;
  valor_fixo: number | null;
  encaixe: number;
  resumo: string;
  duvidas: string;
  justificativa: string;
};

export type Version = {
  at: number;
  instrucao: string | null;
  mensagem: string;
  prazoDias: number;
  valorCheio: number;
  valor: number;
  valorFixado: boolean;
  encaixe: number;
  resumo: string;
  duvidas: string;
  justificativa: string;
  tipo?: string;
  custosMensais?: string;
  perguntasCliente?: string;
  inventou?: boolean;    // fala de experiência que não é a frase pronta: não vai sozinha
};

export type Status = 'pendente' | 'aprovada' | 'enviada' | 'ignorada' | 'expirada' | 'ganha' | 'perdida';

export type Proposal = {
  id: string;
  title: string;
  url: string;
  category: string;
  flags: string[];
  createdAt: number;
  status: Status;
  details: ProjectDetails;
  versions: Version[];
  chat: ChatMsg[];      // conversa com o Groq (para reformular com contexto)
  waIds: string[];      // IDs das mensagens no WhatsApp (para "responder" a mensagem)
  num?: number;         // "Proposta 1, 2, 3...": menor número livre entre as abertas
  autoPendente?: boolean; // aprovada sozinha e ainda na fila de envio (retoma se o robô reiniciar)
  touchedAt?: number;   // último comando seu nela (conta para expirar)
  mediaDias: number | null;
  mediaValor?: number | null;
};

// ---------- Armazenamento ----------
let store: Record<string, Proposal> | null = null;

export function loadStore(): Record<string, Proposal> {
  if (store) return store;
  try {
    store = existsSync(PROPOSALS_FILE) ? JSON.parse(readFileSync(PROPOSALS_FILE, 'utf8')) : {};
  } catch {
    store = {};
  }
  return store!;
}

function saveStore() {
  const s = loadStore();
  // guarda só as 300 mais recentes
  const keep = Object.values(s).sort((a, b) => b.createdAt - a.createdAt).slice(0, 300);
  store = Object.fromEntries(keep.map((p) => [p.id, p]));
  const tmp = PROPOSALS_FILE + '.tmp';
  writeFileSync(tmp, JSON.stringify(store));
  renameSync(tmp, PROPOSALS_FILE); // troca atômica: não corrompe se o celular desligar no meio
}

/** Diário de tudo que acontece (base do estudo do fim do dia). */
export function logEvent(type: string, data: Record<string, unknown>) {
  try {
    appendFileSync(HISTORY_FILE, JSON.stringify({ ts: Date.now(), type, ...data }) + '\n');
  } catch (e) {
    console.error('Falha ao gravar o histórico:', (e as Error).message);
  }
}

// ---------- Preço ----------
export const brl = (v: number) =>
  'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

function roundPrice(v: number) {
  if (v <= 0) return 0;
  if (v < 200) return Math.ceil(v / 10) * 10;
  if (v < 2000) return Math.round(v / 50) * 50;
  return Math.round(v / 100) * 100;
}

/** Valor cheio: horas da IA × valor/hora (previsível). Sem horas, usa o valor que a IA deu. */
export function fullValue(ai: Pick<AiOut, 'valor_cheio' | 'horas'>): number {
  const h = Number(ai.horas);
  return h > 0 ? Math.round(h * HOURLY_RATE) : Number(ai.valor_cheio) || 0;
}

export function computePrice(ai: Pick<AiOut, 'valor_cheio' | 'valor_fixo' | 'horas'>, d: ProjectDetails) {
  if (ai.valor_fixo && ai.valor_fixo > 0) return { valor: Math.round(ai.valor_fixo), fixado: true };
  let v = fullValue(ai) * PRICE_FACTOR;
  if (d.budgetMax !== null) v = Math.min(v, d.budgetMax);
  if (d.budgetMin !== null) v = Math.max(v, d.budgetMin);
  v = roundPrice(v);
  if (d.minValue !== null) v = Math.max(v, d.minValue);
  return { valor: v, fixado: false };
}

// Tira coisas que o 99Freelas proíbe (contato e QUALQUER link) ou que entregam "cara de IA".
/**
 * Texto num bloco só vira parágrafos: abertura, um passo por linha, prova e a pergunta final.
 * Só mexe se o texto não tiver nenhuma quebra de linha (respeita o que já veio formatado).
 */
export function layoutMessage(s: string): string {
  if (s.includes('\n')) return s;
  let out = s;
  const steps = [...out.matchAll(/(?:^|\s)(\d)[).]\s/g)];
  if (steps.length >= 2) {
    // cada "N)" numa linha; linha em branco antes do 1º
    out = out.replace(/\s+(\d)([).])\s/g, (_m, n, p) => `${n === '1' ? '\n\n' : '\n'}${n}${p} `);
    // depois do último passo, a próxima frase começa parágrafo novo
    const lastIdx = out.lastIndexOf(`\n${steps.at(-1)![1]}`);
    const end = out.slice(lastIdx).search(/[.!]\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/);
    if (end > 0) {
      const at = lastIdx + end + 1;
      out = out.slice(0, at) + '\n\n' + out.slice(at).trimStart();
    }
  }
  // pergunta final em parágrafo próprio
  const q = out.match(/([.!])\s+([^.!?\n]+\?)\s*$/);
  if (q && q.index !== undefined && q.index > 60 && !out.slice(0, q.index).endsWith('\n')) {
    out = out.slice(0, q.index + 1) + '\n\n' + q[2] + '';
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export function cleanMessage(s: string) {
  return layoutMessage(cleanText(s));
}

function cleanText(s: string) {
  return s
    // caracteres que o 99Freelas mostra como "?": hífens/traços/aspas/espaços especiais → comuns
    .replace(/[‐‑‒­]/g, '-')
    .replace(/[–—―−]/g, '-')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/…/g, '...')
    .replace(/[  -   　]/g, ' ')
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/\*\*?|__|#{1,6}\s/g, '')
    .replace(/\S*[\w.+-]+@[\w-]+\.[\w.]+/g, '')                      // e-mail (antes dos links)
    .replace(/(\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}/g, '')      // telefone
    .replace(/\(?\b(?:https?:\/\/|www\.)\S+\)?/gi, '')                // links
    .replace(/\b[\w-]+\.(?:github\.io|vercel\.app|netlify\.app|com\.br|com)\b(?:\/\S*)?/gi, '') // domínio solto (não pega Socket.io, Node.js)
    .replace(/\s+([.,;:!?])/g, '$1')                                 // espaço que sobrou antes da pontuação
    .replace(/ {2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------- Geração ----------
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const CLAIMS = /\b(pedbot|j[áa] (fiz|desenvolvi|implementei|entreguei|criei|trabalhei|integrei)|desenvolvi|implementei|entreguei|tenho experi[êe]ncia|no meu perfil h[áa])\b/gi;

/** Tira as frases que falam de experiência fora do [PROVA] (quando a correção da IA não resolveu). */
export function dropClaims(msg: string): string {
  return msg.split('\n').map((line) => line.split(/(?<=[.!?])\s+/)
    .map((f) => (f.replace('[PROVA]', '').match(CLAIMS) ? (f.includes('[PROVA]') ? '[PROVA]' : '') : f))
    .filter(Boolean).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Erros que o modelo comete mesmo com o prompt dizendo para não cometer. */
export function messageProblems(msg: string, ai: Pick<AiOut, 'valor_cheio' | 'valor_fixo' | 'prazo_dias' | 'horas'>): string[] {
  const p: string[] = [];
  for (const n of [ai.valor_cheio, ai.valor_fixo, fullValue(ai), fullValue(ai) * PRICE_FACTOR].map((x) => Math.round(Number(x) || 0)).filter((x) => x > 0)) {
    const variants = [String(n), n.toLocaleString('pt-BR')].map(esc).join('|');
    if (new RegExp(`R\\$\\s?(${variants})(?![\\d])`).test(msg)) p.push(`cita o valor da oferta (R$ ${n}); tire o número, ele vai no campo da proposta`);
  }
  if (ai.prazo_dias && new RegExp(`(^|\\D)${Math.round(ai.prazo_dias)}\\s*dias`).test(msg)) p.push('cita o número de dias do prazo; tire, ele vai no campo da proposta');
  if (/dias?\s+[úu]teis/i.test(msg)) p.push('usa "dias úteis" (o 99Freelas usa dias corridos)');
  const cliches = msg.match(/\b(robust[oa]s?|escal[áa]ve(l|is)|garant(o|indo|ir|imos)|de ponta|alta qualidade|n[ãa]o hesite|experi[êe]ncia s[óo]lida|apaixonado)\b/gi);
  if (cliches) p.push(`usa clichês proibidos: ${[...new Set(cliches.map((c) => c.toLowerCase()))].join(', ')}`);
  if (/https?:\/\/|www\.|[\w.+-]+@[\w-]+\.\w/.test(msg)) p.push('tem link ou e-mail (proibido no 99Freelas)');
  if (!msg.includes('[PROVA]')) p.push('falta o marcador [PROVA]');
  // Experiência só pode vir pela frase pronta do [PROVA]
  const claims = msg.replace('[PROVA]', '').match(CLAIMS);
  if (claims) p.push(`fala de experiência fora do [PROVA] (${[...new Set(claims.map((c) => c.toLowerCase()))].join(', ')}); tire essas frases, a prova entra só pelo [PROVA]`);
  return p;
}

/** Troca [PROVA] pela frase pronta (nunca texto do modelo). Sem marcador: entra antes da pergunta final. */
export function insertProva(msg: string, prova: string | undefined): string {
  const frase = PROVAS[String(prova ?? '').toUpperCase()] ?? PROVAS.GERAL;
  if (msg.includes('[PROVA]')) return msg.replace('[PROVA]', frase).replaceAll('[PROVA]', '');
  const paras = msg.trim().split(/\n{2,}/);
  const last = paras[paras.length - 1];
  if (paras.length > 1 && last.includes('?')) return [...paras.slice(0, -1), frase, last].join('\n\n');
  const q = msg.lastIndexOf('. ', msg.lastIndexOf('?'));
  if (msg.includes('?') && q > 0) return `${msg.slice(0, q + 1)} ${frase}${msg.slice(q + 1)}`;
  return `${msg.trim()}\n\n${frase}`;
}

/** Texto final que vai para o cliente. */
export const finalMessage = (ai: { mensagem?: string; prova?: string }) =>
  cleanMessage(insertProva(String(ai.mensagem ?? ''), ai.prova));

/** Pede a proposta e, se vier com algum erro conhecido, pede UMA correção. */
export async function askProposal(messages: ChatMsg[], temperature: number): Promise<AiOut> {
  const ai = await groqJson<AiOut>(messages, { temperature });
  const probs = messageProblems(String(ai?.mensagem ?? ''), ai);
  if (!probs.length) return ai;
  console.log(`Corrigindo a mensagem: ${probs.join(' · ')}`);
  try {
    const fixed = await groqJson<AiOut>([
      ...messages,
      { role: 'assistant', content: JSON.stringify(ai) },
      { role: 'user', content: `Corrija a "mensagem": ${probs.join('; ')}. Mantenha o resto. Devolva o JSON completo.` },
    ], { temperature: 0.3 });
    if (typeof fixed?.mensagem === 'string' && fixed.mensagem.trim()) return fixed;
  } catch (e) {
    console.error('Correção falhou, fico com a 1ª versão:', (e as Error).message);
  }
  return ai;
}
function trimChat(chat: ChatMsg[]): ChatMsg[] {
  // mantém o projeto (1ª mensagem) + as últimas 6 trocas
  return chat.length <= 7 ? chat : [chat[0], ...chat.slice(-6)];
}

async function generate(prop: Proposal, instrucao: string | null): Promise<Version> {
  const messages: ChatMsg[] = [{ role: 'system', content: SYSTEM }, ...prop.chat];
  let userTurn: ChatMsg | null = null;
  if (instrucao) {
    const media = prop.mediaDias ? `\n(Média de dias das outras propostas no 99Freelas: ${prop.mediaDias} dias)` : '';
    userTurn = {
      role: 'user',
      content: `PEDIDO DO NATHAN PARA REFAZER: ${instrucao}${media}\n` +
        'Devolva o JSON completo atualizado. Mude o que ele pediu e mantenha o resto, ' +
        'a não ser que ele peça para refazer tudo.',
    };
    messages.push(userTurn);
  }
  const ai = await askProposal(messages, instrucao ? 0.5 : 0.7);
  if (!ai || typeof ai.mensagem !== 'string' || !ai.mensagem.trim()) {
    throw new Error('O Groq não devolveu a mensagem.');
  }
  // na 1ª versão ninguém revisou; ao reformular, o que você pediu fica
  if (!instrucao) ai.mensagem = dropClaims(ai.mensagem) || ai.mensagem;
  const { valor, fixado } = computePrice(ai, prop.details);
  const prazo = Math.max(1, Math.round(Number(ai.prazo_fixo || ai.prazo_dias) || 7));

  if (userTurn) prop.chat.push(userTurn);
  prop.chat.push({ role: 'assistant', content: JSON.stringify(ai) });
  prop.chat = trimChat(prop.chat);

  return {
    at: Date.now(),
    instrucao,
    mensagem: finalMessage(ai),
    prazoDias: prazo,
    valorCheio: fullValue(ai),
    valor,
    valorFixado: fixado,
    encaixe: Math.max(0, Math.min(10, Math.round(Number(ai.encaixe) || 0))),
    resumo: String(ai.resumo ?? '').trim(),
    duvidas: String(ai.duvidas ?? '').trim(),
    justificativa: String(ai.justificativa ?? '').trim(),
    tipo: String(ai.tipo ?? '').trim(),
    custosMensais: ai.custos_mensais ? String(ai.custos_mensais).trim() : '',
    inventou: messageProblems(ai.mensagem, ai).some((p) => p.startsWith('fala de experiência')),
    perguntasCliente: ai.perguntas_do_cliente ? String(ai.perguntas_do_cliente).trim() : '',
  };
}

// ---------- Mensagens do WhatsApp ----------
export const HELP = [
  '*Comandos* (com mais de uma proposta aberta, diga o número; ou responda a mensagem dela):',
  '*ok 1* — aprova a Proposta 1 (envia no 99Freelas se AUTO_SEND=aprovar; senão te mando o texto para colar). Também vale: _confirmo 1_, _pode enviar 1_, ou responder a mensagem dela com _ok_',
  '*reformule 1* + o que mudar — a IA refaz. Ex.: _reformule 1 mais curto, sem falar de prazo_',
  '*editar 1* + texto — troca a mensagem pelo seu texto, do jeito que você escreveu',
  '*valor 1 800* · *prazo 1 10* — muda só o valor ou os dias',
  '*ignorar 1* — descarta',
  '*enviar 1* — envia no 99Freelas agora',
  AUTO_SEND === 'auto'
    ? `_Encaixe ${AUTO_MIN_FIT} ou mais vai direto para o cliente e eu só aviso que foi enviada. Encaixe menor: só com o seu *ok*._`
    : '_Nada vai para o cliente sem o seu *ok*: depois de reformular ou editar, chega a versão nova para você confirmar._',
  '*ganhei* / *perdi* — marca o resultado (entra no estudo do dia)',
  '*pendentes* — lista as que esperam resposta (sem resposta em 5 min ela expira e libera o número; responda a mensagem dela para recuperar)',
  '*hoje* — números do dia',
  '*login* — testa/refaz o login no 99Freelas',
  '*cookie* a=1; b=2 — troca a sessão pelo cookie do navegador',
].join('\n');

export function formatProposal(prop: Proposal): string {
  const v = prop.versions[prop.versions.length - 1];
  const d = prop.details;
  const corte = Math.round((1 - PRICE_FACTOR) * 100);
  const info = [prop.category, d.level, `${d.proposals ?? '?'} propostas`, `${d.interested ?? '?'} interessados`]
    .filter(Boolean).join(' · ');
  const orc = `Orçamento: ${d.budget || '?'}` +
    (d.minValue !== null ? ` · mín. ${brl(d.minValue)}` : '') +
    (prop.flags.length ? ` · ${prop.flags.join(', ')}` : '');
  const preco = `💰 *${brl(v.valor)}*` +
    (v.valorFixado ? ' (definido por você)' : ` (IA: ${brl(v.valorCheio)}, −${corte}%)`) +
    `   ⏱ *${v.prazoDias} dias*`;
  const medias = prop.mediaDias || prop.mediaValor
    ? `📊 Média das outras: ${prop.mediaValor ? brl(prop.mediaValor) : '?'} · ${prop.mediaDias ?? '?'} dias`
    : null;
  const n = prop.num ? ` ${prop.num}` : '';
  return [
    `📝 *${tag(prop).toUpperCase()}*`,
    `🍿 *${prop.title}*`,
    info,
    orc,
    `🎯 Encaixe ${v.encaixe}/10${v.tipo ? ` · ${v.tipo}` : ''} · ${v.resumo}`,
    prop.url,
    '',
    preco,
    medias,
    v.custosMensais ? `🔁 Custo mensal p/ cliente: ${v.custosMensais}` : null,
    v.perguntasCliente ? `❓ Cliente perguntou: ${v.perguntasCliente}` : null,
    '',
    '✉️ *Mensagem:*',
    v.mensagem,
    '',
    v.duvidas ? `⚠️ ${v.duvidas}` : null,
    v.justificativa ? `💭 ${v.justificativa}` : null,
    '',
    `${tag(prop)} · versão ${prop.versions.length} · projeto #${prop.id}`,
    `Responda: *ok${n}* · *reformule${n} ...* · *editar${n} ...* · *ignorar${n}*`,
  ].filter((l) => l !== null).join('\n');
}

async function sendAndTrack(prop: Proposal, text: string) {
  const r = await sendToOwner(text);
  if (r.id) prop.waIds.push(r.id);
  return r;
}

/** Projeto novo: lê a página, pede a proposta ao Groq e manda para aprovação. */
export async function handleNewProject(p: ProjectRef): Promise<boolean> {
  let details: ProjectDetails;
  try {
    details = parseProjectPage(await fetchHtml(p.url));
  } catch (e) {
    console.error(`Não li a página do projeto ${p.id}:`, (e as Error).message);
    details = {
      description: '', subcategory: '', budget: '', budgetMin: null, budgetMax: null,
      minValue: null, level: '', proposals: p.proposals, interested: null, deadlineAt: null,
    };
  }
  // Logado, a página de proposta mostra a média de dias e de valor dos concorrentes
  let mediaDias: number | null = null;
  let mediaValor: number | null = null;
  if (SESSION_ON) {
    try {
      const b = await getBidInfo(p.url);
      mediaDias = b.mediaDias;
      mediaValor = b.mediaValor;
    } catch (e) {
      await warnSession(e);
    }
  }

  const prop: Proposal = {
    id: p.id, title: p.title, url: p.url, category: p.category, flags: p.flags,
    createdAt: Date.now(), status: 'pendente', details, versions: [],
    chat: [{ role: 'user', content: projectPrompt(p, details, { dias: mediaDias, valor: mediaValor }) }],
    waIds: [], mediaDias, mediaValor,
  };
  const v = await generate(prop, null);
  prop.versions.push(v);

  const s = loadStore();
  s[prop.id] = prop;

  if (v.encaixe < MIN_FIT) {
    prop.status = 'ignorada';
    saveStore();
    logEvent('baixo_encaixe', { id: p.id, title: p.title, encaixe: v.encaixe, resumo: v.resumo });
    return false; // o monitor manda o aviso simples
  }
  prop.num = nextNum(prop.id);

  // Encaixe alto: vai direto para o cliente e você só recebe a confirmação (doBid)
  const alto = AUTO_SEND === 'auto' && SESSION_ON && v.encaixe >= AUTO_MIN_FIT;
  const auto = alto && !v.inventou;
  let avisado = true;
  if (!auto) {
    const aviso = alto ? '\n✋ Não enviei sozinho: o texto fala de experiência que pode não ser sua. Confira antes do *ok*.' : '';
    avisado = (await sendAndTrack(prop, formatProposal(prop) + aviso)).ok;
  }
  saveStore();
  logEvent('proposta', {
    id: p.id, title: p.title, url: p.url, category: p.category, flags: p.flags,
    level: details.level, budget: details.budget, minValue: details.minValue,
    proposals: details.proposals, interested: details.interested,
    mediaDias, mediaValor,
    descricao: details.description.slice(0, 1500),
    valor: v.valor, valorCheio: v.valorCheio, prazoDias: v.prazoDias,
    encaixe: v.encaixe, tipo: v.tipo, resumo: v.resumo, mensagem: v.mensagem,
  });
  if (auto) {
    prop.status = 'aprovada';
    prop.autoPendente = true;
    saveStore();
    logEvent('aprovada', { id: p.id, title: p.title, valor: v.valor, prazoDias: v.prazoDias, versao: 1, origem: 'auto' });
    void enqueueBid(prop.id, 'auto');
  }
  return avisado;
}

// ---------- Envio no 99Freelas ----------
let bidQueue: Promise<unknown> = Promise.resolve();
let lastBidAt = 0;
let lastWarnAt = 0;

/** Avisa (no máximo 1x por hora) quando a sessão do 99Freelas precisa de você. */
export async function warnSession(e: unknown) {
  const msg = (e as Error).message;
  console.error('Sessão 99Freelas:', msg);
  if (!(e instanceof NotLoggedError || e instanceof CaptchaError)) return;
  if (Date.now() - lastWarnAt < 3600_000) return;
  lastWarnAt = Date.now();
  await sendToOwner(`🔑 *99Freelas:* ${msg}\nAté resolver, as propostas chegam para você colar na mão.`);
}

/** Manda o texto pronto para você colar no 99Freelas. */
async function sendManual(prop: Proposal, prefix: string) {
  const v = last(prop);
  await sendToOwner(`${prefix}\n🍿 *${prop.title}*\nOferta: *${brl(v.valor)}* · Duração: *${v.prazoDias} dias*\n` +
    `Enviar em: ${prop.url}\nTexto para colar 👇`);
  await sendAndTrack(prop, cleanMessage(v.mensagem));
  saveStore();
}

const today = () => dayKey(Date.now());

/** Espera a fila de envios esvaziar (usado nos testes). */
export const idleBids = () => bidQueue;

export function enqueueBid(id: string, origem: 'ok' | 'auto' | 'enviar'): Promise<unknown> {
  bidQueue = bidQueue.then(() => doBid(id, origem)).catch((e) => console.error('Erro no envio:', e));
  return bidQueue;
}

/** Ao iniciar: envia as automáticas que estavam na fila quando o robô parou (o site barra repetida). */
export function resumeAuto(): number {
  const fila = Object.values(loadStore()).filter((p) => p.status === 'aprovada' && p.autoPendente);
  for (const p of fila) void enqueueBid(p.id, 'auto');
  return fila.length;
}

async function doBid(id: string, origem: 'ok' | 'auto' | 'enviar') {
  try {
    await sendBid(id, origem);
  } finally {
    const prop = loadStore()[id];
    if (prop?.autoPendente) { delete prop.autoPendente; saveStore(); }
  }
}

async function sendBid(id: string, origem: 'ok' | 'auto' | 'enviar') {
  const prop = loadStore()[id];
  if (!prop || prop.status !== 'aprovada') return; // você ignorou ou mandou reformular no meio
  const v = last(prop);

  if (!BID_DRY_RUN && readHistory(today()).filter((e) => e.type === 'enviada').length >= BID_DAILY_LIMIT) {
    return sendManual(prop, `⏸️ Limite de ${BID_DAILY_LIMIT} envios por dia atingido. ${tag(prop)} fica com você.`);
  }
  // Ritmo de gente: espera entre um envio e outro (com variação)
  const wait = lastBidAt + BID_MIN_GAP_SEC * 1000 * (1 + Math.random() * 0.5) - Date.now();
  if (!BID_DRY_RUN && lastBidAt && wait > 0) await sleep(wait);
  if (prop.status !== 'aprovada' || last(prop) !== v) return; // mudou durante a espera

  try {
    const r = await submitBid(prop.url, v.valor, v.prazoDias, cleanMessage(v.mensagem), BID_DRY_RUN);
    if (r.mediaDias) prop.mediaDias = r.mediaDias;
    if (r.mediaValor) prop.mediaValor = r.mediaValor;
    if (r.dry) {
      logEvent('simulada', { id, title: prop.title, detail: r.detail.slice(0, 1500) });
      await sendToOwner(`🧪 ${tag(prop)}: ${r.detail}`.slice(0, 3500));
      return sendManual(prop, `(BID_DRY_RUN=1: nada foi enviado.)`);
    }
    lastBidAt = Date.now();
    if (r.ok) {
      prop.status = 'enviada';
      saveStore();
      logEvent('enviada', { id, title: prop.title, valor: v.valor, prazoDias: v.prazoDias, origem, confirmada: r.confirmed });
      await sendAndTrack(prop, `🚀 ${tag(prop)} enviada no 99Freelas\n🍿 *${prop.title}*\n🎯 Encaixe ${v.encaixe}/10 · *${brl(v.valor)}* · *${v.prazoDias} dias*` +
        (r.confirmed ? '' : '\n(não consegui confirmar, dá uma olhada)') +
        (r.conexoesRestantes != null ? `\n🔌 Conexões restantes: ${r.conexoesRestantes}` : '') + `\n${prop.url}` +
        (origem === 'auto' ? `\n\n✉️ *Mensagem enviada:*\n${cleanMessage(v.mensagem)}` : ''));
      saveStore();
      return;
    }
    logEvent('falha_envio', { id, title: prop.title, detail: r.detail });
    return sendManual(prop, `⚠️ Não consegui enviar ${tag(prop)}: ${r.detail}`);
  } catch (e) {
    await warnSession(e);
    logEvent('falha_envio', { id, title: prop.title, detail: (e as Error).message });
    return sendManual(prop, `⚠️ Envio de ${tag(prop)} falhou: ${(e as Error).message}`);
  }
}

// ---------- Suas respostas no WhatsApp ----------
const norm = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const RE = {
  ok: /^(ok\b|okay|okk|aprov|manda\b|mande\b|pode (?:mandar|enviar|ir|seguir|mandar ver)|confirm|sim\b|fechado|bora\b|beleza|blz\b|perfeit|show\b|ta (?:bom|otimo|perfeito)|👍|✅)/,
  reform: /^(reformul|refaz|refaca|refazer|reescrev|muda|mude|altera|ajusta|ajuste|troca|troque|deixa|deixe|coloca|coloque|tira|tire|diminui|aumenta|baixa|sobe|melhora|encurta|resume|mais\b|menos\b|sem\b|fala|adiciona|inclui|remove|escreve)/,
  ignore: /^(ignor|pula|pular|descarta|nao quero|passa\b|dispensa)/,
  edit: /^(editar|edita|edite|texto)\b/,
  valor: /^valor\b/,
  prazo: /^(prazo|dias|duracao)\b/,
  won: /^(ganhei|fechei|ganhou|aceitou|aceita\b)/,
  lost: /^(perdi|perdeu|recusou|rejeitad|nao fechou)/,
  pend: /^(pendentes?|lista|abertas?)\b/,
  today: /^(hoje|resumo)\b/,
  help: /^(ajuda|help|comandos|menu|\?)$/,
  login: /^(login|logar|sessao)\b/,
  send: /^(enviar|envia|envie)\b/,
  cookie: /^cookie\s+\S+=/,
};

function newest(filter: (p: Proposal) => boolean) {
  return Object.values(loadStore()).filter(filter).sort((a, b) => b.createdAt - a.createdAt)[0];
}

const isOpen = (p: Proposal) => p.status === 'pendente' || p.status === 'aprovada';

/** "Proposta 3" (ou "#806002" nas antigas, sem número). */
export function tag(p: Proposal) {
  return p.num ? `Proposta ${p.num}` : `#${p.id}`;
}

const lastActivity = (p: Proposal) => Math.max(p.createdAt, last(p)?.at ?? 0, p.touchedAt ?? 0);

/**
 * Pendente sem resposta há EXPIRE_MIN minutos: vira "expirada" e solta o número, para as
 * próximas voltarem a ser Proposta 1, 2... Aprovadas não expiram. Para recuperar uma
 * expirada, responda (cite) a mensagem dela no WhatsApp.
 */
export function expireStale(now = Date.now()): Proposal[] {
  if (EXPIRE_MIN <= 0) return [];
  const gone = Object.values(loadStore())
    .filter((p) => p.status === 'pendente' && now - lastActivity(p) >= EXPIRE_MIN * 60_000);
  for (const p of gone) {
    p.status = 'expirada';
    p.num = undefined;
    logEvent('expirada', { id: p.id, title: p.title });
  }
  if (gone.length) saveStore();
  return gone;
}

/** Menor número livre entre as propostas abertas: 1, 2, 3... (libera quando sai/ignora/expira). */
function nextNum(selfId: string): number {
  expireStale();
  const used = new Set(Object.values(loadStore()).filter((p) => p.id !== selfId && isOpen(p)).map((p) => p.num));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

const openSorted = () => Object.values(loadStore()).filter((p) => isOpen(p) && p.num)
  .sort((a, b) => (a.num ?? 0) - (b.num ?? 0));

function openList(): string {
  return openSorted().map((p) => {
    const v = last(p);
    return `*${p.num}* · ${p.title} · ${brl(v.valor)} · ${v.prazoDias}d${p.status === 'aprovada' ? ' · ✅ aprovada' : ''}`;
  }).join('\n');
}

// Palavras que começam um comando e podem vir seguidas do número: "ok 2", "reformule 1 ..."
const CMD = '(?:ok|okay|aprova\\w*|manda|mande|pode mandar|pode enviar|confirm\\w*|sim|envie|ignora\\w*|ignore|pula\\w*|descarta|reformul\\w*|refaz\\w*|refaca|muda|mude|altera|ajusta\\w*|edita\\w*|edite|texto|enviar?|envia|ganhei|perdi)';
const NOT_A_REF = '(?!\\d|[.,]\\d|\\s*(?:dias?|semanas?|meses|horas?|etapas?|fases?|reais|mil|x\\b|%))';

/** Número da proposta citado no texto (já normalizado), ou null. */
export function refNum(t: string): number | null {
  const m = t.match(/\bprop(?:osta)?\s*#?(\d{1,2})\b/) ??
    t.match(new RegExp(`^${CMD}\\s+(?:a\\s+|o\\s+|da\\s+|na\\s+)?#?(\\d{1,2})${NOT_A_REF}`)) ??
    t.match(new RegExp(`^#?(\\d{1,2})${NOT_A_REF}(?:\\s|[:.,-]|$)`));
  if (m) return Number(m[1]);
  // "valor 2 800" / "prazo 1 10": dois números = proposta + valor
  const vp = t.match(/^(?:valor|prazo|dias|duracao)\s+(?:da\s+|na\s+)?#?(\d{1,2})\s+(?:r\$\s*|para\s+|pra\s+)?\d/);
  return vp ? Number(vp[1]) : null;
}

/** Tira "ok 2", "proposta 2", "2:" etc. do começo, sobrando a instrução/o texto. */
function stripRef(text: string, n: number | null): string {
  let s = text.trim();
  if (n !== null) {
    s = s.replace(new RegExp(`^(\\S+\\s+)?(?:(?:a|o|da|na)\\s+)?(?:prop(?:osta)?\\s*)?#?${n}\\b\\s*[:.,-]?\\s*`, 'i'), (m, cmd) => cmd ?? '');
    s = s.replace(new RegExp(`\\bprop(?:osta)?\\s*#?${n}\\b\\s*[:,-]?\\s*`, 'i'), '');
  }
  return s.trim();
}

/** O comando sem o número nem a palavra "proposta": "Proposta 1 pode enviar" → "pode enviar". */
export function commandText(t: string, n: number | null): string {
  return stripRef(t, n)
    .replace(/^(?:a\s+|na\s+|da\s+)?prop(?:osta)?\b\s*[:,.-]?\s*/, '')
    .replace(/^(?:por favor|pfv|pf)\b\s*,?\s*/, '')
    .trim();
}

type Target = { prop?: Proposal; missing?: number; n: number | null };

function pickTarget(text: string, t: string, quotedId: string | null): Target {
  const s = loadStore();
  const n = refNum(t);
  if (quotedId) {
    const q = Object.values(s).find((p) => p.waIds.includes(quotedId));
    if (q) {
      if (q.status === 'expirada') revive(q);
      return { prop: q, n };
    }
  }
  const m = text.match(/#(\d{4,})/);
  if (m && s[m[1]]) {
    if (s[m[1]].status === 'expirada') revive(s[m[1]]);
    return { prop: s[m[1]], n: null };
  }
  if (n !== null) {
    const p = newest((x) => x.num === n && isOpen(x)) ?? newest((x) => x.num === n);
    return p ? { prop: p, n } : { missing: n, n };
  }
  return { n: null };
}

/** Expirada que você citou volta a ser pendente, com um número novo. */
function revive(p: Proposal) {
  p.status = 'pendente';
  p.touchedAt = Date.now();
  p.num = nextNum(p.id);
  saveStore();
}

function extractMediaDias(t: string): number | null {
  const m = t.match(/media\D{0,12}(\d{1,3})\s*dias?/);
  return m ? Number(m[1]) : null;
}

const brNumber = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));

let queue: Promise<unknown> = Promise.resolve();
/** O que eu perguntei por último ("qual delas?"), para entender a resposta "1". */
let lastAsk: { cmd: 'ok' | 'ignore' | 'send'; at: number } | null = null;

/** Trata uma mensagem sua (do número dono). Uma de cada vez, na ordem. */
export function handleOwnerMessage(text: string, quotedId: string | null): Promise<unknown> {
  queue = queue.then(() => doHandle(text, quotedId)).catch((e) => {
    console.error('Erro ao tratar comando:', e);
    return sendToOwner(`❌ Deu erro: ${(e as Error).message}`.slice(0, 500));
  });
  return queue;
}

/** Nova versão (editada por você) e manda de novo para confirmar. */
async function pushManualVersion(prop: Proposal, changes: Partial<Version>, nota: string, aviso = '') {
  const v: Version = { ...last(prop), ...changes, at: Date.now(), instrucao: nota };
  prop.versions.push(v);
  prop.status = 'pendente';
  // a IA fica sabendo, para não desfazer sua edição se você pedir para reformular depois
  prop.chat.push(
    { role: 'user', content: `O NATHAN EDITOU À MÃO (${nota}). Mantenha isso se refizer.` },
    { role: 'assistant', content: JSON.stringify({ mensagem: v.mensagem, prazo_fixo: v.prazoDias, valor_fixo: v.valor }) },
  );
  prop.chat = trimChat(prop.chat);
  await sendAndTrack(prop, (aviso ? `${aviso}\n\n` : '') + formatProposal(prop));
  saveStore();
  logEvent('editada', { id: prop.id, title: prop.title, nota, versao: prop.versions.length, valor: v.valor, prazoDias: v.prazoDias, mensagem: v.mensagem });
}

async function doHandle(text: string, quotedId: string | null) {
  const t = norm(text);
  if (!t) return;
  expireStale();

  if (RE.help.test(t)) return sendToOwner(HELP);

  if (RE.pend.test(t)) {
    const list = openList();
    return sendToOwner(list ? `*Propostas abertas:*\n${list}` : 'Nenhuma proposta aberta.');
  }

  if (RE.today.test(t)) return sendToOwner(todaySummary());

  // "cookie a=1; b=2": troca a sessão (o valor diferencia maiúsculas: usa o texto original)
  if (RE.cookie.test(t)) {
    const n = setCookieString(text.trim().replace(/^cookie\s+/i, ''));
    const ok = n > 0 && await checkSession().catch(() => false);
    logEvent('cookie', { ok });
    return sendToOwner(ok
      ? `🔑 Cookie atualizado (${n} valores) e sessão logada. Pode apagar a mensagem com o cookie.`
      : '🔑 Salvei o cookie, mas a sessão não aparece logada. Confira se copiou o cookie inteiro.');
  }

  if (RE.login.test(t)) {
    if (!SESSION_ON) return sendToOwner('Sessão do 99Freelas não configurada (NOVENTA9_EMAIL/SENHA ou NOVENTA9_COOKIE no .env).');
    try {
      await login();
      return sendToOwner('🔑 Logado no 99Freelas.');
    } catch (e) {
      return sendToOwner(`🔑 Login falhou: ${(e as Error).message}`);
    }
  }

  const target = pickTarget(text, t, quotedId);
  if (target.missing) {
    const list = openList();
    return sendToOwner(`Não achei a Proposta ${target.missing}.` + (list ? `\n\n*Abertas:*\n${list}` : ' Não tem nenhuma aberta.') +
      `\n\nPendentes expiram em ${EXPIRE_MIN} min sem resposta. Para recuperar uma, responda (cite) a mensagem dela.`);
  }
  const explicit = target.prop;
  if (explicit) explicit.touchedAt = Date.now();

  if (RE.won.test(t) || RE.lost.test(t)) {
    const prop = explicit ?? newest((p) => p.status === 'aprovada' || p.status === 'enviada');
    if (!prop) return sendToOwner('Não achei qual proposta. Responda a mensagem dela ou use o número.');
    prop.status = RE.won.test(t) ? 'ganha' : 'perdida';
    saveStore();
    logEvent(prop.status, { id: prop.id, title: prop.title, valor: last(prop).valor, nota: text });
    return sendToOwner(`${prop.status === 'ganha' ? '🏆 Boa! Marquei' : '📉 Marquei'} ${tag(prop)} como *${prop.status}*.`);
  }

  const c = commandText(t, target.n);
  // Resposta só com o número ("1") depois de eu perguntar "qual delas?": faz o que você tinha pedido
  const asked = lastAsk && Date.now() - lastAsk.at < 30 * 60_000 ? lastAsk.cmd : null;
  lastAsk = null;
  const cmd = !c && explicit && asked ? asked
    : RE.send.test(c) ? 'send' : RE.ok.test(c) ? 'ok' : RE.ignore.test(c) ? 'ignore'
    : RE.edit.test(c) ? 'edit' : RE.valor.test(c) ? 'valor' : RE.prazo.test(c) ? 'prazo'
    : RE.reform.test(c) ? 'reform'
    // texto livre respondendo a proposta só vira reformulação se for uma instrução de verdade
    : explicit && c.split(/\s+/).length >= 5 ? 'reform' : null;
  if (!cmd) {
    const n = explicit?.num ?? target.n ?? openSorted()[0]?.num ?? 1;
    return sendToOwner(`Não entendi "${text.trim().slice(0, 60)}". Você quer:\n` +
      `*ok ${n}* — enviar como está\n*reformule ${n}* + o que mudar\n*valor ${n} 200* · *prazo ${n} 4*\n*ignorar ${n}*`);
  }

  // Sem número: se só tem UMA aberta, é ela; se tem várias, pergunto qual
  let prop = explicit;
  if (!prop) {
    const cands = Object.values(loadStore()).filter(cmd === 'ok' ? (p) => p.status === 'pendente' : isOpen);
    if (!cands.length) return sendToOwner('Não tem proposta aberta. Mande *ajuda* para ver os comandos.');
    if (cands.length > 1) {
      const ex = cands.map((p) => p.num).filter(Boolean).sort((a, b) => a! - b!)[0] ?? 1;
      // só lembro comandos sem texto junto (ok, ignorar, enviar): "1" depois executa direto
      if (cmd === 'ok' || cmd === 'ignore' || cmd === 'send') lastAsk = { cmd, at: Date.now() };
      return sendToOwner(`Tem ${cands.length} propostas abertas. Qual delas? Mande o número (ex.: *${ex}*) ou *${c.split(/\s+/)[0] || 'ok'} ${ex}*\n\n${openList()}`);
    }
    prop = cands[0];
  }

  // "enviar": manda no 99Freelas agora (mesmo com AUTO_SEND=off)
  if (cmd === 'send') {
    if (!SESSION_ON) return sendToOwner('Sessão do 99Freelas não configurada no .env.');
    if (!isOpen(prop)) return sendToOwner(`${tag(prop)} já está *${prop.status}*.`);
    if (prop.status === 'pendente') {
      prop.status = 'aprovada';
      saveStore();
      logEvent('aprovada', { id: prop.id, title: prop.title, valor: last(prop).valor, prazoDias: last(prop).prazoDias, versao: prop.versions.length });
    }
    await sendToOwner(`📤 Enviando ${tag(prop)}...`);
    void enqueueBid(prop.id, 'enviar');
    return;
  }

  if (cmd === 'ok') {
    if (prop.status !== 'pendente') return sendToOwner(`${tag(prop)} já está *${prop.status}*.`);
    const v = last(prop);
    prop.status = 'aprovada';
    saveStore();
    logEvent('aprovada', { id: prop.id, title: prop.title, valor: v.valor, prazoDias: v.prazoDias, versao: prop.versions.length });
    if (AUTO_SEND !== 'off' && SESSION_ON) {
      await sendToOwner(`✅ ${tag(prop)} aprovada. ${BID_DRY_RUN ? 'Simulando o envio' : 'Enviando no 99Freelas'}...`);
      void enqueueBid(prop.id, 'ok');
      return;
    }
    return sendManual(prop, `✅ ${tag(prop)} aprovada.`);
  }

  if (!isOpen(prop)) return sendToOwner(`${tag(prop)} já está *${prop.status}*, não dá para mudar.`);

  if (cmd === 'ignore') {
    prop.status = 'ignorada';
    saveStore();
    logEvent('ignorada', { id: prop.id, title: prop.title, nota: text });
    return sendToOwner(`🗑️ ${tag(prop)} ignorada.`);
  }

  // "editar 1 <texto>": a mensagem passa a ser exatamente o seu texto (sem IA)
  if (cmd === 'edit') {
    const raw = stripRef(text, target.n).replace(/^\S+\s*[:\-]?\s*/, '');
    if (raw.length < 20) return sendToOwner(`Mande o texto novo junto: *editar${prop.num ? ` ${prop.num}` : ''} Olá! ...*`);
    const clean = cleanMessage(raw);
    const aviso = clean !== raw.replace(/\s+/g, ' ').trim() && /https?:|www\.|@|\d{4,}/.test(raw)
      ? '⚠️ Tirei link/contato do seu texto (o 99Freelas pune).' : '';
    return pushManualVersion(prop, { mensagem: clean }, 'mensagem editada', aviso);
  }

  // "valor 1 800" / "prazo 1 10": só o número
  if (cmd === 'valor' || cmd === 'prazo') {
    const rest = stripRef(text, target.n).replace(/^\S+\s*/, '');
    const m = rest.match(/(\d[\d.]*(?:,\d{1,2})?)/);
    if (!m) return sendToOwner(`Faltou o número. Ex.: *${cmd}${prop.num ? ` ${prop.num}` : ''} ${cmd === 'valor' ? '800' : '10'}*`);
    if (cmd === 'valor') {
      const valor = Math.round(brNumber(m[1]));
      const min = prop.details.minValue;
      if (min && valor < min) return sendToOwner(`O mínimo deste projeto é ${brl(min)}.`);
      return pushManualVersion(prop, { valor, valorFixado: true }, `valor ${valor}`);
    }
    const prazoDias = Math.max(1, Math.round(brNumber(m[1])));
    return pushManualVersion(prop, { prazoDias }, `prazo ${prazoDias} dias`);
  }

  // Reformular com a IA: com a palavra-chave, ou qualquer texto citando a proposta
  const instrucao = stripRef(text, target.n) || text.trim();
  const media = extractMediaDias(t);
  if (media) prop.mediaDias = media;
  await sendToOwner(`✍️ Reformulando ${tag(prop)}...`);
  const prev = last(prop);
  const v = await generate(prop, instrucao);
  // valor/prazo que você definiu não se perdem quando a IA refaz o texto (só mudam se você pedir)
  const falaValor = /valor|preco|r\$|reais|\bmil\b|cobr|barat|caro|\d{3,}/.test(norm(instrucao));
  const falaPrazo = /prazo|dias?\b|semana|entrega|rapid|demor/.test(norm(instrucao));
  if (prev.valorFixado && !falaValor) { v.valor = prev.valor; v.valorFixado = true; }
  if (prev.instrucao && !falaPrazo) v.prazoDias = prev.prazoDias;
  prop.versions.push(v);
  prop.status = 'pendente';
  await sendAndTrack(prop, formatProposal(prop));
  saveStore();
  logEvent('reformulada', {
    id: prop.id, title: prop.title, instrucao, versao: prop.versions.length,
    valor: v.valor, prazoDias: v.prazoDias, mensagem: v.mensagem,
  });
}

const last = (p: Proposal) => p.versions[p.versions.length - 1];

const dayKey = (ms: number) => new Date(ms).toLocaleDateString('sv-SE'); // AAAA-MM-DD local

export function readHistory(day?: string): Record<string, any>[] {
  if (!existsSync(HISTORY_FILE)) return [];
  return readFileSync(HISTORY_FILE, 'utf8').split('\n').filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  }).filter((e) => !day || dayKey(e.ts) === day);
}

function todaySummary(): string {
  const ev = readHistory(dayKey(Date.now()));
  const c = (t: string) => ev.filter((e) => e.type === t).length;
  const aprovadas = ev.filter((e) => e.type === 'aprovada');
  const total = aprovadas.reduce((s, e) => s + (Number(e.valor) || 0), 0);
  return [
    '*Hoje:*',
    `Projetos lidos: ${ev.filter((e) => e.type === 'projeto').length} (${ev.filter((e) => e.type === 'projeto' && e.match).length} com suas palavras)`,
    `Propostas geradas: ${c('proposta')} · reformulações: ${c('reformulada')}`,
    `Aprovadas: ${aprovadas.length} (${brl(total)}) · ignoradas: ${c('ignorada')}`,
    `Enviadas no 99Freelas: ${c('enviada')}${c('falha_envio') ? ` · falhas: ${c('falha_envio')}` : ''}`,
    `Ganhas: ${c('ganha')} · perdidas: ${c('perdida')}`,
  ].join('\n');
}
