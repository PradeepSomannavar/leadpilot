/**
 * A AFIRMAÇÃO DE REGISTRO (issue #3333) — o sinal LÉXICO do gate `registro_sem_efeito`
 * (`before-send.ts`), irmão de `retorno-do-assistente.ts`.
 */

/**
 * As escritas que REGISTRAM o interesse do cliente — a família que o gate consulta no
 * predicado único. Lista curta e explícita DE PROPÓSITO:
 */
export const ESCRITAS_QUE_REGISTRAM_O_INTERESSE: readonly string[] = ["crm_create_lead"];

/**
 * As ferramentas da família que ESTE agente tem — a lista que arma o gate e que o veto
 * nomeia. Lista, e não booleano, pelo mesmo motivo do `agenda.ferramentas`:
 */
export function ferramentasDeRegistroDoAgente(toolIds: readonly string[]): string[] {
  return ESCRITAS_QUE_REGISTRAM_O_INTERESSE.filter((t) => toolIds.includes(t));
}

/** Normaliza como `human-promise.ts`/`retorno-do-assistente.ts`: minúsculas + sem diacríticos. */
function normalize(body: string): string {
  return body
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** O objeto cuja existência a fala está afirmando. */
const OBJETO = "(?:interesses?|solicitacao|solicitacoes|pedidos?|preferencias?|oportunidades?|leads?|negocios?|cadastros?|dados)";

/**
 * O vocabulário mínimo. Todos os padrões rodam sobre o texto JÁ normalizado (sem acento,
 * minúsculo) — por isso não há classe de acento aqui, e por isso `\b` (ASCII) é seguro.
 */
interface Padrao {
  re: RegExp;
  verbo?: RegExp;
}

const PATTERNS: readonly Padrao[] = [
  // (1) 1ª pessoa do PASSADO com o objeto do interesse na mesma frase:
  //     "registrei seu interesse", "já registrei o interesse dela na unidade 2".
  { re: new RegExp(`\\bregistrei\\b[^.!?\\n]{0,60}\\b${OBJETO}\\b`) },
  //     e a ordem inversa, menos comum mas medida em texto de WhatsApp: "seu interesse, eu registrei".
  { re: new RegExp(`\\b${OBJETO}\\b[^.!?\\n]{0,20}\\bregistrei\\b`), verbo: /\bregistrei\b/ },
  // (2) estado afirmado no presente/passado. O particípio sozinho também aparece
  //     em futuro/possibilidade ("será registrado", "pode ser registrado").
  {
    re: new RegExp(`\\b${OBJETO}\\b[^.!?\\n]{0,30}\\b(?:esta|estao|estava|estavam|ficou|ficaram|foi|foram)\\s+(?:registrad|anotad|guardad|salv|gravad)[oa]s?\\b`),
    verbo: /(?:registrad|anotad|guardad|salv|gravad)[oa]s?\b/,
  },
  // (3) "já está registrado" — a forma que a issue lista como medida, sem objeto explícito.
  { re: /\bja\s+(?:esta|esta\s+tudo|foi|ficou)\s+registrad[oa]\b/ },
  // (4) o substantivo do ato: "fiz o registro", "registro feito/concluído".
  { re: /\bfiz\s+(?:o|um|seu)\s+registro\b/ },
  {
    // "o registro do seu interesse foi feito" — o objeto do interesse é obrigatório aqui: sem
    // ele, "o registro do imóvel foi feito" (o do cartório, numa imobiliária) seria vetado.
    re: new RegExp(
      `\\bregistro\\s+(?:d[oa]s?\\s+)?(?:(?:seu|sua|teu|tua)\\s+)?${OBJETO}\\b[^.!?\\n]{0,20}(?:foi\\s+)?(?:feito|concluido|efetuado)\\b`,
    ),
    verbo: /(?:feito|concluido|efetuado)\b/,
  },
  // (5) "acabei de registrar" — o passado imediato é consumado do mesmo jeito.
  { re: /\bacabei de (?:registrar|cadastrar)\b/ },
  // (6) "deixei registrado/anotado".
  { re: /\bdeixei\s+(?:tudo\s+|ja\s+)?(?:registrad|anotad)/ },
  // (7) "cadastrei seu interesse", "cadastrei você no sistema".
  { re: /\bcadastrei\b[^.!?\n]{0,40}\b(?:interesse|solicita|pedido|voce|vc|seu|sua)\b/ },
];

/** A NEGAÇÃO que anula a afirmação — e ela precisa estar COLADA no verbo, não solta na frase. */
const NEGACAO_COLADA = /\b(?:nao|nunca|jamais)\s+(?:\w+\s+){0,2}$/;

/** O mesmo vocabulário, em versão global, para olhar o contexto de CADA ocorrência. */
const PATTERNS_GLOBAIS: readonly Padrao[] = PATTERNS.map((p) => ({
  re: new RegExp(p.re.source, "g"),
  ...(p.verbo ? { verbo: p.verbo } : {}),
}));

/** `true` quando alguma ocorrência do padrão NÃO está negada. A verificação é por ocorrência: */
function algumaAfirmacao(text: string, padrao: Padrao): boolean {
  for (const m of text.matchAll(padrao.re)) {
    const inicio = m.index ?? 0;
    const deslocamento = padrao.verbo ? m[0].search(padrao.verbo) : 0;
    const posVerbo = inicio + Math.max(0, deslocamento);
    const antes = text.slice(Math.max(0, posVerbo - 26), posVerbo);
    if (NEGACAO_COLADA.test(antes)) continue;
    return true;
  }
  return false;
}

/**
 * True se o corpo AFIRMA, no passado, que um registro foi feito — a família medida da #3333.
 * Puro, sem LLM, sem I/O. Vazio = false.
 */
export function detectarAfirmacaoDeRegistro(body: string): boolean {
  if (body.trim() === "") return false;
  const text = normalize(body);
  return PATTERNS_GLOBAIS.some((padrao) => algumaAfirmacao(text, padrao));
}
