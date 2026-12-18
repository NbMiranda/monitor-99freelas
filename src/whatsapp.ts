import {
  APIKEYS, DRY_RUN, OWNER_PHONE, PHONES, USE_WUZAPI, WUZAPI_TOKEN, WUZAPI_URL,
} from './config.js';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const digits = (s: string) => s.replace(/\D/g, '');

export type SendResult = { ok: boolean; id: string | null };

// Envia pelo WuzAPI local (instantâneo). Devolve o ID da mensagem no WhatsApp,
// usado para saber a qual proposta você respondeu quando "responde" a mensagem.
async function sendViaWuzapi(phone: string, text: string): Promise<SendResult> {
  try {
    const res = await fetch(`${WUZAPI_URL}/chat/send/text`, {
      method: 'POST',
      headers: { Token: WUZAPI_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ Phone: phone, Body: text, LinkPreview: true }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = await res.text();
    if (res.ok) {
      let id: string | null = null;
      try {
        const j = JSON.parse(body);
        id = j?.data?.Id ?? j?.data?.id ?? j?.data?.ID ?? null;
      } catch { /* resposta sem JSON: tudo bem, só não temos o ID */ }
      return { ok: true, id };
    }
    console.error(`WuzAPI HTTP ${res.status} para ${phone}: ${body.slice(0, 200)}`);
  } catch (e) {
    console.error('Falha no WuzAPI:', (e as Error).message);
  }
  return { ok: false, id: null };
}

async function sendViaCallMeBot(phone: string, apikey: string, text: string): Promise<SendResult> {
  const url = 'https://api.callmebot.com/whatsapp.php?' +
    new URLSearchParams({ phone, apikey, text });
  try {
    const res = await fetch(url);
    if (!res.ok) console.error(`CallMeBot HTTP ${res.status} para ${phone}`);
    return { ok: res.ok, id: null };
  } catch (e) {
    console.error('Falha ao enviar WhatsApp:', (e as Error).message);
    return { ok: false, id: null };
  }
}

/** Envia para um número. Tenta o WuzAPI e cai no CallMeBot se precisar. */
export async function sendText(phone: string, text: string): Promise<SendResult> {
  if (DRY_RUN) {
    console.log(`[dry-run → ${phone}]\n${text}\n`);
    return { ok: true, id: `dry-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
  }
  if (USE_WUZAPI) {
    const r = await sendViaWuzapi(phone, text);
    if (r.ok) return r;
    if (!APIKEYS.length) return r;
    console.error('Usando o CallMeBot como reserva.');
  }
  const i = Math.max(0, PHONES.indexOf(phone));
  const r = await sendViaCallMeBot(phone, APIKEYS[i] ?? APIKEYS[0], text);
  await sleep(3000); // o CallMeBot gratuito não gosta de rajadas
  return r;
}

export const sendToOwner = (text: string) => sendText(OWNER_PHONE, text);

/** Mesmo comportamento de antes: avisa todos os números da lista. */
export async function sendToAll(text: string, except: string[] = []) {
  for (const phone of PHONES) {
    if (except.includes(phone)) continue;
    await sendText(phone, text);
    await sleep(500);
  }
}

/** Liga o webhook do WuzAPI para o monitor receber as suas respostas. */
export async function registerWebhook(url: string): Promise<boolean> {
  if (!USE_WUZAPI || DRY_RUN) return false;
  try {
    const res = await fetch(`${WUZAPI_URL}/webhook`, {
      method: 'POST',
      headers: { Token: WUZAPI_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ webhookurl: url, events: ['Message'] }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`Webhook do WuzAPI: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.ok;
  } catch (e) {
    console.error('Não consegui registrar o webhook no WuzAPI:', (e as Error).message);
    return false;
  }
}
