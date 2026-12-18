// Confere a sessão e o formulário de proposta SEM enviar nada.
// Uso: node dist/bidcheck.js <url-do-projeto>
//      node dist/bidcheck.js --login        (só testa o login)
import { BID_DRY_RUN } from './config.js';
import { SESSION_ON, getBidInfo, getLogged, login, submitBid } from './noventa9.js';

const arg = process.argv[2];
if (!SESSION_ON) {
  console.error('Configure NOVENTA9_EMAIL e NOVENTA9_SENHA (ou NOVENTA9_COOKIE) no .env.');
  process.exit(1);
}

try {
  if (arg === '--login' || !arg) {
    await login();
    const p = await getLogged('https://www.99freelas.com.br/dashboard');
    console.log('✔ Logado. Página de teste:', p.url);
    if (!arg) console.log('\nPara conferir um formulário: node dist/bidcheck.js <url-do-projeto>');
    process.exit(0);
  }

  const info = await getBidInfo(arg);
  console.log('Página de proposta:', info.url);
  console.log('Já enviou proposta aqui?', info.alreadySent ? 'sim' : 'não');
  console.log('Média de dias:', info.mediaDias ?? '(não achei)');
  console.log('Média de valor:', info.mediaValor ?? '(não achei)');
  console.log('Id do projeto:', info.projectId ?? '(não achei)');
  console.log('Oferta mínima:', info.minCents ? `R$ ${(info.minCents / 100).toFixed(2)}` : '(sem)');
  console.log('Taxa da plataforma:', info.taxPct !== null ? `${info.taxPct}%` : '(não achei)');
  console.log('Conexões: custa', info.conexoesCusto ?? '?', '· sobram depois', info.conexoesRestantes ?? '?');
  if (!info.hasForm) {
    console.log('✘ Formulário não encontrado.');
    process.exit(1);
  }

  // Simulação do envio (sempre dry aqui, independente do .env)
  const r = await submitBid(arg, Math.max(450, (info.minCents ?? 0) / 100), 7, 'Mensagem de teste (não enviada).', true);
  console.log('\n' + r.detail);
  if (!BID_DRY_RUN) console.log('\n⚠️ BID_DRY_RUN=0 no .env: o monitor vai ENVIAR de verdade.');
} catch (e) {
  console.error('✘', (e as Error).message);
  process.exit(1);
}
