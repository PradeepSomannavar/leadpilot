


export const ESCRITAS_QUE_REGISTRAM_O_INTERESSE: readonly string[] = ["crm_create_lead"];


export function ferramentasDeRegistroDoAgente(toolIds: readonly string[]): string[] {
  return ESCRITAS_QUE_REGISTRAM_O_INTERESSE.filter((t) => toolIds.includes(t));
}


function normalize(body: string): string {
  return body
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}


const OBJECT = "(?:interesses?|solicitacao|solicitacoes|pedidos?|preferencias?|oportunidades?|leads?|negocios?|cadastros?|dados)";


interface Default {
  re: RegExp;
  verbo?: RegExp;
}

const PATTERNS: readonly Default[] = [


  { re: new RegExp(`\\bregistrei\\b[^.!?\\n]{0,60}\\b${OBJECT}\\b`) },

  { re: new RegExp(`\\b${OBJECT}\\b[^.!?\\n]{0,20}\\bregistrei\\b`), verbo: /\bregistrei\b/ },


  {
    re: new RegExp(`\\b${OBJECT}\\b[^.!?\\n]{0,30}\\b(?:esta|estao|estava|estavam|ficou|ficaram|foi|foram)\\s+(?:registrad|anotad|guardad|salv|gravad)[oa]s?\\b`),
    verbo: /(?:registrad|anotad|guardad|salv|gravad)[oa]s?\b/,
  },

  { re: /\bja\s+(?:esta|esta\s+tudo|foi|ficou)\s+registrad[oa]\b/ },

  { re: /\bfiz\s+(?:o|um|seu)\s+registro\b/ },
  {


    re: new RegExp(
      `\\bregistro\\s+(?:d[oa]s?\\s+)?(?:(?:seu|sua|teu|tua)\\s+)?${OBJECT}\\b[^.!?\\n]{0,20}(?:foi\\s+)?(?:feito|concluido|efetuado)\\b`,
    ),
    verbo: /(?:feito|concluido|efetuado)\b/,
  },

  { re: /\bacabei de (?:registrar|cadastrar)\b/ },

  { re: /\bdeixei\s+(?:tudo\s+|ja\s+)?(?:registrad|anotad)/ },

  { re: /\bcadastrei\b[^.!?\n]{0,40}\b(?:interesse|solicita|pedido|voce|vc|seu|sua)\b/ },
];


const ADJACENT_NEGATION = /\b(?:nao|nunca|jamais)\s+(?:\w+\s+){0,2}$/;


const GLOBAL_PATTERNS: readonly Default[] = PATTERNS.map((p) => ({
  re: new RegExp(p.re.source, "g"),
  ...(p.verbo ? { verbo: p.verbo } : {}),
}));


function someClaim(text: string, defaultValue: Default): boolean {
  for (const m of text.matchAll(defaultValue.re)) {
    const start = m.index ?? 0;
    const offset = defaultValue.verbo ? m[0].search(defaultValue.verbo) : 0;
    const verbPos = start + Math.max(0, offset);
    const before = text.slice(Math.max(0, verbPos - 26), verbPos);
    if (ADJACENT_NEGATION.test(before)) continue;
    return true;
  }
  return false;
}


export function detectarAfirmacaoDeRegistro(body: string): boolean {
  if (body.trim() === "") return false;
  const text = normalize(body);
  return GLOBAL_PATTERNS.some((defaultValue) => someClaim(text, defaultValue));
}
