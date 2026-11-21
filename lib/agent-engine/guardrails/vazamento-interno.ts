/**
 * Detector determinístico de VAZAMENTO DE VOCABULÁRIO INTERNO — a "rede" descrita em
 * `docs/doctrine/separacao-fala-e-operacao.md`.
 */
import { TOOL_CATALOG, catalogEntry } from '@/lib/mcp/tools/catalog';
import { CHANNEL_CAPABILITIES } from '@/lib/channels/capabilities';

/** Categoria da regra que pegou o termo — vai ao trace (rótulo nosso, nunca o corpo). */
export type CategoriaVazamento = 'snake_case' | 'tool' | 'papel' | 'arquitetura' | 'erro_cru';

export interface VazamentoInterno {
  achou: boolean;
  /** Os termos detectados, em ordem de aparição, sem repetição. Servem ao VETO: */
  termos: string[];
  /** Categorias acionadas, ordenadas. É isto (não o termo) que pode ir ao trace. */
  categorias: CategoriaVazamento[];
}

/** Uma regra de texto: `re` acha, `rotulo` nomeia (ausente = usa o próprio trecho casado). */
interface RegraTexto {
  readonly categoria: CategoriaVazamento;
  readonly re: RegExp;
  readonly rotulo?: string;
}

/**
 * (D) ARQUITETURA PURA — palavras que descrevem o encanamento e não têm significado de
 * negócio nenhum em pt-BR. `payload`/`schema` nunca são a palavra que um cliente usa;
 */
const PALAVRAS_ARQUITETURA = [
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

/** Os nomes de provider de canal — DERIVADOS de `lib/channels/`, nunca escritos aqui. */
const PROVIDERES_DE_CANAL = Object.keys(CHANNEL_CAPABILITIES);

/**
 * (C) PAPEL/PERMISSÃO — o vocabulário de controle de acesso. Nenhuma destas é palavra
 * portuguesa:
 */
const PALAVRAS_PAPEL = ['manager', 'insufficient', 'requiresrole', 'scope'] as const;

/**
 * `admin` saiu da alternação simples acima porque as regras de texto rodam sobre o CORPO
 * INTEIRO — sem a proteção por token que a regra (A) tem. Resultado medido:
 */
const RE_ADMIN = /(?<![\w@.])admins?\b(?!@|\.[a-z])/g;

/**
 * Vizinhança que torna `agent` inequivocamente de PAPEL/ACESSO. Inclui `papel`/`perfil`
 * porque o vazamento medido é exatamente "seu perfil atual é agent".
 */
const CTX_PAPEL_AGENT = '(?:manager|admin|insufficient|required|scope|permissao\\w*|papel|perfil)';

/**
 * O MESMO contexto, menos `papel` e `perfil` — e a diferença é a correção mais reincidente
 * deste módulo.
 */
const CTX_PAPEL_ROLE = '(?:manager|admin|insufficient|required|scope|permissao\\w*)';

/**
 * Casa `palavra` só quando um termo de papel/acesso está a ≤24 caracteres, nos DOIS
 * sentidos (a mesma frase com a ordem trocada é a mesma frase).
 */
function comContextoDePapel(palavra: string, ctx: string, extra?: string): RegExp {
  const alternativas = [
    `\\b${palavra}\\b[^.!?\\n]{0,24}?\\b${ctx}\\b`,
    `\\b${ctx}\\b[^.!?\\n]{0,24}?\\b${palavra}\\b`,
    ...(extra === undefined ? [] : [extra]),
  ];
  return new RegExp(alternativas.join('|'), 'g');
}

/** Alternação com fronteira de palavra e plural opcional. Nunca substring. */
function alternacao(palavras: ReadonlyArray<string>): RegExp {
  return new RegExp(`\\b(?:${palavras.join('|')})s?\\b`, 'g');
}

/** `nome.ts|tsx|sql` — só com barra de caminho antes, ou com palavra de erro por perto. */
const ARQ = '[a-z0-9_-]+\\.(?:ts|tsx|sql)';
const CTX_ERRO = '(?:erro\\w*|error|falh\\w*|exception|stack|trace)';
const RE_ARQUIVO_DE_CODIGO = new RegExp(
  [
    `[a-z0-9_.-]*\\/[a-z0-9_./-]*${ARQ}\\b`,
    `\\b${CTX_ERRO}\\b[^.!?\\n]{0,32}?\\b${ARQ}\\b`,
    `\\b${ARQ}\\b[^!?\\n]{0,32}?\\b${CTX_ERRO}\\b`,
  ].join('|'),
  'g',
);

const REGRAS: ReadonlyArray<RegraTexto> = [
  { categoria: 'arquitetura', re: alternacao([...PALAVRAS_ARQUITETURA, ...PROVIDERES_DE_CANAL]) },
  { categoria: 'papel', re: alternacao(PALAVRAS_PAPEL) },
  { categoria: 'papel', rotulo: 'admin', re: RE_ADMIN },
  // (C-bis) as duas ambíguas, só em contexto de papel. "seu perfil atual é agent" é a
  // frase medida que nenhuma outra regra pega sozinha.
  { categoria: 'papel', rotulo: 'agent', re: comContextoDePapel('agent', CTX_PAPEL_AGENT) },
  // `role` ganha também a forma citada — `Role 'agent'`, exatamente como o erro cru
  // chegou ao modelo. Aspa depois de "role" nunca é o verbo rolar.
  {
    categoria: 'papel',
    rotulo: 'role',
    re: comContextoDePapel('roles?', CTX_PAPEL_ROLE, '\\broles?\\b\\s*[\'"«]'),
  },
  { categoria: 'papel', rotulo: 'insufficient permission', re: /\bpermissao\w*\s+insuficiente\w*\b/g },
  // (C-ter) HTTP 403 só em contexto de status. `\b403\b` sozinho barraria "R$ 403,00" —
  // um preço vira mensagem calada, e preço é justamente o que este produto conversa.
  {
    categoria: 'papel',
    rotulo: '403',
    re: /\b(?:erro|error|status|http)\b[^.!?\n]{0,12}?\b403\b|\b403\b\s*(?:forbidden|unauthorized)\b/g,
  },
  // (E2) IDENTIFICADOR OPACO — a segunda porta, achada medindo turno real: um UUID
  // de usuário chegou à tela do cliente.
  {
    categoria: 'erro_cru',
    rotulo: 'internal identifier',
    re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
  },
  // (E3) CÓDIGO DE ERRO OPACO — a outra metade da terceira porta: o código veio do
  // DADO que a tool devolveu, não do nome dela.
  {
    categoria: 'erro_cru',
    rotulo: 'database error code',
    re: /\b(?:erro|error|falh\w+|code|código|codigo)\b[^.!?\n]{0,20}?\b\d{5}\b|\b\d{5}\b[^.!?\n]{0,12}?\b(?:erro|error)\b/gi,
  },
  { categoria: 'erro_cru', rotulo: 'PostgREST code', re: /\bPGRST\d{3}\b/gi },
  // (E) ERRO CRU — o texto que a máquina escreveu para a máquina.
  { categoria: 'erro_cru', rotulo: 'Error:', re: /\berror\s*:/g },
  { categoria: 'erro_cru', re: /\b(?:typeerror|referenceerror|syntaxerror|rangeerror)\b/g },
  { categoria: 'erro_cru', rotulo: 'duplicate key value', re: /\bduplicate key value\b/g },
  { categoria: 'erro_cru', rotulo: 'null value in column', re: /\bnull value in column\b/g },
  // stack trace: a linha "    at algo (arquivo:12:5)". Exige o `at` no começo da linha E
  // o par linha:coluna — só `:\d+:\d+` casaria "(das 8:00:00)".
  { categoria: 'erro_cru', rotulo: 'stack trace', re: /(?:^|\n)\s*at\s+\S+[^\n]*:\d+:\d+/g },
  // nome de arquivo de código. Fica FORA da regra (A) de propósito: lá, token com ponto
  // colado é excluído para não confundir e-mail/URL com identificador.
  { categoria: 'erro_cru', rotulo: 'code file', re: RE_ARQUIVO_DE_CODIGO },
];

/**
 * (B) NOMES DE TOOL — DERIVADOS em runtime do catálogo MCP, nunca copiados: tool nova
 * entra sozinha, e uma lista copiada envelhece no dia seguinte.
 */
const NOMES_DE_TOOL = TOOL_CATALOG.map((t) => t.name);
const RE_NOMES_DE_TOOL = new RegExp(`\\b(?:${NOMES_DE_TOOL.join('|')})\\b`, 'g');

/**
 * (A) SNAKE_CASE — a regra de maior alcance e menor falso-positivo. Nenhuma frase
 * natural em pt-BR tem underscore no meio de uma palavra;
 */
const RE_SNAKE_CASE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;

/** Token que é endereço (e-mail/URL) ou nome de arquivo — fora da regra (A). */
function pareceEnderecoOuArquivo(token: string): boolean {
  return token.includes('@') || token.includes('/') || /\.[a-z]{2,4}(?:\.[a-z]{2,3})?$/.test(token);
}

/** Remove diacríticos (NFD) e PRESERVA a caixa. É esta a base das duas visões do texto: */
function semDiacriticos(body: string): string {
  return body.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

interface Achado {
  termo: string;
  categoria: CategoriaVazamento;
  posicao: number;
}

/** Varre os tokens separados por espaço em busca de identificador snake_case (regra A). */
function achaSnakeCase(texto: string): Achado[] {
  const achados: Achado[] = [];
  const tokenRe = /\S+/g;
  for (const t of texto.matchAll(tokenRe)) {
    const bruto = t[0];
    const inicio = t.index;
    // MENÇÃO e HASHTAG são vocabulário de rede social, nunca identificador de sistema —
    // nenhuma tool, tabela ou coluna começa com `@` ou `#`.
    if (bruto.startsWith('@') || bruto.startsWith('#')) continue;
    // Descasca só a pontuação de fora; `_` é caractere de palavra e fica.
    const core = bruto.replace(/^[^A-Za-z0-9_]+/, '').replace(/[^A-Za-z0-9_]+$/, '');
    if (core === '') continue;
    // ⚠️ Testa o token BRUTO **e** o descascado, e a ordem importa. O bug medido:
    if (pareceEnderecoOuArquivo(bruto.toLowerCase()) || pareceEnderecoOuArquivo(core.toLowerCase())) {
      continue;
    }
    for (const m of core.matchAll(RE_SNAKE_CASE)) {
      achados.push({ termo: m[0], categoria: 'snake_case', posicao: inicio + m.index });
    }
  }
  return achados;
}

/**
 * True se a candidata leva vocabulário interno ao cliente. Determinístico, sem I/O.
 * Vazio/whitespace = false.
 */
export function detectarVazamentoInterno(body: string): VazamentoInterno {
  if (body.trim() === '') return { achou: false, termos: [], categorias: [] };
  // Duas visões do MESMO texto: a regra (A) precisa da caixa (ver `RE_SNAKE_CASE`), todas
  // as outras precisam da uniformidade de minúsculas.
  const comCaixa = semDiacriticos(body);
  const texto = comCaixa.toLowerCase();

  const achados: Achado[] = achaSnakeCase(comCaixa);
  for (const m of texto.matchAll(RE_NOMES_DE_TOOL)) {
    achados.push({ termo: m[0], categoria: 'tool', posicao: m.index });
  }
  for (const regra of REGRAS) {
    for (const m of texto.matchAll(regra.re)) {
      achados.push({ termo: regra.rotulo ?? m[0], categoria: regra.categoria, posicao: m.index });
    }
  }
  if (achados.length === 0) return { achou: false, termos: [], categorias: [] };

  achados.sort((a, b) => a.posicao - b.posicao);
  const termos: string[] = [];
  const categorias = new Set<CategoriaVazamento>();
  for (const a of achados) {
    if (!termos.includes(a.termo)) termos.push(a.termo);
    categorias.add(a.categoria);
  }
  return { achou: true, termos, categorias: [...categorias].sort() };
}

/** O veto escrito para o MODELO — nomeia o termo E diz a SAÍDA. */
export function renderVetoDeVazamento(termos: readonly string[]): string {
  const partes = termos.slice(0, 3).map((t) => {
    const entrada = catalogEntry(t);
    return entrada === undefined ? `"${t}"` : `"${t}" (it's the internal name of «${entrada.rotulo.toLowerCase()}»)`;
  });
  return (
    `Your message carries the system's INTERNAL vocabulary to the customer: ${partes.join(', ')}. Whoever reads it is the company's customer: they have no access to the system and don't know about tools, tables, fields, access roles or error codes — reading this breaks their trust. REWRITE the SAME message swapping the technical term for its EFFECT on their life: say what you could or couldn't do, in plain language, or simply leave out the internal detail. If the term was the reason you couldn't do something, just say you couldn't — without naming the internal reason.`
  );
}
