import * as cheerio from 'cheerio';

export async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  return res.text();
}

/** O que a página pública de um projeto do 99Freelas mostra. */
export type ProjectDetails = {
  description: string;
  subcategory: string;
  budget: string;          // "Aberto", "R$ 500,00 - R$ 1.000,00"...
  budgetMin: number | null;
  budgetMax: number | null;
  minValue: number | null; // "Valor Mínimo" da proposta
  level: string;           // Iniciante / Intermediário / Especialista
  proposals: number | null;
  interested: number | null;
  deadlineAt: number | null; // fim do prazo para propostas (ms)
};

/** "R$ 1.234,56" → 1234.56 (todos os valores do texto) */
export function parseBRL(s: string): number[] {
  return [...s.matchAll(/R\$\s*([\d.]+(?:,\d{1,2})?)/g)]
    .map((m) => Number(m[1].replace(/\./g, '').replace(',', '.')))
    .filter((n) => Number.isFinite(n));
}

const intOrNull = (s: string | undefined) => {
  const m = (s ?? '').match(/\d+/);
  return m ? Number(m[0]) : null;
};

export function parseProjectPage(html: string): ProjectDetails {
  const $ = cheerio.load(html);

  // A descrição vem inteira (com <br/>) no atributo data-content
  const el = $('.project-description').first();
  const raw = el.attr('data-content') ?? el.html() ?? '';
  const description = cheerio
    .load(raw.replace(/<br\s*\/?>/gi, '\n'))
    .text()
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 6000);

  // Tabela "Informações adicionais": <th>Rótulo:</th><td>valor</td>
  const info: Record<string, string> = {};
  $('.info-adicionais tr').each((_, tr) => {
    const k = $(tr).find('th').text().replace(':', '').trim().toLowerCase();
    const td = $(tr).find('td');
    const v = td.text().replace(/\s+/g, ' ').trim();
    if (k) info[k] = v || (td.attr('cp-datetime') ?? '');
  });

  const budget = info['orçamento'] ?? '';
  const b = parseBRL(budget);
  const deadline = Number($('.datetime-restante[cp-datetime]').attr('cp-datetime'));

  return {
    description,
    subcategory: info['subcategoria'] ?? '',
    budget,
    budgetMin: b.length ? Math.min(...b) : null,
    budgetMax: b.length > 1 ? Math.max(...b) : null,
    minValue: parseBRL(info['valor mínimo'] ?? '')[0] ?? null,
    level: info['nível de experiência'] ?? '',
    proposals: intOrNull(info['propostas']),
    interested: intOrNull(info['interessados']),
    deadlineAt: Number.isFinite(deadline) && deadline > 0 ? deadline : null,
  };
}
