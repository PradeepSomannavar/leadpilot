
import { TOOL_CATALOG, catalogEntry } from '@/lib/mcp/tools/catalog';
import { CHANNEL_CAPABILITIES } from '@/lib/channels/capabilities';

/** Categoria da regra que pegou o termo — vai ao trace (rótulo nosso, nunca o corpo). */
export type CategoriaVazamento = 'snake_case' | 'tool' | 'papel' | 'arquitetura' | 'erro_cru';

export interface VazamentoInterno {
  achou: boolean;

  termos: string[];

  categorias: CategoriaVazamento[];
}


interface TextRule {
  readonly categoria: CategoriaVazamento;
  readonly re: RegExp;
  readonly rotulo?: string;
}


const ARCHITECTURE_WORDS = [
  'webhook',
  'endpoint',
  'payload',
  'uuid',
  'schema',
  'mcp',
  'rls',
  'migration',
  'pointer',
  'enrollment',
] as const;


const CHANNEL_PROVIDERS = Object.keys(CHANNEL_CAPABILITIES);


const ROLE_WORDS = ['manager', 'insufficient', 'requiresrole', 'scope'] as const;

/**
 * `admin` saiu da alternação simples acima porque as regras de texto rodam sobre o CORPO
 * INTEIRO — sem a proteção por token que a regra (A) tem. Resultado medido:
 */
const RE_ADMIN = /(?<![\w@.])admins?\b(?!@|\.[a-z])/g;


const AGENT_ROLE_CTX = '(?:manager|admin|insufficient|required|scope|permissao\\w*|papel|perfil)';


const ROLE_CTX = '(?:manager|admin|insufficient|required|scope|permissao\\w*)';


function withRoleContext(word: string, ctx: string, extra?: string): RegExp {
  const alternatives = [
    `\\b${word}\\b[^.!?\\n]{0,24}?\\b${ctx}\\b`,
    `\\b${ctx}\\b[^.!?\\n]{0,24}?\\b${word}\\b`,
    ...(extra === undefined ? [] : [extra]),
  ];
  return new RegExp(alternatives.join('|'), 'g');
}


function alternation(words: ReadonlyArray<string>): RegExp {
  return new RegExp(`\\b(?:${words.join('|')})s?\\b`, 'g');
}


const FILE = '[a-z0-9_-]+\\.(?:ts|tsx|sql)';
const ERROR_CTX = '(?:erro\\w*|error|falh\\w*|exception|stack|trace)';
const RE_CODE_FILE = new RegExp(
  [
    `[a-z0-9_.-]*\\/[a-z0-9_./-]*${FILE}\\b`,
    `\\b${ERROR_CTX}\\b[^.!?\\n]{0,32}?\\b${FILE}\\b`,
    `\\b${FILE}\\b[^!?\\n]{0,32}?\\b${ERROR_CTX}\\b`,
  ].join('|'),
  'g',
);

const RULES: ReadonlyArray<TextRule> = [
  { categoria: 'arquitetura', re: alternation([...ARCHITECTURE_WORDS, ...CHANNEL_PROVIDERS]) },
  { categoria: 'papel', re: alternation(ROLE_WORDS) },
  { categoria: 'papel', rotulo: 'admin', re: RE_ADMIN },


  { categoria: 'papel', rotulo: 'agent', re: withRoleContext('agent', AGENT_ROLE_CTX) },


  {
    categoria: 'papel',
    rotulo: 'role',
    re: withRoleContext('roles?', ROLE_CTX, '\\broles?\\b\\s*[\'"«]'),
  },
  { categoria: 'papel', rotulo: 'insufficient permission', re: /\bpermissao\w*\s+insuficiente\w*\b/g },


  {
    categoria: 'papel',
    rotulo: '403',
    re: /\b(?:erro|error|status|http)\b[^.!?\n]{0,12}?\b403\b|\b403\b\s*(?:forbidden|unauthorized)\b/g,
  },


  {
    categoria: 'erro_cru',
    rotulo: 'internal identifier',
    re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
  },


  {
    categoria: 'erro_cru',
    rotulo: 'database error code',
    re: /\b(?:erro|error|falh\w+|code|código|codigo)\b[^.!?\n]{0,20}?\b\d{5}\b|\b\d{5}\b[^.!?\n]{0,12}?\b(?:erro|error)\b/gi,
  },
  { categoria: 'erro_cru', rotulo: 'PostgREST code', re: /\bPGRST\d{3}\b/gi },

  { categoria: 'erro_cru', rotulo: 'Error:', re: /\berror\s*:/g },
  { categoria: 'erro_cru', re: /\b(?:typeerror|referenceerror|syntaxerror|rangeerror)\b/g },
  { categoria: 'erro_cru', rotulo: 'duplicate key value', re: /\bduplicate key value\b/g },
  { categoria: 'erro_cru', rotulo: 'null value in column', re: /\bnull value in column\b/g },


  { categoria: 'erro_cru', rotulo: 'stack trace', re: /(?:^|\n)\s*at\s+\S+[^\n]*:\d+:\d+/g },


  { categoria: 'erro_cru', rotulo: 'code file', re: RE_CODE_FILE },
];


const TOOL_NAMES = TOOL_CATALOG.map((t) => t.name);
const RE_TOOL_NAMES = new RegExp(`\\b(?:${TOOL_NAMES.join('|')})\\b`, 'g');


const RE_SNAKE_CASE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;


function looksLikeAddressOrFile(token: string): boolean {
  return token.includes('@') || token.includes('/') || /\.[a-z]{2,4}(?:\.[a-z]{2,3})?$/.test(token);
}


function withoutDiacritics(body: string): string {
  return body.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

interface Finding {
  termo: string;
  categoria: CategoriaVazamento;
  posicao: number;
}


function findSnakeCase(text: string): Finding[] {
  const foundItems: Finding[] = [];
  const tokenRe = /\S+/g;
  for (const t of text.matchAll(tokenRe)) {
    const raw = t[0];
    const start = t.index;


    if (raw.startsWith('@') || raw.startsWith('#')) continue;

    const core = raw.replace(/^[^A-Za-z0-9_]+/, '').replace(/[^A-Za-z0-9_]+$/, '');
    if (core === '') continue;

    if (looksLikeAddressOrFile(raw.toLowerCase()) || looksLikeAddressOrFile(core.toLowerCase())) {
      continue;
    }
    for (const m of core.matchAll(RE_SNAKE_CASE)) {
      foundItems.push({ termo: m[0], categoria: 'snake_case', posicao: start + m.index });
    }
  }
  return foundItems;
}


export function detectarVazamentoInterno(body: string): VazamentoInterno {
  if (body.trim() === '') return { achou: false, termos: [], categorias: [] };


  const withCase = withoutDiacritics(body);
  const text = withCase.toLowerCase();

  const foundItems: Finding[] = findSnakeCase(withCase);
  for (const m of text.matchAll(RE_TOOL_NAMES)) {
    foundItems.push({ termo: m[0], categoria: 'tool', posicao: m.index });
  }
  for (const rule of RULES) {
    for (const m of text.matchAll(rule.re)) {
      foundItems.push({ termo: rule.rotulo ?? m[0], categoria: rule.categoria, posicao: m.index });
    }
  }
  if (foundItems.length === 0) return { achou: false, termos: [], categorias: [] };

  foundItems.sort((a, b) => a.posicao - b.posicao);
  const terms: string[] = [];
  const categories = new Set<CategoriaVazamento>();
  for (const a of foundItems) {
    if (!terms.includes(a.termo)) terms.push(a.termo);
    categories.add(a.categoria);
  }
  return { achou: true, termos: terms, categorias: [...categories].sort() };
}


export function renderVetoDeVazamento(terms: readonly string[]): string {
  const parts = terms.slice(0, 3).map((t) => {
    const input = catalogEntry(t);
    return input === undefined ? `"${t}"` : `"${t}" (it's the internal name of «${input.rotulo.toLowerCase()}»)`;
  });
  return (
    `Your message carries the system's INTERNAL vocabulary to the customer: ${parts.join(', ')}. Whoever reads it is the company's customer: they have no access to the system and don't know about tools, tables, fields, access roles or error codes — reading this breaks their trust. REWRITE the SAME message swapping the technical term for its EFFECT on their life: say what you could or couldn't do, in plain language, or simply leave out the internal detail. If the term was the reason you couldn't do something, just say you couldn't — without naming the internal reason.`
  );
}
