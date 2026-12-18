// Junta tudo de um dia (para o estudo do fim do dia).
// Uso: node dist/report.js [AAAA-MM-DD]   (padrão: hoje)
import { loadStore, readHistory } from './proposal.js';

const day = process.argv[2] ?? new Date().toLocaleDateString('sv-SE');
const events = readHistory(day);
const ids = new Set(events.map((e) => String(e.id ?? '')).filter(Boolean));
const store = loadStore();

// Propostas que tiveram algum evento no dia, com todas as versões e o status final
const propostas = [...ids].filter((id) => store[id]).map((id) => {
  const p = store[id];
  return {
    id: p.id,
    title: p.title,
    url: p.url,
    status: p.status,
    category: p.category,
    level: p.details.level,
    budget: p.details.budget,
    minValue: p.details.minValue,
    proposalsAoGerar: p.details.proposals,
    interested: p.details.interested,
    mediaDias: p.mediaDias,
    descricao: p.details.description.slice(0, 1200),
    versoes: p.versions.map((v) => ({
      instrucao: v.instrucao, valor: v.valor, valorCheio: v.valorCheio, prazoDias: v.prazoDias,
      encaixe: v.encaixe, tipo: v.tipo, resumo: v.resumo, mensagem: v.mensagem,
    })),
  };
});

const projetos = events.filter((e) => e.type === 'projeto');
console.log(JSON.stringify({
  dia: day,
  numeros: {
    projetosLidos: projetos.length,
    comPalavrasChave: projetos.filter((e) => e.match).length,
    propostasGeradas: events.filter((e) => e.type === 'proposta').length,
    reformulacoes: events.filter((e) => e.type === 'reformulada').length,
    aprovadas: events.filter((e) => e.type === 'aprovada').length,
    ignoradas: events.filter((e) => e.type === 'ignorada').length,
    ganhas: events.filter((e) => e.type === 'ganha').length,
    perdidas: events.filter((e) => e.type === 'perdida').length,
  },
  // projetos que passaram pela listagem mas não bateram com as palavras-chave
  naoAvisados: projetos.filter((e) => !e.match).map((e) => e.title).slice(0, 150),
  eventos: events.filter((e) => e.type !== 'projeto').map(({ mensagem, descricao, ...e }) => e),
  propostas,
}, null, 1));
