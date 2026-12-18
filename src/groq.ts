import { GROQ_API_KEY, GROQ_BASE_URL, GROQ_FALLBACK_MODEL, GROQ_MODEL, GROQ_REASONING } from './config.js';
import { sleep } from './whatsapp.js';

export type ChatMsg = { role: 'system' | 'user' | 'assistant'; content: string };

type Opts = { json?: boolean; temperature?: number; maxTokens?: number };

async function call(model: string, messages: ChatMsg[], o: Opts): Promise<Response> {
  return fetch(`${GROQ_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      temperature: o.temperature ?? 0.6,
      // o raciocínio dos modelos gpt-oss também conta aqui: precisa de folga
      max_tokens: o.maxTokens ?? 4000,
      ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: GROQ_REASONING } : {}),
      ...(o.json !== false ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal: AbortSignal.timeout(60_000),
  });
}

/**
 * Chama o Groq (API compatível com a da OpenAI). No plano grátis o limite é por
 * minuto: em 429 espera o tempo que o Groq pedir e tenta de novo.
 */
export async function groqChat(messages: ChatMsg[], o: Opts = {}): Promise<string> {
  if (!GROQ_API_KEY) throw new Error('GROQ_API_KEY vazio no .env');
  const models = [GROQ_MODEL, GROQ_FALLBACK_MODEL].filter(Boolean);
  let lastErr = '';
  for (const model of models) {
    for (let attempt = 0; attempt < 4; attempt++) {
      let res: Response;
      try {
        res = await call(model, messages, o);
      } catch (e) {
        lastErr = (e as Error).message;
        await sleep(5000);
        continue;
      }
      if (res.ok) {
        const j = await res.json() as { choices?: { message?: { content?: string } }[] };
        const content = j.choices?.[0]?.message?.content ?? '';
        if (content) return content;
        lastErr = 'resposta vazia';
        continue;
      }
      const body = (await res.text()).slice(0, 300);
      lastErr = `HTTP ${res.status}: ${body}`;
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 15_000 * (attempt + 1);
        console.error(`Groq ${res.status} (${model}); tentando de novo em ${Math.round(wait / 1000)}s`);
        await sleep(Math.min(wait, 90_000));
        continue;
      }
      // JSON inválido gerado pelo modelo (json_validate_failed): tenta mais uma vez
      if (res.status === 400 && /json/i.test(body) && attempt === 0) continue;
      break; // outro erro 4xx: tenta o modelo reserva, se houver
    }
  }
  throw new Error(`Groq falhou: ${lastErr}`);
}

/** Pede JSON e já devolve o objeto (tolerando texto em volta do JSON). */
export async function groqJson<T>(messages: ChatMsg[], o: Opts = {}): Promise<T> {
  const raw = await groqChat(messages, { ...o, json: true });
  try {
    return JSON.parse(raw) as T;
  } catch {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]) as T;
    throw new Error('Groq não devolveu JSON: ' + raw.slice(0, 200));
  }
}
