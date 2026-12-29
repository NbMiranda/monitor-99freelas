// Sessão logada no 99Freelas: cookie, relogin (se não houver captcha), leitura da
// página de proposta e envio. Sem navegador: só requisições HTTP, como o site faz.
// Confira com `npm run bid-check <url-do-projeto>` (simulação, não envia).
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as cheerio from 'cheerio';
import { env } from './config.js';

const BASE = 'https://www.99freelas.com.br';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';

const EMAIL = env('NOVENTA9_EMAIL');
const SENHA = env('NOVENTA9_SENHA');
const START_COOKIE = env('NOVENTA9_COOKIE');
const SESSION_FILE = env('SESSION_FILE', 'session.json');
const LOGIN_URL = env('NOVENTA9_LOGIN_URL', `${BASE}/login`);
export const CHECK_URL = env('NOVENTA9_CHECK_URL', `${BASE}/dashboard`);

// "let" exportado: quem importa vê a mudança quando você manda "cookie ..." pelo WhatsApp
export let SESSION_ON = Boolean((EMAIL && SENHA) || START_COOKIE || existsSync(SESSION_FILE));

export class CaptchaError extends Error {}
export class NotLoggedError extends Error {}

// ---------- Cookies ----------
type Jar = Record<string, string>;
let jar: Jar | null = null;

function loadJar(): Jar {
  if (jar) return jar;
  jar = {};
  try {
    if (existsSync(SESSION_FILE)) jar = JSON.parse(readFileSync(SESSION_FILE, 'utf8'));
  } catch { jar = {}; }
  if (!Object.keys(jar!).length && START_COOKIE) {
    // aceita o cookie copiado do navegador: "a=1; b=2"
    for (const part of START_COOKIE.split(';')) {
      const i = part.indexOf('=');
      if (i > 0) jar![part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
  }
  return jar!;
}

function saveJar() {
  writeFileSync(SESSION_FILE, JSON.stringify(loadJar()));
  try { chmodSync(SESSION_FILE, 0o600); } catch { /* Windows */ }
}

function storeCookies(res: Response) {
  const list = res.headers.getSetCookie?.() ?? [];
  if (!list.length) return;
  const j = loadJar();
  for (const sc of list) {
    const [pair, ...attrs] = sc.split(';');
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    const gone = !value || value === 'deleted' ||
      attrs.some((a) => /^\s*max-age=0\s*$/i.test(a) || /expires=.*1970/i.test(a));
    if (gone) delete j[name]; else j[name] = value;
  }
  saveJar();
}

const cookieHeader = () => Object.entries(loadJar()).map(([k, v]) => `${k}=${v}`).join('; ');

export function forgetSession() {
  jar = {};
  saveJar();
}

/** Troca a sessão pelo cookie copiado do navegador ("a=1; b=2"). */
export function setCookieString(s: string): number {
  jar = {};
  for (const part of s.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) jar[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  saveJar();
  SESSION_ON = true;
  return Object.keys(jar).length;
}

/** A sessão atual está logada? (não tenta relogar) */
export async function checkSession(): Promise<boolean> {
  return looksLoggedIn(await http(CHECK_URL));
}

// ---------- HTTP com cookies e redirecionamentos ----------
export type Page = { status: number; url: string; html: string };

export async function http(
  url: string,
  init: { method?: string; body?: URLSearchParams; json?: unknown; referer?: string; ajax?: boolean } = {},
): Promise<Page> {
  let current = new URL(url, BASE).toString();
  let method = init.method ?? 'GET';
  let body: string | undefined = init.json !== undefined ? JSON.stringify(init.json) : init.body?.toString();
  const type = init.json !== undefined ? 'application/json; charset=UTF-8' : 'application/x-www-form-urlencoded; charset=UTF-8';
  for (let hop = 0; hop < 8; hop++) {
    const res = await fetch(current, {
      method,
      redirect: 'manual',
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'pt-BR,pt;q=0.9',
        Accept: init.ajax ? 'application/json, text/javascript, */*; q=0.01' : 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        ...(init.ajax ? { 'X-Requested-With': 'XMLHttpRequest' } : {}),
        ...(cookieHeader() ? { Cookie: cookieHeader() } : {}),
        ...(body ? { 'Content-Type': type } : {}),
        ...(init.referer ? { Referer: init.referer, Origin: BASE } : {}),
      },
      body,
      signal: AbortSignal.timeout(30_000),
    });
    storeCookies(res);
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      current = new URL(loc, current).toString();
      if (res.status !== 307 && res.status !== 308) { method = 'GET'; body = undefined; }
      continue;
    }
    return { status: res.status, url: current, html: await res.text() };
  }
  throw new Error('Redirecionamentos demais');
}

// ---------- Detecção ----------
// Texto que só aparece logado (ajuste se a detecção automática errar), ex.: "Minhas Propostas"
const LOGGED_MARKER = env('NOVENTA9_LOGGED_MARKER');

export function looksLoggedIn(p: Page): boolean {
  if (/\/(login|entrar)\b/i.test(new URL(p.url).pathname)) return false;
  if (LOGGED_MARKER) return p.html.includes(LOGGED_MARKER);
  const $ = cheerio.load(p.html);
  if ($('form input[type=password]').length) return false;
  return $('a[href*="logout"], a[href*="sair"], a[href*="/dashboard"], a[href*="/minhas-propostas"]').length > 0;
}

const CAPTCHA = /g-recaptcha|h-captcha|cf-turnstile|recaptcha\/api|hcaptcha\.com/i;

// ---------- Formulários ----------
export type Form = { action: string; method: string; fields: [string, string][] };

function parseForm($: cheerio.CheerioAPI, form: cheerio.Cheerio<any>, pageUrl: string): Form {
  const fields: [string, string][] = [];
  form.find('input, select, textarea').each((_, el) => {
    const $el = $(el);
    const name = $el.attr('name');
    if (!name || $el.attr('disabled') !== undefined) return;
    const tag = (el as any).tagName?.toLowerCase();
    const type = ($el.attr('type') ?? '').toLowerCase();
    if (['submit', 'button', 'file', 'image', 'reset'].includes(type)) return;
    if ((type === 'checkbox' || type === 'radio') && $el.attr('checked') === undefined) return;
    if (tag === 'select') {
      const opt = $el.find('option[selected]').first();
      fields.push([name, (opt.length ? opt : $el.find('option').first()).attr('value') ?? '']);
    } else if (tag === 'textarea') {
      fields.push([name, $el.text()]);
    } else {
      fields.push([name, $el.attr('value') ?? (type === 'checkbox' ? 'on' : '')]);
    }
  });
  return {
    action: new URL(form.attr('action') || pageUrl, pageUrl).toString(),
    method: (form.attr('method') || 'POST').toUpperCase(),
    fields,
  };
}

const setField = (f: [string, string][], name: string, value: string) => {
  const i = f.findIndex(([k]) => k === name);
  if (i >= 0) f[i] = [name, value]; else f.push([name, value]);
};

// ---------- Login ----------
let loginInFlight: Promise<void> | null = null;

/** Faz login com e-mail e senha do .env. Uma tentativa por vez. */
export function login(): Promise<void> {
  loginInFlight ??= doLogin().finally(() => { loginInFlight = null; });
  return loginInFlight;
}

async function doLogin() {
  if (!EMAIL || !SENHA) {
    throw new NotLoggedError('Sessão do 99Freelas expirou e não há NOVENTA9_EMAIL/NOVENTA9_SENHA no .env.');
  }
  const page = await http(LOGIN_URL);
  if (looksLoggedIn(page)) return;
  const $ = cheerio.load(page.html);
  // O 99Freelas liga captcha no login por uma flag no JS da página
  if (/USAR_CAPTCHA_LOGIN\s*=\s*\(\s*'true'\s*===\s*'true'\s*\)/.test(page.html)) {
    throw new CaptchaError('Sessão expirou e o login do 99Freelas pede captcha. Faça login no navegador e me mande: cookie <valor>');
  }
  const form = $('form').filter((_, f) => $(f).find('input[type=password]').length > 0).first();
  if (!form.length) throw new Error(`Não achei o formulário de login em ${page.url}`);
  if (CAPTCHA.test($.html(form))) {
    throw new CaptchaError('O login do 99Freelas pede captcha: faça login no navegador e atualize o cookie.');
  }
  const f = parseForm($, form, page.url);
  const pass = form.find('input[type=password]').attr('name')!;
  const named = (re: RegExp) => form.find('input').filter((_, i) => re.test($(i).attr('name') ?? '')).first().attr('name');
  const user = env('NOVENTA9_LOGIN_FIELD') ||
    form.find('input[type=email]').attr('name') ||
    named(/mail|login|user|usuario/i) ||
    form.find('input[type=text]').first().attr('name');
  if (!user) throw new Error('Não achei o campo de e-mail no login.');
  setField(f.fields, user, EMAIL);
  setField(f.fields, pass, SENHA);

  const r = await http(f.action, { method: f.method, body: new URLSearchParams(f.fields), referer: page.url });
  const check = await http(CHECK_URL);
  if (looksLoggedIn(check)) return;
  if (CAPTCHA.test(r.html)) throw new CaptchaError('O 99Freelas pediu captcha no login.');
  throw new NotLoggedError('Login recusado pelo 99Freelas (senha errada, verificação por e-mail ou página mudou).');
}

/** Abre uma página logado; se a sessão caiu, faz login e tenta de novo. */
export async function getLogged(url: string): Promise<Page> {
  let p = await http(url);
  if (looksLoggedIn(p)) return p;
  if (p.status === 404) throw new Error(`Página não encontrada: ${p.url}`);
  await login();
  p = await http(url);
  if (p.status === 404) throw new Error(`Página não encontrada: ${p.url}`);
  if (!looksLoggedIn(p)) throw new NotLoggedError('Continuo deslogado depois do login.');
  return p;
}

// ---------- Página de proposta ----------
// Estrutura real (conferida em 18/12/2026, logado): não há <form>. O botão
// #btnConcluirEnvioProposta roda o JS da página, que manda um JSON para
// /services/project/enviarProposta com os campos abaixo. Sem CSRF, sem captcha.
export const BID_ENDPOINT = env('BID_ENDPOINT', '/services/project/enviarProposta');

export type BidInfo = {
  url: string;
  projectId: string | null;
  hasForm: boolean;          // a página tem o formulário (projeto aberto, logado)
  alreadySent: boolean;      // ".tem-proposta" = 1
  minCents: number | null;   // oferta mínima, em centavos (data-min do textarea)
  taxPct: number | null;     // taxa da plataforma sobre a oferta (o cliente vê oferta + taxa)
  maxChars: number;
  mediaDias: number | null;
  mediaValor: number | null;
  conexoesCusto: number | null;     // quantas conexões esta proposta gasta
  conexoesRestantes: number | null; // quantas sobram DEPOIS de enviar
};

const brNum = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));
const sentText = (t: string) => /voc[êe] j[áa] (enviou|fez|submeteu)/i.test(t);

/** Lê a página de enviar proposta (logado): dados do formulário e médias das outras propostas. */
export function parseBidPage(p: Page): BidInfo {
  const $ = cheerio.load(p.html);
  const text = $('body').text().replace(/\s+/g, ' ');
  const box = $('.box-project-bid .general-info');
  const pick = (sel: string) => (box.length ? box.find(sel) : $(sel)).first().attr('value');

  // "Valor médio das propostas: R$ 1.010,02 · Duração média estimada: 8 dias"
  const mv = text.match(/valor m[ée]dio[^$]{0,40}R\$\s*([\d.]+(?:,\d{1,2})?)/i) ??
    text.match(/m[ée]dia[^.|]{0,80}?R\$\s*([\d.]+(?:,\d{1,2})?)/i);
  const md = text.match(/dura[çc][ãa]o m[ée]dia[^\d]{0,40}(\d{1,4})\s*dias?/i) ??
    text.match(/m[ée]dia[^.|]{0,80}?(\d{1,3})\s*dias?/i);
  const custo = text.match(/requer\s+(\d+)\s+conex/i);
  const restam = text.match(/ter[áa]\s+(\d+)\s+conex[õo]es\s+restantes/i);

  const textarea = $('#proposta');
  const min = Number(textarea.attr('data-min'));
  const max = Number(textarea.attr('maxlength'));
  const tax = Number(pick('.percentual-taxa'));
  return {
    url: p.url,
    projectId: pick('.id-projeto') ?? p.url.match(/-(\d+)(?:[/?#]|$)/)?.[1] ?? null,
    hasForm: textarea.length > 0 && $('#btnConcluirEnvioProposta').length > 0,
    alreadySent: pick('.tem-proposta') === '1' || sentText(text),
    minCents: Number.isFinite(min) && min > 0 ? min : null,
    taxPct: Number.isFinite(tax) && tax > 0 ? tax : null,
    maxChars: Number.isFinite(max) && max > 0 ? max : 3000,
    mediaDias: md ? Math.round(brNum(md[1])) : null,
    mediaValor: mv ? brNum(mv[1]) : null,
    conexoesCusto: custo ? Number(custo[1]) : null,
    conexoesRestantes: restam ? Number(restam[1]) : null,
  };
}

async function findBidUrl(projectUrl: string): Promise<{ url: string | null; alreadySent: boolean }> {
  const p = await getLogged(projectUrl);
  const $ = cheerio.load(p.html);
  // a página tem outros links de proposta (projetos semelhantes): pega o deste projeto pelo número
  const id = projectUrl.match(/-(\d+)(?:[/?#]|$)/)?.[1];
  const links = $('a[href*="/project/bid/"]').map((_, a) => $(a).attr('href') ?? '').get();
  const href = (id && links.find((h) => new RegExp(`-${id}(?:[/?#]|$)`).test(h))) || links[0];
  const alreadySent = sentText($('body').text());
  if (href) return { url: new URL(href, p.url).toString(), alreadySent };
  // padrão visto no site: /project/<slug>-<id> → /project/bid/<slug>-<id>
  return { url: alreadySent ? null : projectUrl.replace('/project/', '/project/bid/').split('?')[0], alreadySent };
}

export async function getBidInfo(projectUrl: string): Promise<BidInfo> {
  const found = await findBidUrl(projectUrl);
  if (!found.url) {
    return {
      url: projectUrl, projectId: null, hasForm: false, alreadySent: true, minCents: null, taxPct: null,
      maxChars: 3000, mediaDias: null, mediaValor: null, conexoesCusto: null, conexoesRestantes: null,
    };
  }
  const info = parseBidPage(await getLogged(found.url));
  info.alreadySent ||= found.alreadySent;
  return info;
}

// ---------- Envio ----------
export type BidResult = {
  ok: boolean;
  confirmed: boolean;
  dry: boolean;
  detail: string;
  mediaDias: number | null;
  mediaValor: number | null;
  conexoesRestantes?: number | null;
};

/** Corpo igual ao que o JS do site manda (EnviarPropostaVO). */
export function bidPayload(info: BidInfo, valor: number, prazoDias: number, mensagem: string) {
  return {
    idProjeto: info.projectId,
    isAdmin: false,
    oferta: valor.toFixed(2),            // o site manda "1500.00" (texto, ponto decimal)
    oferta_htmlid: 'oferta',
    duracaoEstimada: Math.max(1, Math.round(prazoDias)),
    duracaoEstimada_htmlid: 'duracao-estimada',
    proposta: mensagem,
    proposta_htmlid: 'proposta',
    promover: false,                      // destaque pago: nunca
    novaProposta: true,
    valorMinimoCents: info.minCents,
    confirmarAcao: false,                 // o site manda false (DISABLE_USER_ACTION_CONFIRMATION)
  };
}

// Códigos de NineNineFreelas.constants.ResultStatus
const ST = { SUCESSO: 1, FALHA: 2, ERRO_INTERNO: 3, SEM_PERMISSAO: 4, META: 5, FALHA_MSG: 6, BOOL: 7, DESLOGADO: 8 };

/** Resposta dos /services: o site manda o JSON codificado (%7B%22status%22...), às vezes puro. */
export function parseService(body: string): any {
  try { return JSON.parse(body); } catch { /* codificado */ }
  try { return JSON.parse(decodeURIComponent(body)); } catch { return null; }
}

function explainFail(j: any): string {
  const key = j?.failInfo?.key;
  if (key === 'SUSPECT_PATTERN_REQUIRE_CONFIRMATION' || key === 'SUSPECT_PATTERN_REQUIRE_CONFIRMATION_BLOCKED') {
    return 'o 99Freelas achou que a mensagem tem contato/link (padrão suspeito). Não confirmei: revise o texto.';
  }
  const msgs = [j?.failInfo?.msg, j?.failInfo?.message, j?.failInfo?.mensagem, j?.result?.msg, j?.result?.mensagem,
    ...(Array.isArray(j?.failures) ? j.failures.map((f: any) => f?.msg) : []),
    ...(Array.isArray(j?.result) ? j.result.map((f: any) => f?.msg) : [])].filter((s) => typeof s === 'string' && s.trim());
  const status = j?.status?.id;
  const name = Object.entries(ST).find(([, v]) => v === status)?.[0] ?? String(status ?? '?');
  return `${msgs[0] ?? (key ? `erro ${key}` : 'recusou sem mensagem')} (status ${name})`;
}

/** Envia a proposta. Com dry=true só mostra o que seria enviado. */
export async function submitBid(projectUrl: string, valor: number, prazoDias: number, mensagem: string, dry: boolean): Promise<BidResult> {
  const info = await getBidInfo(projectUrl);
  const base = { mediaDias: info.mediaDias, mediaValor: info.mediaValor, conexoesRestantes: info.conexoesRestantes };
  const fail = (detail: string): BidResult => ({ ok: false, confirmed: false, dry, detail, ...base });

  if (info.alreadySent) return { ok: true, confirmed: true, dry, detail: 'Você já tinha enviado proposta neste projeto.', ...base };
  if (!info.hasForm || !info.projectId) return fail('Formulário de proposta não encontrado (projeto fechado, sem conexões, ou a página mudou).');
  if (info.conexoesRestantes !== null && info.conexoesRestantes < 0) return fail('Sem conexões suficientes.');
  if (info.minCents && valor < info.minCents / 100) return fail(`Oferta abaixo do mínimo do projeto (R$ ${(info.minCents / 100).toFixed(2)}).`);
  if (mensagem.length > info.maxChars) return fail(`Mensagem com ${mensagem.length} caracteres (máximo ${info.maxChars}).`);
  if (!mensagem.trim()) return fail('Mensagem vazia.');

  const payload = bidPayload(info, valor, prazoDias, mensagem);
  if (dry) {
    const shown = { ...payload, proposta: `(${mensagem.length} caracteres)` };
    return fail(`SIMULAÇÃO, nada enviado.\nPOST ${BID_ENDPOINT} (JSON)\n${JSON.stringify(shown, null, 1)}`);
  }

  const r = await http(BID_ENDPOINT, { method: 'POST', json: payload, referer: info.url, ajax: true });
  if (r.status >= 400) return fail(`O 99Freelas respondeu HTTP ${r.status}.`);
  const j = parseService(r.html);
  if (!j) return fail(`Resposta inesperada do 99Freelas (não é JSON): ${r.html.replace(/\s+/g, ' ').slice(0, 150)}`);
  const status = j?.status?.id;
  if (status === ST.DESLOGADO) throw new NotLoggedError('Sessão do 99Freelas caiu na hora de enviar.');
  if (![ST.SUCESSO, ST.META, ST.BOOL].includes(status)) return fail(`O 99Freelas recusou: ${explainFail(j)}`);

  // Confirma: a página de proposta passa a dizer que você já tem proposta
  let confirmed = false;
  try { confirmed = (await getBidInfo(projectUrl)).alreadySent; } catch { /* sem confirmação */ }
  return { ok: true, confirmed, dry, detail: confirmed ? 'Enviada e confirmada.' : 'Enviada (o site disse ok, não consegui confirmar na página).', ...base };
}
