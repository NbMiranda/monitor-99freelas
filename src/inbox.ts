// Caixa de mensagens do 99Freelas: avisa no WhatsApp quando um cliente te escreve.
// Usa a mesma consulta do sininho do site (só leitura: não marca nada como lido).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as cheerio from 'cheerio';
import { env } from './config.js';
import { CHECK_URL, SESSION_ON, getLogged, http, parseService } from './noventa9.js';
import { logEvent, warnSession } from './proposal.js';
import { sendToOwner } from './whatsapp.js';

const BASE = 'https://www.99freelas.com.br';
const INBOX_ENDPOINT = env('INBOX_ENDPOINT', '/services/consultas/listarNovasMensagens');
const INBOX_FILE = env('INBOX_FILE', 'inbox.json');

/** Uma linha por conversa: o site devolve só a última mensagem de cada. */
export type InboxMsg = {
  id: number;
  idConversa: number;
  nomeRemetente?: string;
  idProjeto?: number;
  nomeProjeto?: string;
  descricaoCurta?: string;
  temArquivos?: boolean;
  excluida?: boolean;
  visualizada?: boolean;
  enviadaPorMim?: boolean;
};

let personId: string | null = null;

async function fetchInbox(): Promise<InboxMsg[]> {
  if (!personId) {
    const p = await getLogged(CHECK_URL); // sem sessão, lança NotLoggedError/CaptchaError
    personId = p.html.match(/Usuario\.ID_PESSOA\s*=\s*['"]?(\d+)/)?.[1] ?? null;
    if (!personId) throw new Error('Não achei o seu ID na página do 99Freelas.');
  }
  const q = new URLSearchParams({ idPessoa: personId, dhUltimaMensagem: '0', limit: '20' });
  const r = await http(`${INBOX_ENDPOINT}?${q}`, { ajax: true, referer: CHECK_URL });
  const j = parseService(r.html);
  if (r.status >= 400 || j?.status?.id !== 1) {
    personId = null; // no próximo ciclo passa pelo getLogged, que descobre se a sessão caiu
    await getLogged(CHECK_URL);
    throw new Error(`Caixa de mensagens: resposta inesperada (HTTP ${r.status}, status ${j?.status?.id ?? '?'}).`);
  }
  return Array.isArray(j.result) ? j.result : [];
}

const plain = (s?: string) => cheerio.load(s ?? '').text().replace(/\s+/g, ' ').trim();

export function formatInbox(m: InboxMsg): string {
  const texto = plain(m.descricaoCurta) || (m.excluida ? '(mensagem excluída)' : m.temArquivos ? '(arquivo)' : '(sem texto)');
  return [
    `💬 *Mensagem no 99Freelas* de *${plain(m.nomeRemetente) || 'cliente'}*`,
    m.nomeProjeto ? `🍿 ${plain(m.nomeProjeto)}` : null,
    '',
    texto + (m.temArquivos && m.descricaoCurta ? ' 📎' : ''),
    '',
    `Responder: ${BASE}/talk/${m.idConversa}`,
  ].filter((l) => l !== null).join('\n');
}

function loadLastId(): number | null {
  try {
    if (!existsSync(INBOX_FILE)) return null;
    const n = JSON.parse(readFileSync(INBOX_FILE, 'utf8')).lastId;
    return typeof n === 'number' ? n : null;
  } catch { return null; }
}

/** Avisa as mensagens recebidas desde a última checagem. Devolve quantas avisou. */
export async function checkInbox(): Promise<number> {
  if (!SESSION_ON) return 0;
  let msgs: InboxMsg[];
  try {
    msgs = await fetchInbox();
  } catch (e) {
    await warnSession(e);
    return 0;
  }
  const lastId = loadLastId();
  // 1ª vez: não repete o histórico, só avisa o que ainda está sem ler
  const isNew = (m: InboxMsg) => !m.enviadaPorMim && (lastId === null ? !m.visualizada : m.id > lastId);
  const fresh = msgs.filter(isNew).sort((a, b) => a.id - b.id);

  let done = lastId ?? 0;
  let n = 0;
  for (const m of fresh) {
    const r = await sendToOwner(formatInbox(m));
    if (!r.ok) { // WhatsApp fora do ar: tenta esta de novo no próximo ciclo
      if (n) writeFileSync(INBOX_FILE, JSON.stringify({ lastId: done }));
      return n;
    }
    done = m.id;
    n++;
    logEvent('mensagem_cliente', { id: String(m.idProjeto ?? ''), title: plain(m.nomeProjeto), de: plain(m.nomeRemetente), conversa: m.idConversa });
  }
  const top = Math.max(done, ...msgs.map((m) => m.id));
  if (top !== lastId) writeFileSync(INBOX_FILE, JSON.stringify({ lastId: top }));
  return n;
}
