import {
  APIKEYS, DRY_RUN, OWNER_PHONE, PHONES, PROPOSALS_ON, SEEN_FILE, USE_WUZAPI,
  WEBHOOK_PUBLIC_URL, env, list, num,
} from './config.js';
import * as cheerio from 'cheerio';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fetchHtml } from './details.js';
import { checkInbox } from './inbox.js';
import { handleNewProject, handleOwnerMessage, logEvent, resumeAuto } from './proposal.js';
import { startWebhookServer } from './webhook.js';
import { registerWebhook, sendToAll, sleep } from './whatsapp.js';

// ---------- Configuração (.env) ----------
const lower = (k: string) => list(k).map((s) => s.toLowerCase());
const LIST_URLS = list('LIST_URLS').length ? list('LIST_URLS') : ['https://www.99freelas.com.br/projects'];
const KEYWORDS = lower('KEYWORDS');           // vazio = aceita tudo
const BLOCKLIST = lower('BLOCKLIST');
const MAX_PROPOSALS = num('MAX_PROPOSALS', 20);
const INTERVAL_MIN = num('INTERVAL_MINUTES', 5);
// Projeto antigo que "escorrega" da página 2 para a 1 (quando outro sai da lista)
// não é novo: só avisa se foi publicado há no máximo N minutos.
const MAX_AGE_MIN = num('MAX_AGE_MINUTES', 60);

// Mensagens de clientes no 99Freelas: a cada N min (0 desliga)
const INBOX_MIN = num('INBOX_MINUTES', 2);

const BASE = 'https://www.99freelas.com.br';

export type Project = {
  id: string;
  title: string;
  url: string;
  proposals: number | null;
  category: string;
  text: string;
  flags: string[];
  publishedAt: number | null; // ms desde 1970, ou null se não achou
};

// ---------- Estado (projetos já vistos) ----------
function loadSeen(): Set<string> {
  if (!existsSync(SEEN_FILE)) return new Set();
  try { return new Set(JSON.parse(readFileSync(SEEN_FILE, 'utf8'))); } catch { return new Set(); }
}
function saveSeen(seen: Set<string>) {
  // guarda só os 2000 mais recentes para o arquivo não crescer pra sempre
  writeFileSync(SEEN_FILE, JSON.stringify([...seen].slice(-2000)));
}

/**
 * Lê a listagem sem depender de classes CSS: acha os links /project/<slug>-<id>
 * e sobe no HTML até o "card" que contém o texto "Propostas: N".
 */
export function parseProjects(html: string): Project[] {
  const $ = cheerio.load(html);
  const out = new Map<string, Project>();

  $('a[href*="/project/"]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    const m = href.match(/\/project\/[^?#]*?-(\d+)(?:[?#]|$)/);
    const title = $(a).text().replace(/\s+/g, ' ').trim();
    if (!m || !title) return;
    const id = m[1];
    if (out.has(id)) return;

    // sobe até achar um container com "Propostas:"
    let card = $(a).parent();
    for (let i = 0; i < 8 && card.length; i++) {
      if (/Propostas:/i.test(card.text())) break;
      card = card.parent();
    }
    const text = card.text().replace(/\s+/g, ' ').trim();
    // data de publicação (ms) — <b class="datetime" cp-datetime="...">
    const ts = Number(card.find('.datetime[cp-datetime]').first().attr('cp-datetime'));
    const publishedAt = Number.isFinite(ts) && ts > 0 ? ts : null;

    const p = text.match(/Propostas:\s*(\d+)/i);
    const flags = ['urgente', 'destaque', 'exclusivo'].filter((f) =>
      new RegExp(`Projeto ${f}`, 'i').test(text),
    );
    // a linha de metadados começa com a categoria, antes do "|"
    const afterTitle = text.slice(text.indexOf(title) + title.length);
    const category = (afterTitle.split('|')[0] ?? '').trim().slice(0, 60);

    out.set(id, {
      id,
      title,
      url: new URL(href.split('?')[0], BASE).toString(),
      proposals: p ? Number(p[1]) : null,
      category,
      text: text.toLowerCase(),
      flags,
      publishedAt,
    });
  });

  return [...out.values()];
}

// ---------- Filtro ----------
// palavra inteira (evita "ia" casar com "dia"), funcionando com acentos
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasWord = (hay: string, w: string) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${esc(w)}([^\\p{L}\\p{N}]|$)`, 'u').test(hay);

export function matches(p: Project): boolean {
  const hay = `${p.title} ${p.text}`.toLowerCase();
  if (BLOCKLIST.some((w) => hasWord(hay, w))) return false;
  if (KEYWORDS.length && !KEYWORDS.some((w) => hasWord(hay, w))) return false;
  if (p.proposals !== null && p.proposals > MAX_PROPOSALS) return false;
  return true;
}

function format(p: Project): string {
  const flags = p.flags.length ? ` · ${p.flags.join(', ')}` : '';
  const prop = p.proposals === null ? '?' : p.proposals;
  return `🍿 *${p.title}*\n${p.category}\n${prop} propostas${flags}\n${p.url}`;
}

/** Avisa um projeto: você recebe a proposta pronta; os outros números, o aviso simples. */
async function notify(p: Project) {
  let sentToOwner = false;
  if (PROPOSALS_ON && OWNER_PHONE) {
    try {
      sentToOwner = await handleNewProject(p);
    } catch (e) {
      console.error(`Proposta de ${p.id} falhou, mando o aviso simples:`, (e as Error).message);
    }
  }
  if (sentToOwner) {
    await sendToAll(format(p), [OWNER_PHONE]);
  } else {
    await sendToAll(format(p));
  }
}

// ---------- Ciclo ----------
let firstRun = !existsSync(SEEN_FILE);

async function tick() {
  const seen = loadSeen();
  const found: Project[] = [];
  for (const url of LIST_URLS) {
    try {
      found.push(...parseProjects(await fetchHtml(url)));
    } catch (e) {
      console.error(new Date().toISOString(), (e as Error).message);
    }
    await sleep(2000);
  }

  const fresh = found.filter((p) => !seen.has(p.id));
  fresh.forEach((p) => seen.add(p.id));

  if (firstRun) {
    // 1ª execução: só memoriza o que já existe, para não lotar seu WhatsApp
    console.log(`Primeira execução: ${fresh.length} projetos memorizados, sem aviso.`);
    firstRun = false;
    saveSeen(seen);
    return;
  }

  const cutoff = Date.now() - MAX_AGE_MIN * 60_000;
  const recent = fresh.filter((p) => p.publishedAt === null || p.publishedAt >= cutoff);
  const old = fresh.length - recent.length;
  const hits = recent.filter(matches);
  console.log(`${new Date().toLocaleString('pt-BR')} · ${found.length} lidos · ${fresh.length} novos` +
    (old ? ` (${old} antigos ignorados)` : '') + ` · ${hits.length} avisados`);
  // Salva antes de avisar: se o Groq demorar, o próximo ciclo não repete os mesmos
  saveSeen(seen);
  for (const p of recent) {
    logEvent('projeto', { id: p.id, title: p.title, category: p.category, proposals: p.proposals, flags: p.flags, match: hits.includes(p) });
  }
  for (const p of hits) await notify(p);
}

// Evita dois ciclos ao mesmo tempo quando a geração das propostas passa de 1 minuto
let running = false;
async function safeTick() {
  if (running) return;
  running = true;
  try { await tick(); } catch (e) { console.error(e); } finally { running = false; }
}

let checking = false;
async function safeInbox() {
  if (checking) return;
  checking = true;
  try {
    const n = await checkInbox();
    if (n) console.log(`${new Date().toLocaleString('pt-BR')} · ${n} mensagem(ns) de cliente avisada(s)`);
  } catch (e) { console.error('Caixa de mensagens:', e); } finally { checking = false; }
}

async function main() {
  if (!DRY_RUN && (!PHONES.length || (!APIKEYS.length && !USE_WUZAPI))) {
    throw new Error('Configure CALLMEBOT_PHONES e (WUZAPI_URL + WUZAPI_TOKEN ou CALLMEBOT_APIKEYS) no .env');
  }
  console.log(`Monitorando ${LIST_URLS.length} página(s) a cada ${INTERVAL_MIN} min · envio: ${USE_WUZAPI ? 'WuzAPI (reserva: CallMeBot)' : 'CallMeBot'}` +
    ` · propostas com IA: ${PROPOSALS_ON ? 'ligadas' : 'desligadas (sem GROQ_API_KEY)'}.`);

  // Respostas pelo WhatsApp (ok / reformule / ignorar) só funcionam com o WuzAPI
  if (PROPOSALS_ON && (USE_WUZAPI || DRY_RUN) && env('WEBHOOK', '1') !== '0') {
    startWebhookServer((m) => { void handleOwnerMessage(m.text, m.quotedId); });
    if (await registerWebhook(WEBHOOK_PUBLIC_URL)) console.log('Webhook registrado no WuzAPI.');
  }

  const fila = resumeAuto();
  if (fila) console.log(`Retomando ${fila} envio(s) automático(s).`);
  if (INBOX_MIN > 0) {
    void safeInbox();
    setInterval(() => void safeInbox(), INBOX_MIN * 60_000);
  }
  await safeTick();
  setInterval(() => void safeTick(), INTERVAL_MIN * 60_000);
}

if (/monitor\.(ts|js)$/.test(process.argv[1] ?? '')) main().catch((e) => { console.error(e); process.exit(1); });
