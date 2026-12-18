import { createServer, type Server } from 'node:http';
import { OWNER_PHONE, WEBHOOK_PORT } from './config.js';
import { digits } from './whatsapp.js';

export type Incoming = { id: string; text: string; quotedId: string | null; from: string };

/**
 * Lê o evento do WuzAPI. Ele manda em dois formatos, conforme WEBHOOK_FORMAT:
 * form (padrão: campo "jsonData" com o JSON) ou JSON direto.
 */
export function parseWuzapiEvent(contentType: string, body: string): Incoming | null {
  let data: any;
  try {
    if (contentType.includes('application/json')) {
      data = JSON.parse(body);
      if (typeof data?.jsonData === 'string') data = JSON.parse(data.jsonData);
    } else {
      const j = new URLSearchParams(body).get('jsonData');
      if (!j) return null;
      data = JSON.parse(j);
    }
  } catch {
    return null;
  }
  if (data?.type !== 'Message') return null;
  const info = data.event?.Info ?? {};
  if (info.IsFromMe || info.IsGroup) return null;

  // Mensagens temporárias/"view once" vêm embrulhadas
  let msg = data.event?.Message ?? {};
  for (const k of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'editedMessage']) {
    if (msg?.[k]?.message) msg = msg[k].message;
  }
  const ext = msg.extendedTextMessage ?? {};
  const text: string = msg.conversation ?? ext.text ?? '';
  const ctx = ext.contextInfo ?? msg.contextInfo ?? {};
  const quotedId: string | null = ctx.stanzaID ?? ctx.stanzaId ?? ctx.StanzaID ?? null;

  // O remetente pode vir como número@s.whatsapp.net ou como "LID" (@lid) com o número em *Alt
  const from = [info.Sender, info.SenderAlt, info.Chat, info.ChatAlt, info.RecipientAlt]
    .filter((x) => typeof x === 'string').join(' ');
  return { id: String(info.ID ?? info.Id ?? ''), text: String(text), quotedId, from };
}

/** Compara pelos últimos 8 dígitos: o WhatsApp às vezes tira o 9 dos celulares brasileiros. */
export function isOwner(from: string, owner = OWNER_PHONE): boolean {
  const tail = digits(owner).slice(-8);
  if (!tail) return false;
  return from.split(/\s+/).some((jid) => digits(jid.split('@')[0].split(':')[0]).endsWith(tail));
}

/** Servidor local (só 127.0.0.1) que recebe os eventos do WuzAPI. */
export function startWebhookServer(onOwnerMessage: (m: Incoming) => void): Server {
  const seen = new Set<string>(); // o WuzAPI pode reenviar o mesmo evento
  const server = createServer((req, res) => {
    if (req.method !== 'POST') { res.writeHead(404).end(); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 2_000_000) req.destroy(); // evento gigante (mídia): ignora
      else chunks.push(c);
    });
    req.on('end', () => {
      res.writeHead(200).end('ok'); // responde já, para o WuzAPI não reenviar
      const ev = parseWuzapiEvent(String(req.headers['content-type'] ?? ''), Buffer.concat(chunks).toString('utf8'));
      if (!ev || !ev.text.trim()) return;
      if (ev.id) {
        if (seen.has(ev.id)) return;
        seen.add(ev.id);
        if (seen.size > 500) seen.delete(seen.values().next().value as string);
      }
      if (!isOwner(ev.from)) {
        console.log(`Mensagem de outro número ignorada (${ev.from.slice(0, 60)})`);
        return;
      }
      onOwnerMessage(ev);
    });
  });
  server.listen(WEBHOOK_PORT, '127.0.0.1', () =>
    console.log(`Esperando suas respostas em http://127.0.0.1:${WEBHOOK_PORT}/wuzapi`));
  return server;
}
