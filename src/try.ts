// Gera propostas com o Groq de verdade para projetos reais, só mostrando no terminal.
// Não manda WhatsApp, não grava nada, não envia no 99Freelas.
// Uso: npx tsx src/try.ts <url-do-projeto> [outra-url ...]
//      npx tsx src/try.ts --ultimos 3      (os 3 mais recentes da sua LIST_URLS)
import { list } from './config.js';
import { fetchHtml, parseProjectPage } from './details.js';
import { parseProjects } from './monitor.js';
import { askProposal, brl, computePrice, finalMessage, fullValue, messageProblems } from './proposal.js';
import { SYSTEM, projectPrompt } from './prompt.js';
import { sleep } from './whatsapp.js';

const args = process.argv.slice(2);
let urls = args.filter((a) => a.startsWith('http'));
const n = Number(args[args.indexOf('--ultimos') + 1]);
if (args.includes('--ultimos')) {
  const listUrl = list('LIST_URLS')[0] ?? 'https://www.99freelas.com.br/projects?order=mais-recentes&categoria=web-mobile-e-software';
  urls = parseProjects(await fetchHtml(listUrl)).slice(0, Number.isFinite(n) ? n : 3).map((p) => p.url);
}
if (!urls.length) {
  console.error('Uso: npx tsx src/try.ts <url-do-projeto> | --ultimos 3');
  process.exit(1);
}

for (const url of urls) {
  const html = await fetchHtml(url);
  const d = parseProjectPage(html);
  const title = html.match(/class="nomeProjeto">([^<]+)/)?.[1]?.replace(/&[a-z]+;/g, (e) =>
    ({ '&ccedil;': 'ç', '&atilde;': 'ã', '&aacute;': 'á', '&eacute;': 'é', '&iacute;': 'í', '&oacute;': 'ó', '&uacute;': 'ú', '&otilde;': 'õ', '&ecirc;': 'ê', '&acirc;': 'â', '&amp;': '&' } as Record<string, string>)[e] ?? e) ?? url;
  const t0 = Date.now();
  const ai: any = await askProposal([
    { role: 'system', content: SYSTEM },
    { role: 'user', content: projectPrompt({ title, category: 'Web, Mobile & Software', url, flags: [] }, d) },
  ], 0.7);
  const { valor } = computePrice(ai, d);
  const msg = finalMessage(ai);
  console.log('='.repeat(70));
  console.log(`${title}\n${url}`);
  console.log(`${d.proposals} propostas · nível ${d.level} · orçamento ${d.budget}`);
  console.log(`tipo: ${ai.tipo} · encaixe ${ai.encaixe}/10 · ${brl(valor)} (${ai.horas ?? '?'}h → cheio ${brl(fullValue(ai))}) · ${ai.prazo_dias} dias · ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (ai.perguntas_do_cliente) console.log(`❓ ${ai.perguntas_do_cliente}`);
  if (ai.custos_mensais) console.log(`🔁 ${ai.custos_mensais}`);
  console.log(`\n${msg}\n\n(${msg.length} caracteres)`);
  const left = messageProblems(String(ai.mensagem ?? ''), ai);
  console.log(`prova: ${ai.prova}`);
  if (left.length) console.log(`🚩 AINDA TEM: ${left.join(' · ')}`);
  if (ai.duvidas) console.log(`⚠️ ${ai.duvidas}`);
  if (ai.justificativa) console.log(`💭 ${ai.justificativa}`);
  await sleep(3000); // respeita o limite por minuto do Groq grátis
}
