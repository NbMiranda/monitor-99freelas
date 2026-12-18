import 'dotenv/config';

// Horário de Brasília em logs, relatório do dia e limite diário, mesmo se o fuso do
// aparelho estiver errado (o Moto G estava em America/New_York). TZ no .env troca.
process.env.TZ = (process.env.TZ ?? '').trim() || 'America/Sao_Paulo';

// Lê o .env uma vez, num lugar só. Todos os módulos importam daqui.
export const env = (k: string, d = '') => (process.env[k] ?? d).trim();
export const list = (k: string) =>
  env(k).split(',').map((s) => s.trim()).filter(Boolean);
export const num = (k: string, d: number) => {
  const n = Number(env(k));
  return env(k) !== '' && Number.isFinite(n) ? n : d;
};

export const DRY_RUN = env('DRY_RUN') === '1';

// ---- WhatsApp ----
export const PHONES = list('CALLMEBOT_PHONES');
export const APIKEYS = list('CALLMEBOT_APIKEYS');
export const WUZAPI_URL = env('WUZAPI_URL').replace(/\/+$/, '');
export const WUZAPI_TOKEN = env('WUZAPI_TOKEN');
export const USE_WUZAPI = Boolean(WUZAPI_URL && WUZAPI_TOKEN);
// Quem aprova as propostas (padrão: o 1º número da lista)
export const OWNER_PHONE = env('OWNER_PHONE') || PHONES[0] || '';

// ---- Groq ----
export const GROQ_API_KEY = env('GROQ_API_KEY');
export const GROQ_BASE_URL = env('GROQ_BASE_URL', 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
export const GROQ_MODEL = env('GROQ_MODEL', 'openai/gpt-oss-120b');
export const GROQ_FALLBACK_MODEL = env('GROQ_FALLBACK_MODEL', 'qwen/qwen3.8-27b');
// Modelos que "pensam" antes (gpt-oss): low | medium | high
export const GROQ_REASONING = env('GROQ_REASONING', 'medium');
export const PROPOSALS_ON = Boolean(GROQ_API_KEY) && env('PROPOSALS', '1') !== '0';

// ---- Proposta ----
// A IA estima o valor "cheio" de mercado; o sistema aplica este fator (0.5 = corta pela metade).
export const PRICE_FACTOR = num('PRICE_FACTOR', 0.5);
// Valor/hora "cheio" (antes do corte). A IA estima as horas; valor = horas × isto × PRICE_FACTOR.
export const HOURLY_RATE = num('HOURLY_RATE', 100);

// ---- Envio automático no 99Freelas ----
// off = você cola na mão · aprovar = envia quando você responde "ok"
// auto = envia sozinho se o encaixe for >= AUTO_MIN_FIT (o resto espera o seu "ok")
export const AUTO_SEND = (['off', 'aprovar', 'auto'].includes(env('AUTO_SEND')) ? env('AUTO_SEND') : 'off') as 'off' | 'aprovar' | 'auto';
// 1 = simulação: monta tudo, te mostra o que seria enviado, mas não envia
export const BID_DRY_RUN = env('BID_DRY_RUN', '1') !== '0';
export const BID_DAILY_LIMIT = num('BID_DAILY_LIMIT', 15);
export const BID_MIN_GAP_SEC = num('BID_MIN_GAP_SEC', 120);
export const AUTO_MIN_FIT = num('AUTO_MIN_FIT', 8);

// ---- Arquivos ----
export const SEEN_FILE = env('SEEN_FILE', 'seen.json');
export const PROPOSALS_FILE = env('PROPOSALS_FILE', 'proposals.json');
export const HISTORY_FILE = env('HISTORY_FILE', 'history.jsonl');

// ---- Webhook (respostas do WhatsApp) ----
export const WEBHOOK_PORT = num('WEBHOOK_PORT', 3099);
export const WEBHOOK_PUBLIC_URL = env('WEBHOOK_URL', `http://127.0.0.1:${WEBHOOK_PORT}/wuzapi`);
