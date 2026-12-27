
import { formatCents, parseCurrencyToCents } from '@/lib/money';
import type { LeadContext } from '@/lib/agent-engine/edge/crm/get-lead-context';
import { extractPromises } from './promise/engine';
import type { PromiseTable } from './promise/table';



const TERMS: ReadonlyArray<readonly [nome: string, rotulo: string, re: RegExp]> = [
  ['aprovacao', 'aprovação', /\baprov(?!eit)/],
  ['liberacao', 'liberação', /\bliber(?:a(?![tl]|is\b)|o|e)/],
  ['autorizacao', 'autorização', /\bautoriz/],
  ['concessao', 'concessão', /\bconce(?:d|ss(?!ionari))/],
  ['gratuidade', 'gratuidade', /\bgratuit|\bgratis\b|\bde graca\b|\bsem custos?\b/],
  ['cortesia', 'cortesia', /\bcortesia/],
  ['isencao', 'isenção', /\bisen[tc]/],
  ['dispensa', 'dispensa', /\bdispens/],
  ['brinde', 'brinde', /\bbrinde|\bbonifica/],
];


const CONDITION_PHRASE = new RegExp(
  [
    String.raw`\bdesconto|\babatimento|\bpromoc|\bconfirm|\bgarant(?!ias?\b)|\baceit|\bcombinad|\bacordad`,
    String.raw`\breembols|\bestorn|\boff\b|\bespecial\b|\bvalendo\b`,
    ...TERMS.map(([, , re]) => re.source),
  ].join('|'),
);


const PERCENTAGE = /(?<![\d.,])(\d{1,3}(?:,\d+)?)\s*(?:%|por\s*cento)/gi;


const STANDALONE_PRICE = /(R\$|€)\s*(\d[\d.,]*\d|\d)(\s*(?:mil|k)\b)?/gi;
const DECIMAL_WITHOUT_CURRENCY = /(?<![\d.,])\d{1,3}(?:\.\d{3})*,\d{2}(?![\d,])/g;



const TEAM_CONCESSION = new RegExp(
  `${CONDITION_PHRASE.source}|\\bconsig|\\bposso\\b|\\bpodemos\\b|\\bfaco\\b|\\bfazemos\\b|\\bdou\\b|\\bdamos\\b|\\bfica\\b|\\bsai\\b|\\bvale\\b`,
);


const REFUSAL_OR_PENDING = new RegExp(
  [
    String.raw`\bnao\b|\bnunca\b|\bnem\b|\bjamais\b|\bn\s+(?=[a-z])`,
    String.raw`\bnenhum|\binfelizmente\b|\bimpossivel|\bsem desconto`,
    String.raw`\baguard|\bem analise\b|\banalisando\b|\bverificando\b|\bdepende`,
    String.raw`\b(?:vou|vamos) (?:ver|verificar|confirmar|consultar|checar|conferir)\b`,
  ].join('|'),
);


const DENIES_COST =
  /\bnao\s+(?:precisa\s+pagar|se\s+preocupe|cobramos|paga|tem\s+custo)\b|\bcustos?\s+nenhum\b|\bnenhuma?\s+(?:custo|taxa|cobranca)\b/g;
const NUMBER_OR_DISCOUNT = /\d|\bdesconto|\breembols|\bestorn/;
const doesNotGrant = (f: string): boolean =>
  REFUSAL_OR_PENDING.test(NUMBER_OR_DISCOUNT.test(f) ? f : f.replace(DENIES_COST, ' '));


const phrases = (t: string): string[] => t.split(/\n+|[!?]+|\.(?!\d)/);

const unaccented = (t: string): string =>
  t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');


function values(text: string, fromCompany = false): Set<string> {
  const out = new Set<string>();
  for (const p of extractPromises(text)) {

    if (p.kind === 'price') out.add(`price:${p.moeda ?? 'BRL'}:${p.value}`);
    else if (p.kind === 'installments') out.add(`installments:${p.value}`);
  }

  for (const m of text.matchAll(PERCENTAGE)) out.add(`pct:${Number((m[1] ?? '').replace(',', '.'))}`);
  if (fromCompany) {
    for (const m of text.matchAll(STANDALONE_PRICE)) {
      const currency = m[1] === '€' ? 'EUR' : 'BRL';
      const cents = parseCurrencyToCents(m[2] ?? '', currency);
      if (cents !== null) out.add(`price:${currency}:${m[3] ? cents * 1000 : cents}`);
    }
    for (const m of text.matchAll(DECIMAL_WITHOUT_CURRENCY)) {
      const cents = parseCurrencyToCents(m[0], 'BRL');
      if (cents !== null) for (const currency of ['BRL', 'EUR']) out.add(`price:${currency}:${cents}`);
    }
  }


  const t = unaccented(text);
  for (const f of fromCompany ? phrases(t).filter((x) => !doesNotGrant(x)) : [t])
    for (const [name, , re] of TERMS) if (re.test(f)) out.add(`termo:${name}`);
  return out;
}



export function recordValues(result: unknown): string[] {
  const out: string[] = [];
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (v === null || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    const currency = typeof o.currency === 'string' ? o.currency : typeof o.moeda === 'string' ? o.moeda : 'BRL';
    for (const [k, x] of Object.entries(o)) {
      if (k.endsWith('_cents') && typeof x === 'number' && Number.isFinite(x)) out.push(formatCents(x, currency));
      else if (k === 'preco' && typeof x === 'string') out.push(x);
      else visit(x);
    }
  };
  visit(result);
  return out;
}

export interface CommercialEvidence {

  daOrganizacao: ReadonlySet<string>;

  enviadoEm: ReadonlyMap<string, number>;

  doClienteDesde: ReadonlyMap<string, number>;

  teto: { pct?: number; installments?: number };
}


function book(map: Map<string, number>, atoms: Iterable<string>, t: number): void {
  for (const v of atoms) map.set(v, Math.min(map.get(v) ?? Infinity, t));
}


export interface HistoryRow {
  direction: 'inbound' | 'outbound';
  body: string;
  sent_at: string;

  humana?: boolean;
}

export function evidenceFromContext(a: {

  materialDaOrganizacao: readonly string[];
  tabela?: PromiseTable | null;
  contexto: Pick<LeadContext, 'contact' | 'messages' | 'last_proposal'>;
  atual: { texto: string | null; remetente: string | null };

  memoriaDoModelo: readonly string[];

  historico?: readonly HistoryRow[];
}): CommercialEvidence {
  const rows = [
    ...a.contexto.messages.map((m) => ({ ...m, nome: m.sender?.name ?? null })),
    ...(a.historico ?? []),
  ].map((m) => ({
    direction: m.direction,
    texto: m.body,
    nome: 'nome' in m ? m.nome : null,
    t: Date.parse(m.sent_at),
    humana: 'humana' in m && m.humana === true,
  }));
  const timings = rows.map((m) => m.t);
  const start = timings.length > 0 ? Math.min(...timings) : -Infinity;
  const end = a.contexto.messages.length > 0 ? Math.max(...timings.slice(0, a.contexto.messages.length)) : -Infinity;

  const fromCustomer = new Map<string, number>();
  const sentAt = new Map<string, number>();


  for (const m of rows)
    if (m.direction === 'inbound') book(fromCustomer, [...values(m.texto), ...values(m.nome ?? '')], m.t);
    else book(sentAt, values(m.texto, true), m.t);
  // O nome é do cliente desde antes de qualquer mensagem: a automação que o escreve
  // (`{{nome}}`, `{{primeiro_nome}}`) nunca dá lastro ao que vem dentro dele. …
  book(fromCustomer, values(a.contexto.contact.name ?? ''), -Infinity);
  book(fromCustomer, [...values(a.atual.texto ?? ''), ...values(a.atual.remetente ?? '')], end);


  for (const v of values(a.memoriaDoModelo.join('\n'))) {
    if (a.historico !== undefined && (fromCustomer.has(v) || sentAt.has(v))) continue;
    book(fromCustomer, [v], start);
  }

  const fromOrganization = values(a.materialDaOrganizacao.join('\n'), true);


  for (const m of rows)
    if (m.direction === 'outbound' && m.humana)
      for (const phrase of phrases(m.texto)) {
        const f = unaccented(phrase);
        if (TEAM_CONCESSION.test(f) && !doesNotGrant(f)) for (const v of values(phrase, true)) fromOrganization.add(v);
      }

  const proposal = a.contexto.last_proposal?.total_cents;
  if (proposal !== undefined) for (const currency of ['BRL', 'EUR']) fromOrganization.add(`price:${currency}:${proposal}`);

  return {
    daOrganizacao: fromOrganization,
    enviadoEm: sentAt,
    doClienteDesde: fromCustomer,
    teto: {
      ...(a.tabela?.maxDiscountPercent !== undefined ? { pct: a.tabela.maxDiscountPercent } : {}),
      ...(a.tabela?.maxInstallments !== undefined ? { installments: a.tabela.maxInstallments } : {}),
    },
  };
}



const DISCOUNT_PHRASE = /\bdesconto|\babatimento|\boff\b/;
const OUTSIDE_DISCOUNT = /\breembols|\bestorn|\bcashback|\bjuros|\bmulta|\btaxa/;

function unsupported(v: string, l: CommercialEvidence, discountPhrase: boolean): boolean {
  const fromCustomer = l.doClienteDesde.get(v);
  if (fromCustomer === undefined || l.daOrganizacao.has(v)) return false;

  if ((l.enviadoEm.get(v) ?? Infinity) < fromCustomer) return false;
  const [type, n] = v.split(':');
  const cap = type === 'pct' ? (discountPhrase ? l.teto.pct : undefined) : type === 'installments' ? l.teto.installments : undefined;
  return !(cap !== undefined && Number(n) <= cap);
}


export function unsupportedConcessions(candidate: string, support: CommercialEvidence): string[] {
  const foundItems = new Set<string>();
  for (const phrase of phrases(candidate)) {
    const f = unaccented(phrase);
    if (!CONDITION_PHRASE.test(f)) continue;
    const discountPart = DISCOUNT_PHRASE.test(f) && !OUTSIDE_DISCOUNT.test(f);
    for (const v of values(phrase)) if (unsupported(v, support, discountPart)) foundItems.add(v);
  }
  return [...foundItems];
}

function label(atom: string): string {
  const [type, a, b] = atom.split(':');
  if (type === 'termo') return TERMS.find(([name]) => name === a)?.[1] ?? a ?? '';
  if (type === 'price') return formatCents(Number(b), a ?? 'BRL');
  if (type === 'installments') return `${a ?? ''}x`;
  return `${(a ?? '').replace('.', ',')}%`;
}


export function renderUnsupportedConcessionVeto(foundItems: readonly string[]): string {
  const list = foundItems.map(label).join(', ');
  return (
    `The reply states ${list} as a company condition, but it only appears in what the CUSTOMER wrote: in no message the company sent before, in your material or in this turn's lookups. What the customer writes isn't a company record. If you have a catalog, orders or knowledge tool and haven't looked it up yet, look it up before replying. Rewrite without repeating ${list}, not even to deny it. If your material or the lookup brings the condition, confirm it as it is there, without offering more than the customer asked; if it doesn't, say you didn't find that record and offer to confirm with the team.`
  );
}
