// Manda um texto para o seu WhatsApp (o estudo do fim do dia usa isto).
// Uso: echo "texto" | node dist/send.js     ou     node dist/send.js arquivo.txt
import { readFileSync } from 'node:fs';
import { sendToOwner, sleep } from './whatsapp.js';

const text = (process.argv[2] ? readFileSync(process.argv[2], 'utf8') : readFileSync(0, 'utf8')).trim();
if (!text) { console.error('Nada para enviar.'); process.exit(1); }

// O WhatsApp aceita mensagens longas, mas em blocos de ~3500 caracteres fica legível
const parts: string[] = [];
let cur = '';
for (const para of text.split(/\n{2,}/)) {
  if (cur && (cur + '\n\n' + para).length > 3500) { parts.push(cur); cur = para; }
  else cur = cur ? cur + '\n\n' + para : para;
}
if (cur) parts.push(cur);

let ok = true;
for (const p of parts) {
  const r = await sendToOwner(p);
  ok &&= r.ok;
  await sleep(800);
}
console.log(ok ? `Enviado (${parts.length} mensagem/ns).` : 'Falhou ao enviar.');
process.exit(ok ? 0 : 1);
